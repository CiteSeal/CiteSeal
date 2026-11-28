import { createHash } from 'node:crypto';
import { generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { appendAudit, verifyAudit } from '../src/audit.ts';
import { loadConfig } from '../src/config.ts';
import { migrate } from '../src/db.ts';
import { harness, memoryDb } from './helpers.ts';

const OWNER = 'owner@example.test';
const REV = 'rev@example.test';
const VIEW = 'view@example.test';

async function team() {
  const h = await harness();
  await h.call(OWNER, 'POST', '/members', { email: 'Rev@Example.test', name: 'Rev', role: 'reviewer' });
  await h.call(OWNER, 'POST', '/members', { email: VIEW, role: 'viewer' });
  return h;
}

describe('sign-in', () => {
  it('rejects missing, forged, expired, wrong-issuer and wrong-audience tokens', async () => {
    const h = await harness();
    expect((await h.call(null, 'GET', '/me')).status).toBe(401);
    expect((await h.call({ bearer: 'not-a-jwt' }, 'GET', '/me')).status).toBe(401);
    const claims = { sub: 'x', email: OWNER };
    const other = await generateKeyPair('RS256');
    expect((await h.call({ bearer: await h.token(claims, { key: other.privateKey }) }, 'GET', '/me')).status).toBe(401);
    expect((await h.call({ bearer: await h.token(claims, { expiresIn: '-10m' }) }, 'GET', '/me')).status).toBe(401);
    expect((await h.call({ bearer: await h.token(claims, { issuer: 'https://login.example.test/other-tenant/v2.0' }) }, 'GET', '/me')).status).toBe(401);
    expect((await h.call({ bearer: await h.token(claims, { audience: 'another-app' }) }, 'GET', '/me')).status).toBe(401);
    expect((await h.call({ bearer: await h.token({ sub: 'x', email: OWNER, email_verified: false }) }, 'GET', '/me')).status).toBe(401);
  });

  it('binds an invitation on first sign-in and refuses people who were not invited', async () => {
    const h = await harness();
    const me = await h.call(OWNER, 'GET', '/me');
    expect(me.body).toMatchObject({ email: OWNER, role: 'owner', name: 'owner' });
    expect((await h.call('stranger@example.test', 'GET', '/me')).status).toBe(403);
    // Once bound, the membership follows the provider's subject, not whoever later presents the same email.
    const impostor = await h.token({ sub: 'someone-else', email: OWNER });
    expect((await h.call({ bearer: impostor }, 'GET', '/me')).status).toBe(403);
    const log = await h.call(OWNER, 'GET', '/audit');
    expect(log.body.map((e: { action: string }) => e.action)).toEqual(['member.bootstrap', 'member.first_sign_in']);
  });

  it('handles the burst of parallel requests a desktop sends on first sign-in', async () => {
    const h = await harness();
    const results = await Promise.all(['/me', '/members', '/projects'].map((path) => h.call(OWNER, 'GET', path)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const log = await h.call(OWNER, 'GET', '/audit');
    expect(log.body.filter((e: { action: string }) => e.action === 'member.first_sign_in')).toHaveLength(1);
  });

  it('falls back to preferred_username when there is no email claim (Entra ID)', async () => {
    const h = await harness();
    const t = await h.token({ sub: 'entra-sub', preferred_username: 'Owner@Example.test', name: 'Olive Owner' });
    expect((await h.call({ bearer: t }, 'GET', '/me')).body).toMatchObject({ email: OWNER, name: 'Olive Owner' });
  });

  it('keeps break-glass off by default, and audits every attempt when on', async () => {
    const off = await harness();
    expect((await off.call({ bearer: 'breakglass:anything' }, 'GET', '/me')).status).toBe(401);

    const secret = 'correct horse battery staple';
    const on = await harness({ breakGlassSha256: createHash('sha256').update(secret).digest('hex') });
    expect((await on.call({ bearer: 'breakglass:wrong' }, 'GET', '/me')).status).toBe(401);
    expect((await on.call({ bearer: `breakglass:${secret}` }, 'GET', '/me')).body).toMatchObject({ role: 'owner', breakGlass: true });
    const log = await on.call({ bearer: `breakglass:${secret}` }, 'GET', '/audit');
    expect(log.body.map((e: { action: string }) => e.action)).toEqual(['member.bootstrap', 'auth.break_glass_denied', 'auth.break_glass', 'auth.break_glass']);
  });
});

describe('roles', () => {
  it('lets only owners manage members and protects the last owner', async () => {
    const h = await team();
    expect((await h.call(REV, 'POST', '/members', { email: 'x@example.test', role: 'owner' })).status).toBe(403);
    expect((await h.call(OWNER, 'POST', '/members', { email: REV, role: 'viewer' })).status).toBe(409);
    expect((await h.call(OWNER, 'POST', '/members', { email: 'nope', role: 'viewer' })).status).toBe(400);
    const members = (await h.call(REV, 'GET', '/members')).body as { id: string; email: string; status: string }[];
    // Two invitations can share a creation timestamp, so compare without relying on their order.
    expect(members.map((m) => [m.email, m.status]).sort()).toEqual([[OWNER, 'active'], [REV, 'active'], [VIEW, 'invited']]);
    const owner = members.find((m) => m.email === OWNER)!;
    const invitedViewer = members.find((m) => m.email === VIEW)!;
    expect((await h.call(OWNER, 'PATCH', `/members/${owner.id}`, { role: 'viewer' })).status).toBe(409);
    expect((await h.call(OWNER, 'DELETE', `/members/${owner.id}`)).status).toBe(409);
    expect((await h.call(REV, 'DELETE', `/members/${invitedViewer.id}`)).status).toBe(403);
    expect((await h.call(OWNER, 'DELETE', `/members/${invitedViewer.id}`)).status).toBe(204);
    expect((await h.call(VIEW, 'GET', '/me')).status).toBe(403); // removed before ever signing in
  });

  it('scopes projects to their members and blocks viewers from writing', async () => {
    const h = await team();
    const created = await h.call(REV, 'POST', '/projects', { name: 'Acme review', description: 'contracts' });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const members = (await h.call(OWNER, 'GET', '/members')).body as { id: string; email: string }[];
    const idOf = (email: string) => members.find((m) => m.email === email)!.id;
    expect(created.body.memberIds).toEqual([idOf(REV)]);

    expect((await h.call(VIEW, 'POST', '/projects', { name: 'x' })).status).toBe(403);
    expect((await h.call(VIEW, 'GET', '/projects')).body).toEqual([]);
    expect((await h.call(VIEW, 'GET', `/projects/${id}`)).status).toBe(404); // not a member: indistinguishable from missing
    expect((await h.call(OWNER, 'GET', '/projects')).body).toHaveLength(1); // owners see everything

    expect((await h.call(REV, 'PUT', `/projects/${id}/members`, { memberIds: [idOf(REV), idOf(VIEW)] })).status).toBe(403);
    expect((await h.call(OWNER, 'PUT', `/projects/${id}/members`, { memberIds: ['mem_missing'] })).status).toBe(400);
    expect((await h.call(OWNER, 'PUT', `/projects/${id}/members`, { memberIds: [idOf(REV), idOf(VIEW)] })).status).toBe(200);

    expect((await h.call(VIEW, 'GET', `/projects/${id}`)).status).toBe(200);
    expect((await h.call(VIEW, 'PATCH', `/projects/${id}`, { name: 'hijack' })).status).toBe(403);
    const root = { ref: 'd_7', kind: 'folder', name: 'Case', path: '/Case' };
    expect((await h.call(VIEW, 'POST', `/projects/${id}/sources`, { provider: 'box', root })).status).toBe(403);
    const withSource = await h.call(REV, 'POST', `/projects/${id}/sources`, { provider: 'box', root });
    expect(withSource.body.sources[0]).toMatchObject({ provider: 'box', root, addedBy: idOf(REV) });
    expect((await h.call(REV, 'POST', `/projects/${id}/sources`, { provider: 'box', root: { ...root, kind: 'file' } })).status).toBe(400);
    const removed = await h.call(REV, 'DELETE', `/projects/${id}/sources/${withSource.body.sources[0].id}`);
    expect(removed.body.sources).toEqual([]);
  });
});

describe('audit chain', () => {
  it('records client events under the signed-in identity, idempotently', async () => {
    const h = await team();
    const id = (await h.call(REV, 'POST', '/projects', { name: 'P' })).body.id as string;
    const revId = (await h.call(REV, 'GET', '/me')).body.id as string;
    const events = [
      { id: 'evt-0001', projectId: id, action: 'evidence.acquire', agent: true, detail: { sha256: 'abc', b: 1, a: 2 }, clientTs: '2026-11-27T20:00:00.000Z' },
      { id: 'evt-0002', projectId: id, action: 'chat.user_message', detail: {} },
    ];
    const first = await h.call(REV, 'POST', '/audit/events', { events });
    expect(first.status).toBe(201);
    // A retry from an offline queue must not create second entries.
    const retry = await h.call(REV, 'POST', '/audit/events', { events });
    expect(retry.body.results).toEqual(first.body.results.map((r: object) => ({ ...r, duplicate: true })));

    const log = (await h.call(REV, 'GET', `/audit?projectId=${id}`)).body as { actor: string; action: string; detail: object }[];
    expect(log.map((e) => [e.actor, e.action])).toEqual([
      [revId, 'project.create'], [`agent:${revId}`, 'evidence.acquire'], [revId, 'chat.user_message'],
    ]);
    expect(log[1].detail).toEqual({ a: 2, b: 1, sha256: 'abc', clientTs: '2026-11-27T20:00:00.000Z' });
    expect((await h.call(REV, 'GET', '/audit/verify')).body.ok).toBe(true);
    const newest = (await h.call(REV, 'GET', `/audit?projectId=${id}&order=desc&limit=2`)).body as { action: string }[];
    expect(newest.map((e) => e.action)).toEqual(['chat.user_message', 'evidence.acquire']);
  });

  it('refuses forged administrative actions and events for projects the caller cannot see', async () => {
    const h = await team();
    const id = (await h.call(OWNER, 'POST', '/projects', { name: 'Owner only' })).body.id as string;
    const ev = (action: string, projectId: string | null) => ({ events: [{ id: 'evt-9999', projectId, action, detail: {} }] });
    expect((await h.call(REV, 'POST', '/audit/events', ev('member.invite', null))).status).toBe(400);
    expect((await h.call(REV, 'POST', '/audit/events', ev('auth.break_glass', null))).status).toBe(400);
    expect((await h.call(REV, 'POST', '/audit/events', ev('agent.tool_call', id))).status).toBe(404);
    expect((await h.call(REV, 'GET', `/audit?projectId=${id}`)).status).toBe(404);
    expect((await h.call(REV, 'GET', '/audit')).status).toBe(403); // whole-workspace log is owner-only
  });

  it('keeps one unbroken chain under concurrent appends', async () => {
    const db = await memoryDb();
    await migrate(db);
    await Promise.all(Array.from({ length: 25 }, (_, i) =>
      db.tx((sql) => appendAudit(sql, { actor: 'a', projectId: null, action: 'app.test', detail: { i } }))));
    expect(await verifyAudit(db)).toEqual({ ok: true, count: 25 });
  });

  it('is append-only in the database and detects tampering if the guard is bypassed', async () => {
    const db = await memoryDb();
    await migrate(db);
    for (let i = 0; i < 4; i++) await db.tx((sql) => appendAudit(sql, { actor: 'a', projectId: null, action: 'app.test', detail: { i } }));
    await expect(db.query("UPDATE audit SET actor = 'b' WHERE seq = 2", [])).rejects.toThrow(/cannot be changed/);
    await expect(db.query('DELETE FROM audit WHERE seq = 4', [])).rejects.toThrow(/cannot be changed/);

    // Someone with database superuser rights can disable the trigger; the hash chain still exposes the edit.
    await db.query('ALTER TABLE audit DISABLE TRIGGER audit_no_update');
    await db.query('DELETE FROM audit WHERE seq = 4', []);
    expect(await verifyAudit(db)).toMatchObject({ ok: false, brokenAtSeq: 4 }); // truncated tail
    await db.query(`UPDATE audit SET detail = '{"i":99}' WHERE seq = 2`, []);
    expect(await verifyAudit(db)).toMatchObject({ ok: false, brokenAtSeq: 2 });
  });
});

describe('shared records', () => {
  const SHA_A = 'a'.repeat(64);
  const SHA_B = 'b'.repeat(64);
  const evidence = (id: string, sha256: string, extra: object = {}) => ({
    id, sourceId: 'src_1', provider: 'box', fileRef: 'f_55', name: 'c.pdf', path: '/Case/c.pdf', version: '900', size: 4, sha256,
    providerHash: { algo: 'sha1', value: 'abc' }, providerHashVerified: true, modifiedAt: null,
    acquiredAt: '2026-11-27T20:00:00.000Z', viaAgent: true, device: 'dev_1', ...extra,
  });
  const finding = (id: string, evidenceId: string, sha256: string) => ({
    id, chatId: 'chat_00000001', title: 'Auto-renewal', summary: 'Renews yearly.', severity: 'medium', proposedBy: 'Claude / claude-opus-5-5',
    createdAt: '2026-11-27T20:01:00.000Z',
    citations: [{ evidenceId, page: 1, quote: 'renews automatically', fileName: 'c.pdf', filePath: '/Case/c.pdf', sha256, version: '900', unit: 'page' }],
  });
  async function shared() {
    const h = await team();
    const id = (await h.call(REV, 'POST', '/projects', { name: 'P' })).body.id as string;
    const members = (await h.call(OWNER, 'GET', '/members')).body as { id: string; email: string }[];
    await h.call(OWNER, 'PUT', `/projects/${id}/members`, { memberIds: members.map((m) => m.id) });
    const idOf = (email: string) => members.find((m) => m.email === email)!.id;
    return { ...h, id, idOf };
  }

  it('records evidence under the signed-in member and flags the same file version hashing differently', async () => {
    const h = await shared();
    expect((await h.call(VIEW, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000001', SHA_A))).status).toBe(403);
    const first = await h.call(REV, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000001', SHA_A));
    expect([first.status, first.body]).toEqual([201, { created: true, conflicts: [] }]);
    expect((await h.call(REV, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000001', SHA_A))).status).toBe(200); // retry
    expect((await h.call(REV, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000001', SHA_B))).status).toBe(409);
    // Same hash from a second reviewer: independent confirmation, no conflict.
    expect((await h.call(OWNER, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000002', SHA_A, { device: 'dev_2' }))).body.conflicts).toEqual([]);
    // A different version of the file legitimately hashes differently.
    expect((await h.call(OWNER, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000003', SHA_B, { version: '901' }))).body.conflicts).toEqual([]);
    // Same version, different bytes: someone's copy is wrong.
    const bad = await h.call(OWNER, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000004', SHA_B, { device: 'dev_2' }));
    expect(bad.body.conflicts.map((x: { evidenceId: string }) => x.evidenceId).sort()).toEqual(['ev_00000001', 'ev_00000002']);

    const list = (await h.call(VIEW, 'GET', `/projects/${h.id}/evidence`)).body as { id: string; hashConflict: boolean; acquiredBy: string }[];
    const byId = Object.fromEntries(list.map((e) => [e.id, e]));
    expect([byId.ev_00000001.hashConflict, byId.ev_00000003.hashConflict, byId.ev_00000004.hashConflict]).toEqual([true, false, true]);
    expect(byId.ev_00000001.acquiredBy).toBe(`agent:${h.idOf(REV)}`);
    const log = (await h.call(OWNER, 'GET', `/audit?projectId=${h.id}`)).body as { action: string; actor: string }[];
    expect(log.filter((e) => e.action === 'evidence.hash_conflict').map((e) => e.actor)).toEqual(['system']);
  });

  it('records a derived document against its parent and never treats it as a hash conflict', async () => {
    const h = await shared();
    const derived = (id: string, sha256: string, parentSha: string, extra: object = {}) => evidence(id, sha256, {
      fileRef: 'derived:ev_00000001:ocr-text', name: 'c.pdf.ocr.txt', providerHash: null, providerHashVerified: null,
      derivedFrom: { evidenceId: 'ev_00000001', sha256: parentSha, method: 'ocr-text', engine: 'tesseract.js 7, English' }, ...extra,
    });
    // The parent must be on record first, with the hash the derived document names.
    expect((await h.call(REV, 'POST', `/projects/${h.id}/evidence`, derived('ev_00000010', SHA_B, SHA_A))).status).toBe(409);
    await h.call(REV, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000001', SHA_A));
    expect((await h.call(REV, 'POST', `/projects/${h.id}/evidence`, derived('ev_00000010', SHA_B, 'c'.repeat(64)))).status).toBe(400);
    expect((await h.call(REV, 'POST', `/projects/${h.id}/evidence`, derived('ev_00000010', SHA_B, SHA_A))).status).toBe(201);
    // Another computer's OCR came out differently: that is not a sign of a bad download.
    const other = await h.call(OWNER, 'POST', `/projects/${h.id}/evidence`, derived('ev_00000011', 'd'.repeat(64), SHA_A, { device: 'dev_2' }));
    expect(other.body.conflicts).toEqual([]);
    const list = (await h.call(VIEW, 'GET', `/projects/${h.id}/evidence`)).body as { id: string; hashConflict: boolean; derivedFrom?: { evidenceId: string } }[];
    const byId = Object.fromEntries(list.map((e) => [e.id, e]));
    expect(byId.ev_00000010).toMatchObject({ hashConflict: false, derivedFrom: { evidenceId: 'ev_00000001', method: 'ocr-text' } });
    expect(byId.ev_00000001.derivedFrom).toBeUndefined();
  });

  it('stamps the address a desktop reported from, only from a proxy header it was told to trust', async () => {
    const event = (id: string) => ({ events: [{ id, projectId: null, action: 'evidence.access', detail: { clientIp: ['10.0.0.9'] } }] });
    const seen = async (h: Awaited<ReturnType<typeof harness>>) => {
      await h.call(OWNER, 'POST', '/audit/events', event('evt-ip-0001'), { 'X-Forwarded-For': '203.0.113.7, 10.1.1.1' });
      const log = (await h.call(OWNER, 'GET', '/audit')).body as { action: string; detail: Record<string, unknown> }[];
      return log.find((e) => e.action === 'evidence.access')!.detail;
    };
    expect(await seen(await harness({ trustForwardedFor: true }))).toMatchObject({ clientIp: ['10.0.0.9'], serverSeenIp: '203.0.113.7' });
    expect(await seen(await harness())).not.toHaveProperty('serverSeenIp');
  });

  it('accepts findings only when their citations match recorded evidence, and audits reviews', async () => {
    const h = await shared();
    expect((await h.call(REV, 'POST', `/projects/${h.id}/findings`, finding('fnd_0000001', 'ev_00000001', SHA_A))).status).toBe(409); // evidence not recorded
    await h.call(REV, 'POST', `/projects/${h.id}/evidence`, evidence('ev_00000001', SHA_A));
    expect((await h.call(REV, 'POST', `/projects/${h.id}/findings`, finding('fnd_0000001', 'ev_00000001', SHA_B))).status).toBe(400); // wrong hash
    expect((await h.call(VIEW, 'POST', `/projects/${h.id}/findings`, finding('fnd_0000001', 'ev_00000001', SHA_A))).status).toBe(403);
    const created = await h.call(REV, 'POST', `/projects/${h.id}/findings`, finding('fnd_0000001', 'ev_00000001', SHA_A));
    expect(created.body).toMatchObject({ status: 'proposed', createdBy: h.idOf(REV), reviewedBy: null });

    expect((await h.call(VIEW, 'PUT', '/findings/fnd_0000001/status', { status: 'confirmed' })).status).toBe(403);
    const confirmed = await h.call(OWNER, 'PUT', '/findings/fnd_0000001/status', { status: 'confirmed' });
    expect(confirmed.body).toMatchObject({ status: 'confirmed', reviewedBy: h.idOf(OWNER) });
    expect((await h.call(VIEW, 'GET', `/projects/${h.id}/findings`)).body[0]).toMatchObject({ id: 'fnd_0000001', status: 'confirmed' });

    // Clients cannot write these two entries themselves.
    const forged = { events: [{ id: 'evt-forged-1', projectId: h.id, action: 'finding.review', detail: { status: 'confirmed' } }] };
    expect((await h.call(REV, 'POST', '/audit/events', forged)).status).toBe(400);
    const log = (await h.call(OWNER, 'GET', `/audit?projectId=${h.id}`)).body as { action: string; actor: string }[];
    expect(log.filter((e) => e.action.startsWith('finding.')).map((e) => [e.action, e.actor])).toEqual([
      ['finding.record', `agent:${h.idOf(REV)}`], ['finding.review', h.idOf(OWNER)],
    ]);
  });

  it('lets teammates read a conversation but only its author write it', async () => {
    const h = await shared();
    const chat = (turns: object[]) => ({ projectId: h.id, title: 'Renewals', createdAt: '2026-11-27T20:00:00.000Z', modelLabel: 'Claude', turns });
    expect((await h.call(VIEW, 'PUT', '/chats/chat_00000001', chat([]))).status).toBe(403);
    expect((await h.call(REV, 'PUT', '/chats/chat_00000001', chat([{ role: 'user', text: 'hi' }]))).status).toBe(200);
    expect((await h.call(REV, 'PUT', '/chats/chat_00000001', chat([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }]))).status).toBe(200);
    expect((await h.call(OWNER, 'PUT', '/chats/chat_00000001', chat([]))).status).toBe(403); // not the author, even as owner
    const read = await h.call(VIEW, 'GET', '/chats/chat_00000001');
    expect(read.body).toMatchObject({ createdBy: h.idOf(REV), modelLabel: 'Claude' });
    expect(read.body.turns).toHaveLength(2);
    expect((await h.call(VIEW, 'GET', `/projects/${h.id}/chats`)).body.map((c: { title: string }) => c.title)).toEqual(['Renewals']);
    expect((await h.call('stranger@example.test', 'GET', '/chats/chat_00000001')).status).toBe(403);
  });
});

describe('config', () => {
  const base = { DATABASE_URL: 'postgres://x', OIDC_AUDIENCE: 'c' };
  it('requires a single-tenant Entra issuer', () => {
    expect(() => loadConfig({ ...base, OIDC_ISSUER: 'https://login.microsoftonline.com/common/v2.0' })).toThrow(/one Entra tenant/);
    const cfg = loadConfig({ ...base, OIDC_ISSUER: 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0/' });
    expect(cfg).toMatchObject({ oidcIssuer: 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0', breakGlassSha256: null, port: 8787 });
  });
  it('fails fast on missing settings and malformed break-glass digests', () => {
    expect(() => loadConfig({ OIDC_ISSUER: 'https://idp.example.test' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, OIDC_ISSUER: 'https://idp.example.test', BREAK_GLASS_TOKEN_SHA256: 'plaintext-token' })).toThrow(/64-character hex/);
  });
});
