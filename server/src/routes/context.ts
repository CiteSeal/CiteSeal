import type { Hono } from 'hono';
import type { Live, LiveMessage, RelayDeps } from '../app.ts';
import type { Db, Sql } from '../db.ts';
import type { ErrorCode, EventNotice, Principal, RemoteMember, Role, WrappedKey } from '../../protocol/index.ts';
import { verify, wrapSigningInput } from '../relay.ts';

export type { Principal, Role };

/** The workspace a request is for. A host may keep more on it (an address, its single sign-on). */
export interface Workspace {
  id: string;
  name: string;
}

export class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429;
  /** Set where a desktop has to tell this refusal from others with the same status. */
  readonly code: ErrorCode | undefined;
  constructor(status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string, code?: ErrorCode) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface MemberRow {
  id: string;
  team_id: string;
  name: string;
  email: string | null;
  role: Role;
  subject: string | null;
  created_at: string;
}
export interface DeviceRow {
  team_id: string;
  id: string;
  member_id: string;
  sign_pub: string;
  dh_pub: string;
  created_at: string;
}
export interface EntryRow {
  project_id: string;
  seq: string;
  id: string;
  device_id: string;
  member_id: string;
  ciphertext: string;
  sig: string;
  received_at: string;
  prev_hash: string;
  hash: string;
}

/** Rows grouped by their project_id, each group in the order the rows came. */
export function groupBy<T extends { project_id: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(r.project_id, [...(out.get(r.project_id) ?? []), r]);
  return out;
}

/** The first row a query returns, if any. */
export async function one<T = Record<string, unknown>>(
  sql: Sql,
  text: string,
  params?: unknown[],
): Promise<T | undefined> {
  return (await sql.query<T>(text, params)).rows[0];
}

export async function log(
  sql: Sql,
  teamId: string,
  actor: string,
  action: string,
  detail: Record<string, unknown>,
  at: string,
): Promise<void> {
  await sql.query('INSERT INTO server_log (team_id, at, actor, action, detail) VALUES ($1,$2,$3,$4,$5)', [
    teamId,
    at,
    actor,
    action,
    JSON.stringify(detail),
  ]);
}

/** The relay as one workspace sees it. The host says which workspace each request is for (`env.workspace`). */
export type App = Hono<{ Bindings: { workspace: Workspace }; Variables: { principal: Principal } }>;

/** What the route modules share: the relay's dependencies, its clock, the live hub, and the checks most routes make. */
export interface RouteContext {
  db: Db;
  deps: RelayDeps;
  now: () => Date;
  iso: () => string;
  sleep: (ms: number) => Promise<void>;
  live: Live;
  /**
   * Pass a message to whoever is listening on a channel, without making the request wait for it or
   * fail with it. Where the host can keep work going after the answer (`waitUntil`), it is asked to.
   */
  announce: (c: { executionCtx: unknown }, channel: string, message: LiveMessage) => void;
  /** Tell the computers listening at GET /events that something changed. `by` is left out of what its own computer is sent. */
  changed: (
    c: { executionCtx: unknown },
    by: { teamId: string; deviceId: string; memberId: string },
    change: EventNotice,
  ) => void;
  /** A workspace's channel on the live hub. Everything passed on within a workspace goes through it, named by project where it belongs to one. */
  eventsChannel: (teamId: string) => string;
  requireRole: (p: Principal, ...roles: Role[]) => void;
  requireProject: (
    sql: Sql,
    p: Principal,
    projectId: string,
    lock?: boolean,
  ) => Promise<{ id: string; team_id: string; created_by: string; created_at: string }>;
  storeKeys: (sql: Sql, p: Principal, projectId: string, keys: WrappedKey[]) => Promise<void>;
  revokeChatKeys: (
    sql: Sql,
    teamId: string,
    who: { memberId: string; projectId?: string } | { deviceId: string },
  ) => Promise<void>;
  membersFor: (p: Principal) => Promise<RemoteMember[]>;
}

