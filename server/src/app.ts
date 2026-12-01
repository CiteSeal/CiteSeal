import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { AuthError, type TokenVerifier } from './auth.ts';
import type { Db } from './db.ts';
import { newId, requestSigningInput, sha256Hex, verify } from './relay.ts';
import { register as registerChats } from './routes/chats.ts';
import {
  CLOCK_SKEW_MS, createRouteContext, type DeviceRow, HttpError, log, MAX_CHAT_CHARS, type MemberRow, one, type Principal, type Role,
} from './routes/context.ts';
import { register as registerEntries } from './routes/entries.ts';
import { register as registerJoin } from './routes/join.ts';
import { register as registerLive } from './routes/live.ts';
import { register as registerMembers } from './routes/members.ts';
import { register as registerProjects } from './routes/projects.ts';
import { register as registerServerLog } from './routes/server-log.ts';

/**
 * A relay for encrypted project logs and conversations.
 *
 * The server knows accounts, their computers' public keys, who is in which
 * project, and the order in which entries arrived. It never holds a key that
 * can read an entry or a conversation, so it cannot check what they say; the
 * desktops do that. What it does guarantee is that only a member's own
 * computer can add to a project, and that the log it serves is in arrival
 * order with nothing changed or dropped (a hash chain the desktops recheck).
 */


export interface AppDeps {
  db: Db;
  /** Checks a single sign-on token. Null when the server was set up without SSO. */
  verifyToken: TokenVerifier | null;
  /** Told to desktops so they can start an SSO sign-in. */
  sso: { issuer: string; clientId: string } | null;
  /** The address people reach the server at, used in invite links. */
  publicUrl: string;
  /** Read the caller's address from X-Forwarded-For. Only safe behind a reverse proxy that sets it. */
  trustForwardedFor?: boolean;
  now?: () => Date;
  /** Waits between lock checks. Tests pass one that moves their clock instead of waiting. */
  sleep?: (ms: number) => Promise<void>;
  /** Shared between server processes when there is more than one. Defaults to one in memory. */
  live?: LiveHub;
}

/**
 * Live messages (someone is typing, a model's answer as it is written) are passed straight from
 * one computer to the others that are connected at that moment. They are encrypted like everything
 * else, never stored, and lost if nobody is listening. This hub lives in one server process; to run
 * several processes, back it with something they share (Postgres LISTEN/NOTIFY, Redis).
 */
export interface LiveMessage {
  deviceId: string; memberId: string; ciphertext: string; at: string;
  /**
   * Set for a notice from the server itself, sent as an SSE event of that name with no ciphertext:
   * "chat" says a session's lock or queue changed. Older apps listen only for "live" and skip it.
   */
  event?: 'chat'; notice?: ChatNotice;
}
/** What a "chat" event carries: which session changed, and in what. Never content. */
export interface ChatNotice { kind: 'chat'; chatId: string; change: 'lock' | 'queue' | 'settings'; at: string }
export class LiveHub {
  private readonly listeners = new Map<string, Set<(m: LiveMessage) => void>>();
  subscribe(projectId: string, listener: (m: LiveMessage) => void): () => void {
    const set = this.listeners.get(projectId) ?? new Set();
    this.listeners.set(projectId, set);
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(projectId);
    };
  }
  publish(projectId: string, message: LiveMessage): number {
    const set = this.listeners.get(projectId);
    for (const listener of set ?? []) listener(message);
    return set?.size ?? 0;
  }
}


export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256Hex(token) };
}

/**
 * On an empty server: create the team and its first owner, and return a one-time link for the
 * owner's computer. Returns null when the server already has a team.
 */
