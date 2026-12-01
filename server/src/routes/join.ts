import { z } from 'zod';
import type { Sql } from '../db.ts';
import { deviceIdOf, isKeyOfType, sha256Hex } from '../relay.ts';
import type { App, RouteContext } from './context.ts';
import {
  HttpError, type MemberRow, type DeviceRow, joinKeys, one, log,
} from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, deps, iso } = ctx;

  // ---------- open endpoints ----------

  app.get('/healthz', async (c) => {
    await db.query('SELECT 1');
    return c.json({ ok: true });
  });

  app.get('/info', async (c) => {
    const team = await one<{ name: string }>(db, 'SELECT name FROM teams ORDER BY created_at LIMIT 1');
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
    const existing = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE id = $1', [id]);
    if (existing && existing.member_id !== member.id) throw new HttpError(409, 'This computer is already registered to another member.');
    if (!existing) {
      await sql.query('INSERT INTO devices (id, member_id, sign_pub, dh_pub, created_at) VALUES ($1,$2,$3,$4,$5)', [id, member.id, keys.signPub, keys.dhPub, iso()]);
      await log(sql, member.team_id, member.id, 'device.join', { deviceId: id, how }, iso());
    }
    const team = await one<{ name: string }>(sql, 'SELECT name FROM teams WHERE id = $1', [member.team_id]);
    return { memberId: member.id, deviceId: id, name: member.name, role: member.role, team: team!.name };
  };

  app.post('/join', async (c) => {
    const input = joinKeys.extend({ invite: z.string().min(20).max(200), name: z.string().trim().max(200).optional() }).parse(await c.req.json());
    return c.json(await db.tx(async (sql) => {
      const invite = await one<{ member_id: string; expires_at: string; used_at: string | null }>(sql,
        'SELECT member_id, expires_at, used_at FROM invites WHERE token_sha256 = $1 FOR UPDATE', [sha256Hex(input.invite)]);
      if (!invite || invite.used_at || invite.expires_at < iso()) throw new HttpError(403, 'This invite link is not valid. It may have been used already or have expired; ask for a new one.');
      const member = await one<MemberRow>(sql, 'SELECT * FROM members WHERE id = $1', [invite.member_id]);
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
      let member = await one<MemberRow>(sql, 'SELECT * FROM members WHERE subject = $1', [identity.subject]);
      if (!member) {
        // First sign-in: an owner must already have invited this email address.
        member = await one<MemberRow>(sql, 'SELECT * FROM members WHERE lower(email) = $1 AND subject IS NULL', [identity.email]);
        if (!member) throw new HttpError(403, `${identity.email} has not been invited to this workspace. Ask an owner to invite that address.`);
        await sql.query('UPDATE members SET subject = $1, name = CASE WHEN name = \'\' THEN $2 ELSE name END WHERE id = $3', [identity.subject, identity.name, member.id]);
        if (member.name === '') member.name = identity.name;
      }
      return registerDevice(sql, member, input, 'sso');
    }), 201);
  });
}
