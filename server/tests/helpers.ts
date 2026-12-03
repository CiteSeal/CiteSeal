import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, type JWK, SignJWT, createLocalJWKSet } from 'jose';
import { type AppDeps, createApp, ensureBootstrap } from '../src/app.ts';
import { oidcVerifier } from '../src/auth.ts';
import { type Db, migrate } from '../src/db.ts';
import { computer, type Harness, type Host } from '../conformance/index.ts';

export const ISSUER = 'https://login.example.test/tenant-1/v2.0';
export const AUDIENCE = 'client-abc';

/** Real Postgres (compiled to WASM) in memory, so the SQL, trigger and locking are exercised for real. */
export async function memoryDb(): Promise<Db & { raw: PGlite }> {
  const raw = new PGlite();
  return {
    raw,
    query: (text, params) =>
      (params ? raw.query(text, params) : raw.exec(text).then((r) => r[r.length - 1] ?? { rows: [] })) as never,
    tx: (fn) =>
      raw.transaction((t) =>
        fn({
          query: (text, params) =>
            (params ? t.query(text, params) : t.exec(text).then((r) => r[r.length - 1] ?? { rows: [] })) as never,
        }),
      ) as never,
    close: () => raw.close(),
  };
}

export async function harness(
  opts: {
    sso?: boolean;
    trustForwardedFor?: boolean;
    onAccessLost?: AppDeps['onAccessLost'];
    routes?: AppDeps['routes'];
  } = {},
) {
  const db = await memoryDb();
  await migrate(db);
  const ownerToken = (await ensureBootstrap(db, {
    teamName: 'Test team',
    ownerName: 'Olive Owner',
    ownerEmail: 'owner@example.test',
  }))!;
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const clock = { now: Date.parse('2026-11-28T12:00:00.000Z') };
  // A test can stop the server's next wait for a lock until it has done something (freed the lock, say).
  let held: { entered: () => void; until: Promise<void> } | null = null;
  const holdNextWait = () => {
    let entered!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((r) => {
      entered = r;
    });
    held = {
      entered,
      until: new Promise<void>((r) => {
        release = r;
      }),
    };
    return { reached, release };
  };
  const app = createApp({
    db,
    verifyToken: opts.sso
      ? oidcVerifier({
          issuer: ISSUER,
          audience: AUDIENCE,
          keys: createLocalJWKSet({ keys: [jwk] }),
          emailClaims: ['email', 'preferred_username'],
        })
      : null,
    sso: opts.sso ? { issuer: ISSUER, clientId: AUDIENCE } : null,
    publicUrl: 'https://review.example.test',
    trustForwardedFor: opts.trustForwardedFor,
    onAccessLost: opts.onAccessLost,
    routes: opts.routes,
    now: () => new Date(clock.now),
    // Waiting for a lock moves the test clock instead of taking real time.
    sleep: async (ms: number) => {
      const hold = held;
      held = null;
      if (hold) {
        hold.entered();
        await hold.until;
      }
      clock.now += ms;
    },
  });
  const idToken = (email: string, o: { audience?: string } = {}) =>
    new SignJWT({ sub: `sub-${email}`, email, name: email.split('@')[0] })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience(o.audience ?? AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  const tokenOf = (link: string) => link.split('#')[1];
  const request: Harness['request'] = (path, init) => app.request(path, init);
  /** A new computer that has joined with an invite link. */
  const join = async (link: string, name?: string) => {
    const pc = computer(request, clock);
    const res = await pc.raw('POST', '/join', { invite: tokenOf(link), name, ...pc.keys });
    return { ...pc, memberId: res.body.memberId as string, joined: res };
  };
  const owner = await join(`x#${ownerToken}`);
  /** Invite someone as the owner and join as them. */
  const member = async (name: string, role: 'owner' | 'reviewer' | 'viewer', email?: string) => {
    const invite = await owner.call('POST', '/invites', { name, role, ...(email ? { email } : {}) });
    return join(invite.body.link as string);
  };
  return {
    db,
    request,
    clock,
    holdNextWait,
    owner,
    ownerToken,
    join,
    member,
    idToken,
    newComputer: () => computer(request, clock),
  } satisfies Harness;
}

/** This server, as the conformance suite sees it. */
export const host: Host = { harness, inviteLink: /^https:\/\/review\.example\.test\/join#[\w-]{40,}$/ };
