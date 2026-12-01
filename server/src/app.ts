import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { AuthError, type TokenVerifier } from './auth.ts';
import type { Db, Sql } from './db.ts';
import {
  chainHash, deviceIdOf, entrySigningInput, GENESIS_HASH, isKeyOfType, newId, requestSigningInput, sha256Hex, verify, wrapSigningInput,
} from './relay.ts';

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

type Role = 'owner' | 'reviewer' | 'viewer';

interface Principal {
  memberId: string;
  deviceId: string;
  teamId: string;
  role: Role;
  name: string;
}

class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429;
  constructor(status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string) {
    super(message);
    this.status = status;
  }
}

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

const INVITE_DAYS = 7;
const MAX_LIVE_CHARS = 100_000;
const LIVE_PING_MS = 20_000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_ENTRY_CHARS = 400_000;
const MAX_CHAT_CHARS = 24_000_000;
/** How long a session lock lasts without being renewed. The holder renews it while its model runs. */
const LOCK_LEASE_MS = 60_000;
/** The longest one request waits for a session lock; a waiting request holds a database connection. The app asks again to wait longer. */
const MAX_LOCK_WAIT_MS = 10_000;
const LOCK_POLL_MS = 500;
/** After waiting this long, a message may be run by any writer, not only its sender. */
const QUEUE_FALLBACK_MS = 30_000;
/** One queued message, encrypted, and how many may wait in one session. */
const MAX_QUEUED_CHARS = 400_000;
const MAX_QUEUE_LENGTH = 100;
const MAX_CONFIG_CHARS = 100_000;

interface MemberRow { id: string; team_id: string; name: string; email: string | null; role: Role; subject: string | null; created_at: string }
interface DeviceRow { id: string; member_id: string; sign_pub: string; dh_pub: string; created_at: string }
interface EntryRow {
  project_id: string; seq: string; id: string; device_id: string; member_id: string; ciphertext: string; sig: string;
  received_at: string; prev_hash: string; hash: string;
}

const key = z.string().min(40).max(400);
const blob = (max: number) => z.string().min(1).max(max);
/** How many log entries one request may carry. */
const MAX_ENTRIES_PER_REQUEST = 200;
const wrappedKey = z.object({ deviceId: z.string(), wrapped: blob(2000), sig: blob(200) });
const joinKeys = z.object({ signPub: key, dhPub: key });

/** Rows grouped by their project_id, each group in the order the rows came. */
function groupBy<T extends { project_id: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(r.project_id, [...(out.get(r.project_id) ?? []), r]);
  return out;
}

/** The first row a query returns, if any. */
async function one<T = Record<string, unknown>>(sql: Sql, text: string, params?: unknown[]): Promise<T | undefined> {
  return (await sql.query<T>(text, params)).rows[0];
}

