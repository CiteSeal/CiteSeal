import {
  EVENTS_VERSION,
  type JoinKeys,
  type Joined,
  joinRequest,
  joinSsoRequest,
  PROTOCOL_MIN_VERSION,
  PROTOCOL_VERSION,
  type ServerInfo,
} from '../../protocol/index.ts';
import type { Sql } from '../db.ts';
import { deviceIdOf, isKeyOfType, sha256Hex } from '../relay.ts';
import type { App, RouteContext, Workspace } from './context.ts';
import { HttpError, type MemberRow, type DeviceRow, one, log } from './context.ts';

/** Register a computer for a member of the workspace, or find it already registered to them. */
export async function registerDevice(
  sql: Sql,
  w: Workspace,
  member: Pick<MemberRow, 'id' | 'name' | 'role'>,
  keys: JoinKeys,
  how: string,
  at: string,
): Promise<Joined> {
  if (!isKeyOfType(keys.signPub, 'ed25519') || !isKeyOfType(keys.dhPub, 'x25519'))
    throw new HttpError(400, "The computer's public keys are not valid.");
  const id = deviceIdOf(keys.signPub, keys.dhPub);
  const existing = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE team_id = $1 AND id = $2', [w.id, id]);
  if (existing && existing.member_id !== member.id)
    throw new HttpError(409, 'This computer is already registered to another member.');
  if (!existing) {
    await sql.query(
      'INSERT INTO devices (team_id, id, member_id, sign_pub, dh_pub, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [w.id, id, member.id, keys.signPub, keys.dhPub, at],
    );
    await log(sql, w.id, member.id, 'device.join', { deviceId: id, how }, at);
  }
  return { memberId: member.id, deviceId: id, name: member.name, role: member.role, team: w.name };
}

export function register(app: App, ctx: RouteContext): void {
  const { db, deps, iso, changed } = ctx;

  // ---------- open endpoints ----------

  app.get('/info', (c) => {
    const w = c.env.workspace;
    return c.json({
      service: 'citeseal',
      protocol: PROTOCOL_VERSION,
      protocolMin: PROTOCOL_MIN_VERSION,
      events: EVENTS_VERSION,
      team: w.name,
      sso: deps.sso(w)?.info ?? null,
    } satisfies ServerInfo);
  });

  // What a person sees if they open an invite link in a browser instead of pasting it into the app.
  app.get('/join', (c) =>
    c.html(
      '<!doctype html><meta charset="utf-8"><title>Join the workspace</title>' +
        '<body style="font:16px/1.5 system-ui;max-width:34rem;margin:4rem auto;padding:0 1rem">' +
        '<h1 style="font-size:1.4rem">Join this workspace</h1>' +
        '<p>Copy the whole address of this page, then open <strong>CiteSeal</strong> on your computer, go to ' +
        '<strong>Settings &rsaquo; Workspace server</strong> and paste it under <strong>Invite link</strong>.</p>' +
        '<p style="color:#666">The link works once. This page did not receive the secret part of it.</p></body>',
    ),
  );

  app.post('/join', async (c) => {
    const w = c.env.workspace;
    const input = joinRequest.parse(await c.req.json());
    const joined = await db.tx(async (sql) => {
      const invite = await one<{ member_id: string; expires_at: string; used_at: string | null }>(
        sql,
        'SELECT member_id, expires_at, used_at FROM invites WHERE token_sha256 = $1 FOR UPDATE',
        [sha256Hex(input.invite)],
      );
      // A link for another workspace gets the same answer as a made-up one.
      const member =
        invite &&
        (await one<MemberRow>(sql, 'SELECT * FROM members WHERE id = $1 AND team_id = $2', [invite.member_id, w.id]));
      if (!invite || !member || invite.used_at || invite.expires_at < iso())
        throw new HttpError(
          403,
          'This invite link is not valid. It may have been used already or have expired; ask for a new one.',
        );
      if (input.name && member.name === '') {
        await sql.query('UPDATE members SET name = $1 WHERE id = $2', [input.name, member.id]);
        member.name = input.name;
      }
      await sql.query('UPDATE invites SET used_at = $1 WHERE token_sha256 = $2', [iso(), sha256Hex(input.invite)]);
      return registerDevice(sql, w, member, input, 'invite', iso());
    });
    changed(c, { teamId: w.id, ...joined }, { type: 'team.changed' });
    return c.json(joined, 201);
  });

  app.post('/join/sso', async (c) => {
    const w = c.env.workspace;
    const sso = deps.sso(w);
    if (!sso)
      throw new HttpError(404, 'This server was not set up for single sign-on. Ask an owner for an invite link.');
    const input = joinSsoRequest.parse(await c.req.json());
    const identity = await sso.verify(input.idToken);
    const joined = await db.tx(async (sql) => {
      let member = await one<MemberRow>(sql, 'SELECT * FROM members WHERE team_id = $1 AND subject = $2', [
        w.id,
        identity.subject,
      ]);
      if (!member) {
        // First sign-in: an owner must already have invited this email address.
        member = await one<MemberRow>(
          sql,
          'SELECT * FROM members WHERE team_id = $1 AND lower(email) = $2 AND subject IS NULL',
          [w.id, identity.email],
        );
        if (!member)
          throw new HttpError(
            403,
            `${identity.email} has not been invited to this workspace. Ask an owner to invite that address.`,
          );
        await sql.query(
          "UPDATE members SET subject = $1, name = CASE WHEN name = '' THEN $2 ELSE name END WHERE id = $3",
          [identity.subject, identity.name, member.id],
        );
        if (member.name === '') member.name = identity.name;
      }
      return registerDevice(sql, w, member, input, 'sso', iso());
    });
    changed(c, { teamId: w.id, ...joined }, { type: 'team.changed' });
    return c.json(joined, 201);
  });
}
