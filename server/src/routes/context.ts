import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps, LiveHub } from '../app.ts';
import type { Db, Sql } from '../db.ts';
import { verify, wrapSigningInput } from '../relay.ts';

export type Role = 'owner' | 'reviewer' | 'viewer';

export interface Principal {
  memberId: string;
  deviceId: string;
  teamId: string;
  role: Role;
  name: string;
}

export class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429;
  constructor(status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string) {
    super(message);
    this.status = status;
  }
}

export const INVITE_DAYS = 7;
export const MAX_LIVE_CHARS = 100_000;
export const LIVE_PING_MS = 20_000;
export const CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MAX_ENTRY_CHARS = 400_000;
export const MAX_CHAT_CHARS = 24_000_000;
/** How long a session lock lasts without being renewed. The holder renews it while its model runs. */
export const LOCK_LEASE_MS = 60_000;
/** The longest one request waits for a session lock; a waiting request holds a database connection. The app asks again to wait longer. */
export const MAX_LOCK_WAIT_MS = 10_000;
export const LOCK_POLL_MS = 500;
/** After waiting this long, a message may be run by any writer, not only its sender. */
export const QUEUE_FALLBACK_MS = 30_000;
/** One queued message, encrypted, and how many may wait in one session. */
export const MAX_QUEUED_CHARS = 400_000;
export const MAX_QUEUE_LENGTH = 100;
export const MAX_CONFIG_CHARS = 100_000;

export interface MemberRow { id: string; team_id: string; name: string; email: string | null; role: Role; subject: string | null; created_at: string }
export interface DeviceRow { id: string; member_id: string; sign_pub: string; dh_pub: string; created_at: string }
export interface EntryRow {
  project_id: string; seq: string; id: string; device_id: string; member_id: string; ciphertext: string; sig: string;
  received_at: string; prev_hash: string; hash: string;
}

export const key = z.string().min(40).max(400);
export const blob = (max: number) => z.string().min(1).max(max);
/** How many log entries one request may carry. */
export const MAX_ENTRIES_PER_REQUEST = 200;
export const wrappedKey = z.object({ deviceId: z.string(), wrapped: blob(2000), sig: blob(200) });
export const joinKeys = z.object({ signPub: key, dhPub: key });

/** Rows grouped by their project_id, each group in the order the rows came. */
export function groupBy<T extends { project_id: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(r.project_id, [...(out.get(r.project_id) ?? []), r]);
  return out;
}

/** The first row a query returns, if any. */
export async function one<T = Record<string, unknown>>(sql: Sql, text: string, params?: unknown[]): Promise<T | undefined> {
  return (await sql.query<T>(text, params)).rows[0];
}

export async function log(sql: Sql, teamId: string, actor: string, action: string, detail: Record<string, unknown>, at: string): Promise<void> {
  await sql.query('INSERT INTO server_log (team_id, at, actor, action, detail) VALUES ($1,$2,$3,$4,$5)', [teamId, at, actor, action, JSON.stringify(detail)]);
}

export type App = Hono<{ Variables: { principal: Principal } }>;

/** What the route modules share: the app's dependencies, its clock, the live hub, and the checks most routes make. */
export interface RouteContext {
  db: Db;
  deps: AppDeps;
  now: () => Date;
  iso: () => string;
  sleep: (ms: number) => Promise<void>;
  live: LiveHub;
  requireRole: (p: Principal, ...roles: Role[]) => void;
  requireProject: (sql: Sql, p: Principal, projectId: string, lock?: boolean) => Promise<{ id: string; team_id: string; created_by: string; created_at: string }>;
  storeKeys: (sql: Sql, p: Principal, projectId: string, keys: z.infer<typeof wrappedKey>[]) => Promise<void>;
  revokeChatKeys: (sql: Sql, who: { memberId: string; projectId?: string } | { deviceId: string }) => Promise<void>;
  membersFor: (p: Principal) => Promise<{
    id: string; name: string; email: string; role: Role; status: string;
    devices: { id: string; signPub: string; dhPub: string; createdAt: string }[];
  }[]>;
}

export function createRouteContext(deps: AppDeps, base: Pick<RouteContext, 'now' | 'iso' | 'sleep' | 'live'>): RouteContext {
  const { db } = deps;
  const { iso } = base;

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
  return { db, deps, ...base, requireRole, requireProject, storeKeys, revokeChatKeys, membersFor };
}
