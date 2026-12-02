import {
  createProjectRequest,
  MAX_ENTRIES_PER_REQUEST,
  projectKeysRequest,
  projectMembersRequest,
  type RemoteProject,
  type SyncAnswer,
  type Usage,
} from '../../protocol/index.ts';
import { sha256Hex } from '../relay.ts';
import type { App, RouteContext } from './context.ts';
import { type Principal, HttpError, groupBy, one, log } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, deps, iso, changed, requireRole, requireProject, storeKeys, revokeChatKeys, membersFor } = ctx;

  // ---------- projects and their keys ----------

  const projectsFor = async (p: Principal) => {
    const projects = (
      await db.query<{ id: string; created_by: string; created_at: string }>(
        `SELECT pr.* FROM projects pr JOIN project_members pm ON pm.team_id = pr.team_id AND pm.project_id = pr.id AND pm.member_id = $2
       WHERE pr.team_id = $1 ORDER BY pr.created_at, pr.id`,
        [p.teamId, p.memberId],
      )
    ).rows;
    if (projects.length === 0) return [];
    // Each project's members, keys and log head, fetched for all of them at once and grouped here.
    const ids = projects.map((pr) => pr.id);
    const membersOf = groupBy(
      (
        await db.query<{ project_id: string; member_id: string }>(
          'SELECT project_id, member_id FROM project_members WHERE team_id = $1 AND project_id = ANY($2) ORDER BY member_id',
          [p.teamId, ids],
        )
      ).rows,
    );
    const keysOf = groupBy(
      (
        await db.query<{ project_id: string; device_id: string; wrapped: string; wrapped_by: string; sig: string }>(
          'SELECT project_id, device_id, wrapped, wrapped_by, sig FROM project_keys WHERE team_id = $1 AND project_id = ANY($2)',
          [p.teamId, ids],
        )
      ).rows,
    );
    const headSeqOf = new Map(
      (
        await db.query<{ project_id: string; seq: string }>(
          'SELECT project_id, max(seq) AS seq FROM entries WHERE team_id = $1 AND project_id = ANY($2) GROUP BY project_id',
          [p.teamId, ids],
        )
      ).rows.map((r) => [r.project_id, r.seq]),
    );
    const out: RemoteProject[] = [];
    for (const pr of projects) {
      const members = membersOf.get(pr.id) ?? [];
      const keys = keysOf.get(pr.id) ?? [];
      const mine = keys.find((k) => k.device_id === p.deviceId);
      const head = headSeqOf.has(pr.id) ? { seq: headSeqOf.get(pr.id)! } : undefined;
      out.push({
        id: pr.id,
        createdBy: pr.created_by,
        createdAt: pr.created_at,
        memberIds: members.map((m) => m.member_id),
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
    const body = JSON.stringify({ members: await membersFor(p), projects: await projectsFor(p) } satisfies SyncAnswer);
    const etag = `"${sha256Hex(body)}"`;
    // Something between here and the computer may mark the fingerprint as weak (W/"…"); it is still the same one.
    const known = (c.req.header('If-None-Match') ?? '').split(',').map((t) => t.trim().replace(/^W\//, ''));
    if (known.includes(etag)) return c.body(null, 304, { ETag: etag });
    return c.body(body, 200, { 'Content-Type': 'application/json', ETag: etag });
  });

  /**
   * How much the workspace holds, and its limits, so a computer can tell before moving a project here
   * whether it fits. A server you run yourself sets no limits.
   */
  app.get('/usage', async (c) => {
    const team = c.get('principal').teamId;
    const row = await one<{ entries: string; chat_bytes: string }>(
      db,
      `SELECT (SELECT count(*) FROM entries WHERE team_id = $1) AS entries,
              (SELECT coalesce(sum(octet_length(head)::bigint + octet_length(body)), 0) FROM chats WHERE team_id = $1) AS chat_bytes`,
      [team],
    );
    const entries = Number(row?.entries ?? 0);
    const chatBytes = Number(row?.chat_bytes ?? 0);
    return c.json({
      entries,
      chatBytes,
      maxEntriesPerRequest: deps.maxEntriesPerRequest ?? MAX_ENTRIES_PER_REQUEST,
      limits: { entries: null, chatBytes: null, projects: null },
    } satisfies Usage);
  });

  app.post('/projects', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner', 'reviewer');
    const input = createProjectRequest.parse(await c.req.json());
    await db.tx(async (sql) => {
      // Decided by the insert itself, so two computers creating the same id at once get one 201 and one 409.
      const made = (
        await sql.query(
          'INSERT INTO projects (team_id, id, created_by, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',
          [p.teamId, input.id, p.memberId, iso()],
        )
      ).rows;
      if (made.length === 0) throw new HttpError(409, 'A project with this id already exists.');
      await sql.query('INSERT INTO project_members (team_id, project_id, member_id) VALUES ($1,$2,$3)', [
        p.teamId,
        input.id,
        p.memberId,
      ]);
      if (!input.keys.some((k) => k.deviceId === p.deviceId))
        throw new HttpError(400, 'The project key must be wrapped for the computer creating the project.');
      await storeKeys(sql, p, input.id, input.keys);
      await log(sql, p.teamId, p.memberId, 'project.create', { projectId: input.id }, iso());
    });
    changed(c, p, { type: 'team.changed' });
    return c.json({ id: input.id }, 201);
  });

  /** Delete a project for everyone: its members, keys, log and conversations go with it. */
  app.delete('/projects/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const projectId = c.req.param('id');
    await db.tx(async (sql) => {
      await requireProject(sql, p, projectId, true);
      // Ids are unique only within a workspace, so the workspace is part of what is deleted.
      await sql.query('DELETE FROM projects WHERE team_id = $1 AND id = $2', [p.teamId, projectId]);
      await log(sql, p.teamId, p.memberId, 'project.delete', { projectId }, iso());
    });
    changed(c, p, { type: 'team.changed' });
    return c.json({ ok: true });
  });

  /** Set who is in a project. Keys for the computers of anyone newly added come in the same request. */
  app.put('/projects/:id/members', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const projectId = c.req.param('id');
    const input = projectMembersRequest.parse(await c.req.json());
    await db.tx(async (sql) => {
      await requireProject(sql, p, projectId, true);
      const wanted = [...new Set(input.memberIds)];
      const known = (
        await sql.query<{ id: string }>('SELECT id FROM members WHERE team_id = $1 AND id = ANY($2)', [
          p.teamId,
          wanted,
        ])
      ).rows;
      if (known.length !== wanted.length) throw new HttpError(400, 'One of those members is not in this workspace.');
      const before = (
        await sql.query<{ member_id: string }>(
          'SELECT member_id FROM project_members WHERE team_id = $1 AND project_id = $2',
          [p.teamId, projectId],
        )
      ).rows.map((r) => r.member_id);
      const removed = before.filter((id) => !wanted.includes(id));
      const added = wanted.filter((id) => !before.includes(id));
      for (const id of added)
        await sql.query('INSERT INTO project_members (team_id, project_id, member_id) VALUES ($1,$2,$3)', [
          p.teamId,
          projectId,
          id,
        ]);
      for (const id of removed) {
        await sql.query('DELETE FROM project_members WHERE team_id = $1 AND project_id = $2 AND member_id = $3', [
          p.teamId,
          projectId,
          id,
        ]);
        await sql.query(
          'DELETE FROM project_keys WHERE team_id = $1 AND project_id = $2 AND device_id IN (SELECT id FROM devices WHERE team_id = $1 AND member_id = $3)',
          [p.teamId, projectId, id],
        );
        await revokeChatKeys(sql, p.teamId, { memberId: id, projectId });
      }
      await storeKeys(sql, p, projectId, input.keys);
      await log(sql, p.teamId, p.memberId, 'project.members', { projectId, added, removed }, iso());
    });
    changed(c, p, { type: 'team.changed' });
    return c.json({ ok: true });
  });

  /** Any member's computer may pass the key on to another computer of a project member (a teammate's new laptop, say). */
  app.post('/projects/:id/keys', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const input = projectKeysRequest.parse(await c.req.json());
    await db.tx(async (sql) => {
      await requireProject(sql, p, projectId, true);
      await storeKeys(sql, p, projectId, input.keys);
    });
    changed(c, p, { type: 'team.changed' });
    return c.json({ ok: true });
  });
}