export function createRouteContext(
  deps: RelayDeps,
  base: Pick<RouteContext, 'now' | 'iso' | 'sleep' | 'live'>,
): RouteContext {
  const { db } = deps;
  const { iso } = base;
  const eventsChannel = (teamId: string) => `${teamId}/events`;
  const announce: RouteContext['announce'] = (c, to, message) => {
    const sent = Promise.resolve()
      .then(() => base.live.publish(to, message))
      .then(
        () => undefined,
        (err) => console.warn(`[live] message for ${to} not delivered`, err),
      );
    try {
      (c.executionCtx as { waitUntil(p: Promise<unknown>): void }).waitUntil(sent);
    } catch {
      /* a host with no such thing keeps running after the answer anyway */
    }
  };
  const changed: RouteContext['changed'] = (c, by, change) =>
    announce(c, eventsChannel(by.teamId), {
      deviceId: by.deviceId,
      memberId: by.memberId,
      ciphertext: '',
      at: iso(),
      change,
    });

  const requireRole = (p: Principal, ...roles: Role[]) => {
    if (!roles.includes(p.role))
      throw new HttpError(403, `This needs the ${roles.join(' or ')} role; you are a ${p.role}.`);
  };

  /** The project, if it is in the caller's workspace and the caller is a member of it. */
  const requireProject = async (sql: Sql, p: Principal, projectId: string, lock = false) => {
    const project = await one<{ id: string; team_id: string; created_by: string; created_at: string }>(
      sql,
      `SELECT * FROM projects WHERE team_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
      [p.teamId, projectId],
    );
    const member =
      project &&
      (await one(sql, 'SELECT 1 FROM project_members WHERE team_id = $1 AND project_id = $2 AND member_id = $3', [
        p.teamId,
        projectId,
        p.memberId,
      ]));
    // The same answer for "no such project" and "not yours", so ids cannot be probed.
    if (!project || !member) throw new HttpError(404, 'Project not found, or you are not a member of it.');
    return project;
  };

  /** Store keys wrapped for computers that belong to members of the project. Each must be signed by the caller's computer. */
  const storeKeys = async (sql: Sql, p: Principal, projectId: string, keys: WrappedKey[]) => {
    const signer = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE team_id = $1 AND id = $2', [
      p.teamId,
      p.deviceId,
    ]);
    for (const k of keys) {
      const target = await one<{ member_id: string }>(
        sql,
        `SELECT d.member_id FROM devices d JOIN project_members pm ON pm.team_id = d.team_id AND pm.member_id = d.member_id AND pm.project_id = $2
         WHERE d.team_id = $1 AND d.id = $3`,
        [p.teamId, projectId, k.deviceId],
      );
      if (!target) throw new HttpError(400, `Computer ${k.deviceId} does not belong to a member of this project.`);
      if (!verify(signer!.sign_pub, wrapSigningInput(projectId, k.deviceId, k.wrapped), k.sig))
        throw new HttpError(400, 'A wrapped key is not signed by this computer.');
      await sql.query(
        `INSERT INTO project_keys (team_id, project_id, device_id, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (team_id, project_id, device_id) DO UPDATE SET wrapped = EXCLUDED.wrapped, wrapped_by = EXCLUDED.wrapped_by, sig = EXCLUDED.sig, created_at = EXCLUDED.created_at`,
        [p.teamId, projectId, k.deviceId, k.wrapped, p.deviceId, k.sig, iso()],
      );
    }
  };

  /**
   * Someone lost write access (made a viewer, taken off a project, removed), or a computer was
   * removed: drop the session keys wrapped for those computers, and mark those sessions so a writer
   * makes a new key. What they already decrypted stays with them; a new key keeps them out of
   * settings saved from now on. Without a project, the same goes for the workspace's AI provider
   * setup, whose new key an owner makes.
   */
  const revokeChatKeys = async (
    sql: Sql,
    teamId: string,
    who: { memberId: string; projectId?: string } | { deviceId: string },
  ) => {
    const projectId = 'memberId' in who ? who.projectId : undefined;
    const devices =
      'memberId' in who
        ? 'device_id IN (SELECT id FROM devices WHERE team_id = $1 AND member_id = $2)'
        : 'device_id = $2';
    const hit = (
      await sql.query<{ chat_id: string }>(
        `DELETE FROM chat_keys WHERE team_id = $1 AND ${devices}
       ${projectId ? 'AND chat_id IN (SELECT id FROM chats WHERE team_id = $1 AND project_id = $3)' : ''} RETURNING chat_id`,
        [teamId, 'memberId' in who ? who.memberId : who.deviceId, ...(projectId ? [projectId] : [])],
      )
    ).rows.map((r) => r.chat_id);
    // The workspace's AI provider setup is for the whole workspace: only losing write access to it, or
    // a computer, counts there, not being taken off one project. Offers wrapped for them go too.
    if (!projectId) {
      const held = await sql.query(
        `DELETE FROM workspace_provider_keys WHERE team_id = $1 AND ${devices} RETURNING device_id`,
        [teamId, 'memberId' in who ? who.memberId : who.deviceId],
      );
      await sql.query(`DELETE FROM workspace_provider_offer_keys WHERE team_id = $1 AND ${devices}`, [
        teamId,
        'memberId' in who ? who.memberId : who.deviceId,
      ]);
      if (held.rows.length > 0)
        await sql.query(
          'UPDATE workspace_provider SET rekey_needed_at = $1 WHERE team_id = $2 AND rekey_needed_at IS NULL',
          [iso(), teamId],
        );
    }
    if (hit.length > 0) {
      await sql.query(
        'UPDATE chats SET rekey_needed_at = $1 WHERE team_id = $2 AND id = ANY($3) AND rekey_needed_at IS NULL',
        [iso(), teamId, [...new Set(hit)]],
      );
    }
  };

  const membersFor = async (p: Principal): Promise<RemoteMember[]> => {
    const members = (
      await db.query<MemberRow>('SELECT * FROM members WHERE team_id = $1 ORDER BY created_at, id', [p.teamId])
    ).rows;
    const devices = (
      await db.query<DeviceRow>('SELECT * FROM devices WHERE team_id = $1 ORDER BY created_at, id', [p.teamId])
    ).rows;
    return members.map((m) => {
      const own = devices.filter((d) => d.member_id === m.id);
      return {
        id: m.id,
        name: m.name,
        email: m.email ?? '',
        role: m.role,
        status: own.length > 0 ? 'active' : 'invited',
        devices: own.map((d) => ({ id: d.id, signPub: d.sign_pub, dhPub: d.dh_pub, createdAt: d.created_at })),
      };
    });
  };
  return {
    db,
    deps,
    ...base,
    eventsChannel,
    announce,
    changed,
    requireRole,
    requireProject,
    storeKeys,
    revokeChatKeys,
    membersFor,
  };
}
