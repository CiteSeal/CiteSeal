import { canonicalJson, type ChainBody, entryHash, GENESIS } from './chain.ts';
import type { Sql } from './db.ts';

export interface AuditEntry extends ChainBody {
  hash: string;
}

export interface AuditInput {
  actor: string;
  projectId: string | null;
  action: string;
  detail?: Record<string, unknown>;
  clientEventId?: string;
}

interface Row {
  seq: string;
  ts: string;
  actor: string;
  project_id: string | null;
  action: string;
  detail: string;
  prev_hash: string;
  hash: string;
}

const toEntry = (r: Row): AuditEntry => ({
  seq: Number(r.seq), ts: r.ts, actor: r.actor, projectId: r.project_id, action: r.action,
  detail: JSON.parse(r.detail) as Record<string, unknown>, prevHash: r.prev_hash, hash: r.hash,
});

/**
 * Append one entry. Must be called inside a transaction: the row lock on audit_head
 * is what makes concurrent appends queue up instead of forking the chain.
 */
export async function appendAudit(sql: Sql, input: AuditInput): Promise<{ entry: AuditEntry; duplicate: boolean }> {
  const head = (await sql.query<{ seq: string; hash: string }>('SELECT seq, hash FROM audit_head WHERE id = 1 FOR UPDATE')).rows[0];
  if (input.clientEventId) {
    const prior = await sql.query<Row>('SELECT * FROM audit WHERE client_event_id = $1', [input.clientEventId]);
    if (prior.rows[0]) return { entry: toEntry(prior.rows[0]), duplicate: true };
  }
  const body: ChainBody = {
    seq: Number(head.seq) + 1,
    ts: new Date().toISOString(),
    actor: input.actor,
    projectId: input.projectId,
    action: input.action,
    // Round-tripped through JSON so what is hashed is exactly what is stored and later re-read.
    detail: JSON.parse(canonicalJson(input.detail ?? {})) as Record<string, unknown>,
    prevHash: head.hash,
  };
  const entry: AuditEntry = { ...body, hash: entryHash(body) };
  await sql.query(
    `INSERT INTO audit (seq, ts, actor, project_id, action, detail, prev_hash, hash, client_event_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [entry.seq, entry.ts, entry.actor, entry.projectId, entry.action, canonicalJson(entry.detail), entry.prevHash, entry.hash, input.clientEventId ?? null],
  );
  await sql.query('UPDATE audit_head SET seq = $1, hash = $2 WHERE id = 1', [entry.seq, entry.hash]);
  return { entry, duplicate: false };
}

export async function listAudit(
  sql: Sql,
  opts: { projectId: string | null; afterSeq: number; limit: number; newestFirst?: boolean },
): Promise<AuditEntry[]> {
  const order = opts.newestFirst ? 'DESC' : 'ASC';
  const r = opts.projectId
    ? await sql.query<Row>(`SELECT * FROM audit WHERE project_id = $1 AND seq > $2 ORDER BY seq ${order} LIMIT $3`, [opts.projectId, opts.afterSeq, opts.limit])
    : await sql.query<Row>(`SELECT * FROM audit WHERE seq > $1 ORDER BY seq ${order} LIMIT $2`, [opts.afterSeq, opts.limit]);
  return r.rows.map(toEntry);
}

export interface Verification {
  ok: boolean;
  count: number;
  brokenAtSeq?: number;
  reason?: string;
}

export async function verifyAudit(sql: Sql): Promise<Verification> {
  let prev = GENESIS;
  let seq = 0;
  const fail = (at: number, reason: string): Verification => ({ ok: false, count: seq, brokenAtSeq: at, reason });
  for (;;) {
    const rows = (await sql.query<Row>('SELECT * FROM audit WHERE seq > $1 ORDER BY seq LIMIT 1000', [seq])).rows;
    if (rows.length === 0) break;
    for (const row of rows) {
      const { hash, ...body } = toEntry(row);
      if (body.seq !== seq + 1) return fail(body.seq, 'Sequence gap: an entry was removed or reordered.');
      if (body.prevHash !== prev) return fail(body.seq, 'Chain break: the previous entry was changed or removed.');
      if (entryHash(body) !== hash) return fail(body.seq, 'Entry content does not match its hash.');
      prev = hash;
      seq = body.seq;
    }
  }
  const head = (await sql.query<{ seq: string; hash: string }>('SELECT seq, hash FROM audit_head WHERE id = 1')).rows[0];
  if (Number(head.seq) !== seq || head.hash !== prev) {
    return fail(seq + 1, 'The log ends before the recorded chain head: entries were removed from the end.');
  }
  return { ok: true, count: seq };
}
