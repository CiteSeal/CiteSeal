import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  CLOCK_SKEW_MS,
  type ChatNotice,
  type ProviderNotice,
  type ErrorBody,
  type EventNotice,
  type LiveMessage as WireLiveMessage,
  MAX_REQUEST_BYTES,
  MAX_UNSIGNED_REQUEST_BYTES,
} from '../protocol/index.ts';
import { AuthError, type TokenVerifier } from './auth.ts';
import type { Db, Sql } from './db.ts';
import { newId, requestSigningInput, sha256Hex, verify } from './relay.ts';
import { register as registerChats } from './routes/chats.ts';
import {
  type App,
  createRouteContext,
  type DeviceRow,
  HttpError,
  log,
  type MemberRow,
  one,
  type Principal,
  type Role,
  type RouteContext,
  type Workspace,
} from './routes/context.ts';
import { register as registerEntries } from './routes/entries.ts';
import { register as registerEvents } from './routes/events.ts';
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

/** What the relay needs from whoever hosts it: this server for one workspace, the hosted service for many. */
export interface RelayDeps {
  db: Db;
  /** The link a new computer joins the workspace with, for this one-time token. */
  inviteLink(workspace: Workspace, token: string): string;
  /** The workspace's single sign-on, or null when it has none. `info` is told to desktops so they can start a sign-in. */
  sso(workspace: Workspace): { info: { issuer: string; clientId: string }; verify: TokenVerifier } | null;
  /** Read the caller's address from X-Forwarded-For. Only safe behind a reverse proxy that sets it. */
  trustForwardedFor?: boolean;
  /** How many log entries one request may carry, when the host allows more than the protocol's default. */
  maxEntriesPerRequest?: number;
  now?: () => Date;
  /** Waits between lock checks. Tests pass one that moves their clock instead of waiting. */
  sleep?: (ms: number) => Promise<void>;
  /** Shared between server processes when there is more than one. Defaults to one in memory. */
  live?: Live;
  /**
   * Someone lost access, called inside the same transaction as the change: a member's role went down
   * (`demotedTo`, owner to reviewer included), a member was removed, or a computer was removed. The
   * relay has already dropped its own keys for them; a host drops what it keeps for them on its side.
   */
  onAccessLost?: (sql: Sql, teamId: string, lost: AccessLost) => Promise<void>;
  /**
   * Routes of the host's own, registered after the relay's, behind the same signature check: they get
   * `c.get('principal')` and the context the relay's routes use. CiteSeal Cloud serves the workspace
   * AI provider setup this way.
   */
  routes?: (app: App, ctx: RouteContext) => void;
}
export type AccessLost =
  | { memberId: string; demotedTo: 'reviewer' | 'viewer' }
  | { memberId: string; removed: true }
  | { deviceId: string; memberId: string };

/** What this server is started with: one workspace, at its root. */
export interface AppDeps {
  db: Db;
  /** Checks a single sign-on token. Null when the server was set up without SSO. */
  verifyToken: TokenVerifier | null;
  /** Told to desktops so they can start an SSO sign-in. */
  sso: { issuer: string; clientId: string } | null;
  /** The address people reach the server at, used in invite links. */
  publicUrl: string;
  trustForwardedFor?: boolean;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  live?: LiveHub;
  /** See RelayDeps.onAccessLost. */
  onAccessLost?: RelayDeps['onAccessLost'];
  /** See RelayDeps.routes. */
  routes?: RelayDeps['routes'];
}

/**
 * Live messages (someone is typing, a model's answer as it is written) are passed straight from
 * one computer to the others that are connected at that moment. They are encrypted like everything
 * else, never stored, and lost if nobody is listening. This hub lives in one server process; to run
 * several processes, back it with something they share (Postgres LISTEN/NOTIFY, Redis).
 */
