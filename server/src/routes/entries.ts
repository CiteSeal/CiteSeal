import { entriesQuery, type EntriesAnswer, type PostEntriesAnswer, postEntriesRequest } from '../../protocol/index.ts';
import { chainHash, entrySigningInput, GENESIS_HASH, sha256Hex, verify } from '../relay.ts';
import type { App, RouteContext } from './context.ts';
import { HttpError, type DeviceRow, type EntryRow, one } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, deps, iso, changed, requireProject } = ctx;

  // ---------- the encrypted log ----------

  app.post('/projects/:id/entries', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const input = postEntriesRequest(deps.maxEntriesPerRequest).parse(await c.req.json());
    const signer = await one<DeviceRow>(db, 'SELECT * FROM devices WHERE team_id = $1 AND id = $2', [
      p.teamId,
      p.deviceId,
    ]);
    const results = await db.tx(async (sql) => {
      // The row lock makes arrival order, and so the chain, the same for everyone.
      await requireProject(sql, p, projectId, true);
      // Only the chain's tail is needed, not the whole last entry: it can be 400 KB.
      const last = await one<{ seq: string; hash: string }>(
        sql,
        'SELECT seq, hash FROM entries WHERE team_id = $1 AND project_id = $2 ORDER BY seq DESC LIMIT 1',
        [p.teamId, projectId],
      );
      let seq = Number(last?.seq ?? 0);
      let prev = last?.hash ?? GENESIS_HASH;
      const out: PostEntriesAnswer['results'] = [];
      // One look-up for the whole request: which of these ids the log already has, and a fingerprint of what each
      // holds. Those added below join them, so a repeat within one request is a duplicate too.
      const stored = new Map<string, { content: string; seq: number | string; hash: string }>(
        (
          await sql.query<{ id: string; seq: string; hash: string; content: string }>(
            `SELECT id, seq, hash, encode(sha256(convert_to(ciphertext, 'UTF8')), 'hex') AS content
           FROM entries WHERE team_id = $1 AND project_id = $2 AND id = ANY($3)`,
            [p.teamId, projectId, input.entries.map((e) => e.id)],
          )
        ).rows.map((r) => [r.id, r]),
      );
      for (const e of input.entries) {
        const dup = stored.get(e.id);
        if (dup) {
          // A retry after a lost reply. The same id with different content is refused.
          if (dup.content !== sha256Hex(e.ciphertext))
            throw new HttpError(409, `Entry ${e.id} already exists with different content.`);
          out.push({ id: e.id, seq: Number(dup.seq), hash: dup.hash, duplicate: true });
          continue;
        }
        if (!verify(signer!.sign_pub, entrySigningInput(projectId, e.id, e.ciphertext), e.sig))
          throw new HttpError(400, `Entry ${e.id} is not signed by this computer.`);
        seq += 1;
        const hash = chainHash(prev, {
          projectId,
          seq,
          id: e.id,
          deviceId: p.deviceId,
          ciphertext: e.ciphertext,
          sig: e.sig,
        });
        await sql.query(
          `INSERT INTO entries (team_id, project_id, seq, id, device_id, member_id, ciphertext, sig, received_at, prev_hash, hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [p.teamId, projectId, seq, e.id, p.deviceId, p.memberId, e.ciphertext, e.sig, iso(), prev, hash],
        );
        stored.set(e.id, { content: sha256Hex(e.ciphertext), seq, hash });
        prev = hash;
        out.push({ id: e.id, seq, hash, duplicate: false });
      }
      return out;
    });
    const head = Math.max(...results.map((r) => r.seq));
    if (results.some((r) => !r.duplicate)) changed(c, p, { type: 'project.head', projectId, headSeq: head });
    return c.json({ results }, 201);
  });

  app.get('/projects/:id/entries', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const q = entriesQuery.parse(c.req.query());
    await requireProject(db, p, projectId);
    const rows = (
      await db.query<EntryRow>(
        'SELECT * FROM entries WHERE team_id = $1 AND project_id = $2 AND seq > $3 ORDER BY seq LIMIT $4',
        [p.teamId, projectId, q.after, q.limit],
      )
    ).rows;
    // The address this computer is calling from, as the server sees it. The desktops record it in
    // their own (encrypted) entries; the server keeps no readable record of who read what.
    const forwarded = deps.trustForwardedFor ? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() : undefined;
    const socket = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket
      ?.remoteAddress;
    return c.json({
      seenFrom: forwarded || socket || null,
      entries: rows.map((r) => ({
        seq: Number(r.seq),
        id: r.id,
        deviceId: r.device_id,
        memberId: r.member_id,
        ciphertext: r.ciphertext,
        sig: r.sig,
        receivedAt: r.received_at,
        prevHash: r.prev_hash,
        hash: r.hash,
      })),
    } satisfies EntriesAnswer);
  });
}
