import { describe, expect, it } from 'vitest';
import { chatKeyScope, wrapSigningInput } from '../protocol/index.ts';
import type { Host } from './host.ts';

export function sharedSessionsSuite(host: Host): void {
  const PROJECT = 'proj_00112233445566778899';
  const CHAT = 'chat_shared_0001';

  /** A project with an owner, a reviewer and a viewer, and a session the owner started. */
  async function setup() {
    const h = await host.harness();
    const rev = await h.member('Rev', 'reviewer');
    const view = await h.member('Vic', 'viewer');
    await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
    await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
      memberIds: [h.owner.memberId, rev.memberId, view.memberId],
      keys: [h.owner.wrapFor(PROJECT, rev.id), h.owner.wrapFor(PROJECT, view.id)],
    });
    const saved = await h.owner.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'HEAD', body: 'BODY-1' });
    expect(saved.body).toMatchObject({ version: 1 });
    /** The session key, wrapped by `by` for `deviceId`. */
    const chatKey = (by: typeof h.owner, deviceId: string, wrapped = `chat-key-for-${deviceId}`) => ({
      deviceId,
      wrapped,
      sig: by.sign(wrapSigningInput(chatKeyScope(CHAT), deviceId, wrapped)),
    });
    return { ...h, rev, view, chatKey };
  }

  const advance = (h: { clock: { now: number } }, ms: number) => {
    h.clock.now += ms;
  };

  describe('shared sessions', () => {
    it('lets only the starter write until it is shared, then every owner and reviewer but no viewer', async () => {
      const h = await setup();
      expect((await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'Q' })).status).toBe(403);
      expect((await h.rev.call('PATCH', `/chats/${CHAT}`, { shared: true })).status).toBe(403);
      expect((await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true })).status).toBe(200);
      expect((await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'Q-REV' })).status).toBe(201);
      expect((await h.view.call('POST', `/chats/${CHAT}/messages`, { body: 'Q-VIEW' })).status).toBe(403);
      expect((await h.view.call('POST', `/chats/${CHAT}/lock`, {})).status).toBe(403);
      const asViewer = (await h.view.call('GET', `/chats/${CHAT}`)).body;
      expect(asViewer).toMatchObject({ shared: true, canWrite: false });
      expect(asViewer).not.toHaveProperty('config');
      expect(asViewer).not.toHaveProperty('key');
    });

    it('gives the lock to one computer at a time, and says who holds it when the wait runs out', async () => {
      const h = await setup();
      await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true });
      const mine = await h.owner.call('POST', `/chats/${CHAT}/lock`, { waitMs: 0 });
      expect(mine.status).toBe(201);
      expect(mine.body).toMatchObject({ leaseMs: 60_000 });
      // Asking again while holding it is refused too: the token already given is the one to use.
      expect((await h.owner.call('POST', `/chats/${CHAT}/lock`, {})).status).toBe(409);
      const started = h.clock.now;
      const theirs = await h.rev.call('POST', `/chats/${CHAT}/lock`, { waitMs: 600 });
      expect(theirs.status).toBe(409);
      expect(h.clock.now - started).toBeGreaterThanOrEqual(600);
      expect(theirs.body).toMatchObject({
        waitedMs: 600,
        holder: { memberId: h.owner.memberId, deviceId: h.owner.id },
      });
      expect((await h.rev.call('GET', `/chats/${CHAT}/lock`)).body.lock).toMatchObject({
        memberId: h.owner.memberId,
        acquiredAt: expect.any(String),
      });

      // Released, the next asker gets it while still waiting.
      const wait = h.holdNextWait();
      const waiting = h.rev.call('POST', `/chats/${CHAT}/lock`, { waitMs: 5000 });
      await wait.reached;
      expect((await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: mine.body.token })).status).toBe(200);
      wait.release();
      const got = await waiting;
      expect(got.status).toBe(201);
      expect(got.body.token).not.toBe(mine.body.token);
      expect((await h.owner.call('GET', `/chats/${CHAT}/lock`)).body.lock).toMatchObject({ memberId: h.rev.memberId });
    });

    it('saves a shared session only from the lock holder, and only from the latest copy', async () => {
      const h = await setup();
      await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true });
      expect(
        (await h.rev.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body: 'NO-LOCK' })).status,
      ).toBe(409);
      const lock = (await h.rev.call('POST', `/chats/${CHAT}/lock`, {})).body;
      const save = (version: number, body: string) =>
        h.rev.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body, version, lockToken: lock.token });
      expect((await save(1, 'BODY-2')).body).toMatchObject({ version: 2 });
      expect((await save(1, 'STALE')).status).toBe(409);
      expect((await save(2, 'BODY-3')).body).toMatchObject({ version: 3 });
      // The starter, without the lock, cannot save over it either.
      expect(
        (await h.owner.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body: 'X', version: 3 })).status,
      ).toBe(409);
      expect((await h.owner.call('GET', `/chats/${CHAT}`)).body).toMatchObject({ body: 'BODY-3', version: 3 });
    });

    it('runs out an unrenewed lease in the next request, and puts what was taken back in the queue', async () => {
      const h = await setup();
      await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true });
      const q = await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'Q1' });
      const lock = (await h.rev.call('POST', `/chats/${CHAT}/lock`, {})).body;
      const taken = await h.rev.call('POST', `/chats/${CHAT}/queue/take`, { token: lock.token });
      expect(taken.body.item).toMatchObject({ id: q.body.id, body: 'Q1' });
      advance(h, 30_000);
      expect((await h.rev.call('POST', `/chats/${CHAT}/lock/renew`, { token: lock.token })).status).toBe(200);
      advance(h, 61_000);
      // The app went away mid-answer: its lease ran out, the message waits again, and its token is dead.
      const queue = (await h.owner.call('GET', `/chats/${CHAT}/queue`)).body;
      expect(queue.lock).toBeNull();
      // It waits again from the moment the lease ended, not from when the server noticed.
      expect(queue.items).toMatchObject([
        { id: q.body.id, state: 'queued', queuedAt: new Date(h.clock.now - 1_000).toISOString() },
      ]);
      expect((await h.rev.call('POST', `/chats/${CHAT}/queue/${q.body.id}/done`, { token: lock.token })).status).toBe(
        409,
      );
      expect(
        (
          await h.rev.call('PUT', `/chats/${CHAT}`, {
            projectId: PROJECT,
            head: 'H',
            body: 'LATE',
            lockToken: lock.token,
          })
        ).status,
      ).toBe(409);
    });

    it('lets a message be run by its sender, or by anyone once it has waited 30 seconds', async () => {
      const h = await setup();
      await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true });
      const q = await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'FROM-REV' });
      let lock = (await h.owner.call('POST', `/chats/${CHAT}/lock`, {})).body;
      advance(h, 20_000);
      const early = await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: lock.token });
      expect(early.status).toBe(409);
      expect(early.body.head).toMatchObject({ id: q.body.id, memberId: h.rev.memberId, retryAfterMs: 10_000 });
      advance(h, 10_000);
      const taken = await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: lock.token });
      expect(taken.body.item).toMatchObject({ id: q.body.id, memberId: h.rev.memberId, deviceId: h.rev.id });
      // Asking again under the same lock returns the same message, so a lost answer can be retried.
      expect((await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: lock.token })).body.item).toMatchObject({
        id: q.body.id,
      });

      // Given back unfinished, it waits again from that moment: back to its sender for 30 seconds.
      await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: lock.token });
      lock = (await h.owner.call('POST', `/chats/${CHAT}/lock`, {})).body;
      expect((await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: lock.token })).body.head).toMatchObject({
        retryAfterMs: 30_000,
      });
      await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: lock.token });
      const rev = (await h.rev.call('POST', `/chats/${CHAT}/lock`, {})).body;
      expect((await h.rev.call('POST', `/chats/${CHAT}/queue/take`, { token: rev.token })).body.item).toMatchObject({
        id: q.body.id,
      });
      expect((await h.rev.call('POST', `/chats/${CHAT}/queue/${q.body.id}/done`, { token: rev.token })).status).toBe(
        200,
      );
      expect((await h.rev.call('POST', `/chats/${CHAT}/queue/${q.body.id}/done`, { token: rev.token })).status).toBe(
        200,
      );
      expect(
        (await h.rev.call('POST', `/chats/${CHAT}/queue/msg_nosuchmessage/done`, { token: rev.token })).status,
      ).toBe(404);
      expect((await h.rev.call('GET', `/chats/${CHAT}/queue`)).body.items).toEqual([]);
      // The finished message's text is not kept on the server; the saved conversation holds the answer.
      expect(
        (await h.db.query<{ body: string }>('SELECT body FROM chat_queue WHERE id = $1', [q.body.id])).rows[0].body,
      ).toBe('');
    });

    it('keeps a message sent twice under the same id once', async () => {
      const h = await setup();
      const first = await h.owner.call('POST', `/chats/${CHAT}/messages`, { id: 'msg_client_0001', body: 'Q' });
      expect(first.status).toBe(201);
      const again = await h.owner.call('POST', `/chats/${CHAT}/messages`, { id: 'msg_client_0001', body: 'Q' });
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ id: 'msg_client_0001', seq: first.body.seq, duplicate: true });
      expect(
        (await h.owner.call('POST', `/chats/${CHAT}/messages`, { id: 'msg_client_0001', body: 'DIFFERENT' })).status,
      ).toBe(409);
      expect((await h.owner.call('POST', `/chats/${CHAT}/messages`, { id: 'bad id', body: 'Q' })).status).toBe(400);
      expect((await h.owner.call('GET', `/chats/${CHAT}/queue`)).body.items).toHaveLength(1);
    });

    it('keeps settings readable only by writers, refuses stale changes, and wants a new key when a writer loses access', async () => {
      const h = await setup();
      await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true });
      // The key can only be wrapped for owners' and reviewers' computers.
      expect(
        (
          await h.owner.call('PUT', `/chats/${CHAT}/keys`, {
            epoch: 1,
            keys: [h.chatKey(h.owner, h.owner.id), h.chatKey(h.owner, h.view.id)],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await h.owner.call('PUT', `/chats/${CHAT}/keys`, {
            epoch: 1,
            keys: [h.chatKey(h.owner, h.owner.id), h.chatKey(h.owner, h.rev.id)],
          })
        ).status,
      ).toBe(200);
      expect(
        (await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'CONFIG-1', epoch: 1, version: 0 })).body,
      ).toMatchObject({ version: 1 });
      expect((await h.rev.call('PUT', `/chats/${CHAT}/config`, { config: 'STALE', epoch: 1, version: 0 })).status).toBe(
        409,
      );
      const asRev = (await h.rev.call('GET', `/chats/${CHAT}`)).body;
      expect(asRev).toMatchObject({
        config: 'CONFIG-1',
        configVersion: 1,
        keyEpoch: 1,
        rekeyNeeded: false,
        key: { wrapped: `chat-key-for-${h.rev.id}`, wrappedBy: h.owner.id },
      });

      // Made a viewer: their wrapped key is gone, and the session asks for a new one.
      await h.owner.call('PATCH', `/members/${h.rev.memberId}`, { role: 'viewer' });
      expect((await h.owner.call('GET', `/chats/${CHAT}`)).body).toMatchObject({
        rekeyNeeded: true,
        keyHolders: [h.owner.id],
      });
      // A new key must come with the settings encrypted with it.
      expect(
        (await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 2, keys: [h.chatKey(h.owner, h.owner.id, 'K2')] }))
          .status,
      ).toBe(400);
      expect(
        (
          await h.owner.call('PUT', `/chats/${CHAT}/keys`, {
            epoch: 2,
            keys: [h.chatKey(h.owner, h.owner.id, 'K2')],
            config: 'CONFIG-2',
            configVersion: 1,
          })
        ).status,
      ).toBe(200);
      expect((await h.owner.call('GET', `/chats/${CHAT}`)).body).toMatchObject({
        config: 'CONFIG-2',
        keyEpoch: 2,
        rekeyNeeded: false,
        key: { wrapped: 'K2' },
      });
      expect(
        (await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'OLD-KEY', epoch: 1, version: 2 })).status,
      ).toBe(409);
      // A new key is exactly the next epoch, and settings under the current key go through /config.
      expect(
        (
          await h.owner.call('PUT', `/chats/${CHAT}/keys`, {
            epoch: 4,
            keys: [h.chatKey(h.owner, h.owner.id, 'K4')],
            config: 'C',
            configVersion: 2,
          })
        ).body.error,
      ).toMatch(/epoch 3/);
      expect(
        (
          await h.owner.call('PUT', `/chats/${CHAT}/keys`, {
            epoch: 2,
            keys: [h.chatKey(h.owner, h.owner.id, 'K2')],
            config: 'C',
          })
        ).status,
      ).toBe(400);
    });

    it('caps how much one session can queue', async () => {
      const h = await setup();
      expect((await h.owner.call('POST', `/chats/${CHAT}/messages`, { body: 'x'.repeat(400_001) })).status).toBe(400);
      for (let i = 0; i < 100; i++) await h.owner.call('POST', `/chats/${CHAT}/messages`, { body: `Q${i}` });
      expect((await h.owner.call('POST', `/chats/${CHAT}/messages`, { body: 'ONE-TOO-MANY' })).status).toBe(409);
    });

    it('says in a code, not only in words, that a session key has been replaced', async () => {
      const h = await setup();
      await h.owner.call('PATCH', `/chats/${CHAT}`, { shared: true });
      const keys = [h.chatKey(h.owner, h.owner.id)];
      expect((await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys, config: 'C1' })).status).toBe(200);
      // Settings sent with the key that is already current, a key that skips ahead, and settings under a key that is not the current one.
      const again = await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys, config: 'C2' });
      expect([again.status, again.body.code]).toEqual([400, 'stale_key']);
      const ahead = await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 3, keys, config: 'C3' });
      expect([ahead.status, ahead.body.code]).toEqual([409, 'stale_key']);
      const old = await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'C4', version: 1, epoch: 2 });
      expect([old.status, old.body.code]).toEqual([409, 'stale_key']);
      // Other refusals carry no code.
      expect((await h.view.call('POST', `/chats/${CHAT}/lock`, {})).body.code).toBeUndefined();
    });
  });
}
