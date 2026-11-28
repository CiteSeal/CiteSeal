import { serve } from '@hono/node-server';
import { createApp, ensureBootstrapOwner } from './app.ts';
import { discoverKeys, oidcVerifier } from './auth.ts';
import { loadConfig } from './config.ts';
import { migrate, pgDb } from './db.ts';

const config = loadConfig();
const db = await pgDb(config.databaseUrl);

const applied = await migrate(db);
if (applied.length > 0) console.log(`Applied migrations: ${applied.join(', ')}`);
if (await ensureBootstrapOwner(db, config.bootstrapOwnerEmail)) {
  console.log(`Created owner invitation for ${config.bootstrapOwnerEmail}; they become owner on first sign-in.`);
}

const app = createApp({
  db,
  verifyToken: oidcVerifier({
    issuer: config.oidcIssuer,
    audience: config.oidcAudience,
    keys: await discoverKeys(config.oidcIssuer, config.oidcJwksUri),
    emailClaims: config.emailClaims,
  }),
  breakGlassSha256: config.breakGlassSha256,
  trustForwardedFor: config.trustForwardedFor,
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Forensic AI Harness server listening on :${info.port} (issuer ${config.oidcIssuer})`);
  if (config.breakGlassSha256) console.warn('Break-glass access is ENABLED. Unset BREAK_GLASS_TOKEN_SHA256 once sign-in works.');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => void db.close().then(() => process.exit(0)));
  });
}