export async function ensureBootstrap(db: Db, opts: { teamName: string; ownerName: string; ownerEmail: string | null }): Promise<string | null> {
  return db.tx(async (sql) => {
    if ((await sql.query('SELECT 1 FROM teams LIMIT 1')).rows.length > 0) return null;
    const at = new Date().toISOString();
    const teamId = newId('team');
    const ownerId = newId('mem');
    await sql.query('INSERT INTO teams (id, name, created_at) VALUES ($1,$2,$3)', [teamId, opts.teamName, at]);
    await sql.query('INSERT INTO members (id, team_id, name, email, role, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [ownerId, teamId, opts.ownerName, opts.ownerEmail, 'owner', at]);
    const { token, hash } = newInviteToken();
    await sql.query('INSERT INTO invites (token_sha256, member_id, created_by, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)',
      [hash, ownerId, 'system', at, new Date(Date.now() + 30 * 86_400_000).toISOString()]);
    await log(sql, teamId, 'system', 'team.create', { ownerId }, at);
    return token;
  });
}

/** A fresh one-time link for an existing owner, for when every owner computer has been lost. Run from the server's shell. */
export async function newOwnerInvite(db: Db): Promise<string | null> {
  return db.tx(async (sql) => {
    const owner = await one<MemberRow>(sql, "SELECT * FROM members WHERE role = 'owner' ORDER BY created_at LIMIT 1");
    if (!owner) return null;
    const at = new Date().toISOString();
    const { token, hash } = newInviteToken();
    await sql.query('INSERT INTO invites (token_sha256, member_id, created_by, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)',
      [hash, owner.id, 'server-shell', at, new Date(Date.now() + 86_400_000).toISOString()]);
    await log(sql, owner.team_id, 'server-shell', 'invite.owner_recovery', { memberId: owner.id }, at);
    return token;
  });
}

export function createApp(deps: AppDeps) {
  const { db } = deps;
  const now = () => (deps.now?.() ?? new Date());
  const iso = () => now().toISOString();
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const app = new Hono<{ Variables: { principal: Principal } }>();
  const live = deps.live ?? new LiveHub();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof AuthError) return c.json({ error: err.message }, 401);
    if (err instanceof z.ZodError) return c.json({ error: z.prettifyError(err) }, 400);
    console.error(`[server] ${c.req.method} ${c.req.path} failed`, err);
    return c.json({ error: 'Internal server error' }, 500);
  });
  const ctx = createRouteContext(deps, { now, iso, sleep, live });

  registerJoin(app, ctx);

  // ---------- everything below is signed by a registered computer ----------

  app.use('*', async (c, next) => {
    const [scheme, credential] = (c.req.header('Authorization') ?? '').split(' ');
    const [deviceId, timestamp, signature] = (credential ?? '').split(':');
    if (scheme !== 'Device' || !deviceId || !timestamp || !signature) throw new HttpError(401, 'This request is not signed by a registered computer.');
    if (Number(c.req.header('content-length') ?? 0) > MAX_CHAT_CHARS + 1_000_000) throw new HttpError(413, 'Request too large.');
    const row = await one<DeviceRow & { team_id: string; role: Role; name: string }>(db,
      'SELECT d.*, m.team_id, m.role, m.name FROM devices d JOIN members m ON m.id = d.member_id WHERE d.id = $1', [deviceId]);
    if (!row) throw new HttpError(401, 'This computer is not registered with the server, or was removed.');
    if (Math.abs(now().getTime() - Number(timestamp)) > CLOCK_SKEW_MS) throw new HttpError(401, 'The request is too old or this computer\'s clock is wrong.');
    const url = new URL(c.req.url);
    const body = c.req.method === 'GET' ? '' : await c.req.text();
    if (!verify(row.sign_pub, requestSigningInput(c.req.method, `${url.pathname}${url.search}`, timestamp, body), signature)) {
      throw new HttpError(401, 'The request signature does not match this computer\'s key.');
    }
    c.set('principal', { memberId: row.member_id, deviceId, teamId: row.team_id, role: row.role, name: row.name });
    return next();
  });

  registerMembers(app, ctx);
  registerProjects(app, ctx);
  registerEntries(app, ctx);
  registerLive(app, ctx);
  registerChats(app, ctx);
  registerServerLog(app, ctx);

  return app;
}
