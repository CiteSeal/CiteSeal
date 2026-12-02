import { serve } from '@hono/node-server';
import { createApp, ensureBootstrap, newOwnerInvite } from './app.ts';
import { discoverKeys, oidcVerifier } from './auth.ts';
import { loadConfig } from './config.ts';
import { migrate, pgDb } from './db.ts';

/** Less than the ten seconds Docker allows before it kills a container that was asked to stop. */
const SHUTDOWN_GRACE_MS = 4000;

const config = loadConfig();
const db = await pgDb(config.databaseUrl, config.databaseCaCert);
const link = (token: string) => `${config.publicUrl}/join#${token}`;

const applied = await migrate(db);
if (applied.length > 0) console.log(`Applied migrations: ${applied.join(', ')}`);

// `node src/index.ts new-owner-invite`: a fresh link for an owner who has lost every computer that was signed in.
if (process.argv[2] === 'new-owner-invite') {
  const token = await newOwnerInvite(db);
  console.log(
    token
      ? `OWNER INVITE LINK (valid 24 hours, works once): ${link(token)}`
      : 'This server has no owner yet; start it normally first.',
  );
  await db.close();
  process.exit(token ? 0 : 1);
}

const first = await ensureBootstrap(db, {
  teamName: config.teamName,
  ownerName: config.ownerName,
  ownerEmail: config.ownerEmail,
});
if (first) {
  console.log('This server is new. The first owner joins with this link (valid 30 days, works once).');
  console.log(`OWNER INVITE LINK: ${link(first)}`);
}

const sso =
  config.oidcIssuer && config.oidcAudience
    ? {
        verifier: oidcVerifier({
          issuer: config.oidcIssuer,
          audience: config.oidcAudience,
          keys: await discoverKeys(config.oidcIssuer, config.oidcJwksUri),
          emailClaims: config.emailClaims,
        }),
        info: { issuer: config.oidcIssuer, clientId: config.oidcAudience },
      }
    : null;

const app = createApp({
  db,
  verifyToken: sso?.verifier ?? null,
  sso: sso?.info ?? null,
  publicUrl: config.publicUrl,
  trustForwardedFor: config.trustForwardedFor,
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `CiteSeal server listening on :${info.port}, reachable at ${config.publicUrl}. Single sign-on: ${sso ? config.oidcIssuer : 'off'}.`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => void db.close().then(() => process.exit(0)));
    // Every connected computer holds a stream open, and a server waits for open connections before it
    // closes. Requests under way get a few seconds to finish; then the streams are ended.
    setTimeout(
      () => (server as unknown as { closeAllConnections(): void }).closeAllConnections(),
      SHUTDOWN_GRACE_MS,
    ).unref();
  });
}
