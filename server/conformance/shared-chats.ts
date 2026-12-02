import { describe, expect, it } from 'vitest';
import { chatKeyScope, sha256Hex, wrapSigningInput } from '../protocol/index.ts';
import type { Host } from './host.ts';

export function sharedChatsSuite(host: Host): void {
  const PROJECT = 'proj_0123456789abcdef';
  const CHAT = 'chat_shared_0001';

  /** A project with an owner (who starts the conversation), a reviewer and a viewer in it, and an outsider who is not. */
  async function team(opts: { share?: boolean } = {}) {
    const h = await host.harness();
    const rev = await h.member('Rev', 'reviewer');
    const viewer = await h.member('Vee', 'viewer');
    const outsider = await h.member('Out', 'reviewer');
    await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
    await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
      memberIds: [h.owner.memberId, rev.memberId, viewer.memberId],
      keys: [h.owner.wrapFor(PROJECT, rev.id), h.owner.wrapFor(PROJECT, viewer.id)],
    });
    expect(
      (await h.owner.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'HEAD', body: 'BODY-0' })).status,
    ).toBe(200);
    if (opts.share ?? true) expect((await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true })).status).toBe(200);
    type Pc = typeof rev;
    const lock = async (who: Pc, waitMs?: number) =>
      who.call('POST', `/chats/${CHAT}/lock`, waitMs === undefined ? {} : { waitMs });
    const token = async (who: Pc) => {
      const res = await lock(who);
      expect(res.status).toBe(201);
      return res.body.token as string;
    };
    const send = (who: Pc, body: string, id?: string) =>
      who.call('POST', `/chats/${CHAT}/messages`, { body, ...(id ? { id } : {}) });
    const take = (who: Pc, t: string) => who.call('POST', `/chats/${CHAT}/queue/take`, { token: t });
    const queue = async () =>
      (await h.owner.call('GET', `/chats/${CHAT}/queue`)).body as {
        lock: unknown;
        items: { id: string; state: string; memberId: string }[];
      };
    const save = (who: Pc, body: string, lockToken?: string) =>
      who.call('PUT', `/chats/${CHAT}`, {
        projectId: PROJECT,
        head: 'HEAD',
        body,
        ...(lockToken ? { lockToken } : {}),
      });
    const advance = (ms: number) => {
      h.clock.now += ms;
    };
    /** The conversation key, wrapped by `by` for `deviceId`. */
    const chatKey = (by: Pc, deviceId: string, wrapped = `chat-key-for-${deviceId}`) => ({
      deviceId,
      wrapped,
      sig: by.sign(wrapSigningInput(chatKeyScope(CHAT), deviceId, wrapped)),
    });
    const read = async (who: Pc) => (await who.call('GET', `/chats/${CHAT}`)).body as Record<string, unknown>;
    return { ...h, rev, viewer, outsider, lock, token, send, take, queue, save, advance, chatKey, read };
  }

  describe('sharing a conversation', () => {
    it("lets only its starter share it, and then lets the project's writers add to it, never its viewers", async () => {
      const h = await team({ share: false });
      expect((await h.save(h.rev, 'NOT YET')).status).toBe(403);
      expect((await h.send(h.rev, 'NOT YET')).status).toBe(403);
      expect((await h.rev.call('PATCH', `/chats/${CHAT}`, { shared: true })).status).toBe(403);
      expect((await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true })).status).toBe(200);
      expect((await h.owner.call('GET', `/projects/${PROJECT}/chats`)).body[0]).toMatchObject({
        id: CHAT,
        shared: true,
      });

      expect((await h.send(h.rev, 'MSG')).status).toBe(201);
      for (const res of [
        await h.send(h.viewer, 'X'),
        await h.lock(h.viewer),
        await h.viewer.call('PUT', `/chats/${CHAT}/config`, { config: 'C', version: 0, epoch: 1 }),
        await h.viewer.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys: [h.chatKey(h.viewer, h.viewer.id)] }),
      ]) {
        expect(res.status).toBe(403);
      }
      expect((await h.send(h.outsider, 'X')).status).toBe(404);
      expect((await h.outsider.call('GET', `/chats/${CHAT}/queue`)).status).toBe(404);
      // A viewer may still read it, as before.
      const asViewer = await h.read(h.viewer);
      expect(asViewer).toMatchObject({ shared: true, body: 'BODY-0', lock: null, canWrite: false });
      for (const field of ['config', 'configVersion', 'keyEpoch', 'rekeyNeeded', 'key', 'keyHolders'])
        expect(asViewer).not.toHaveProperty(field);
      expect(await h.read(h.rev)).toMatchObject({
        canWrite: true,
        config: null,
        keyEpoch: 0,
        key: null,
        keyHolders: [],
      });
    });

    it('saves a shared conversation only with the current lock token', async () => {
      const h = await team();
      expect((await h.save(h.owner, 'NO TOKEN')).status).toBe(409);
      const t = await h.token(h.rev);
      expect((await h.save(h.rev, 'STEP-1', t)).status).toBe(200);
      // The starter is bound by the lock too, and a token is only good on the computer that took it.
      expect((await h.save(h.owner, 'STEP-X', t)).status).toBe(409);
      expect((await h.save(h.rev, 'STEP-X', 'not-the-token')).status).toBe(409);
      h.advance(61_000);
      expect((await h.save(h.rev, 'TOO LATE', t)).status).toBe(409);
      expect((await h.owner.call('GET', `/chats/${CHAT}`)).body.body).toBe('STEP-1');
    });

    it('refuses a save made from an older copy, and says which version it saved', async () => {
      const h = await team();
      const t = await h.token(h.rev);
      const save = (version: number, body: string) =>
        h.rev.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body, version, lockToken: t });
      expect((await h.read(h.rev)).version).toBe(1);
      expect((await save(1, 'BODY-2')).body).toEqual({ ok: true, version: 2 });
      expect((await save(1, 'STALE')).status).toBe(409);
      expect((await save(2, 'BODY-3')).body).toEqual({ ok: true, version: 3 });
      // Without a version, the save is not checked against one, as before.
      expect((await h.save(h.rev, 'BODY-4', t)).body).toEqual({ ok: true, version: 4 });
      expect(await h.read(h.owner)).toMatchObject({ body: 'BODY-4', version: 4 });
    });

    it('keeps an unshared conversation as it was: its starter saves without a lock', async () => {
      const h = await team({ share: false });
      expect((await h.save(h.owner, 'PLAIN')).status).toBe(200);
      expect((await h.owner.call('GET', `/chats/${CHAT}`)).body).toMatchObject({ body: 'PLAIN', shared: false });
    });
  });

  describe('the lock', () => {
    it('goes to one computer at a time, says who holds it, and waits for it to come free', async () => {
      const h = await team();
      const t = await h.token(h.owner);
      const busy = await h.lock(h.rev);
      expect(busy.status).toBe(409);
      expect(busy.body.holder).toMatchObject({ memberId: h.owner.memberId, deviceId: h.owner.id });
      expect((await h.rev.call('GET', `/chats/${CHAT}/lock`)).body.lock).toMatchObject({ memberId: h.owner.memberId });

      // Waiting gives up after the time asked for.
      const started = h.clock.now;
      const gaveUp = await h.lock(h.rev, 600);
      expect([gaveUp.status, gaveUp.body.waitedMs]).toEqual([409, 600]);
      expect(h.clock.now - started).toBeGreaterThanOrEqual(600);

      // And gets the lock as soon as it is given up.
      const wait = h.holdNextWait();
      const waiting = h.lock(h.rev, 5_000);
      await wait.reached;
      expect((await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: t })).status).toBe(200);
      wait.release();
      const got = await waiting;
      expect(got.status).toBe(201);
      expect(got.body).toMatchObject({ leaseMs: 60_000 });
      expect((await h.rev.call('GET', `/chats/${CHAT}/lock`)).body.lock).toMatchObject({ memberId: h.rev.memberId });
    });

    it('caps how long a request may wait', async () => {
      const h = await team();
      await h.token(h.owner);
      // Asking for a minute is cut to the server's limit. The test clock moves while the server waits, so this takes no real time.
      const res = await h.lock(h.rev, 60_000);
      expect([res.status, res.body.waitedMs]).toEqual([409, 10_000]);
    });

    it('lasts as long as it is renewed, and counts as free once its lease runs out', async () => {
      const h = await team();
      const t = await h.token(h.owner);
      h.advance(40_000);
      expect((await h.owner.call('POST', `/chats/${CHAT}/lock/renew`, { token: t })).status).toBe(200);
      h.advance(40_000);
      expect((await h.lock(h.rev)).status).toBe(409);
      h.advance(21_000);
      expect((await h.owner.call('POST', `/chats/${CHAT}/lock/renew`, { token: t })).status).toBe(409);
      expect((await h.lock(h.rev)).status).toBe(201);
      expect((await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: t })).status).toBe(409);
    });
  });

  describe('the queue', () => {
    it("runs a member's own message at once, and anyone's once it has waited 30 seconds", async () => {
      const h = await team();
      const first = await h.send(h.owner, 'FROM-OWNER');
      expect(first.status).toBe(201);
      await h.send(h.rev, 'FROM-REV');
      const t = await h.token(h.rev);
      // The head is the owner's: the reviewer has to wait.
      const refused = await h.take(h.rev, t);
      expect(refused.status).toBe(409);
      expect(refused.body.head).toMatchObject({ id: first.body.id, memberId: h.owner.memberId, retryAfterMs: 30_000 });
      h.advance(30_000);
      const taken = await h.take(h.rev, t);
      expect(taken.body.item).toMatchObject({ id: first.body.id, body: 'FROM-OWNER', state: 'taken' });
      // Asking again before finishing gives the same message back.
      expect((await h.take(h.rev, t)).body.item.id).toBe(first.body.id);
      expect((await h.rev.call('POST', `/chats/${CHAT}/queue/${first.body.id}/done`, { token: t })).status).toBe(200);
      expect((await h.rev.call('POST', `/chats/${CHAT}/queue/${first.body.id}/done`, { token: t })).status).toBe(200);
      // Its own message, next, it takes at once.
      expect((await h.take(h.rev, t)).body.item).toMatchObject({ body: 'FROM-REV', memberId: h.rev.memberId });
      expect((await h.queue()).items.map((i) => [i.memberId, i.state])).toEqual([[h.rev.memberId, 'taken']]);
      // The finished message's body is not kept.
      expect(
        (await h.db.query<{ body: string }>('SELECT body FROM chat_queue WHERE id = $1', [first.body.id])).rows[0].body,
      ).toBe('');
    });

    it('puts a message back when the lock that took it runs out, so the next holder runs it', async () => {
      const h = await team();
      const sent = await h.send(h.owner, 'RUN-ME');
      const t = await h.token(h.owner);
      expect((await h.take(h.owner, t)).body.item.id).toBe(sent.body.id);
      // The owner's app dies mid-run. A minute later the lease has run out.
      h.advance(61_000);
      const q = await h.queue();
      expect(q.lock).toBeNull();
      expect(q.items.map((i) => [i.id, i.state])).toEqual([[sent.body.id, 'queued']]);
      const t2 = await h.token(h.rev);
      // It counts as waiting from when the lease ended, so another member waits the usual 30 seconds.
      expect((await h.take(h.rev, t2)).status).toBe(409);
      h.advance(29_000);
      expect((await h.take(h.rev, t2)).body.item).toMatchObject({ id: sent.body.id, state: 'taken' });
      // The dead lock's token finishes nothing.
      expect((await h.owner.call('POST', `/chats/${CHAT}/queue/${sent.body.id}/done`, { token: t })).status).toBe(409);
    });

    it('puts an unfinished message back when the lock is given up', async () => {
      const h = await team();
      const sent = await h.send(h.owner, 'RUN-ME');
      const t = await h.token(h.owner);
      await h.take(h.owner, t);
      await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: t });
      expect((await h.queue()).items.map((i) => i.state)).toEqual(['queued']);
      const t2 = await h.token(h.owner);
      expect((await h.take(h.owner, t2)).body.item.id).toBe(sent.body.id);
    });

    it('recognises a message sent twice, refuses a different one under the same id, and caps the queue', async () => {
      const h = await team();
      const one = await h.send(h.rev, 'SAME', 'msg_client_0001');
      expect([one.status, one.body]).toMatchObject([201, { id: 'msg_client_0001', state: 'queued' }]);
      const again = await h.send(h.rev, 'SAME', 'msg_client_0001');
      expect([again.status, again.body.seq, again.body.duplicate]).toEqual([200, one.body.seq, true]);
      expect((await h.send(h.rev, 'OTHER', 'msg_client_0001')).status).toBe(409);
      expect((await h.send(h.owner, 'SAME', 'msg_client_0001')).status).toBe(409);
      for (let i = 1; i < 100; i += 1) expect((await h.send(h.rev, `M${i}`)).status).toBe(201);
      expect((await h.send(h.rev, 'ONE TOO MANY')).status).toBe(409);
      expect((await h.take(h.rev, await h.token(h.rev))).status).toBe(200);
      expect((await h.queue()).items).toHaveLength(100);
    });

    it('answers an empty queue with no item', async () => {
      const h = await team();
      expect((await h.take(h.owner, await h.token(h.owner))).body).toEqual({ item: null });
    });
  });

  describe('the settings and the conversation key', () => {
    it("are for writers only: the key is wrapped only for owners' and reviewers' computers", async () => {
      const h = await team();
      const keys = (by: typeof h.rev, ...ids: string[]) =>
        by.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys: ids.map((id) => h.chatKey(by, id)) });
      expect((await keys(h.owner, h.owner.id, h.viewer.id)).status).toBe(400);
      expect((await keys(h.owner, h.owner.id, h.outsider.id)).status).toBe(400);
      // A wrap has to be signed by the computer sending it.
      const forged = { ...h.chatKey(h.rev, h.rev.id) };
      expect((await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys: [forged] })).status).toBe(400);
      // A new key has to include the computer making it.
      expect((await keys(h.owner, h.rev.id)).status).toBe(400);
      expect((await keys(h.owner, h.owner.id)).status).toBe(200);
      // The same epoch adds a wrap: the reviewer's computer gets the key from the owner's.
      expect((await keys(h.owner, h.rev.id)).status).toBe(200);
      expect(await h.read(h.rev)).toMatchObject({
        keyEpoch: 1,
        key: { wrapped: `chat-key-for-${h.rev.id}`, wrappedBy: h.owner.id },
      });
      expect((await h.read(h.owner)).keyHolders).toEqual([h.owner.id, h.rev.id].sort());
    });

    it('are stored as sent, and a change from an old version or an old key is refused', async () => {
      const h = await team();
      await h.owner.call('PUT', `/chats/${CHAT}/keys`, {
        epoch: 1,
        keys: [h.chatKey(h.owner, h.owner.id), h.chatKey(h.owner, h.rev.id)],
      });
      const put = (who: typeof h.rev, config: string, version: number, epoch = 1) =>
        who.call('PUT', `/chats/${CHAT}/config`, { config, version, epoch });
      expect((await put(h.rev, 'CONFIG-1', 0)).body).toEqual({ version: 1 });
      const stale = await put(h.owner, 'CONFIG-STALE', 0);
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatch(/version 1/);
      expect((await put(h.owner, 'CONFIG-OLD-KEY', 1, 2)).status).toBe(409);
      expect((await put(h.owner, 'CONFIG-2', 1)).body).toEqual({ version: 2 });
      expect(await h.read(h.rev)).toMatchObject({
        config: 'CONFIG-2',
        configVersion: 2,
        keyEpoch: 1,
        rekeyNeeded: false,
      });
    });

    it('want a new key when a writer loses access, and the new key carries the settings', async () => {
      const h = await team();
      const other = await h.member('Pat', 'reviewer');
      const spare = await h.member('Sam', 'reviewer');
      await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
        memberIds: [h.owner.memberId, h.rev.memberId, h.viewer.memberId, other.memberId, spare.memberId],
        keys: [h.owner.wrapFor(PROJECT, other.id), h.owner.wrapFor(PROJECT, spare.id)],
      });
      const everyone = [h.owner.id, h.rev.id, other.id, spare.id];
      await h.owner.call('PUT', `/chats/${CHAT}/keys`, {
        epoch: 1,
        keys: everyone.map((id) => h.chatKey(h.owner, id)),
      });
      await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'CONFIG-1', version: 0, epoch: 1 });
      const holders = async () => (await h.read(h.owner)).keyHolders;

      // Made a viewer: their wraps go, and the conversation wants a new key.
      expect((await h.owner.call('PATCH', `/members/${h.rev.memberId}`, { role: 'viewer' })).status).toBe(200);
      expect(await holders()).toEqual([h.owner.id, other.id, spare.id].sort());
      expect((await h.read(h.owner)).rekeyNeeded).toBe(true);
      expect(await h.read(h.rev)).not.toHaveProperty('config');

      // A new key: only epoch + 1, with the settings re-encrypted, and the version they were read at.
      const rekey = (body: Record<string, unknown>) => h.owner.call('PUT', `/chats/${CHAT}/keys`, body);
      expect(
        (await rekey({ epoch: 3, keys: [h.chatKey(h.owner, h.owner.id, 'K2')], config: 'C2', configVersion: 1 }))
          .status,
      ).toBe(409);
      expect((await rekey({ epoch: 2, keys: [h.chatKey(h.owner, h.owner.id, 'K2')] })).status).toBe(400);
      expect(
        (await rekey({ epoch: 2, keys: [h.chatKey(h.owner, h.owner.id, 'K2')], config: 'C2', configVersion: 0 }))
          .status,
      ).toBe(409);
      expect(
        (
          await rekey({
            epoch: 2,
            keys: [h.chatKey(h.owner, h.owner.id, 'K2'), h.chatKey(h.owner, other.id, 'K2-P')],
            config: 'C2',
            configVersion: 1,
          })
        ).status,
      ).toBe(200);
      expect(await h.read(h.owner)).toMatchObject({
        config: 'C2',
        configVersion: 2,
        keyEpoch: 2,
        rekeyNeeded: false,
        key: { wrapped: 'K2' },
      });
      // The old key's wraps are gone, including those of writers who kept access: they get the new one from a holder.
      expect(await holders()).toEqual([h.owner.id, other.id].sort());
      expect(await h.read(spare)).toMatchObject({ key: null, keyEpoch: 2 });
      expect(
        (await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'OLD-KEY', version: 2, epoch: 1 })).status,
      ).toBe(409);

      // Each other way of losing access does the same. Make a fresh key before each, so each is seen on its own.
      const fresh = async (...ids: string[]) => {
        const now = await h.read(h.owner);
        const epoch = (now.keyEpoch as number) + 1;
        const res = await rekey({
          epoch,
          keys: ids.map((id) => h.chatKey(h.owner, id, `K${epoch}`)),
          config: `C${epoch}`,
          configVersion: now.configVersion,
        });
        expect(res.status).toBe(200);
        expect((await h.read(h.owner)).rekeyNeeded).toBe(false);
      };
      // Taken off the project.
      await fresh(h.owner.id, other.id, spare.id);
      await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
        memberIds: [h.owner.memberId, h.rev.memberId, h.viewer.memberId, spare.memberId],
      });
      expect(await h.read(h.owner)).toMatchObject({ rekeyNeeded: true, keyHolders: [h.owner.id, spare.id].sort() });
      // Their computer removed.
      await fresh(h.owner.id, spare.id);
      expect((await h.owner.call('DELETE', `/devices/${spare.id}`)).status).toBe(200);
      expect(await h.read(h.owner)).toMatchObject({ rekeyNeeded: true, keyHolders: [h.owner.id] });
      // Removed from the workspace.
      const third = await h.member('Tia', 'reviewer');
      await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
        memberIds: [h.owner.memberId, h.rev.memberId, h.viewer.memberId, third.memberId],
        keys: [h.owner.wrapFor(PROJECT, third.id)],
      });
      await fresh(h.owner.id, third.id);
      expect((await h.owner.call('DELETE', `/members/${third.memberId}`)).status).toBe(200);
      expect(await h.read(h.owner)).toMatchObject({ rekeyNeeded: true, keyHolders: [h.owner.id] });
    });

    it('can be changed only by its starter while the conversation is not shared', async () => {
      const h = await team({ share: false });
      expect(
        (await h.rev.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys: [h.chatKey(h.rev, h.rev.id)] })).status,
      ).toBe(403);
      expect(
        (await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys: [h.chatKey(h.owner, h.owner.id)] })).status,
      ).toBe(200);
      expect((await h.rev.call('PUT', `/chats/${CHAT}/config`, { config: 'C', version: 0, epoch: 1 })).status).toBe(
        403,
      );
      expect((await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'C', version: 0, epoch: 1 })).status).toBe(
        200,
      );
    });
  });

  describe('notices on the live stream', () => {
    it('tells every connected member when the lock or queue changes, with ids only', async () => {
      const h = await team();
      const ts = String(h.clock.now);
      const path = `/projects/${PROJECT}/live`;
      const res = await h.request(path, {
        headers: {
          Authorization: `Device ${h.rev.id}:${ts}:${h.rev.sign(`request\nGET\n${path}\n${ts}\n${sha256Hex('')}`)}`,
        },
      });
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let seen = '';
      const until = async (text: string) => {
        while (!seen.includes(text)) {
          const { value, done } = await reader.read();
          if (done) throw new Error(`stream ended before "${text}"`);
          seen += decoder.decode(value);
        }
      };
      await until('event: ready');
      await h.send(h.rev, 'SECRET-CIPHERTEXT');
      const t = await h.token(h.rev);
      await h.rev.call('DELETE', `/chats/${CHAT}/lock`, { token: t });
      await until('"change":"lock"');
      while (seen.split('event: chat').length - 1 < 3) {
        const { value } = await reader.read();
        seen += decoder.decode(value);
      }
      const notices = seen
        .split('\n')
        .filter((l) => l.startsWith('data: {"kind"'))
        .map((l) => JSON.parse(l.slice(6)) as Record<string, unknown>);
      expect(notices.map((n) => [n.chatId, n.change])).toEqual([
        [CHAT, 'queue'],
        [CHAT, 'lock'],
        [CHAT, 'lock'],
      ]);
      expect(Object.keys(notices[0]).sort()).toEqual(['at', 'change', 'chatId', 'kind']);
      expect(seen).not.toContain('SECRET-CIPHERTEXT');
      await reader.cancel();
    });
  });

  describe('deleting', () => {
    it("removes a conversation's lock and queue with its project", async () => {
      const h = await team();
      await h.send(h.owner, 'M');
      await h.token(h.owner);
      expect((await h.owner.call('DELETE', `/projects/${PROJECT}`)).status).toBe(200);
      for (const table of ['chat_locks', 'chat_queue']) {
        expect([table, (await h.db.query(`SELECT 1 FROM ${table}`, [])).rows.length]).toEqual([table, 0]);
      }
    });
  });
}