async function log(sql: Sql, teamId: string, actor: string, action: string, detail: Record<string, unknown>, at: string): Promise<void> {
  await sql.query('INSERT INTO server_log (team_id, at, actor, action, detail) VALUES ($1,$2,$3,$4,$5)', [teamId, at, actor, action, JSON.stringify(detail)]);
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
  const app = new Hono<{ Variables: { principal: Principal } }>();
  const live = deps.live ?? new LiveHub();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof AuthError) return c.json({ error: err.message }, 401);
    if (err instanceof z.ZodError) return c.json({ error: z.prettifyError(err) }, 400);
    console.error(`[server] ${c.req.method} ${c.req.path} failed`, err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  const inviteLink = (token: string) => `${deps.publicUrl.replace(/\/+$/, '')}/join#${token}`;

  // ---------- open endpoints ----------

  app.get('/healthz', async (c) => {
    await db.query('SELECT 1');
    return c.json({ ok: true });
  });

  app.get('/info', async (c) => {
    const team = await one<{ name: string }>(db, 'SELECT name FROM teams ORDER BY created_at LIMIT 1');
    return c.json({ service: 'citeseal', protocol: 1, team: team?.name ?? null, sso: deps.sso });
  });

  // What a person sees if they open an invite link in a browser instead of pasting it into the app.
  app.get('/join', (c) => c.html(
    '<!doctype html><meta charset="utf-8"><title>Join the workspace</title>' +
    '<body style="font:16px/1.5 system-ui;max-width:34rem;margin:4rem auto;padding:0 1rem">' +
    '<h1 style="font-size:1.4rem">Join this workspace</h1>' +
    '<p>Copy the whole address of this page, then open <strong>CiteSeal</strong> on your computer, go to ' +
    '<strong>Settings &rsaquo; Workspace server</strong> and paste it under <strong>Invite link</strong>.</p>' +
    '<p style="color:#666">The link works once. This page did not receive the secret part of it.</p></body>',
  ));

  const registerDevice = async (sql: Sql, member: MemberRow, keys: z.infer<typeof joinKeys>, how: string) => {
    if (!isKeyOfType(keys.signPub, 'ed25519') || !isKeyOfType(keys.dhPub, 'x25519')) throw new HttpError(400, 'The computer\'s public keys are not valid.');
    const id = deviceIdOf(keys.signPub, keys.dhPub);
    const existing = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE id = $1', [id]);
    if (existing && existing.member_id !== member.id) throw new HttpError(409, 'This computer is already registered to another member.');
    if (!existing) {
      await sql.query('INSERT INTO devices (id, member_id, sign_pub, dh_pub, created_at) VALUES ($1,$2,$3,$4,$5)', [id, member.id, keys.signPub, keys.dhPub, iso()]);
      await log(sql, member.team_id, member.id, 'device.join', { deviceId: id, how }, iso());
    }
    const team = await one<{ name: string }>(sql, 'SELECT name FROM teams WHERE id = $1', [member.team_id]);
    return { memberId: member.id, deviceId: id, name: member.name, role: member.role, team: team!.name };
  };

  app.post('/join', async (c) => {
    const input = joinKeys.extend({ invite: z.string().min(20).max(200), name: z.string().trim().max(200).optional() }).parse(await c.req.json());
    return c.json(await db.tx(async (sql) => {
      const invite = await one<{ member_id: string; expires_at: string; used_at: string | null }>(sql,
        'SELECT member_id, expires_at, used_at FROM invites WHERE token_sha256 = $1 FOR UPDATE', [sha256Hex(input.invite)]);
      if (!invite || invite.used_at || invite.expires_at < iso()) throw new HttpError(403, 'This invite link is not valid. It may have been used already or have expired; ask for a new one.');
      const member = await one<MemberRow>(sql, 'SELECT * FROM members WHERE id = $1', [invite.member_id]);
      if (!member) throw new HttpError(403, 'This invite link is not valid.');
      if (input.name && member.name === '') {
        await sql.query('UPDATE members SET name = $1 WHERE id = $2', [input.name, member.id]);
        member.name = input.name;
      }
      await sql.query('UPDATE invites SET used_at = $1 WHERE token_sha256 = $2', [iso(), sha256Hex(input.invite)]);
      return registerDevice(sql, member, input, 'invite');
    }), 201);
  });

  app.post('/join/sso', async (c) => {
    if (!deps.verifyToken) throw new HttpError(404, 'This server was not set up for single sign-on. Ask an owner for an invite link.');
    const input = joinKeys.extend({ idToken: z.string().min(20) }).parse(await c.req.json());
    const identity = await deps.verifyToken(input.idToken);
    return c.json(await db.tx(async (sql) => {
      let member = await one<MemberRow>(sql, 'SELECT * FROM members WHERE subject = $1', [identity.subject]);
      if (!member) {
        // First sign-in: an owner must already have invited this email address.
        member = await one<MemberRow>(sql, 'SELECT * FROM members WHERE lower(email) = $1 AND subject IS NULL', [identity.email]);
        if (!member) throw new HttpError(403, `${identity.email} has not been invited to this workspace. Ask an owner to invite that address.`);
        await sql.query('UPDATE members SET subject = $1, name = CASE WHEN name = \'\' THEN $2 ELSE name END WHERE id = $3', [identity.subject, identity.name, member.id]);
        if (member.name === '') member.name = identity.name;
      }
      return registerDevice(sql, member, input, 'sso');
    }), 201);
  });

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

  const requireRole = (p: Principal, ...roles: Role[]) => {
    if (!roles.includes(p.role)) throw new HttpError(403, `This needs the ${roles.join(' or ')} role; you are a ${p.role}.`);
  };

  /** The project, if it is in the caller's team and the caller is a member of it. */
  const requireProject = async (sql: Sql, p: Principal, projectId: string, lock = false) => {
    const project = await one<{ id: string; team_id: string; created_by: string; created_at: string }>(sql,
      `SELECT * FROM projects WHERE id = $1 AND team_id = $2${lock ? ' FOR UPDATE' : ''}`, [projectId, p.teamId]);
    const member = project && (await one(sql, 'SELECT 1 FROM project_members WHERE project_id = $1 AND member_id = $2', [projectId, p.memberId]));
    // The same answer for "no such project" and "not yours", so ids cannot be probed.
    if (!project || !member) throw new HttpError(404, 'Project not found, or you are not a member of it.');
    return project;
  };

  /** Store keys wrapped for computers that belong to members of the project. Each must be signed by the caller's computer. */
  const storeKeys = async (sql: Sql, p: Principal, projectId: string, keys: z.infer<typeof wrappedKey>[]) => {
    const signer = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE id = $1', [p.deviceId]);
    for (const k of keys) {
      const target = await one<{ member_id: string }>(sql,
        'SELECT d.member_id FROM devices d JOIN project_members pm ON pm.member_id = d.member_id AND pm.project_id = $1 WHERE d.id = $2', [projectId, k.deviceId]);
      if (!target) throw new HttpError(400, `Computer ${k.deviceId} does not belong to a member of this project.`);
      if (!verify(signer!.sign_pub, wrapSigningInput(projectId, k.deviceId, k.wrapped), k.sig)) throw new HttpError(400, 'A wrapped key is not signed by this computer.');
      await sql.query(
        `INSERT INTO project_keys (project_id, device_id, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (project_id, device_id) DO UPDATE SET wrapped = EXCLUDED.wrapped, wrapped_by = EXCLUDED.wrapped_by, sig = EXCLUDED.sig, created_at = EXCLUDED.created_at`,
        [projectId, k.deviceId, k.wrapped, p.deviceId, k.sig, iso()]);
    }
  };

  /**
   * Someone lost write access (made a viewer, taken off a project, removed): drop the session keys
   * wrapped for their computers, and mark those sessions so a writer makes a new key. What they
   * already decrypted stays with them; a new key keeps them out of settings saved from now on.
   */
  const revokeChatKeys = async (sql: Sql, who: { memberId: string; projectId?: string } | { deviceId: string }) => {
    const hit = ('deviceId' in who
      ? await sql.query<{ chat_id: string }>('DELETE FROM chat_keys WHERE device_id = $1 RETURNING chat_id', [who.deviceId])
      : await sql.query<{ chat_id: string }>(
        `DELETE FROM chat_keys WHERE device_id IN (SELECT id FROM devices WHERE member_id = $1)
         ${who.projectId ? 'AND chat_id IN (SELECT id FROM chats WHERE project_id = $2)' : ''} RETURNING chat_id`,
        who.projectId ? [who.memberId, who.projectId] : [who.memberId])).rows.map((r) => r.chat_id);
    if (hit.length > 0) await sql.query('UPDATE chats SET rekey_needed_at = $1 WHERE id = ANY($2) AND rekey_needed_at IS NULL', [iso(), [...new Set(hit)]]);
  };

  app.get('/me', (c) => c.json(c.get('principal')));

  // ---------- members, computers and invites ----------

  const membersFor = async (p: Principal) => {
    const members = (await db.query<MemberRow>('SELECT * FROM members WHERE team_id = $1 ORDER BY created_at, id', [p.teamId])).rows;
    const devices = (await db.query<DeviceRow>(
      'SELECT d.* FROM devices d JOIN members m ON m.id = d.member_id WHERE m.team_id = $1 ORDER BY d.created_at, d.id', [p.teamId])).rows;
    return members.map((m) => {
      const own = devices.filter((d) => d.member_id === m.id);
      return {
        id: m.id, name: m.name, email: m.email ?? '', role: m.role, status: own.length > 0 ? 'active' : 'invited',
        devices: own.map((d) => ({ id: d.id, signPub: d.sign_pub, dhPub: d.dh_pub, createdAt: d.created_at })),
      };
    });
  };
  app.get('/members', async (c) => c.json(await membersFor(c.get('principal'))));

  /** Invite a new member, or (memberId) get a link that adds another computer for an existing one. */
  app.post('/invites', async (c) => {
    const p = c.get('principal');
    const input = z.union([
      z.object({ memberId: z.string() }),
      z.object({ name: z.string().trim().min(1).max(MAX_ENTRIES_PER_REQUEST), email: z.email().optional(), role: z.enum(['owner', 'reviewer', 'viewer']) }),
    ]).parse(await c.req.json());
    const result = await db.tx(async (sql) => {
      let memberId: string;
      if ('memberId' in input) {
        // Anyone may add a computer for themselves; adding one for someone else is an owner's call.
        if (input.memberId !== p.memberId) requireRole(p, 'owner');
        const m = await one(sql, 'SELECT 1 FROM members WHERE id = $1 AND team_id = $2', [input.memberId, p.teamId]);
        if (!m) throw new HttpError(404, 'Member not found.');
        memberId = input.memberId;
      } else {
        requireRole(p, 'owner');
        const email = input.email?.toLowerCase() ?? null;
        if (email && (await sql.query('SELECT 1 FROM members WHERE team_id = $1 AND lower(email) = $2', [p.teamId, email])).rows.length > 0) {
          throw new HttpError(409, 'Someone with that email address is already in this workspace.');
        }
        memberId = newId('mem');
        await sql.query('INSERT INTO members (id, team_id, name, email, role, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [memberId, p.teamId, input.name, email, input.role, iso()]);
        await log(sql, p.teamId, p.memberId, 'member.invite', { memberId, role: input.role }, iso());
      }
      const { token, hash } = newInviteToken();
      const expiresAt = new Date(now().getTime() + INVITE_DAYS * 86_400_000).toISOString();
      await sql.query('INSERT INTO invites (token_sha256, member_id, created_by, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)', [hash, memberId, p.memberId, iso(), expiresAt]);
      await log(sql, p.teamId, p.memberId, 'invite.create', { memberId }, iso());
      return { memberId, link: inviteLink(token), expiresAt };
    });
    return c.json(result, 201);
  });

  app.patch('/members/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const input = z.object({ name: z.string().trim().min(1).max(200).optional(), role: z.enum(['owner', 'reviewer', 'viewer']).optional() }).parse(await c.req.json());
    await db.tx(async (sql) => {
      const m = await one<MemberRow>(sql, 'SELECT * FROM members WHERE id = $1 AND team_id = $2 FOR UPDATE', [c.req.param('id'), p.teamId]);
      if (!m) throw new HttpError(404, 'Member not found.');
      if (m.role === 'owner' && input.role && input.role !== 'owner') {
        const owners = (await sql.query("SELECT 1 FROM members WHERE team_id = $1 AND role = 'owner'", [p.teamId])).rows.length;
        if (owners === 1) throw new HttpError(409, 'A workspace needs at least one owner.');
      }
      if (input.role === 'viewer' && m.role !== 'viewer') await revokeChatKeys(sql, { memberId: m.id });
      await sql.query('UPDATE members SET name = $1, role = $2 WHERE id = $3', [input.name ?? m.name, input.role ?? m.role, m.id]);
      await log(sql, p.teamId, p.memberId, 'member.update', { memberId: m.id, role: input.role ?? m.role }, iso());
    });
    return c.json({ ok: true });
  });

  /** Removes the member, their computers and every project key wrapped for them. They keep what they already downloaded. */
  app.delete('/members/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const id = c.req.param('id');
    if (id === p.memberId) throw new HttpError(409, 'Ask another owner to remove you.');
    await db.tx(async (sql) => {
      if ((await sql.query('SELECT 1 FROM members WHERE id = $1 AND team_id = $2', [id, p.teamId])).rows.length > 0) await revokeChatKeys(sql, { memberId: id });
      const gone = (await sql.query('DELETE FROM members WHERE id = $1 AND team_id = $2 RETURNING id', [id, p.teamId])).rows;
      if (gone.length === 0) throw new HttpError(404, 'Member not found.');
      await log(sql, p.teamId, p.memberId, 'member.remove', { memberId: id }, iso());
    });
    return c.json({ ok: true });
  });

  /** Remove one computer: a member's own, or anyone's by an owner. Its wrapped keys go with it. */
  app.delete('/devices/:id', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('id');
    // So nobody removes the computer they are sitting at and, with it, a workspace's last owner computer.
    if (id === p.deviceId) throw new HttpError(409, 'A computer cannot remove itself. Do it from another computer, or ask an owner.');
    await db.tx(async (sql) => {
      const device = await one<DeviceRow>(sql,
        'SELECT d.* FROM devices d JOIN members m ON m.id = d.member_id WHERE m.team_id = $1 AND d.id = $2 FOR UPDATE OF d', [p.teamId, id]);
      if (!device) throw new HttpError(404, 'Computer not found.');
      if (device.member_id !== p.memberId) requireRole(p, 'owner');
      await revokeChatKeys(sql, { deviceId: id });
      await sql.query('DELETE FROM devices WHERE id = $1', [id]);
      await log(sql, p.teamId, p.memberId, 'device.remove', { deviceId: id, memberId: device.member_id }, iso());
    });
    return c.json({ ok: true });
  });

  // ---------- projects and their keys ----------

  const projectsFor = async (p: Principal) => {
    const projects = (await db.query<{ id: string; created_by: string; created_at: string }>(
      `SELECT pr.* FROM projects pr JOIN project_members pm ON pm.project_id = pr.id AND pm.member_id = $1
       WHERE pr.team_id = $2 ORDER BY pr.created_at, pr.id`, [p.memberId, p.teamId])).rows;
    // Each project's members, keys and log head, fetched for all of them at once and grouped here.
    const ids = projects.map((pr) => pr.id);
    const membersOf = groupBy((await db.query<{ project_id: string; member_id: string }>(
      'SELECT project_id, member_id FROM project_members WHERE project_id = ANY($1) ORDER BY member_id', [ids])).rows);
    const keysOf = groupBy((await db.query<{ project_id: string; device_id: string; wrapped: string; wrapped_by: string; sig: string }>(
      'SELECT project_id, device_id, wrapped, wrapped_by, sig FROM project_keys WHERE project_id = ANY($1)', [ids])).rows);
    const headSeqOf = new Map((await db.query<{ project_id: string; seq: string }>(
      'SELECT project_id, max(seq) AS seq FROM entries WHERE project_id = ANY($1) GROUP BY project_id', [ids])).rows.map((r) => [r.project_id, r.seq]));
    const out = [];
    for (const pr of projects) {
      const members = membersOf.get(pr.id) ?? [];
      const keys = keysOf.get(pr.id) ?? [];
      const mine = keys.find((k) => k.device_id === p.deviceId);
      const head = headSeqOf.has(pr.id) ? { seq: headSeqOf.get(pr.id)! } : undefined;
      out.push({
        id: pr.id, createdBy: pr.created_by, createdAt: pr.created_at, memberIds: members.map((m) => m.member_id),
        key: mine ? { wrapped: mine.wrapped, wrappedBy: mine.wrapped_by, sig: mine.sig } : null,
        // So a member's computer can see which teammates' computers still need the key.
        devicesWithKey: keys.map((k) => k.device_id).sort(),
        headSeq: Number(head?.seq ?? 0),
      });
    }
    return out;
  };
  app.get('/projects', async (c) => c.json(await projectsFor(c.get('principal'))));

  /**
   * Members and the caller's projects in one answer, for a computer catching up. The answer carries
   * an ETag; a computer that sends it back (If-None-Match) while nothing has changed gets "not
   * modified" and no body. A project's entry in the answer includes how far its log has got, so a
   * new log entry counts as a change.
   */
  app.get('/sync', async (c) => {
    const p = c.get('principal');
    const body = JSON.stringify({ members: await membersFor(p), projects: await projectsFor(p) });
    const etag = `"${sha256Hex(body)}"`;
    if (c.req.header('If-None-Match') === etag) return c.body(null, 304, { ETag: etag });
    return c.body(body, 200, { 'Content-Type': 'application/json', ETag: etag });
  });

  /**
   * How much the workspace holds, and its limits, so a computer can tell before moving a project here
   * whether it fits. A server you run yourself sets no limits.
   */
  app.get('/usage', async (c) => {
    const team = c.get('principal').teamId;
    const entries = Number((await one<{ n: string }>(db,
      'SELECT count(*) AS n FROM entries e JOIN projects p ON p.id = e.project_id WHERE p.team_id = $1', [team]))?.n ?? 0);
    const chatBytes = Number((await one<{ n: string | null }>(db,
      'SELECT sum(length(c.head) + length(c.body)) AS n FROM chats c JOIN projects p ON p.id = c.project_id WHERE p.team_id = $1', [team]))?.n ?? 0);
    return c.json({ entries, chatBytes, maxEntriesPerRequest: MAX_ENTRIES_PER_REQUEST, limits: { entries: null, chatBytes: null, projects: null } });
  });

  app.post('/projects', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner', 'reviewer');
    const input = z.object({ id: z.string().regex(/^proj_[0-9a-f]{8,40}$/), keys: z.array(wrappedKey).min(1).max(50) }).parse(await c.req.json());
    await db.tx(async (sql) => {
      if ((await sql.query('SELECT 1 FROM projects WHERE id = $1', [input.id])).rows.length > 0) throw new HttpError(409, 'A project with this id already exists.');
      await sql.query('INSERT INTO projects (id, team_id, created_by, created_at) VALUES ($1,$2,$3,$4)', [input.id, p.teamId, p.memberId, iso()]);
      await sql.query('INSERT INTO project_members (project_id, member_id) VALUES ($1,$2)', [input.id, p.memberId]);
      if (!input.keys.some((k) => k.deviceId === p.deviceId)) throw new HttpError(400, 'The project key must be wrapped for the computer creating the project.');
      await storeKeys(sql, p, input.id, input.keys);
      await log(sql, p.teamId, p.memberId, 'project.create', { projectId: input.id }, iso());
    });
    return c.json({ id: input.id }, 201);
  });

  /** Delete a project for everyone: its members, keys, log and conversations go with it. */
  app.delete('/projects/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const projectId = c.req.param('id');
    await db.tx(async (sql) => {
      await requireProject(sql, p, projectId, true);
      await sql.query('DELETE FROM projects WHERE id = $1', [projectId]);
      await log(sql, p.teamId, p.memberId, 'project.delete', { projectId }, iso());
    });
    return c.json({ ok: true });
  });

  /** Set who is in a project. Keys for the computers of anyone newly added come in the same request. */
  app.put('/projects/:id/members', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const projectId = c.req.param('id');
    const input = z.object({ memberIds: z.array(z.string()).min(1).max(500), keys: z.array(wrappedKey).max(500).default([]) }).parse(await c.req.json());
    await db.tx(async (sql) => {
      await requireProject(sql, p, projectId, true);
      const wanted = [...new Set(input.memberIds)];
      const known = (await sql.query<{ id: string }>('SELECT id FROM members WHERE team_id = $1 AND id = ANY($2)', [p.teamId, wanted])).rows;
      if (known.length !== wanted.length) throw new HttpError(400, 'One of those members is not in this workspace.');
      const before = (await sql.query<{ member_id: string }>('SELECT member_id FROM project_members WHERE project_id = $1', [projectId])).rows.map((r) => r.member_id);
      const removed = before.filter((id) => !wanted.includes(id));
      const added = wanted.filter((id) => !before.includes(id));
      for (const id of added) await sql.query('INSERT INTO project_members (project_id, member_id) VALUES ($1,$2)', [projectId, id]);
      for (const id of removed) {
        await sql.query('DELETE FROM project_members WHERE project_id = $1 AND member_id = $2', [projectId, id]);
        await sql.query('DELETE FROM project_keys WHERE project_id = $1 AND device_id IN (SELECT id FROM devices WHERE member_id = $2)', [projectId, id]);
        await revokeChatKeys(sql, { memberId: id, projectId });
      }
      await storeKeys(sql, p, projectId, input.keys);
      await log(sql, p.teamId, p.memberId, 'project.members', { projectId, added, removed }, iso());
    });
    return c.json({ ok: true });
  });

  /** Any member's computer may pass the key on to another computer of a project member (a teammate's new laptop, say). */
  app.post('/projects/:id/keys', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const input = z.object({ keys: z.array(wrappedKey).min(1).max(500) }).parse(await c.req.json());
    await db.tx(async (sql) => {
      await requireProject(sql, p, projectId, true);
      await storeKeys(sql, p, projectId, input.keys);
    });
    return c.json({ ok: true });
  });

  // ---------- the encrypted log ----------

  app.post('/projects/:id/entries', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const input = z.object({
      entries: z.array(z.object({ id: z.string().min(8).max(120), ciphertext: blob(MAX_ENTRY_CHARS), sig: blob(200) })).min(1).max(200),
    }).parse(await c.req.json());
    const signer = await one<DeviceRow>(db, 'SELECT * FROM devices WHERE id = $1', [p.deviceId]);
    const results = await db.tx(async (sql) => {
      // The row lock makes arrival order, and so the chain, the same for everyone.
      await requireProject(sql, p, projectId, true);
      const last = await one<EntryRow>(sql, 'SELECT * FROM entries WHERE project_id = $1 ORDER BY seq DESC LIMIT 1', [projectId]);
      let seq = Number(last?.seq ?? 0);
      let prev = last?.hash ?? GENESIS_HASH;
      const out: { id: string; seq: number; hash: string; duplicate: boolean }[] = [];
      // Entries already stored under these ids; those added below join them, so a repeat within one request is a duplicate too.
      const stored = new Map<string, { ciphertext: string; seq: number | string; hash: string }>(
        (await sql.query<EntryRow>('SELECT * FROM entries WHERE project_id = $1 AND id = ANY($2)', [projectId, input.entries.map((e) => e.id)])).rows.map((r) => [r.id, r]));
      for (const e of input.entries) {
        const dup = stored.get(e.id);
        if (dup) {
          // A retry after a lost reply. The same id with different content is refused.
          if (dup.ciphertext !== e.ciphertext) throw new HttpError(409, `Entry ${e.id} already exists with different content.`);
          out.push({ id: e.id, seq: Number(dup.seq), hash: dup.hash, duplicate: true });
          continue;
        }
        if (!verify(signer!.sign_pub, entrySigningInput(projectId, e.id, e.ciphertext), e.sig)) throw new HttpError(400, `Entry ${e.id} is not signed by this computer.`);
        seq += 1;
        const hash = chainHash(prev, { projectId, seq, id: e.id, deviceId: p.deviceId, ciphertext: e.ciphertext, sig: e.sig });
        await sql.query(
          `INSERT INTO entries (project_id, seq, id, device_id, member_id, ciphertext, sig, received_at, prev_hash, hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [projectId, seq, e.id, p.deviceId, p.memberId, e.ciphertext, e.sig, iso(), prev, hash]);
        stored.set(e.id, { ciphertext: e.ciphertext, seq, hash });
        prev = hash;
        out.push({ id: e.id, seq, hash, duplicate: false });
      }
      return out;
    });
    return c.json({ results }, 201);
  });

  app.get('/projects/:id/entries', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const q = z.object({ after: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(c.req.query());
    await requireProject(db, p, projectId);
    const rows = (await db.query<EntryRow>('SELECT * FROM entries WHERE project_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [projectId, q.after, q.limit])).rows;
    // The address this computer is calling from, as the server sees it. The desktops record it in
    // their own (encrypted) entries; the server keeps no readable record of who read what.
    const forwarded = deps.trustForwardedFor ? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() : undefined;
    const socket = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;
    return c.json({
      seenFrom: forwarded || socket || null,
      entries: rows.map((r) => ({
        seq: Number(r.seq), id: r.id, deviceId: r.device_id, memberId: r.member_id, ciphertext: r.ciphertext, sig: r.sig,
        receivedAt: r.received_at, prevHash: r.prev_hash, hash: r.hash,
      })),
    });
  });

  // ---------- live messages: passed on, never stored ----------

  app.post('/projects/:id/live', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const input = z.object({ ciphertext: blob(MAX_LIVE_CHARS) }).parse(await c.req.json());
    await requireProject(db, p, projectId);
    const delivered = live.publish(projectId, { deviceId: p.deviceId, memberId: p.memberId, ciphertext: input.ciphertext, at: iso() });
    return c.json({ delivered });
  });

  /** A stream of the project's live messages for as long as the connection stays open. */
  app.get('/projects/:id/live', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    await requireProject(db, p, projectId);
    return streamSSE(c, async (stream) => {
      const waiting: LiveMessage[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = live.subscribe(projectId, (m) => {
        // A computer does not need its own messages back. Notices about sessions go to everyone, the cause included.
        if (m.deviceId === p.deviceId && !m.notice) return;
        waiting.push(m);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => { open = false; wake?.(); });
      await stream.writeSSE({ event: 'ready', data: '{}' });
      try {
        while (open) {
          while (waiting.length > 0) { const m = waiting.shift()!; await stream.writeSSE(m.notice ? { event: 'chat', data: JSON.stringify(m.notice) } : { event: 'live', data: JSON.stringify(m) }); }
          const timedOut = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(true), LIVE_PING_MS);
            wake = () => { clearTimeout(timer); resolve(false); };
          });
          wake = null;
          if (!open) break;
          if (timedOut) {
            // Someone removed from the project stops receiving at the next ping at the latest.
            await requireProject(db, p, projectId);
            await stream.writeSSE({ event: 'ping', data: '{}' });
          }
        }
      } catch (err) {
        // Membership ended or the connection dropped; logged in case it was something else.
        console.debug(`[live] stream for project ${projectId} ended`, err);
      } finally {
        unsubscribe();
      }
    });
  });


  // ---------- encrypted conversations ----------

  interface ChatRow {
    id: string; project_id: string; member_id: string; head: string; body: string; updated_at: string;
    shared: boolean; version: number; config: string | null; config_version: number; key_epoch: number;
    rekey_needed_at: string | null;
  }
  interface LockRow { chat_id: string; member_id: string; device_id: string; token: string; acquired_at: string; expires_at: string }

  /** Owners and reviewers write; viewers only read. */
  const isWriter = (p: Principal) => p.role === 'owner' || p.role === 'reviewer';
  /** Who may add to a session: its starter, or any writer once it is shared. */
  const canWrite = (p: Principal, chat: ChatRow) => isWriter(p) && (chat.member_id === p.memberId || chat.shared);

  /** Sent after the transaction commits, as a hint: apps also read the queue and the lock themselves. */
  const notify = (chat: ChatRow, p: Principal, change: ChatNotice['change']) => {
    const at = iso();
    live.publish(chat.project_id, { deviceId: p.deviceId, memberId: p.memberId, ciphertext: '', at, event: 'chat', notice: { kind: 'chat', chatId: chat.id, change, at } });
  };
  /** Put what a lock had taken and not finished back in the queue, waiting from `at`. */
  const requeue = (sql: Sql, chatId: string, at: string) =>
    sql.query("UPDATE chat_queue SET state = 'queued', taken_token = NULL, taken_at = NULL, queued_at = $2 WHERE chat_id = $1 AND state = 'taken'", [chatId, at]);

  /**
   * The session, locked for the rest of the transaction, with its lock. A lease that has run out is
   * cleared here, in the request that finds it, and what its holder had taken goes back in the queue,
   * so the next holder carries on where the run stopped. Nothing sweeps in the background.
   */
  const settle = async (sql: Sql, p: Principal, chatId: string) => {
    const chat = await one<ChatRow>(sql, 'SELECT * FROM chats WHERE id = $1 FOR UPDATE', [chatId]);
    if (!chat) throw new HttpError(404, 'Conversation not found.');
    await requireProject(sql, p, chat.project_id);
    let lock: LockRow | null = (await one<LockRow>(sql, 'SELECT * FROM chat_locks WHERE chat_id = $1', [chatId])) ?? null;
    if (lock && lock.expires_at <= iso()) {
      await sql.query('DELETE FROM chat_locks WHERE chat_id = $1', [chatId]);
      // It waits again from the moment the lease ended, not from when this request noticed.
      await requeue(sql, chatId, lock.expires_at);
      lock = null;
    }
    return { chat, lock };
  };
  const lockView = (lock: LockRow | null) => (lock ? { memberId: lock.member_id, deviceId: lock.device_id, acquiredAt: lock.acquired_at, expiresAt: lock.expires_at } : null);
  /** The caller's lock, by its token. */
  const requireLock = (p: Principal, lock: LockRow | null, token: string | undefined) => {
    if (!lock || !token || lock.token !== token || lock.device_id !== p.deviceId) {
      throw new HttpError(409, 'This computer does not hold the session lock, or it ran out. Get the lock again.');
    }
  };

  /** Save the conversation. A shared one is saved only by the computer holding its lock, and only from the latest copy. */
  app.put('/chats/:id', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('id');
    const input = z.object({
      projectId: z.string(), head: blob(20_000), body: blob(MAX_CHAT_CHARS),
      /** The version this save was made from. Refused when someone has saved since. */
      version: z.number().int().min(0).optional(),
      lockToken: z.string().max(100).optional(),
    }).parse(await c.req.json());
    const version = await db.tx(async (sql) => {
      await requireProject(sql, p, input.projectId);
      if (!isWriter(p)) throw new HttpError(403, 'Viewers cannot start or add to a review.');
      const exists = (await sql.query('SELECT 1 FROM chats WHERE id = $1', [id])).rows.length > 0;
      if (!exists) {
        await sql.query('INSERT INTO chats (id, project_id, member_id, head, body, updated_at, version) VALUES ($1,$2,$3,$4,$5,$6,1)', [id, input.projectId, p.memberId, input.head, input.body, iso()]);
        return 1;
      }
      const { chat, lock } = await settle(sql, p, id);
      if (chat.project_id !== input.projectId || !canWrite(p, chat)) throw new HttpError(403, 'Only the person who started this review can add to it.');
      if (chat.shared) requireLock(p, lock, input.lockToken);
      if (input.version !== undefined && input.version !== chat.version) {
        throw new HttpError(409, 'Someone saved this session since this copy was read. Read it again before saving.');
      }
      await sql.query('UPDATE chats SET head = $1, body = $2, updated_at = $3, version = version + 1 WHERE id = $4', [input.head, input.body, iso(), id]);
      return chat.version + 1;
    });
    return c.json({ ok: true, version });
  });

  app.get('/projects/:id/chats', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    await requireProject(db, p, projectId);
    const rows = (await db.query<{ id: string; member_id: string; head: string; updated_at: string; shared: boolean }>(
      'SELECT id, member_id, head, updated_at, shared FROM chats WHERE project_id = $1 ORDER BY updated_at DESC', [projectId])).rows;
    return c.json(rows.map((r) => ({ id: r.id, memberId: r.member_id, head: r.head, updatedAt: r.updated_at, shared: r.shared })));
  });

  app.get('/chats/:id', async (c) => {
    const p = c.get('principal');
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      // The session key is offered only to a writer's computer it was wrapped for.
      const mine = isWriter(p) ? (await one<{ wrapped: string; wrapped_by: string; sig: string; epoch: number }>(sql,
        'SELECT wrapped, wrapped_by, sig, epoch FROM chat_keys WHERE chat_id = $1 AND device_id = $2', [chat.id, p.deviceId])) : undefined;
      const writers = isWriter(p) ? (await sql.query<{ device_id: string }>('SELECT device_id FROM chat_keys WHERE chat_id = $1 AND epoch = $2', [chat.id, chat.key_epoch])).rows.map((r) => r.device_id).sort() : [];
      return {
        id: chat.id, projectId: chat.project_id, memberId: chat.member_id, head: chat.head, body: chat.body, updatedAt: chat.updated_at,
        shared: chat.shared, version: chat.version, canWrite: canWrite(p, chat), lock: lockView(lock),
        ...(isWriter(p) ? {
          config: chat.config, configVersion: chat.config_version, keyEpoch: chat.key_epoch, rekeyNeeded: chat.rekey_needed_at !== null,
          key: mine && mine.epoch === chat.key_epoch ? { wrapped: mine.wrapped, wrappedBy: mine.wrapped_by, sig: mine.sig } : null,
          /** Computers that already hold this epoch's key, so a writer can see whose are missing. */
          keyHolders: writers,
        } : {}),
      };
    });
    return c.json(out);
  });

  /** Open a session to the project's other writers, or close it to them again. Only its starter can. */
  app.patch('/chats/:id', async (c) => {
    const p = c.get('principal');
    const input = z.object({ shared: z.boolean() }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (chat.member_id !== p.memberId) throw new HttpError(403, 'Only the person who started this session can share it.');
      await sql.query('UPDATE chats SET shared = $1 WHERE id = $2', [input.shared, chat.id]);
      return chat;
    });
    notify(chat, p, 'settings');
    return c.json({ ok: true, shared: input.shared });
  });

  const chatKey = z.object({ deviceId: z.string(), wrapped: blob(2000), sig: blob(200) });
  /**
   * Store the session key wrapped for writers' computers. With a higher epoch it is a new key: the
   * old wraps are dropped and the settings, encrypted with the new key, must come in the same request.
   */
  app.put('/chats/:id/keys', async (c) => {
    const p = c.get('principal');
    const input = z.object({
      epoch: z.number().int().min(1), keys: z.array(chatKey).min(1).max(500),
      config: blob(MAX_CONFIG_CHARS).optional(), configVersion: z.number().int().min(0).optional(),
    }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, 'Only the project\'s owners and reviewers can hold a shared session\'s key.');
      const fresh = input.epoch === chat.key_epoch + 1;
      if (!fresh && input.epoch !== chat.key_epoch) {
        throw new HttpError(409, `The session key is at epoch ${chat.key_epoch}; a new key must be epoch ${chat.key_epoch + 1}. Read the session again.`);
      }
      if (!fresh && input.config !== undefined) throw new HttpError(400, 'Settings under the current key are changed with PUT /chats/:id/config.');
      if (fresh) {
        if (chat.config !== null && input.config === undefined) throw new HttpError(400, 'A new session key needs the settings encrypted with it.');
        if (!input.keys.some((k) => k.deviceId === p.deviceId)) throw new HttpError(400, 'A new session key must be wrapped for the computer making it.');
        if (input.configVersion !== undefined && input.configVersion !== chat.config_version) throw new HttpError(409, 'The settings changed since they were read.');
      }
      const signer = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE id = $1', [p.deviceId]);
      for (const k of input.keys) {
        const target = await one<{ role: Role }>(sql,
          `SELECT m.role FROM devices d JOIN members m ON m.id = d.member_id
           JOIN project_members pm ON pm.member_id = m.id AND pm.project_id = $1 WHERE d.id = $2`, [chat.project_id, k.deviceId]);
        if (!target || target.role === 'viewer') throw new HttpError(400, `Computer ${k.deviceId} does not belong to an owner or reviewer of this project.`);
        if (!verify(signer!.sign_pub, wrapSigningInput(`chat:${chat.id}`, k.deviceId, k.wrapped), k.sig)) throw new HttpError(400, 'A wrapped key is not signed by this computer.');
      }
      if (fresh) {
        await sql.query('DELETE FROM chat_keys WHERE chat_id = $1', [chat.id]);
        await sql.query('UPDATE chats SET key_epoch = $1, rekey_needed_at = NULL WHERE id = $2', [input.epoch, chat.id]);
        if (input.config !== undefined) await sql.query('UPDATE chats SET config = $1, config_version = config_version + 1 WHERE id = $2', [input.config, chat.id]);
      }
      for (const k of input.keys) {
        await sql.query(
          `INSERT INTO chat_keys (chat_id, device_id, epoch, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (chat_id, device_id) DO UPDATE SET epoch = EXCLUDED.epoch, wrapped = EXCLUDED.wrapped, wrapped_by = EXCLUDED.wrapped_by, sig = EXCLUDED.sig, created_at = EXCLUDED.created_at`,
          [chat.id, k.deviceId, input.epoch, k.wrapped, p.deviceId, k.sig, iso()]);
      }
      return chat;
    });
    notify(chat, p, 'settings');
    return c.json({ ok: true });
  });

  /** Replace the session's settings, encrypted with the current session key. */
  app.put('/chats/:id/config', async (c) => {
    const p = c.get('principal');
    // `version` is the configVersion last read; `epoch` the session key the settings are encrypted with.
    const input = z.object({ config: blob(MAX_CONFIG_CHARS), version: z.number().int().min(0), epoch: z.number().int().min(1) }).parse(await c.req.json());
    const result = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, 'Only the project\'s owners and reviewers can change a shared session\'s settings.');
      if (input.epoch !== chat.key_epoch) throw new HttpError(409, `The session key is now at epoch ${chat.key_epoch}. Read the session again.`);
      if (input.version !== chat.config_version) throw new HttpError(409, `Someone changed these settings since they were read (now version ${chat.config_version}). Read them again.`);
      await sql.query('UPDATE chats SET config = $1, config_version = config_version + 1 WHERE id = $2', [input.config, chat.id]);
      return { chat, configVersion: chat.config_version + 1 };
    });
    notify(result.chat, p, 'settings');
    return c.json({ version: result.configVersion });
  });

  /** Who holds the session lock, or null. */
  app.get('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const lock = await db.tx(async (sql) => (await settle(sql, p, c.req.param('id'))).lock);
    return c.json({ lock: lockView(lock) });
  });

  /**
   * Get the session lock, waiting up to `waitMs` (at most 10 seconds) for it to come free. A refusal
   * says how long was waited, so an app that wants to wait longer asks again.
   */
  app.post('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const chatId = c.req.param('id');
    const input = z.object({ waitMs: z.number().int().min(0).optional() }).parse(await c.req.json().catch(() => ({})));
    const waitMs = Math.min(input.waitMs ?? 0, MAX_LOCK_WAIT_MS);
    const started = Date.now();
    for (;;) {
      const got = await db.tx(async (sql) => {
        const { chat, lock } = await settle(sql, p, chatId);
        if (!canWrite(p, chat)) throw new HttpError(403, p.role === 'viewer' ? 'Viewers cannot add to a review.' : 'Only the person who started this review can add to it.');
        if (lock) return { chat, held: lock };
        const token = randomBytes(24).toString('base64url');
        const acquiredAt = iso();
        const expiresAt = new Date(now().getTime() + LOCK_LEASE_MS).toISOString();
        await sql.query('INSERT INTO chat_locks (chat_id, member_id, device_id, token, acquired_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
          [chatId, p.memberId, p.deviceId, token, acquiredAt, expiresAt]);
        return { chat, token, acquiredAt, expiresAt };
      });
      if ('token' in got) {
        notify(got.chat, p, 'lock');
        return c.json({ token: got.token, acquiredAt: got.acquiredAt, expiresAt: got.expiresAt, leaseMs: LOCK_LEASE_MS }, 201);
      }
      const waited = Date.now() - started;
      if (waited >= waitMs) {
        return c.json({ error: 'Someone else is running this session\'s model.', holder: lockView(got.held), waitedMs: waitMs }, 409);
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(LOCK_POLL_MS, waitMs - waited)));
    }
  });

  /** Keep the lock while the model runs. */
  app.post('/chats/:id/lock/renew', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const expiresAt = await db.tx(async (sql) => {
      const { lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const expiresAt = new Date(now().getTime() + LOCK_LEASE_MS).toISOString();
      await sql.query('UPDATE chat_locks SET expires_at = $1 WHERE chat_id = $2', [expiresAt, lock!.chat_id]);
      return expiresAt;
    });
    return c.json({ expiresAt });
  });

  /** Give the lock up. Whatever was taken and not finished goes back in the queue. */
  app.delete('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      await sql.query('DELETE FROM chat_locks WHERE chat_id = $1', [chat.id]);
      await requeue(sql, chat.id, iso());
      return chat;
    });
    notify(chat, p, 'lock');
    return c.json({ ok: true });
  });

  /**
   * Add a message to the session's queue. Every message goes through the queue, model running or not.
   * The app may name it, so a message sent again after a dropped connection is kept once.
   */
  app.post('/chats/:id/messages', async (c) => {
    const p = c.get('principal');
    const input = z.object({ id: z.string().regex(/^msg_[A-Za-z0-9_-]{8,64}$/).optional(), body: blob(MAX_QUEUED_CHARS) }).parse(await c.req.json());
    const out = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, p.role === 'viewer' ? 'Viewers cannot add to a review.' : 'Only the person who started this review can add to it.');
      if (input.id) {
        const had = await one<{ chat_id: string; seq: string; body: string; state: string; member_id: string }>(sql,
          'SELECT chat_id, seq, body, state, member_id FROM chat_queue WHERE id = $1', [input.id]);
        if (had) {
          // A finished message's body is cleared, so it counts as already sent whatever it said.
          const same = had.chat_id === chat.id && had.member_id === p.memberId && (had.state === 'done' || had.body === input.body);
          if (!same) throw new HttpError(409, 'A different message was already sent with that id.');
          return { chat, id: input.id, seq: Number(had.seq), state: had.state, duplicate: true };
        }
      }
      const waiting = Number((await one<{ n: string }>(sql, "SELECT count(*) AS n FROM chat_queue WHERE chat_id = $1 AND state <> 'done'", [chat.id]))!.n);
      if (waiting >= MAX_QUEUE_LENGTH) throw new HttpError(409, `${MAX_QUEUE_LENGTH} messages are already waiting in this session. Wait for the model to catch up.`);
      const id = input.id ?? newId('msg');
      const at = iso();
      const row = await one<{ seq: string }>(sql,
        "INSERT INTO chat_queue (id, chat_id, member_id, device_id, body, state, created_at, queued_at) VALUES ($1,$2,$3,$4,$5,'queued',$6,$6) RETURNING seq",
        [id, chat.id, p.memberId, p.deviceId, input.body, at]);
      return { chat, id, seq: Number(row!.seq), state: 'queued', duplicate: false };
    });
    if (!out.duplicate) notify(out.chat, p, 'queue');
    return c.json({ id: out.id, seq: out.seq, state: out.state, duplicate: out.duplicate }, out.duplicate ? 200 : 201);
  });

  /** The messages not yet answered, oldest first. */
  app.get('/chats/:id/queue', async (c) => {
    const p = c.get('principal');
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      const rows = (await sql.query<{ id: string; seq: string; member_id: string; device_id: string; body: string; state: string; created_at: string; queued_at: string; taken_at: string | null }>(
        "SELECT id, seq, member_id, device_id, body, state, created_at, queued_at, taken_at FROM chat_queue WHERE chat_id = $1 AND state <> 'done' ORDER BY seq", [chat.id])).rows;
      return {
        lock: lockView(lock),
        items: rows.map((r) => ({ id: r.id, seq: Number(r.seq), memberId: r.member_id, deviceId: r.device_id, body: r.body, state: r.state, createdAt: r.created_at, queuedAt: r.queued_at, takenAt: r.taken_at })),
      };
    });
    return c.json(out);
  });

  /**
   * The lock holder takes the next message to run. A message is its sender's to run; once it has waited
   * 30 seconds (since it was sent, or since it last went back in the queue), any writer may run it, so it
   * does not stall while its sender is away. Asking again under the same lock returns the same message.
   */
  app.post('/chats/:id/queue/take', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    type Item = { id: string; seq: string; member_id: string; device_id: string; body: string; created_at: string; queued_at: string };
    const view = (r: Item) => ({ id: r.id, seq: Number(r.seq), memberId: r.member_id, deviceId: r.device_id, body: r.body, state: 'taken' as const, createdAt: r.created_at, queuedAt: r.queued_at });
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const already = await one<Item>(sql, "SELECT * FROM chat_queue WHERE chat_id = $1 AND state = 'taken' AND taken_token = $2", [chat.id, input.token]);
      if (already) return { chat, item: view(already), fresh: false };
      const head = await one<Item>(sql, "SELECT * FROM chat_queue WHERE chat_id = $1 AND state = 'queued' ORDER BY seq LIMIT 1", [chat.id]);
      if (!head) return { chat, item: null, fresh: false };
      if (head.member_id !== p.memberId) {
        const retryAfterMs = QUEUE_FALLBACK_MS - (now().getTime() - new Date(head.queued_at).getTime());
        if (retryAfterMs > 0) {
          return { chat, refused: { id: head.id, memberId: head.member_id, retryAfterMs } };
        }
      }
      await sql.query("UPDATE chat_queue SET state = 'taken', taken_token = $1, taken_at = $2 WHERE id = $3", [input.token, iso(), head.id]);
      return { chat, item: view(head), fresh: true };
    });
    if ('refused' in out) return c.json({ error: 'The next message is its sender\'s to run. Anyone may run it once it has waited 30 seconds.', head: out.refused }, 409);
    if (out.fresh) notify(out.chat, p, 'queue');
    return c.json({ item: out.item });
  });

  /** The message taken has been answered and the answer saved. */
  app.post('/chats/:id/queue/:itemId/done', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const item = await one<{ state: string; taken_token: string | null }>(sql, 'SELECT state, taken_token FROM chat_queue WHERE id = $1 AND chat_id = $2', [c.req.param('itemId'), chat.id]);
      if (!item) throw new HttpError(404, 'No such message in this session.');
      if (item.state === 'done') return null;
      if (item.state !== 'taken' || item.taken_token !== input.token) throw new HttpError(409, 'That message was not taken with this lock.');
      // The answer is in the saved conversation; the queued copy is not kept.
      await sql.query("UPDATE chat_queue SET state = 'done', done_at = $1, body = '' WHERE id = $2", [iso(), c.req.param('itemId')]);
      return chat;
    });
    if (chat) notify(chat, p, 'queue');
    return c.json({ ok: true });
  });

  // ---------- the server's own record of account changes ----------

  app.get('/server-log', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const rows = (await db.query<{ seq: string; at: string; actor: string; action: string; detail: string }>(
      'SELECT seq, at, actor, action, detail FROM server_log WHERE team_id = $1 ORDER BY seq DESC LIMIT 500', [p.teamId])).rows;
    return c.json(rows.map((r) => ({ seq: Number(r.seq), at: r.at, actor: r.actor, action: r.action, detail: JSON.parse(r.detail) })));
  });

  return app;
}
