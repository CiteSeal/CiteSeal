import { z } from 'zod';
import { chainHash, entrySigningInput, GENESIS_HASH, verify } from '../relay.ts';
import type { App, RouteContext } from './context.ts';
import {
  HttpError, MAX_ENTRY_CHARS, type DeviceRow, type EntryRow, blob, one,
} from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, deps, iso, requireProject } = ctx;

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
}
