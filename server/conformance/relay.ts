import { describe, expect, it } from 'vitest';
import { chainHash, GENESIS_HASH, sha256Hex } from '../protocol/index.ts';
import type { Host } from './host.ts';

// Joining, signing, members, projects and keys, the log, live messages.

export function relaySuite(host: Host): void {
  const PROJECT = 'proj_0123456789abcdef';

  describe('joining', () => {
    it('lets the first owner in with the bootstrap link, once', async () => {
      const h = await host.harness();
      expect(h.owner.joined.status).toBe(201);
      expect(h.owner.joined.body).toMatchObject({
        name: 'Olive Owner',
        role: 'owner',
        team: 'Test team',
        deviceId: h.owner.id,
      });
      // The link is spent.
      expect((await h.join(`x#${h.ownerToken}`)).joined.status).toBe(403);
      expect((await h.owner.call('GET', '/me')).body).toMatchObject({ role: 'owner', deviceId: h.owner.id });
    });

    it('gives each invite to one computer and refuses expired or made-up links', async () => {
      const h = await host.harness();
      const invite = await h.owner.call('POST', '/invites', { name: 'Rev', role: 'reviewer' });
      expect(invite.status).toBe(201);
      expect(invite.body.link).toMatch(host.inviteLink);
      const rev = await h.join(invite.body.link);
      expect(rev.joined.body).toMatchObject({ name: 'Rev', role: 'reviewer' });
      expect((await h.join(invite.body.link)).joined.status).toBe(403);
      expect((await h.join('x#' + 'A'.repeat(43))).joined.status).toBe(403);
      const late = await h.owner.call('POST', '/invites', { name: 'Late', role: 'viewer' });
      h.clock.now += 8 * 86_400_000;
      expect((await h.join(late.body.link)).joined.status).toBe(403);
    });

    it('adds a second computer for the same person, and only owners can do that for someone else', async () => {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      const mine = await rev.call('POST', '/invites', { memberId: rev.memberId });
      const laptop = await h.join(mine.body.link);
      expect(laptop.memberId).toBe(rev.memberId);
      expect((await rev.call('POST', '/invites', { memberId: h.owner.memberId })).status).toBe(403);
      expect((await rev.call('POST', '/invites', { name: 'Friend', role: 'owner' })).status).toBe(403);
      const members = (await h.owner.call('GET', '/members')).body as {
        id: string;
        status: string;
        devices: { id: string }[];
      }[];
      expect(
        members
          .find((m) => m.id === rev.memberId)!
          .devices.map((d) => d.id)
          .sort(),
      ).toEqual([rev.id, laptop.id].sort());
    });

    it('joins through single sign-on only for an invited email, and only when SSO is set up', async () => {
      const off = await host.harness();
      const pc = off.newComputer();
      expect((await pc.raw('POST', '/join/sso', { idToken: 'x'.repeat(30), ...pc.keys })).status).toBe(404);
      // It says which protocols it speaks, newest and oldest, so a desktop can tell whether they have one in common.
      expect((await pc.raw('GET', '/info')).body).toMatchObject({
        service: 'citeseal',
        protocol: 1,
        protocolMin: 1,
        sso: null,
        team: 'Test team',
      });

      const h = await host.harness({ sso: true });
      await h.owner.call('POST', '/invites', { name: 'Rev', role: 'reviewer', email: 'Rev@Example.test' });
      const stranger = h.newComputer();
      expect(
        (
          await stranger.raw('POST', '/join/sso', {
            idToken: await h.idToken('mallory@example.test'),
            ...stranger.keys,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await stranger.raw('POST', '/join/sso', {
            idToken: await h.idToken('rev@example.test', { audience: 'other' }),
            ...stranger.keys,
          })
        ).status,
      ).toBe(401);
      const rev = h.newComputer();
      const joined = await rev.raw('POST', '/join/sso', { idToken: await h.idToken('rev@example.test'), ...rev.keys });
      expect([joined.status, joined.body.role]).toEqual([201, 'reviewer']);
      // A second computer signs in the same way and lands on the same member.
      const second = h.newComputer();
      expect(
        (await second.raw('POST', '/join/sso', { idToken: await h.idToken('rev@example.test'), ...second.keys })).body
          .memberId,
      ).toBe(joined.body.memberId);
    });
  });

  describe('request signing', () => {
    it('refuses unsigned, stale, altered and borrowed requests', async () => {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      expect((await rev.raw('GET', '/me')).status).toBe(401);
      expect((await rev.call('GET', '/me', undefined, { at: h.clock.now - 6 * 60_000 })).status).toBe(401);
      // Signed by the reviewer's key but claiming to be the owner's computer.
      expect((await rev.call('GET', '/members', undefined, { signAs: h.owner.id })).status).toBe(401);
      // A signature for one body does not cover another.
      const ts = String(h.clock.now);
      const good = await rev.call('POST', '/invites', { memberId: rev.memberId });
      expect(good.status).toBe(201);
      const auth = `Device ${rev.id}:${ts}:${rev.sign('request\nPOST\n/invites\n' + ts + '\nwrong')}`;
      expect((await rev.raw('POST', '/invites', { memberId: rev.memberId }, { Authorization: auth })).status).toBe(401);
      // A removed member's computer stops working at once.
      await h.owner.call('DELETE', `/members/${rev.memberId}`);
      expect((await rev.call('GET', '/me')).status).toBe(401);
    });
  });

  describe('members', () => {
    it('lets only owners manage people, and always keeps one owner', async () => {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      expect((await rev.call('PATCH', `/members/${rev.memberId}`, { role: 'owner' })).status).toBe(403);
      expect((await h.owner.call('PATCH', `/members/${h.owner.memberId}`, { role: 'viewer' })).status).toBe(409);
      expect((await h.owner.call('DELETE', `/members/${h.owner.memberId}`)).status).toBe(409);
      expect((await h.owner.call('PATCH', `/members/${rev.memberId}`, { role: 'owner', name: 'Rev R' })).status).toBe(
        200,
      );
      expect((await h.owner.call('PATCH', `/members/${h.owner.memberId}`, { role: 'viewer' })).status).toBe(200);
      const log = (await rev.call('GET', '/server-log')).body as { action: string }[];
      expect(log.map((e) => e.action)).toEqual(
        expect.arrayContaining(['team.create', 'member.invite', 'device.join', 'member.update']),
      );
    });
  });

  describe('projects and keys', () => {
    async function team() {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      const view = await h.member('Vera', 'viewer');
      return { ...h, rev, view };
    }

    it('creates a project with the key wrapped for its creator and shows it to members only', async () => {
      const h = await team();
      expect(
        (await h.view.call('POST', '/projects', { id: PROJECT, keys: [h.view.wrapFor(PROJECT, h.view.id)] })).status,
      ).toBe(403);
      // The key has to be wrapped for the creating computer, signed by it.
      expect(
        (await h.rev.call('POST', '/projects', { id: PROJECT, keys: [h.rev.wrapFor(PROJECT, h.owner.id)] })).status,
      ).toBe(400);
      expect(
        (
          await h.rev.call('POST', '/projects', {
            id: PROJECT,
            keys: [{ ...h.rev.wrapFor(PROJECT, h.rev.id), sig: h.owner.wrapFor(PROJECT, h.rev.id).sig }],
          })
        ).status,
      ).toBe(400);
      expect(
        (await h.rev.call('POST', '/projects', { id: PROJECT, keys: [h.rev.wrapFor(PROJECT, h.rev.id)] })).status,
      ).toBe(201);
      expect(
        (await h.rev.call('POST', '/projects', { id: PROJECT, keys: [h.rev.wrapFor(PROJECT, h.rev.id)] })).status,
      ).toBe(409);
      const mine = (await h.rev.call('GET', '/projects')).body;
      expect(mine).toMatchObject([
        {
          id: PROJECT,
          memberIds: [h.rev.memberId],
          key: { wrapped: `wrapped-for-${h.rev.id}`, wrappedBy: h.rev.id },
          headSeq: 0,
        },
      ]);
      // Not even the owner sees a project they are not in.
      expect((await h.owner.call('GET', '/projects')).body).toEqual([]);
      expect((await h.owner.call('GET', `/projects/${PROJECT}/entries`)).status).toBe(404);
    });

    it('adds a member together with their key, and takes the key away when they are removed', async () => {
      const h = await team();
      await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
      const everyone = [h.owner.memberId, h.rev.memberId];
      expect((await h.rev.call('PUT', `/projects/${PROJECT}/members`, { memberIds: everyone })).status).toBe(403);
      expect(
        (await h.owner.call('PUT', `/projects/${PROJECT}/members`, { memberIds: [h.owner.memberId, 'mem_nobody'] }))
          .status,
      ).toBe(400);
      // A key for a computer whose owner is not in the project is refused.
      expect(
        (
          await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
            memberIds: everyone,
            keys: [h.owner.wrapFor(PROJECT, h.view.id)],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
            memberIds: everyone,
            keys: [h.owner.wrapFor(PROJECT, h.rev.id)],
          })
        ).status,
      ).toBe(200);
      const seen = (await h.rev.call('GET', '/projects')).body[0];
      expect(seen.key).toMatchObject({ wrappedBy: h.owner.id });
      expect(seen.devicesWithKey).toEqual([h.owner.id, h.rev.id].sort());

      // A teammate's new laptop gets the key from any member's computer.
      const laptop = await h.join((await h.rev.call('POST', '/invites', { memberId: h.rev.memberId })).body.link);
      expect((await laptop.call('GET', '/projects')).body[0].key).toBeNull();
      expect(
        (await h.rev.call('POST', `/projects/${PROJECT}/keys`, { keys: [h.rev.wrapFor(PROJECT, laptop.id)] })).status,
      ).toBe(200);
      expect((await laptop.call('GET', '/projects')).body[0].key).toMatchObject({ wrappedBy: h.rev.id });
      expect(
        (await h.view.call('POST', `/projects/${PROJECT}/keys`, { keys: [h.view.wrapFor(PROJECT, h.view.id)] })).status,
      ).toBe(404);

      expect(
        (await h.owner.call('PUT', `/projects/${PROJECT}/members`, { memberIds: [h.owner.memberId] })).status,
      ).toBe(200);
      expect((await h.rev.call('GET', '/projects')).body).toEqual([]);
      expect((await h.owner.call('GET', '/projects')).body[0].devicesWithKey).toEqual([h.owner.id]);
    });
    it("deletes a project for every member, at an owner's request only", async () => {
      const h = await team();
      await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
      await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
        memberIds: [h.owner.memberId, h.rev.memberId],
        keys: [h.owner.wrapFor(PROJECT, h.rev.id)],
      });
      expect((await h.rev.call('DELETE', `/projects/${PROJECT}`)).status).toBe(403);
      expect((await h.owner.call('DELETE', `/projects/${PROJECT}`)).status).toBe(200);
      expect((await h.rev.call('GET', '/projects')).body).toEqual([]);
      expect((await h.owner.call('DELETE', `/projects/${PROJECT}`)).status).toBe(404);
    });
  });

  describe('the encrypted log', () => {
    async function shared() {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      const outsider = await h.member('Out', 'reviewer');
      await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
      await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
        memberIds: [h.owner.memberId, rev.memberId],
        keys: [h.owner.wrapFor(PROJECT, rev.id)],
      });
      return { ...h, rev, outsider };
    }

    it('chains entries in arrival order, signed by the computer that wrote them', async () => {
      const h = await shared();
      const first = await h.owner.call('POST', `/projects/${PROJECT}/entries`, {
        entries: [
          h.owner.entry(PROJECT, 'e-owner-0001', 'CIPHER-A'),
          h.owner.entry(PROJECT, 'e-owner-0002', 'CIPHER-B'),
        ],
      });
      expect(first.status).toBe(201);
      await h.rev.call('POST', `/projects/${PROJECT}/entries`, {
        entries: [h.rev.entry(PROJECT, 'e-rev-0001', 'CIPHER-C')],
      });

      const { entries } = (await h.rev.call('GET', `/projects/${PROJECT}/entries?after=0`)).body as {
        entries: {
          seq: number;
          id: string;
          deviceId: string;
          memberId: string;
          ciphertext: string;
          sig: string;
          prevHash: string;
          hash: string;
        }[];
      };
      expect(entries.map((e) => [e.seq, e.id, e.deviceId])).toEqual([
        [1, 'e-owner-0001', h.owner.id],
        [2, 'e-owner-0002', h.owner.id],
        [3, 'e-rev-0001', h.rev.id],
      ]);
      let prev = GENESIS_HASH;
      for (const e of entries) {
        expect(e.prevHash).toBe(prev);
        expect(e.hash).toBe(chainHash(prev, { projectId: PROJECT, ...e }));
        prev = e.hash;
      }
      expect(
        (await h.rev.call('GET', `/projects/${PROJECT}/entries?after=2`)).body.entries.map(
          (e: { seq: number }) => e.seq,
        ),
      ).toEqual([3]);
      expect((await h.owner.call('GET', '/projects')).body[0].headSeq).toBe(3);
    });

    it('takes a retry without duplicating, and refuses forged or foreign entries', async () => {
      const h = await shared();
      const e = h.rev.entry(PROJECT, 'e-rev-0001', 'CIPHER');
      await h.rev.call('POST', `/projects/${PROJECT}/entries`, { entries: [e] });
      const again = await h.rev.call('POST', `/projects/${PROJECT}/entries`, { entries: [e] });
      expect(again.body.results).toMatchObject([{ seq: 1, duplicate: true }]);
      expect(
        (
          await h.rev.call('POST', `/projects/${PROJECT}/entries`, {
            entries: [h.rev.entry(PROJECT, 'e-rev-0001', 'DIFFERENT')],
          })
        ).status,
      ).toBe(409);
      // Signed by someone else's computer, or for another project.
      expect(
        (
          await h.rev.call('POST', `/projects/${PROJECT}/entries`, {
            entries: [h.owner.entry(PROJECT, 'e-rev-0002', 'X')],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await h.rev.call('POST', `/projects/${PROJECT}/entries`, {
            entries: [h.rev.entry('proj_other', 'e-rev-0003', 'X')],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await h.outsider.call('POST', `/projects/${PROJECT}/entries`, {
            entries: [h.outsider.entry(PROJECT, 'e-out-0001', 'X')],
          })
        ).status,
      ).toBe(404);
      expect((await h.outsider.call('GET', `/projects/${PROJECT}/entries`)).status).toBe(404);
      // Nothing in the database can be rewritten afterwards.
      await expect(h.db.query(`UPDATE entries SET ciphertext = 'x' WHERE seq = 1`, [])).rejects.toThrow(
        /cannot be changed/,
      );
    });

    it('tells a computer the address it is calling from, only from a proxy header it was told to trust', async () => {
      const seen = async (trust: boolean) => {
        const h = await host.harness({ trustForwardedFor: trust });
        await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
        return (
          await h.owner.call('GET', `/projects/${PROJECT}/entries`, undefined, {
            headers: { 'X-Forwarded-For': '203.0.113.7, 10.1.1.1' },
          })
        ).body.seenFrom;
      };
      expect(await seen(true)).toBe('203.0.113.7');
      expect(await seen(false)).toBeNull();
    });

    it('stores conversations as opaque blobs that only their author can replace', async () => {
      const h = await shared();
      const put = (who: typeof h.owner, body: string) =>
        who.call('PUT', '/chats/chat_0001', { projectId: PROJECT, head: 'HEAD', body });
      expect((await put(h.rev, 'BODY-1')).status).toBe(200);
      expect((await put(h.rev, 'BODY-2')).status).toBe(200);
      expect((await put(h.owner, 'HIJACK')).status).toBe(403);
      expect((await put(h.outsider, 'X')).status).toBe(404);
      expect((await h.owner.call('GET', `/projects/${PROJECT}/chats`)).body).toMatchObject([
        { id: 'chat_0001', memberId: h.rev.memberId, head: 'HEAD' },
      ]);
      expect((await h.owner.call('GET', '/chats/chat_0001')).body).toMatchObject({
        body: 'BODY-2',
        projectId: PROJECT,
      });
      expect((await h.outsider.call('GET', '/chats/chat_0001')).status).toBe(404);
    });

    it('holds nothing readable: every stored project value is what the computers sent', async () => {
      const h = await shared();
      await h.rev.call('POST', `/projects/${PROJECT}/entries`, {
        entries: [h.rev.entry(PROJECT, 'e-rev-0001', 'CIPHERTEXT-ONLY')],
      });
      const columns = (
        await h.db.query<{ table_name: string; column_name: string }>(
          `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('projects','entries','chats','project_keys','chat_keys','chat_locks','chat_queue')`,
          [],
        )
      ).rows;
      // No column exists that could hold a project name, a finding, a file name or a message.
      expect(columns.map((c) => `${c.table_name}.${c.column_name}`).sort()).toEqual([
        'chat_keys.chat_id',
        'chat_keys.created_at',
        'chat_keys.device_id',
        'chat_keys.epoch',
        'chat_keys.sig',
        'chat_keys.team_id',
        'chat_keys.wrapped',
        'chat_keys.wrapped_by',
        'chat_locks.acquired_at',
        'chat_locks.chat_id',
        'chat_locks.device_id',
        'chat_locks.expires_at',
        'chat_locks.member_id',
        'chat_locks.team_id',
        'chat_locks.token_sha256',
        'chat_queue.body',
        'chat_queue.chat_id',
        'chat_queue.created_at',
        'chat_queue.device_id',
        'chat_queue.done_at',
        'chat_queue.id',
        'chat_queue.member_id',
        'chat_queue.queued_at',
        'chat_queue.seq',
        'chat_queue.state',
        'chat_queue.taken_at',
        'chat_queue.taken_by',
        'chat_queue.team_id',
        'chats.body',
        'chats.config',
        'chats.config_version',
        'chats.head',
        'chats.id',
        'chats.key_epoch',
        'chats.member_id',
        'chats.project_id',
        'chats.rekey_needed_at',
        'chats.shared',
        'chats.team_id',
        'chats.updated_at',
        'chats.version',
        'entries.ciphertext',
        'entries.device_id',
        'entries.hash',
        'entries.id',
        'entries.member_id',
        'entries.prev_hash',
        'entries.project_id',
        'entries.received_at',
        'entries.seq',
        'entries.sig',
        'entries.team_id',
        'project_keys.created_at',
        'project_keys.device_id',
        'project_keys.project_id',
        'project_keys.sig',
        'project_keys.team_id',
        'project_keys.wrapped',
        'project_keys.wrapped_by',
        'projects.created_at',
        'projects.created_by',
        'projects.id',
        'projects.team_id',
      ]);
    });
  });

  describe('live messages', () => {
    it('passes a message to the other connected members of the project, stores nothing, and keeps outsiders out', async () => {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      const outsider = await h.member('Out', 'reviewer');
      await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
      await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
        memberIds: [h.owner.memberId, rev.memberId],
        keys: [h.owner.wrapFor(PROJECT, rev.id)],
      });

      expect((await outsider.call('GET', `/projects/${PROJECT}/live`)).status).toBe(404);
      expect((await outsider.call('POST', `/projects/${PROJECT}/live`, { ciphertext: 'X' })).status).toBe(404);
      // Nobody listening: accepted and dropped.
      expect((await h.owner.call('POST', `/projects/${PROJECT}/live`, { ciphertext: 'LOST' })).body).toEqual({
        delivered: 0,
      });

      const ts = String(h.clock.now);
      const path = `/projects/${PROJECT}/live`;
      const res = await h.request(path, {
        headers: {
          Authorization: `Device ${rev.id}:${ts}:${rev.sign(`request\nGET\n${path}\n${ts}\n${sha256Hex('')}`)}`,
        },
      });
      expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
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
      expect((await h.owner.call('POST', path, { ciphertext: 'CIPHER-1' })).body).toEqual({ delivered: 1 });
      await rev.call('POST', path, { ciphertext: 'OWN-ECHO' });
      await h.owner.call('POST', path, { ciphertext: 'CIPHER-2' });
      await until('CIPHER-2');
      const messages = seen
        .split('\n')
        .filter((l) => l.startsWith('data: {"deviceId"'))
        .map((l) => JSON.parse(l.slice(6)) as { deviceId: string; memberId: string; ciphertext: string });
      expect(messages.map((m) => [m.ciphertext, m.deviceId, m.memberId])).toEqual([
        ['CIPHER-1', h.owner.id, h.owner.memberId],
        ['CIPHER-2', h.owner.id, h.owner.memberId],
      ]);
      await reader.cancel();
      expect((await h.db.query('SELECT 1 FROM entries', [])).rows).toEqual([]);
    });
  });

  describe('request size', () => {
    it('holds a request that does not say how long it is to the same limit, counted as it is read', async () => {
      const h = await host.harness();
      // Sent in pieces, so there is no Content-Length to go by. Joining is open to anyone, so its limit is small.
      const pieces = (bytes: number) =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            const piece = new TextEncoder().encode('x'.repeat(10_000));
            for (let sent = 0; sent < bytes; sent += piece.length) controller.enqueue(piece);
            controller.close();
          },
        });
      const res = await h.request('/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: pieces(200_000),
        duplex: 'half',
      } as RequestInit);
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: 'Request too large.' });
      // An ordinary one is still read.
      expect(
        (
          await h
            .newComputer()
            .raw('POST', '/join', { invite: 'made-up-token-made-up-token-made-up-token-1', signPub: 'x', dhPub: 'y' })
        ).status,
      ).not.toBe(413);
    });
  });

  describe('change notices', () => {
    it('tells a computer what changed in its own projects and in the team, with ids only, and nothing about other projects', async () => {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      const outsider = await h.member('Out', 'reviewer');
      await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
      await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
        memberIds: [h.owner.memberId, rev.memberId],
        keys: [h.owner.wrapFor(PROJECT, rev.id)],
      });
      expect((await h.owner.raw('GET', '/info')).body.events).toBe(2);
      expect((await h.request('/events', {})).status).toBe(401);

      const listen = async (pc: typeof rev) => {
        const res = await h.request('/events', { headers: { Authorization: pc.authorization('GET', '/events') } });
        expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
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
        /** The notices so far, as [event, data]. */
        const events = () =>
          seen
            .split('\n\n')
            .map((b) => [/^event: (.*)$/m.exec(b)?.[1], /^data: (.*)$/m.exec(b)?.[1]])
            .filter(([e]) => e && e !== 'ready' && e !== 'ping');
        return { until, events, stop: () => reader.cancel() };
      };
      const at = new Date(h.clock.now).toISOString();
      const theirs = await listen(rev);
      const others = await listen(outsider);
      const own = await listen(h.owner);

      await h.owner.call('POST', `/projects/${PROJECT}/entries`, {
        entries: [
          h.owner.entry(PROJECT, 'e-owner-0001', 'CIPHER-A'),
          h.owner.entry(PROJECT, 'e-owner-0002', 'CIPHER-B'),
        ],
      });
      await h.owner.call('PUT', '/chats/chat_0001', { projectId: PROJECT, head: 'HEAD', body: 'BODY' });
      // The same stream carries the project's live messages and session notices, so a computer needs no stream per project.
      await h.owner.call('POST', `/projects/${PROJECT}/live`, { ciphertext: 'CIPHER-LIVE' });
      await h.owner.call('PATCH', '/chats/chat_0001', { shared: true });
      // A retry that adds nothing is not news.
      await h.owner.call('POST', `/projects/${PROJECT}/entries`, {
        entries: [h.owner.entry(PROJECT, 'e-owner-0001', 'CIPHER-A')],
      });
      await h.owner.call('POST', '/invites', { name: 'New', role: 'viewer' });
      await theirs.until('team.changed');
      await others.until('team.changed');
      await own.until('event: chat');

      expect(theirs.events()).toEqual([
        ['project.head', JSON.stringify({ projectId: PROJECT, headSeq: 2 })],
        ['chat.updated', JSON.stringify({ projectId: PROJECT, chatId: 'chat_0001' })],
        [
          'live',
          JSON.stringify({
            projectId: PROJECT,
            deviceId: h.owner.id,
            memberId: h.owner.memberId,
            ciphertext: 'CIPHER-LIVE',
            at,
          }),
        ],
        ['chat', JSON.stringify({ kind: 'chat', chatId: 'chat_0001', change: 'settings', at, projectId: PROJECT })],
        ['team.changed', '{}'],
      ]);
      // Someone outside the project hears that the team changed and nothing of the project. Nobody is told what they did themselves.
      expect(others.events()).toEqual([['team.changed', '{}']]);
      // except a session's notice, which the computer that caused it wants too.
      expect(own.events()).toEqual([
        ['chat', JSON.stringify({ kind: 'chat', chatId: 'chat_0001', change: 'settings', at, projectId: PROJECT })],
      ]);
      await Promise.all([theirs.stop(), others.stop(), own.stop()]);
    });
  });

  describe('one request for a refresh', () => {
    it("answers /sync with the members and the caller's projects, and with nothing while they are unchanged", async () => {
      const h = await host.harness();
      const rev = await h.member('Rev', 'reviewer');
      await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
      const sync = async (pc: typeof h.owner, etag?: string) => {
        const res = await h.request('/sync', {
          headers: { Authorization: pc.authorization('GET', '/sync'), ...(etag ? { 'If-None-Match': etag } : {}) },
        });
        return { status: res.status, etag: res.headers.get('etag'), text: await res.text() };
      };
      const first = await sync(h.owner);
      expect(first.status).toBe(200);
      expect(JSON.parse(first.text)).toEqual({
        members: (await h.owner.call('GET', '/members')).body,
        projects: (await h.owner.call('GET', '/projects')).body,
      });
      expect(first.etag).toBe(`"${sha256Hex(first.text)}"`);
      // Unchanged: not modified, no body, whether or not something on the way marked the fingerprint weak.
      expect(await sync(h.owner, first.etag!)).toEqual({ status: 304, etag: first.etag, text: '' });
      expect((await sync(h.owner, `W/${first.etag}`)).status).toBe(304);
      expect((await sync(h.owner, '"something-else"')).status).toBe(200);
      // Someone who is not in the project sees the members and no projects.
      expect(JSON.parse((await sync(rev)).text).projects).toEqual([]);
      // A new log entry, and a change of members, each count as a change.
      await h.owner.call('POST', `/projects/${PROJECT}/entries`, {
        entries: [h.owner.entry(PROJECT, 'e-sync-0001', 'C1')],
      });
      const second = await sync(h.owner, first.etag!);
      expect([second.status, JSON.parse(second.text).projects[0].headSeq]).toEqual([200, 1]);
      await h.owner.call('POST', '/invites', { name: 'New', role: 'viewer' });
      expect((await sync(h.owner, second.etag!)).status).toBe(200);
      // It is signed like everything else.
      expect((await h.request('/sync', {})).status).toBe(401);
    });
  });
}