export interface LiveMessage extends WireLiveMessage {
  /**
   * Set for a notice from the server itself, sent as an SSE event of that name with no ciphertext:
   * "chat" says a session's lock or queue changed. Older apps listen only for "live" and skip it.
   */
  event?: 'chat';
  notice?: ChatNotice;
  /** Set for a notice about the workspace's AI provider setup: sent as a "provider" event to owners' and reviewers' computers. */
  providerNotice?: ProviderNotice;
  /** The project a live message or a session notice belongs to. Everything in a workspace goes through one channel, and each listener is sent its own projects' only. */
  projectId?: string;
  /** Set for a notice on a workspace's own channel, for GET /events. Each listener is sent only what its member may know. */
  change?: EventNotice;
}
export type { App, ChatNotice, DeviceRow, MemberRow, Principal, Role, RouteContext, Workspace };
export { HttpError, log, one };
/**
 * What the relay needs of a hub. A host with several running copies backs it with something they
 * share; `publish` may then answer later, with how many listeners it reached, and `subscribe` once
 * the listener is really attached, so that nothing published after that is missed. A hub that can
 * lose a listener without being asked to (its connection to what the copies share dropped) calls
 * `lost`, and the stream that was listening ends, so the computer on it connects again.
 */
export interface Live {
  subscribe(channel: string, listener: (m: LiveMessage) => void, lost?: () => void): (() => void) | Promise<() => void>;
  publish(channel: string, message: LiveMessage): number | Promise<number>;
}
/** The hub for one server process: listeners kept in memory. */
export class LiveHub implements Live {
  private readonly listeners = new Map<string, Set<(m: LiveMessage) => void>>();
  subscribe(channel: string, listener: (m: LiveMessage) => void): () => void {
    const set = this.listeners.get(channel) ?? new Set();
    this.listeners.set(channel, set);
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(channel);
    };
  }
  publish(channel: string, message: LiveMessage): number {
    const set = this.listeners.get(channel);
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
export async function ensureBootstrap(
  db: Db,
  opts: { teamName: string; ownerName: string; ownerEmail: string | null },
): Promise<string | null> {
  return db.tx(async (sql) => {
    if ((await sql.query('SELECT 1 FROM teams LIMIT 1')).rows.length > 0) return null;
    const at = new Date().toISOString();
    const teamId = newId('team');
    const ownerId = newId('mem');
    await sql.query('INSERT INTO teams (id, name, created_at) VALUES ($1,$2,$3)', [teamId, opts.teamName, at]);
    await sql.query('INSERT INTO members (id, team_id, name, email, role, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [
      ownerId,
      teamId,
      opts.ownerName,
      opts.ownerEmail,
      'owner',
      at,
    ]);
    const { token, hash } = newInviteToken();
    await sql.query(
      'INSERT INTO invites (token_sha256, member_id, created_by, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)',
      [hash, ownerId, 'system', at, new Date(Date.now() + 30 * 86_400_000).toISOString()],
    );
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
    await sql.query(
      'INSERT INTO invites (token_sha256, member_id, created_by, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)',
      [hash, owner.id, 'server-shell', at, new Date(Date.now() + 86_400_000).toISOString()],
    );
    await log(sql, owner.team_id, 'server-shell', 'invite.owner_recovery', { memberId: owner.id }, at);
    return token;
  });
}

/** How the relay answers when something is refused or goes wrong. A host uses the same for its own routes. */
export function onRelayError(
  err: Error,
  c: {
    req: { method: string; path: string };
    json: (body: ErrorBody, status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500) => Response;
  },
): Response {
  if (err instanceof HttpError)
    return c.json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  if (err instanceof AuthError) return c.json({ error: err.message }, 401);
  if (err instanceof z.ZodError) return c.json({ error: z.prettifyError(err) }, 400);
  console.error(`[server] ${c.req.method} ${c.req.path} failed`, err);
  return c.json({ error: 'Internal server error' }, 500);
}

/**
 * The relay as one workspace sees it, with the workspace's own address as its root. The host works
 * out which workspace a request is for and passes it as `env.workspace`; every query is scoped to it.
 */
