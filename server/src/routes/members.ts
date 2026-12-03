import { INVITE_DAYS, type InviteAnswer, inviteRequest, memberPatch } from '../../protocol/index.ts';
import { newInviteToken } from '../app.ts';
import { newId } from '../relay.ts';
import type { App, RouteContext } from './context.ts';
import { HttpError, type MemberRow, type DeviceRow, one, log } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, deps, now, iso, changed, requireRole, revokeChatKeys, membersFor } = ctx;

  app.get('/me', (c) => c.json(c.get('principal')));

  // ---------- members, computers and invites ----------

  app.get('/members', async (c) => c.json(await membersFor(c.get('principal'))));

  /** Invite a new member, or (memberId) get a link that adds another computer for an existing one. */
  app.post('/invites', async (c) => {
    const p = c.get('principal');
    const w = c.env.workspace;
    const input = inviteRequest.parse(await c.req.json());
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
        if (
          email &&
          (await sql.query('SELECT 1 FROM members WHERE team_id = $1 AND lower(email) = $2', [p.teamId, email])).rows
            .length > 0
        ) {
          throw new HttpError(409, 'Someone with that email address is already in this workspace.');
        }
        memberId = newId('mem');
        await sql.query('INSERT INTO members (id, team_id, name, email, role, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [
          memberId,
          p.teamId,
          input.name,
          email,
          input.role,
          iso(),
        ]);
        await log(sql, p.teamId, p.memberId, 'member.invite', { memberId, role: input.role }, iso());
      }
      const { token, hash } = newInviteToken();
      const expiresAt = new Date(now().getTime() + INVITE_DAYS * 86_400_000).toISOString();
      await sql.query(
        'INSERT INTO invites (token_sha256, member_id, created_by, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)',
        [hash, memberId, p.memberId, iso(), expiresAt],
      );
      await log(sql, p.teamId, p.memberId, 'invite.create', { memberId }, iso());
      return { memberId, link: deps.inviteLink(w, token), expiresAt } satisfies InviteAnswer;
    });
    changed(c, p, { type: 'team.changed' });
    return c.json(result, 201);
  });

  app.patch('/members/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const input = memberPatch.parse(await c.req.json());
    await db.tx(async (sql) => {
      const m = await one<MemberRow>(sql, 'SELECT * FROM members WHERE id = $1 AND team_id = $2 FOR UPDATE', [
        c.req.param('id'),
        p.teamId,
      ]);
      if (!m) throw new HttpError(404, 'Member not found.');
      if (m.role === 'owner' && input.role && input.role !== 'owner') {
        const owners = (await sql.query("SELECT 1 FROM members WHERE team_id = $1 AND role = 'owner'", [p.teamId])).rows
          .length;
        if (owners === 1) throw new HttpError(409, 'A workspace needs at least one owner.');
      }
      if (input.role === 'viewer' && m.role !== 'viewer') await revokeChatKeys(sql, p.teamId, { memberId: m.id });
      const rank = { owner: 2, reviewer: 1, viewer: 0 } as const;
      if (input.role && input.role !== 'owner' && rank[input.role] < rank[m.role])
        await deps.onAccessLost?.(sql, p.teamId, { memberId: m.id, demotedTo: input.role });
      await sql.query('UPDATE members SET name = $1, role = $2 WHERE id = $3', [
        input.name ?? m.name,
        input.role ?? m.role,
        m.id,
      ]);
      await log(sql, p.teamId, p.memberId, 'member.update', { memberId: m.id, role: input.role ?? m.role }, iso());
    });
    changed(c, p, { type: 'team.changed' });
    return c.json({ ok: true });
  });

  /** Removes the member, their computers and every project key wrapped for them. They keep what they already downloaded. */
  app.delete('/members/:id', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const id = c.req.param('id');
    if (id === p.memberId) throw new HttpError(409, 'Ask another owner to remove you.');
    await db.tx(async (sql) => {
      // Marked before the delete, which takes the keys with it but would leave no trace that a new one is needed.
      await revokeChatKeys(sql, p.teamId, { memberId: id });
      await deps.onAccessLost?.(sql, p.teamId, { memberId: id, removed: true });
      const gone = (await sql.query('DELETE FROM members WHERE id = $1 AND team_id = $2 RETURNING id', [id, p.teamId]))
        .rows;
      if (gone.length === 0) throw new HttpError(404, 'Member not found.');
      await log(sql, p.teamId, p.memberId, 'member.remove', { memberId: id }, iso());
    });
    changed(c, p, { type: 'team.changed' });
    return c.json({ ok: true });
  });

  /** Remove one computer: a member's own, or anyone's by an owner. Its wrapped keys go with it. */
  app.delete('/devices/:id', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('id');
    // So nobody removes the computer they are sitting at and, with it, a workspace's last owner computer.
    if (id === p.deviceId)
      throw new HttpError(409, 'A computer cannot remove itself. Do it from another computer, or ask an owner.');
    await db.tx(async (sql) => {
      const device = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE team_id = $1 AND id = $2 FOR UPDATE', [
        p.teamId,
        id,
      ]);
      if (!device) throw new HttpError(404, 'Computer not found.');
      if (device.member_id !== p.memberId) requireRole(p, 'owner');
      await revokeChatKeys(sql, p.teamId, { deviceId: id });
      await deps.onAccessLost?.(sql, p.teamId, { deviceId: id, memberId: device.member_id });
      await sql.query('DELETE FROM devices WHERE team_id = $1 AND id = $2', [p.teamId, id]);
      await log(sql, p.teamId, p.memberId, 'device.remove', { deviceId: id, memberId: device.member_id }, iso());
    });
    changed(c, p, { type: 'team.changed' });
    return c.json({ ok: true });
  });
}
