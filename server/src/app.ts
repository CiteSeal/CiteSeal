import { Hono } from 'hono';
import { z } from 'zod';
import { appendAudit, listAudit, verifyAudit } from './audit.ts';
import { AuthError, BREAK_GLASS_PREFIX, breakGlassMatches, type Identity, type TokenVerifier } from './auth.ts';
import { newId } from './chain.ts';
import type { Db, Sql } from './db.ts';

type Role = 'owner' | 'reviewer' | 'viewer';

interface Principal {
  id: string;
  role: Role;
  name: string;
  email: string;
  breakGlass: boolean;
}

interface MemberRow {
  id: string;
  subject: string | null;
  email: string;
  name: string;
  role: Role;
  created_at: string;
}

class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409;
  constructor(status: 400 | 401 | 403 | 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AppDeps {
  db: Db;
  verifyToken: TokenVerifier;
  breakGlassSha256: string | null;
}

const now = () => new Date().toISOString();
const memberView = (m: MemberRow) => ({ id: m.id, email: m.email, name: m.name, role: m.role, status: m.subject ? 'active' : 'invited' });

/** Create the first owner invitation on an empty server so someone can sign in and invite the rest. */
export async function ensureBootstrapOwner(db: Db, email: string | null): Promise<boolean> {
  if (!email) return false;
  return db.tx(async (sql) => {
    const count = (await sql.query<{ n: string }>('SELECT count(*) AS n FROM members')).rows[0];
    if (Number(count.n) > 0) return false;
    const id = newId('mem');
    await sql.query('INSERT INTO members (id, email, role, created_at) VALUES ($1, $2, $3, $4)', [id, email, 'owner', now()]);
    await appendAudit(sql, { actor: 'system', projectId: null, action: 'member.bootstrap', detail: { memberId: id, email, role: 'owner' } });
    return true;
  });
}

/** Map a verified identity to a member, binding an outstanding invitation on first sign-in. */
async function resolveMember(db: Db, identity: Identity): Promise<MemberRow> {
  const known = (await db.query<MemberRow>('SELECT * FROM members WHERE subject = $1', [identity.subject])).rows[0];
  if (known) return known;
  return db.tx(async (sql) => {
    // Lock the row by email whether or not it is claimed yet: a desktop's first sign-in sends
    // several requests at once, and the ones that lose the race must find the binding the winner made.
    const row = (await sql.query<MemberRow>('SELECT * FROM members WHERE email = $1 FOR UPDATE', [identity.email])).rows[0];
    if (row?.subject === identity.subject) return row;
    // No invitation, or one already claimed by a different account at the identity provider.
    if (!row || row.subject !== null) throw new HttpError(403, 'This account has not been invited to the workspace. Ask an owner to add your email.');
    const name = row.name || identity.name;
    await sql.query('UPDATE members SET subject = $1, name = $2 WHERE id = $3', [identity.subject, name, row.id]);
    await appendAudit(sql, { actor: row.id, projectId: null, action: 'member.first_sign_in', detail: { memberId: row.id, subject: identity.subject } });
    return { ...row, subject: identity.subject, name };
  });
}

// Events the desktop may report. Everything the server itself records (members, projects,
// sources, sign-ins) is excluded so a client cannot forge an administrative entry.
const CLIENT_ACTION = /^(chat|model|agent|evidence|finding|connection|app|export)\.[a-z_]+$/;

const memberInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  name: z.string().trim().max(200).default(''),
  role: z.enum(['owner', 'reviewer', 'viewer']),
});
const memberPatch = z.object({ name: z.string().trim().max(200).optional(), role: z.enum(['owner', 'reviewer', 'viewer']).optional() });
const projectInput = z.object({ name: z.string().trim().min(1).max(200), description: z.string().trim().max(4000).default('') });
const projectPatch = z.object({ name: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(4000).optional() });
const cloudEntry = z.object({
  ref: z.string().min(1), kind: z.literal('folder'), name: z.string(), path: z.string(),
  ancestorRefs: z.array(z.string()).optional(),
});
const sourceInput = z.object({ provider: z.enum(['dropbox', 'onedrive', 'box']), root: cloudEntry.nullable() });
const auditBatch = z.object({
  events: z.array(z.object({
    id: z.string().min(8).max(100),
    projectId: z.string().nullable(),
    action: z.string().regex(CLIENT_ACTION, 'not an action a client may record'),
    detail: z.record(z.string(), z.unknown()).default({}),
    /** True when the model initiated the action on the member's behalf. */
    agent: z.boolean().default(false),
    clientTs: z.iso.datetime().optional(),
  })).min(1).max(200),
});

