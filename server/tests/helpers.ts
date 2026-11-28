import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, type JWK, SignJWT, createLocalJWKSet } from 'jose';
import { createApp, ensureBootstrapOwner } from '../src/app.ts';
import { oidcVerifier } from '../src/auth.ts';
import { type Db, migrate } from '../src/db.ts';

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

export async function harness(opts: { breakGlassSha256?: string; trustForwardedFor?: boolean } = {}) {
  const db = await memoryDb();
  await migrate(db);
  await ensureBootstrapOwner(db, 'owner@example.test');
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const app = createApp({
    db,
    verifyToken: oidcVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: createLocalJWKSet({ keys: [jwk] }), emailClaims: ['email', 'preferred_username'] }),
    breakGlassSha256: opts.breakGlassSha256 ?? null,
    trustForwardedFor: opts.trustForwardedFor,
  });

  const token = (claims: Record<string, unknown>, o: { issuer?: string; audience?: string; expiresIn?: string; key?: CryptoKey } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(o.issuer ?? ISSUER)
      .setAudience(o.audience ?? AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(o.expiresIn ?? '5m')
      .sign(o.key ?? privateKey);

  const tokens = new Map<string, string>();
  /** Call the API as the user with this email (sub is derived from it). Pass a raw bearer with { bearer }. */
  const call = async (who: string | { bearer: string } | null, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
    let bearer: string | null = null;
    if (typeof who === 'string') {
      if (!tokens.has(who)) tokens.set(who, await token({ sub: `sub-${who}`, email: who, name: who.split('@')[0] }));
      bearer = tokens.get(who)!;
    } else if (who) bearer = who.bearer;
    const res = await app.request(path, {
      method,
      headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return { db, app, call, token };
}