export function createRelay(deps: RelayDeps): App {
  const { db } = deps;
  const now = () => deps.now?.() ?? new Date();
  const iso = () => now().toISOString();
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const app: App = new Hono();
  const live: Live = deps.live ?? new LiveHub();

  app.onError(onRelayError);
  const ctx = createRouteContext(deps, { now, iso, sleep, live });

  // Counted as the request is read, so a request that does not say how long it is is held to the same limit.
  const tooLarge = () => {
    throw new HttpError(413, 'Request too large.');
  };
  // Joining is open to computers that are not registered yet, and what they send is small.
  app.use('/join/*', bodyLimit({ maxSize: MAX_UNSIGNED_REQUEST_BYTES, onError: tooLarge }));
  app.use('/join', bodyLimit({ maxSize: MAX_UNSIGNED_REQUEST_BYTES, onError: tooLarge }));
  app.use('*', bodyLimit({ maxSize: MAX_REQUEST_BYTES, onError: tooLarge }));

  registerJoin(app, ctx);

  // ---------- everything below is signed by a registered computer ----------

  app.use('*', async (c, next) => {
    const w = c.env.workspace;
    const [scheme, credential] = (c.req.header('Authorization') ?? '').split(' ');
    const [deviceId, timestamp, signature] = (credential ?? '').split(':');
    if (scheme !== 'Device' || !deviceId || !timestamp || !signature)
      throw new HttpError(401, 'This request is not signed by a registered computer.');
    const row = await one<DeviceRow & { role: Role; name: string }>(
      db,
      'SELECT d.*, m.role, m.name FROM devices d JOIN members m ON m.team_id = d.team_id AND m.id = d.member_id WHERE d.team_id = $1 AND d.id = $2',
      [w.id, deviceId],
    );
    if (!row) throw new HttpError(401, 'This computer is not registered with the server, or was removed.');
    if (Math.abs(now().getTime() - Number(timestamp)) > CLOCK_SKEW_MS)
      throw new HttpError(401, "The request is too old or this computer's clock is wrong.");
    const url = new URL(c.req.url);
    const body = c.req.method === 'GET' ? '' : await c.req.text();
    if (
      !verify(
        row.sign_pub,
        requestSigningInput(c.req.method, `${url.pathname}${url.search}`, timestamp, body),
        signature,
      )
    ) {
      throw new HttpError(401, "The request signature does not match this computer's key.");
    }
    c.set('principal', { memberId: row.member_id, deviceId, teamId: w.id, role: row.role, name: row.name });
    return next();
  });

  registerMembers(app, ctx);
  registerProjects(app, ctx);
  registerEntries(app, ctx);
  registerLive(app, ctx);
  registerEvents(app, ctx);
  registerChats(app, ctx);
  registerServerLog(app, ctx);
  // The host's own routes, behind the same signature check, with the same context as the relay's.
  deps.routes?.(app, ctx);

  return app;
}

/** This server: the relay for its one workspace, at the root of its address. */
export function createApp(deps: AppDeps) {
  const { db } = deps;
  const publicUrl = deps.publicUrl.replace(/\/+$/, '');
  const sso = deps.verifyToken && deps.sso ? { info: deps.sso, verify: deps.verifyToken } : null;
  const relay = createRelay({
    db,
    inviteLink: (_w, token) => `${publicUrl}/join#${token}`,
    sso: () => sso,
    trustForwardedFor: deps.trustForwardedFor,
    now: deps.now,
    sleep: deps.sleep,
    live: deps.live,
    onAccessLost: deps.onAccessLost,
    routes: deps.routes,
  });
  const app = new Hono();
  app.onError(onRelayError);

  app.get('/healthz', async (c) => {
    await db.query('SELECT 1');
    return c.json({ ok: true });
  });

  // The workspace made when the server first started. It is never renamed or replaced, so it is read once.
  let workspace: Workspace | undefined;
  app.all('*', async (c) => {
    workspace ??= await one<Workspace>(db, 'SELECT id, name FROM teams ORDER BY created_at LIMIT 1');
    if (!workspace) return c.json({ error: 'This server has no workspace yet. Start it once to set it up.' }, 503);
    return relay.fetch(c.req.raw, { ...(c.env as object), workspace });
  });

  return app;
}
