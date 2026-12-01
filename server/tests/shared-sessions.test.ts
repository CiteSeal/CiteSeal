import { describe, expect, it } from 'vitest';
import { wrapSigningInput } from '../src/relay.ts';
import { harness } from './helpers.ts';

const PROJECT = 'proj_00112233445566778899';
const CHAT = 'chat_shared_0001';

/** A project with an owner, a reviewer and a viewer, and a session the owner started. */
async function setup() {
  const h = await harness();
  const rev = await h.member('Rev', 'reviewer');
  const view = await h.member('Vic', 'viewer');
  await h.owner.call('POST', '/projects', { id: PROJECT, keys: [h.owner.wrapFor(PROJECT, h.owner.id)] });
  await h.owner.call('PUT', `/projects/${PROJECT}/members`, {
    memberIds: [h.owner.memberId, rev.memberId, view.memberId], keys: [h.owner.wrapFor(PROJECT, rev.id), h.owner.wrapFor(PROJECT, view.id)],
  });
  const saved = await h.owner.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'HEAD', body: 'BODY-1' });
  expect(saved.body).toMatchObject({ version: 1 });
  /** The session key, wrapped by `by` for `deviceId`. */
  const chatKey = (by: typeof h.owner, deviceId: string, wrapped = `chat-key-for-${deviceId}`) =>
    ({ deviceId, wrapped, sig: by.sign(wrapSigningInput(`chat:${CHAT}`, deviceId, wrapped)) });
  return { ...h, rev, view, chatKey };
}

const advance = (h: { clock: { now: number } }, ms: number) => { h.clock.now += ms; };

