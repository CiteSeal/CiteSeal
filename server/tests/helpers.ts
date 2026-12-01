import { generateKeyPairSync, sign as edSign } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, type JWK, SignJWT, createLocalJWKSet } from 'jose';
import { createApp, ensureBootstrap } from '../src/app.ts';
import { oidcVerifier } from '../src/auth.ts';
import { type Db, migrate } from '../src/db.ts';
import { deviceIdOf, entrySigningInput, requestSigningInput, wrapSigningInput } from '../src/relay.ts';

export const ISSUER = 'https://login.example.test/tenant-1/v2.0';
export const AUDIENCE = 'client-abc';

/** Real Postgres (compiled to WASM) in memory, so the SQL, trigger and locking are exercised for real. */
export async function memoryDb(): Promise<Db & { raw: PGlite }> {
  const raw = new PGlite();
  return {
    raw,
    query: (text, params) => (params ? raw.query(text, params) : raw.exec(text).then((r) => r[r.length - 1] ?? { rows: [] })) as never,
    tx: (fn) => raw.transaction((t) => fn({ query: (text, params) => (params ? t.query(text, params) : t.exec(text).then((r) => r[r.length - 1] ?? { rows: [] })) as never })) as never,
    close: () => raw.close(),
  };
}

/** A computer: its own keys, and requests signed with them. */
export function computer(app: { request: (path: string, init: RequestInit) => Response | Promise<Response> }, clock: { now: number }) {
  const s = generateKeyPairSync('ed25519');
  const d = generateKeyPairSync('x25519');
  const der = (k: { export(o: { format: 'der'; type: 'spki' }): Buffer }) => k.export({ format: 'der', type: 'spki' }).toString('base64');
  const keys = { signPub: der(s.publicKey), dhPub: der(d.publicKey) };
  const id = deviceIdOf(keys.signPub, keys.dhPub);
  const sign = (data: string) => edSign(null, Buffer.from(data), s.privateKey).toString('base64');
  const raw = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: unknown = text;
    try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
    return { status: res.status, body: json as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  /** A signed request. `tamper` changes what is sent after signing. */
  const call = (method: string, path: string, body?: unknown, opts: { at?: number; signAs?: string; headers?: Record<string, string> } = {}) => {
    const ts = String(opts.at ?? clock.now);
    const text = body !== undefined ? JSON.stringify(body) : '';
    const sig = sign(requestSigningInput(method, path, ts, method === 'GET' ? '' : text));
    return raw(method, path, body, { Authorization: `Device ${opts.signAs ?? id}:${ts}:${sig}`, ...opts.headers });
  };
  return {
    id, keys, raw, call, sign,
    wrapFor: (projectId: string, deviceId: string, wrapped = `wrapped-for-${deviceId}`) => ({ deviceId, wrapped, sig: sign(wrapSigningInput(projectId, deviceId, wrapped)) }),
    entry: (projectId: string, entryId: string, ciphertext: string) => ({ id: entryId, ciphertext, sig: sign(entrySigningInput(projectId, entryId, ciphertext)) }),
  };
}

export async function harness(opts: { sso?: boolean; trustForwardedFor?: boolean } = {}) {
  const db = await memoryDb();
  await migrate(db);
  const ownerToken = (await ensureBootstrap(db, { teamName: 'Test team', ownerName: 'Olive Owner', ownerEmail: 'owner@example.test' }))!;
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const clock = { now: Date.parse('2026-11-28T12:00:00.000Z') };
  // A test can stop the server's next wait for a lock until it has done something (freed the lock, say).
  let held: { entered: () => void; until: Promise<void> } | null = null;
  const holdNextWait = () => {
    let entered!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((r) => { entered = r; });
    held = { entered, until: new Promise<void>((r) => { release = r; }) };
    return { reached, release };
  };
  const app = createApp({
    db,
    verifyToken: opts.sso ? oidcVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: createLocalJWKSet({ keys: [jwk] }), emailClaims: ['email', 'preferred_username'] }) : null,
    sso: opts.sso ? { issuer: ISSUER, clientId: AUDIENCE } : null,
    publicUrl: 'https://review.example.test', trustForwardedFor: opts.trustForwardedFor, now: () => new Date(clock.now),
    // Waiting for a lock moves the test clock instead of taking real time.
    sleep: async (ms: number) => {
      const hold = held;
      held = null;
      if (hold) { hold.entered(); await hold.until; }
      clock.now += ms;
    },
  });
  const idToken = (email: string, o: { audience?: string } = {}) =>
    new SignJWT({ sub: `sub-${email}`, email, name: email.split('@')[0] })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(ISSUER).setAudience(o.audience ?? AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const tokenOf = (link: string) => link.split('#')[1];
  /** A new computer that has joined with an invite link. */
  const join = async (link: string, name?: string) => {
    const pc = computer(app, clock);
    const res = await pc.raw('POST', '/join', { invite: tokenOf(link), name, ...pc.keys });
    return { ...pc, memberId: res.body.memberId as string, joined: res };
  };
  const owner = await join(`x#${ownerToken}`);
  /** Invite someone as the owner and join as them. */
  const member = async (name: string, role: 'owner' | 'reviewer' | 'viewer', email?: string) => {
    const invite = await owner.call('POST', '/invites', { name, role, ...(email ? { email } : {}) });
    return join(invite.body.link as string);
  };
  return { db, app, clock, holdNextWait, owner, ownerToken, join, member, idToken, newComputer: () => computer(app, clock) };
}