export function createApp(deps: AppDeps) {
  const { db } = deps;
  const app = new Hono<{ Variables: { principal: Principal } }>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof AuthError) return c.json({ error: err.message }, 401);
    if (err instanceof z.ZodError) return c.json({ error: z.prettifyError(err) }, 400);
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.get('/healthz', async (c) => {
    await db.query('SELECT 1');
    return c.json({ ok: true });
  });

  app.use('*', async (c, next) => {
    const header = c.req.header('Authorization') ?? '';
    if (!header.startsWith('Bearer ')) throw new HttpError(401, 'Sign in required.');
    const token = header.slice(7).trim();

    if (token.startsWith(BREAK_GLASS_PREFIX)) {
      const ok = deps.breakGlassSha256 !== null && breakGlassMatches(token.slice(BREAK_GLASS_PREFIX.length), deps.breakGlassSha256);
      // Every use, successful or not, goes on the record: this path bypasses the identity provider.
      await db.tx((sql) => appendAudit(sql, {
        actor: 'break-glass', projectId: null, action: ok ? 'auth.break_glass' : 'auth.break_glass_denied',
        detail: { method: c.req.method, path: c.req.path },
      }));
      if (!ok) throw new HttpError(401, 'Break-glass access is disabled or the token is wrong.');
      c.set('principal', { id: 'break-glass', role: 'owner', name: 'Break-glass owner', email: '', breakGlass: true });
      return next();
    }

    const member = await resolveMember(db, await deps.verifyToken(token));
    c.set('principal', { id: member.id, role: member.role, name: member.name, email: member.email, breakGlass: false });
    return next();
  });

  const requireRole = (p: Principal, ...roles: Role[]) => {
    if (!roles.includes(p.role)) throw new HttpError(403, `This needs the ${roles.join(' or ')} role; you are a ${p.role}.`);
  };
  /** Owners see every project; everyone else only those they were added to. */
  const requireProject = async (sql: Sql, p: Principal, projectId: string, write: boolean) => {
    if (write) requireRole(p, 'owner', 'reviewer');
    const project = (await sql.query<{ id: string }>('SELECT id FROM projects WHERE id = $1', [projectId])).rows[0];
    const member = p.role === 'owner' ||
      (await sql.query('SELECT 1 FROM project_members WHERE project_id = $1 AND member_id = $2', [projectId, p.id])).rows.length > 0;
    // Same answer for "missing" and "not yours" so project ids cannot be probed.
    if (!project || !member) throw new HttpError(404, 'Project not found.');
  };
  const ownerCount = async (sql: Sql) => Number((await sql.query<{ n: string }>("SELECT count(*) AS n FROM members WHERE role = 'owner'")).rows[0].n);

  // ---------- identity ----------

  app.get('/me', (c) => {
    const p = c.get('principal');
    return c.json({ id: p.id, name: p.name, email: p.email, role: p.role, breakGlass: p.breakGlass });
  });

  // ---------- members ----------

  app.get('/members', async (c) => {
    const rows = (await db.query<MemberRow>('SELECT * FROM members ORDER BY created_at, id')).rows;
    return c.json(rows.map(memberView));
  });

  app.post('/members', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const input = memberInput.parse(await c.req.json());
    const member = await db.tx(async (sql) => {
      if ((await sql.query('SELECT 1 FROM members WHERE email = $1', [input.email])).rows.length > 0) {
        throw new HttpError(409, 'A member with this email already exists.');
      }
      const row: MemberRow = { id: newId('mem'), subject: null, email: input.email, name: input.name, role: input.role, created_at: now() };
      await sql.query('INSERT INTO members (id, email, name, role, created_at) VALUES ($1, $2, $3, $4, $5)', [row.id, row.email, row.name, row.role, row.created_at]);
      await appendAudit(sql, { actor: p.id, projectId: null, action: 'member.invite', detail: { memberId: row.id, email: row.email, role: row.role } });
      return row;
    });
    return c.json(memberView(member), 201);
  });

  app.patch('/members/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const patch = memberPatch.parse(await c.req.json());
    const id = c.req.param('id');
    const member = await db.tx(async (sql) => {
      const row = (await sql.query<MemberRow>('SELECT * FROM members WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!row) throw new HttpError(404, 'Member not found.');
      if (row.role === 'owner' && patch.role && patch.role !== 'owner' && (await ownerCount(sql)) === 1) {
        throw new HttpError(409, 'A workspace needs at least one owner.');
      }
      const next = { ...row, name: patch.name ?? row.name, role: patch.role ?? row.role };
      await sql.query('UPDATE members SET name = $1, role = $2 WHERE id = $3', [next.name, next.role, id]);
      await appendAudit(sql, { actor: p.id, projectId: null, action: 'member.update', detail: { memberId: id, role: next.role, previousRole: row.role } });
      return next;
    });
    return c.json(memberView(member));
  });

  app.delete('/members/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const id = c.req.param('id');
    if (id === p.id) throw new HttpError(409, 'You cannot remove yourself. Ask another owner.');
    await db.tx(async (sql) => {
      const row = (await sql.query<MemberRow>('SELECT * FROM members WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!row) throw new HttpError(404, 'Member not found.');
      if (row.role === 'owner' && (await ownerCount(sql)) === 1) throw new HttpError(409, 'A workspace needs at least one owner.');
      await sql.query('DELETE FROM members WHERE id = $1', [id]);
      await appendAudit(sql, { actor: p.id, projectId: null, action: 'member.remove', detail: { memberId: id, email: row.email } });
    });
    return c.body(null, 204);
  });

  // ---------- projects ----------

  const loadProject = async (sql: Sql, id: string) => {
    const project = (await sql.query<{ id: string; name: string; description: string; created_by: string; created_at: string }>(
      'SELECT * FROM projects WHERE id = $1', [id])).rows[0];
    const members = (await sql.query<{ member_id: string }>('SELECT member_id FROM project_members WHERE project_id = $1 ORDER BY member_id', [id])).rows;
    const sources = (await sql.query<{ id: string; provider: string; root: string | null; added_by: string; added_at: string }>(
      'SELECT * FROM sources WHERE project_id = $1 ORDER BY added_at, id', [id])).rows;
    return {
      id: project.id, name: project.name, description: project.description, createdBy: project.created_by, createdAt: project.created_at,
      memberIds: members.map((m) => m.member_id),
      sources: sources.map((s) => ({ id: s.id, provider: s.provider, root: s.root ? JSON.parse(s.root) : null, addedBy: s.added_by, addedAt: s.added_at })),
    };
  };

  app.get('/projects', async (c) => {
    const p = c.get('principal');
    const ids = p.role === 'owner'
      ? (await db.query<{ id: string }>('SELECT id FROM projects ORDER BY created_at, id')).rows
      : (await db.query<{ id: string }>(
          'SELECT p.id FROM projects p JOIN project_members pm ON pm.project_id = p.id WHERE pm.member_id = $1 ORDER BY p.created_at, p.id', [p.id])).rows;
    return c.json(await Promise.all(ids.map((r) => loadProject(db, r.id))));
  });

  app.post('/projects', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner', 'reviewer');
    const input = projectInput.parse(await c.req.json());
    const project = await db.tx(async (sql) => {
      const id = newId('proj');
      await sql.query('INSERT INTO projects (id, name, description, created_by, created_at) VALUES ($1, $2, $3, $4, $5)', [id, input.name, input.description, p.id, now()]);
      if (!p.breakGlass) await sql.query('INSERT INTO project_members (project_id, member_id) VALUES ($1, $2)', [id, p.id]);
      await appendAudit(sql, { actor: p.id, projectId: id, action: 'project.create', detail: { name: input.name } });
      return loadProject(sql, id);
    });
    return c.json(project, 201);
  });

  app.get('/projects/:id', async (c) => {
    await requireProject(db, c.get('principal'), c.req.param('id'), false);
    return c.json(await loadProject(db, c.req.param('id')));
  });

  app.patch('/projects/:id', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('id');
    const patch = projectPatch.parse(await c.req.json());
    return c.json(await db.tx(async (sql) => {
      await requireProject(sql, p, id, true);
      await sql.query('UPDATE projects SET name = COALESCE($1, name), description = COALESCE($2, description) WHERE id = $3', [patch.name ?? null, patch.description ?? null, id]);
      await appendAudit(sql, { actor: p.id, projectId: id, action: 'project.update', detail: { ...patch } });
      return loadProject(sql, id);
    }));
  });

  app.put('/projects/:id/members', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const id = c.req.param('id');
    const { memberIds } = z.object({ memberIds: z.array(z.string()).max(500) }).parse(await c.req.json());
    return c.json(await db.tx(async (sql) => {
      await requireProject(sql, p, id, false);
      const wanted = [...new Set(memberIds)];
      const known = (await sql.query<{ id: string }>('SELECT id FROM members WHERE id = ANY($1)', [wanted])).rows.map((r) => r.id);
      if (known.length !== wanted.length) throw new HttpError(400, 'One or more member ids do not exist.');
      await sql.query('DELETE FROM project_members WHERE project_id = $1', [id]);
      for (const memberId of wanted) await sql.query('INSERT INTO project_members (project_id, member_id) VALUES ($1, $2)', [id, memberId]);
      await appendAudit(sql, { actor: p.id, projectId: id, action: 'project.set_members', detail: { memberIds: wanted.sort() } });
      return loadProject(sql, id);
    }));
  });

  app.post('/projects/:id/sources', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('id');
    const input = sourceInput.parse(await c.req.json());
    return c.json(await db.tx(async (sql) => {
      await requireProject(sql, p, id, true);
      const sourceId = newId('src');
      await sql.query('INSERT INTO sources (id, project_id, provider, root, added_by, added_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [sourceId, id, input.provider, input.root ? JSON.stringify(input.root) : null, p.id, now()]);
      await appendAudit(sql, { actor: p.id, projectId: id, action: 'source.add', detail: { sourceId, provider: input.provider, root: input.root?.path ?? '/' } });
      return loadProject(sql, id);
    }), 201);
  });

  app.delete('/projects/:id/sources/:sourceId', async (c) => {
    const p = c.get('principal');
    const { id, sourceId } = c.req.param();
    return c.json(await db.tx(async (sql) => {
      await requireProject(sql, p, id, true);
      const removed = await sql.query('DELETE FROM sources WHERE id = $1 AND project_id = $2 RETURNING id', [sourceId, id]);
      if (removed.rows.length === 0) throw new HttpError(404, 'Source not found.');
      await appendAudit(sql, { actor: p.id, projectId: id, action: 'source.remove', detail: { sourceId } });
      return loadProject(sql, id);
    }));
  });

  // ---------- audit ----------

  /** Desktop clients report what happened locally (model calls, tool calls, evidence acquisition). */
  app.post('/audit/events', async (c) => {
    const p = c.get('principal');
    const { events } = auditBatch.parse(await c.req.json());
    const results = await db.tx(async (sql) => {
      const checked = new Set<string>();
      const out: { id: string; seq: number; duplicate: boolean }[] = [];
      for (const ev of events) {
        if (ev.projectId && !checked.has(ev.projectId)) {
          await requireProject(sql, p, ev.projectId, false);
          checked.add(ev.projectId);
        }
        const { entry, duplicate } = await appendAudit(sql, {
          // The actor always comes from the verified sign-in, never from the request body.
          actor: ev.agent ? `agent:${p.id}` : p.id,
          projectId: ev.projectId,
          action: ev.action,
          detail: ev.clientTs ? { ...ev.detail, clientTs: ev.clientTs } : ev.detail,
          clientEventId: `${p.id}:${ev.id}`,
        });
        out.push({ id: ev.id, seq: entry.seq, duplicate });
      }
      return out;
    });
    return c.json({ results }, 201);
  });

  app.get('/audit', async (c) => {
    const p = c.get('principal');
    const q = z.object({
      projectId: z.string().optional(),
      after: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(1000).default(200),
      order: z.enum(['asc', 'desc']).default('asc'),
    }).parse(c.req.query());
    if (q.projectId) await requireProject(db, p, q.projectId, false);
    else requireRole(p, 'owner');
    return c.json(await listAudit(db, { projectId: q.projectId ?? null, afterSeq: q.after, limit: q.limit, newestFirst: q.order === 'desc' }));
  });

  app.get('/audit/verify', async (c) => c.json(await verifyAudit(db)));

  return app;
}