describe('shared sessions', () => {
  it('lets only the starter write until it is shared, then every owner and reviewer but no viewer', async () => {
    const h = await setup();
    expect((await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'Q' })).status).toBe(403);
    expect((await h.rev.call('POST', `/chats/${CHAT}/share`, { shared: true })).status).toBe(403);
    expect((await h.owner.call('POST', `/chats/${CHAT}/share`, { shared: true })).status).toBe(200);
    expect((await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'Q-REV' })).status).toBe(200);
    expect((await h.view.call('POST', `/chats/${CHAT}/messages`, { body: 'Q-VIEW' })).status).toBe(403);
    expect((await h.view.call('POST', `/chats/${CHAT}/lock`, {})).status).toBe(403);
    const asViewer = (await h.view.call('GET', `/chats/${CHAT}`)).body;
    expect(asViewer).toMatchObject({ shared: true, canWrite: false });
    expect(asViewer).not.toHaveProperty('config');
    expect(asViewer).not.toHaveProperty('key');
  });

  it('gives the lock to one computer at a time, and says who holds it when the wait runs out', async () => {
    const h = await setup();
    await h.owner.call('POST', `/chats/${CHAT}/share`, { shared: true });
    const mine = await h.owner.call('POST', `/chats/${CHAT}/lock`, { waitMs: 0 });
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ leaseMs: 60_000, maxWaitMs: 30_000 });
    const started = Date.now();
    const theirs = await h.rev.call('POST', `/chats/${CHAT}/lock`, { waitMs: 400 });
    expect(theirs.status).toBe(409);
    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    expect(theirs.body.lock).toMatchObject({ memberId: h.owner.memberId, deviceId: h.owner.id });
    expect((await h.rev.call('GET', `/chats/${CHAT}/lock`)).body.lock).toMatchObject({ memberId: h.owner.memberId });
    // A wait longer than 30 seconds is cut to 30 seconds; asking for none answers at once.
    expect((await h.rev.call('POST', `/chats/${CHAT}/lock`, { waitMs: 0 })).body.waitedMs).toBeLessThan(250);

    // Released, the next asker gets it while still waiting.
    const waiting = h.rev.call('POST', `/chats/${CHAT}/lock`, { waitMs: 5000 });
    await new Promise((r) => setTimeout(r, 300));
    expect((await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: mine.body.token })).status).toBe(200);
    const got = await waiting;
    expect(got.status).toBe(200);
    expect(got.body.token).not.toBe(mine.body.token);
    expect((await h.owner.call('GET', `/chats/${CHAT}/lock`)).status).toBe(200);
  });

  it('saves a shared session only from the lock holder, and only from the latest copy', async () => {
    const h = await setup();
    await h.owner.call('POST', `/chats/${CHAT}/share`, { shared: true });
    expect((await h.rev.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body: 'NO-LOCK' })).status).toBe(409);
    const lock = (await h.rev.call('POST', `/chats/${CHAT}/lock`, {})).body;
    const save = (version: number, body: string) => h.rev.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body, version, lockToken: lock.token });
    expect((await save(1, 'BODY-2')).body).toMatchObject({ version: 2 });
    expect((await save(1, 'STALE')).status).toBe(409);
    expect((await save(2, 'BODY-3')).body).toMatchObject({ version: 3 });
    // The starter, without the lock, cannot save over it either.
    expect((await h.owner.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body: 'X', version: 3 })).status).toBe(409);
    expect((await h.owner.call('GET', `/chats/${CHAT}`)).body).toMatchObject({ body: 'BODY-3', version: 3 });
  });

  it('runs out an unrenewed lease in the next request, and puts what was taken back in the queue', async () => {
    const h = await setup();
    await h.owner.call('POST', `/chats/${CHAT}/share`, { shared: true });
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
    expect(queue.items).toMatchObject([{ id: q.body.id, state: 'queued' }]);
    expect((await h.rev.call('POST', `/chats/${CHAT}/queue/${q.body.id}/done`, { token: lock.token })).status).toBe(409);
    expect((await h.rev.call('PUT', `/chats/${CHAT}`, { projectId: PROJECT, head: 'H', body: 'LATE', lockToken: lock.token })).status).toBe(409);
  });

  it('lets a message be run by its sender, or by anyone once it has waited 30 seconds with the lock free', async () => {
    const h = await setup();
    await h.owner.call('POST', `/chats/${CHAT}/share`, { shared: true });
    const q = await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'FROM-REV' });
    const owner = (await h.owner.call('POST', `/chats/${CHAT}/lock`, {})).body;
    expect((await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: owner.token })).status).toBe(409);
    await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: owner.token });

    // Counted from the lock's release, not from when the message arrived.
    advance(h, 20_000);
    let again = (await h.owner.call('POST', `/chats/${CHAT}/lock`, {})).body;
    expect((await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: again.token })).status).toBe(409);
    await h.owner.call('DELETE', `/chats/${CHAT}/lock`, { token: again.token });
    advance(h, 31_000);
    again = (await h.owner.call('POST', `/chats/${CHAT}/lock`, {})).body;
    const taken = await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: again.token });
    expect(taken.body.item).toMatchObject({ id: q.body.id, memberId: h.rev.memberId });
    // One at a time: the next is not handed out until this one is done.
    await h.rev.call('POST', `/chats/${CHAT}/messages`, { body: 'NEXT' });
    expect((await h.owner.call('POST', `/chats/${CHAT}/queue/take`, { token: again.token })).status).toBe(409);
    expect((await h.owner.call('POST', `/chats/${CHAT}/queue/${q.body.id}/done`, { token: again.token })).status).toBe(200);
    expect((await h.owner.call('GET', `/chats/${CHAT}/queue`)).body.items.map((i: { body: string }) => i.body)).toEqual(['NEXT']);
  });

  it('keeps settings readable only by writers, refuses stale changes, and wants a new key when a writer loses access', async () => {
    const h = await setup();
    await h.owner.call('POST', `/chats/${CHAT}/share`, { shared: true });
    // The key can only be wrapped for owners' and reviewers' computers.
    expect((await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys: [h.chatKey(h.owner, h.owner.id), h.chatKey(h.owner, h.view.id)] })).status).toBe(400);
    expect((await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 1, keys: [h.chatKey(h.owner, h.owner.id), h.chatKey(h.owner, h.rev.id)] })).status).toBe(200);
    expect((await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'CONFIG-1', epoch: 1, configVersion: 0 })).body).toMatchObject({ configVersion: 1 });
    expect((await h.rev.call('PUT', `/chats/${CHAT}/config`, { config: 'STALE', epoch: 1, configVersion: 0 })).status).toBe(409);
    const asRev = (await h.rev.call('GET', `/chats/${CHAT}`)).body;
    expect(asRev).toMatchObject({ config: 'CONFIG-1', configVersion: 1, keyEpoch: 1, rekeyNeeded: false, key: { wrapped: `chat-key-for-${h.rev.id}`, wrappedBy: h.owner.id } });

    // Made a viewer: their wrapped key is gone, and the session asks for a new one.
    await h.owner.call('PATCH', `/members/${h.rev.memberId}`, { role: 'viewer' });
    expect((await h.owner.call('GET', `/chats/${CHAT}`)).body).toMatchObject({ rekeyNeeded: true, keyHolders: [h.owner.id] });
    // A new key must come with the settings encrypted with it.
    expect((await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 2, keys: [h.chatKey(h.owner, h.owner.id, 'K2')] })).status).toBe(400);
    expect((await h.owner.call('PUT', `/chats/${CHAT}/keys`, { epoch: 2, keys: [h.chatKey(h.owner, h.owner.id, 'K2')], config: 'CONFIG-2', configVersion: 1 })).status).toBe(200);
    expect((await h.owner.call('GET', `/chats/${CHAT}`)).body).toMatchObject({ config: 'CONFIG-2', keyEpoch: 2, rekeyNeeded: false, key: { wrapped: 'K2' } });
    expect((await h.owner.call('PUT', `/chats/${CHAT}/config`, { config: 'OLD-KEY', epoch: 1, configVersion: 2 })).status).toBe(409);
  });

  it('caps how much one session can queue', async () => {
    const h = await setup();
    expect((await h.owner.call('POST', `/chats/${CHAT}/messages`, { body: 'x'.repeat(400_001) })).status).toBe(400);
    for (let i = 0; i < 100; i++) await h.owner.call('POST', `/chats/${CHAT}/messages`, { body: `Q${i}` });
    expect((await h.owner.call('POST', `/chats/${CHAT}/messages`, { body: 'ONE-TOO-MANY' })).status).toBe(429);
  });
});
