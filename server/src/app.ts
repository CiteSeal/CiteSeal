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
  event?: 'chat'; chatId?: string; what?: 'lock' | 'queue' | 'config';
}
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
/** The longest one request waits for a session lock. The app asks again to wait longer. */
const MAX_LOCK_WAIT_MS = 30_000;
/** After this long with the lock free, a waiting message may be run by any writer, not only its sender. */
const QUEUE_FALLBACK_MS = 30_000;
/** One queued message, encrypted, and how many may wait in one session. */
const MAX_QUEUED_CHARS = 400_000;
const MAX_QUEUE_LENGTH = 100;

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
    const owner = (await sql.query<MemberRow>("SELECT * FROM members WHERE role = 'owner' ORDER BY created_at LIMIT 1")).rows[0];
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
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  const inviteLink = (token: string) => `${deps.publicUrl.replace(/\/+$/, '')}/join#${token}`;

  // ---------- open endpoints ----------

  app.get('/healthz', async (c) => {
    await db.query('SELECT 1');
    return c.json({ ok: true });
  });

  app.get('/info', async (c) => {
    const team = (await db.query<{ name: string }>('SELECT name FROM teams ORDER BY created_at LIMIT 1')).rows[0];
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
    const existing = (await sql.query<DeviceRow>('SELECT * FROM devices WHERE id = $1', [id])).rows[0];
    if (existing && existing.member_id !== member.id) throw new HttpError(409, 'This computer is already registered to another member.');
    if (!existing) {
      await sql.query('INSERT INTO devices (id, member_id, sign_pub, dh_pub, created_at) VALUES ($1,$2,$3,$4,$5)', [id, member.id, keys.signPub, keys.dhPub, iso()]);
      await log(sql, member.team_id, member.id, 'device.join', { deviceId: id, how }, iso());
    }
    const team = (await sql.query<{ name: string }>('SELECT name FROM teams WHERE id = $1', [member.team_id])).rows[0];
    return { memberId: member.id, deviceId: id, name: member.name, role: member.role, team: team.name };
  };

  app.post('/join', async (c) => {
    const input = joinKeys.extend({ invite: z.string().min(20).max(200), name: z.string().trim().max(200).optional() }).parse(await c.req.json());
    return c.json(await db.tx(async (sql) => {
      const invite = (await sql.query<{ member_id: string; expires_at: string; used_at: string | null }>(
        'SELECT member_id, expires_at, used_at FROM invites WHERE token_sha256 = $1 FOR UPDATE', [sha256Hex(input.invite)])).rows[0];
      if (!invite || invite.used_at || invite.expires_at < iso()) throw new HttpError(403, 'This invite link is not valid. It may have been used already or have expired; ask for a new one.');
      const member = (await sql.query<MemberRow>('SELECT * FROM members WHERE id = $1', [invite.member_id])).rows[0];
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
      let member = (await sql.query<MemberRow>('SELECT * FROM members WHERE subject = $1', [identity.subject])).rows[0];
      if (!member) {
        // First sign-in: an owner must already have invited this email address.
        member = (await sql.query<MemberRow>('SELECT * FROM members WHERE lower(email) = $1 AND subject IS NULL', [identity.email])).rows[0];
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
    const row = (await db.query<DeviceRow & { team_id: string; role: Role; name: string }>(
      'SELECT d.*, m.team_id, m.role, m.name FROM devices d JOIN members m ON m.id = d.member_id WHERE d.id = $1', [deviceId])).rows[0];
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
    const project = (await sql.query<{ id: string; team_id: string; created_by: string; created_at: string }>(
      `SELECT * FROM projects WHERE id = $1 AND team_id = $2${lock ? ' FOR UPDATE' : ''}`, [projectId, p.teamId])).rows[0];
    const member = project && (await sql.query('SELECT 1 FROM project_members WHERE project_id = $1 AND member_id = $2', [projectId, p.memberId])).rows[0];
    // The same answer for "no such project" and "not yours", so ids cannot be probed.
    if (!project || !member) throw new HttpError(404, 'Project not found, or you are not a member of it.');
    return project;
  };

  /** Store keys wrapped for computers that belong to members of the project. Each must be signed by the caller's computer. */
  const storeKeys = async (sql: Sql, p: Principal, projectId: string, keys: z.infer<typeof wrappedKey>[]) => {
    const signer = (await sql.query<DeviceRow>('SELECT * FROM devices WHERE id = $1', [p.deviceId])).rows[0];
    for (const k of keys) {
      const target = (await sql.query<{ member_id: string }>(
        'SELECT d.member_id FROM devices d JOIN project_members pm ON pm.member_id = d.member_id AND pm.project_id = $1 WHERE d.id = $2', [projectId, k.deviceId])).rows[0];
      if (!target) throw new HttpError(400, `Computer ${k.deviceId} does not belong to a member of this project.`);
      if (!verify(signer.sign_pub, wrapSigningInput(projectId, k.deviceId, k.wrapped), k.sig)) throw new HttpError(400, 'A wrapped key is not signed by this computer.');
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
  const revokeChatKeys = async (sql: Sql, memberId: string, projectId?: string) => {
    const hit = (await sql.query<{ chat_id: string }>(
      `DELETE FROM chat_keys WHERE device_id IN (SELECT id FROM devices WHERE member_id = $1)
       ${projectId ? 'AND chat_id IN (SELECT id FROM chats WHERE project_id = $2)' : ''} RETURNING chat_id`,
      projectId ? [memberId, projectId] : [memberId])).rows.map((r) => r.chat_id);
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
        const m = (await sql.query('SELECT 1 FROM members WHERE id = $1 AND team_id = $2', [input.memberId, p.teamId])).rows[0];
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
      const m = (await sql.query<MemberRow>('SELECT * FROM members WHERE id = $1 AND team_id = $2 FOR UPDATE', [c.req.param('id'), p.teamId])).rows[0];
      if (!m) throw new HttpError(404, 'Member not found.');
      if (m.role === 'owner' && input.role && input.role !== 'owner') {
        const owners = (await sql.query("SELECT 1 FROM members WHERE team_id = $1 AND role = 'owner'", [p.teamId])).rows.length;
        if (owners === 1) throw new HttpError(409, 'A workspace needs at least one owner.');
      }
      if (input.role === 'viewer' && m.role !== 'viewer') await revokeChatKeys(sql, m.id);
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
      if ((await sql.query('SELECT 1 FROM members WHERE id = $1 AND team_id = $2', [id, p.teamId])).rows.length > 0) await revokeChatKeys(sql, id);
      const gone = (await sql.query('DELETE FROM members WHERE id = $1 AND team_id = $2 RETURNING id', [id, p.teamId])).rows;
      if (gone.length === 0) throw new HttpError(404, 'Member not found.');
      await log(sql, p.teamId, p.memberId, 'member.remove', { memberId: id }, iso());
    });
    return c.json({ ok: true });
  });

  // ---------- projects and their keys ----------

  const projectsFor = async (p: Principal) => {
    const projects = (await db.query<{ id: string; created_by: string; created_at: string }>(
      `SELECT pr.* FROM projects pr JOIN project_members pm ON pm.project_id = pr.id AND pm.member_id = $1
       WHERE pr.team_id = $2 ORDER BY pr.created_at, pr.id`, [p.memberId, p.teamId])).rows;
    const out = [];
    for (const pr of projects) {
      const members = (await db.query<{ member_id: string }>('SELECT member_id FROM project_members WHERE project_id = $1 ORDER BY member_id', [pr.id])).rows;
      const keys = (await db.query<{ device_id: string; wrapped: string; wrapped_by: string; sig: string }>(
        'SELECT device_id, wrapped, wrapped_by, sig FROM project_keys WHERE project_id = $1', [pr.id])).rows;
      const mine = keys.find((k) => k.device_id === p.deviceId);
      const head = (await db.query<{ seq: string }>('SELECT max(seq) AS seq FROM entries WHERE project_id = $1', [pr.id])).rows[0];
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
    const entries = Number((await db.query<{ n: string }>(
      'SELECT count(*) AS n FROM entries e JOIN projects p ON p.id = e.project_id WHERE p.team_id = $1', [team])).rows[0]?.n ?? 0);
    const chatBytes = Number((await db.query<{ n: string | null }>(
      'SELECT sum(length(c.head) + length(c.body)) AS n FROM chats c JOIN projects p ON p.id = c.project_id WHERE p.team_id = $1', [team])).rows[0]?.n ?? 0);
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
        await revokeChatKeys(sql, id, projectId);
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
    const signer = (await db.query<DeviceRow>('SELECT * FROM devices WHERE id = $1', [p.deviceId])).rows[0];
    const results = await db.tx(async (sql) => {
      // The row lock makes arrival order, and so the chain, the same for everyone.
      await requireProject(sql, p, projectId, true);
      const last = (await sql.query<EntryRow>('SELECT * FROM entries WHERE project_id = $1 ORDER BY seq DESC LIMIT 1', [projectId])).rows[0];
      let seq = Number(last?.seq ?? 0);
      let prev = last?.hash ?? GENESIS_HASH;
      const out: { id: string; seq: number; hash: string; duplicate: boolean }[] = [];
      for (const e of input.entries) {
        const dup = (await sql.query<EntryRow>('SELECT * FROM entries WHERE project_id = $1 AND id = $2', [projectId, e.id])).rows[0];
        if (dup) {
          // A retry after a lost reply. The same id with different content is refused.
          if (dup.ciphertext !== e.ciphertext) throw new HttpError(409, `Entry ${e.id} already exists with different content.`);
          out.push({ id: e.id, seq: Number(dup.seq), hash: dup.hash, duplicate: true });
          continue;
        }
        if (!verify(signer.sign_pub, entrySigningInput(projectId, e.id, e.ciphertext), e.sig)) throw new HttpError(400, `Entry ${e.id} is not signed by this computer.`);
        seq += 1;
        const hash = chainHash(prev, { projectId, seq, id: e.id, deviceId: p.deviceId, ciphertext: e.ciphertext, sig: e.sig });
        await sql.query(
          `INSERT INTO entries (project_id, seq, id, device_id, member_id, ciphertext, sig, received_at, prev_hash, hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [projectId, seq, e.id, p.deviceId, p.memberId, e.ciphertext, e.sig, iso(), prev, hash]);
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
        // A computer does not need its own messages back.
        if (m.deviceId === p.deviceId) return;
        waiting.push(m);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => { open = false; wake?.(); });
      await stream.writeSSE({ event: 'ready', data: '{}' });
      try {
        while (open) {
          while (waiting.length > 0) { const m = waiting.shift()!; await stream.writeSSE({ event: m.event ?? 'live', data: JSON.stringify(m) }); }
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
      } catch { /* membership ended or the connection dropped */ } finally {
        unsubscribe();
      }
    });
  });


  // ---------- encrypted conversations ----------

  interface ChatRow {
    id: string; project_id: string; member_id: string; head: string; body: string; updated_at: string;
    shared: boolean; version: number; config: string | null; config_version: number; key_epoch: number;
    rekey_needed_at: string | null; lock_released_at: string | null;
  }
  interface LockRow { chat_id: string; member_id: string; device_id: string; token: string; acquired_at: string; expires_at: string }

  /** Owners and reviewers write; viewers only read. */
  const isWriter = (p: Principal) => p.role === 'owner' || p.role === 'reviewer';
  /** Who may add to a session: its starter, or any writer once it is shared. */
  const canWrite = (p: Principal, chat: ChatRow) => isWriter(p) && (chat.member_id === p.memberId || chat.shared);

  const notify = (chat: ChatRow, p: Principal, what: 'lock' | 'queue' | 'config') =>
    live.publish(chat.project_id, { deviceId: p.deviceId, memberId: p.memberId, ciphertext: '', at: iso(), event: 'chat', chatId: chat.id, what });

  /**
   * The session, locked for the rest of the transaction, with its lock. A lease that has run out is
   * cleared here, in the request that finds it, and what its holder had taken goes back in the queue,
   * so the next holder carries on where the run stopped. Nothing sweeps in the background.
   */
  const settle = async (sql: Sql, p: Principal, chatId: string) => {
    const chat = (await sql.query<ChatRow>('SELECT * FROM chats WHERE id = $1 FOR UPDATE', [chatId])).rows[0];
    if (!chat) throw new HttpError(404, 'Conversation not found.');
    await requireProject(sql, p, chat.project_id);
    let lock: LockRow | null = (await sql.query<LockRow>('SELECT * FROM chat_locks WHERE chat_id = $1', [chatId])).rows[0] ?? null;
    if (lock && lock.expires_at <= iso()) {
      await sql.query('DELETE FROM chat_locks WHERE chat_id = $1', [chatId]);
      await sql.query("UPDATE chat_queue SET state = 'queued', taken_token = NULL, taken_at = NULL WHERE chat_id = $1 AND state = 'taken'", [chatId]);
      await sql.query('UPDATE chats SET lock_released_at = $1 WHERE id = $2', [lock.expires_at, chatId]);
      chat.lock_released_at = lock.expires_at;
      lock = null;
    }
    return { chat, lock };
  };
  const lockView = (lock: LockRow | null) => (lock ? { memberId: lock.member_id, deviceId: lock.device_id, since: lock.acquired_at, expiresAt: lock.expires_at } : null);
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
      const mine = isWriter(p) ? (await sql.query<{ wrapped: string; wrapped_by: string; sig: string; epoch: number }>(
        'SELECT wrapped, wrapped_by, sig, epoch FROM chat_keys WHERE chat_id = $1 AND device_id = $2', [chat.id, p.deviceId])).rows[0] : undefined;
      const writers = isWriter(p) ? (await sql.query<{ device_id: string }>('SELECT device_id FROM chat_keys WHERE chat_id = $1 AND epoch = $2', [chat.id, chat.key_epoch])).rows.map((r) => r.device_id) : [];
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
  app.post('/chats/:id/share', async (c) => {
    const p = c.get('principal');
    const input = z.object({ shared: z.boolean() }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (chat.member_id !== p.memberId) throw new HttpError(403, 'Only the person who started this session can share it.');
      await sql.query('UPDATE chats SET shared = $1 WHERE id = $2', [input.shared, chat.id]);
      return chat;
    });
    notify(chat, p, 'config');
    return c.json({ ok: true });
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
      config: blob(200_000).optional(), configVersion: z.number().int().min(0).optional(),
    }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, 'Only the project\'s owners and reviewers can hold a shared session\'s key.');
      const fresh = input.epoch > chat.key_epoch;
      if (!fresh && input.epoch !== chat.key_epoch) throw new HttpError(409, 'That key has been replaced. Read the session again.');
      if (fresh) {
        if (chat.config !== null && input.config === undefined) throw new HttpError(400, 'A new session key needs the settings encrypted with it.');
        if (!input.keys.some((k) => k.deviceId === p.deviceId)) throw new HttpError(400, 'A new session key must be wrapped for the computer making it.');
        if (input.configVersion !== undefined && input.configVersion !== chat.config_version) throw new HttpError(409, 'The settings changed since they were read.');
      }
      const signer = (await sql.query<DeviceRow>('SELECT * FROM devices WHERE id = $1', [p.deviceId])).rows[0];
      for (const k of input.keys) {
        const target = (await sql.query<{ role: Role }>(
          `SELECT m.role FROM devices d JOIN members m ON m.id = d.member_id
           JOIN project_members pm ON pm.member_id = m.id AND pm.project_id = $1 WHERE d.id = $2`, [chat.project_id, k.deviceId])).rows[0];
        if (!target || target.role === 'viewer') throw new HttpError(400, `Computer ${k.deviceId} does not belong to an owner or reviewer of this project.`);
        if (!verify(signer.sign_pub, wrapSigningInput(`chat:${chat.id}`, k.deviceId, k.wrapped), k.sig)) throw new HttpError(400, 'A wrapped key is not signed by this computer.');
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
    notify(chat, p, 'config');
    return c.json({ ok: true });
  });

  /** Replace the session's settings, encrypted with the current session key. */
  app.put('/chats/:id/config', async (c) => {
    const p = c.get('principal');
    const input = z.object({ config: blob(200_000), epoch: z.number().int().min(1), configVersion: z.number().int().min(0) }).parse(await c.req.json());
    const result = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, 'Only the project\'s owners and reviewers can change a shared session\'s settings.');
      if (input.epoch !== chat.key_epoch) throw new HttpError(409, 'The session key has been replaced. Read the session again.');
      if (input.configVersion !== chat.config_version) throw new HttpError(409, 'Someone changed these settings since they were read. Read them again.');
      await sql.query('UPDATE chats SET config = $1, config_version = config_version + 1 WHERE id = $2', [input.config, chat.id]);
      return { chat, configVersion: chat.config_version + 1 };
    });
    notify(result.chat, p, 'config');
    return c.json({ ok: true, configVersion: result.configVersion });
  });

  /** Who holds the session lock, or 404 when nobody does. */
  app.get('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const lock = await db.tx(async (sql) => (await settle(sql, p, c.req.param('id'))).lock);
    if (!lock) return c.json({ lock: null }, 404);
    return c.json({ lock: lockView(lock) });
  });

  /**
   * Get the session lock, waiting up to `waitMs` (at most 30 seconds here) for it to come free. The
   * answer says how long was waited, so an app that wants to wait longer can ask again.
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
        if (!canWrite(p, chat)) throw new HttpError(403, 'Only the project\'s owners and reviewers can send in a shared session.');
        if (lock && lock.device_id !== p.deviceId) return { chat, held: lock };
        const token = lock?.token ?? randomBytes(24).toString('base64url');
        const expiresAt = new Date(now().getTime() + LOCK_LEASE_MS).toISOString();
        await sql.query(
          `INSERT INTO chat_locks (chat_id, member_id, device_id, token, acquired_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (chat_id) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
          [chatId, p.memberId, p.deviceId, token, lock?.acquired_at ?? iso(), expiresAt]);
        return { chat, token, expiresAt };
      });
      if ('token' in got) {
        notify(got.chat, p, 'lock');
        return c.json({ token: got.token, expiresAt: got.expiresAt, leaseMs: LOCK_LEASE_MS, waitedMs: Date.now() - started, maxWaitMs: MAX_LOCK_WAIT_MS });
      }
      if (Date.now() - started >= waitMs) {
        return c.json({ error: 'Someone else is running this session\'s model.', lock: lockView(got.held), waitedMs: Date.now() - started, maxWaitMs: MAX_LOCK_WAIT_MS }, 409);
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, waitMs - (Date.now() - started))));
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
      if (!lock) return chat;
      requireLock(p, lock, input.token);
      await sql.query('DELETE FROM chat_locks WHERE chat_id = $1', [chat.id]);
      await sql.query("UPDATE chat_queue SET state = 'queued', taken_token = NULL, taken_at = NULL WHERE chat_id = $1 AND state = 'taken'", [chat.id]);
      await sql.query('UPDATE chats SET lock_released_at = $1 WHERE id = $2', [iso(), chat.id]);
      return chat;
    });
    notify(chat, p, 'lock');
    return c.json({ ok: true });
  });

  /** Add a message to the session's queue. Every message goes through the queue, model running or not. */
  app.post('/chats/:id/messages', async (c) => {
    const p = c.get('principal');
    const input = z.object({ body: blob(MAX_QUEUED_CHARS) }).parse(await c.req.json());
    const out = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, chat.shared || !isWriter(p) ? 'Viewers cannot add to a review.' : 'Only the person who started this review can add to it.');
      const waiting = Number((await sql.query<{ n: string }>("SELECT count(*) AS n FROM chat_queue WHERE chat_id = $1 AND state <> 'done'", [chat.id])).rows[0].n);
      if (waiting >= MAX_QUEUE_LENGTH) throw new HttpError(429, `${MAX_QUEUE_LENGTH} messages are already waiting in this session. Wait for the model to catch up.`);
      const id = newId('msg');
      const row = (await sql.query<{ seq: string }>(
        "INSERT INTO chat_queue (id, chat_id, member_id, device_id, body, state, created_at) VALUES ($1,$2,$3,$4,$5,'queued',$6) RETURNING seq",
        [id, chat.id, p.memberId, p.deviceId, input.body, iso()])).rows[0];
      return { chat, id, seq: Number(row.seq) };
    });
    notify(out.chat, p, 'queue');
    return c.json({ id: out.id, seq: out.seq });
  });

  /** The messages not yet answered, oldest first. */
  app.get('/chats/:id/queue', async (c) => {
    const p = c.get('principal');
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      const rows = (await sql.query<{ id: string; seq: string; member_id: string; body: string; state: string; created_at: string; taken_at: string | null }>(
        "SELECT id, seq, member_id, body, state, created_at, taken_at FROM chat_queue WHERE chat_id = $1 AND state <> 'done' ORDER BY seq", [chat.id])).rows;
      return { lock: lockView(lock), items: rows.map((r) => ({ id: r.id, seq: Number(r.seq), memberId: r.member_id, body: r.body, state: r.state, createdAt: r.created_at, takenAt: r.taken_at })) };
    });
    return c.json(out);
  });

  /**
   * The lock holder takes the next message to run. A message is its sender's to run; once the lock has
   * been free and the message has waited 30 seconds (counted from the later of its arrival and the
   * lock's last release), any writer may run it, so it does not stall while its sender is away.
   */
  app.post('/chats/:id/queue/take', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      if ((await sql.query("SELECT 1 FROM chat_queue WHERE chat_id = $1 AND state = 'taken'", [chat.id])).rows.length > 0) {
        throw new HttpError(409, 'Finish the message already taken before taking the next.');
      }
      const head = (await sql.query<{ id: string; seq: string; member_id: string; body: string; created_at: string }>(
        "SELECT id, seq, member_id, body, created_at FROM chat_queue WHERE chat_id = $1 AND state = 'queued' ORDER BY seq LIMIT 1", [chat.id])).rows[0];
      if (!head) return { chat, item: null };
      if (head.member_id !== p.memberId) {
        const since = [head.created_at, chat.lock_released_at ?? ''].sort().at(-1)!;
        const freeFor = new Date(lock!.acquired_at).getTime() - new Date(since).getTime();
        if (freeFor < QUEUE_FALLBACK_MS) {
          throw new HttpError(409, 'The next message is its sender\'s to run. Anyone may run it once it has waited 30 seconds with the lock free.');
        }
      }
      await sql.query("UPDATE chat_queue SET state = 'taken', taken_token = $1, taken_at = $2 WHERE id = $3", [input.token, iso(), head.id]);
      return { chat, item: { id: head.id, seq: Number(head.seq), memberId: head.member_id, body: head.body, createdAt: head.created_at } };
    });
    if (out.item) notify(out.chat, p, 'queue');
    return c.json({ item: out.item });
  });

  /** The message taken has been answered and the answer saved. */
  app.post('/chats/:id/queue/:itemId/done', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const done = (await sql.query("UPDATE chat_queue SET state = 'done', done_at = $1 WHERE id = $2 AND chat_id = $3 AND state = 'taken' AND taken_token = $4 RETURNING id",
        [iso(), c.req.param('itemId'), chat.id, input.token])).rows;
      if (done.length === 0) throw new HttpError(409, 'That message was not taken with this lock.');
      return chat;
    });
    notify(chat, p, 'queue');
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
