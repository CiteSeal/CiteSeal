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

/**
 * The page behind an invite link. The link's secret part is after the "#", which a browser never sends, so this page
 * is the same for every link and the server learns nothing from serving it. Its script reads the whole address in the
 * browser and makes "Open in CiteSeal" an address of the app's own kind that carries it ("citeseal://join?link=…",
 * src/shared/inviteLink.ts in the app); the app fills the link in and the person joins there. Someone without the app
 * downloads it first and comes back to this page, or pastes the address into the app.
 */
const JOIN_SCRIPT =
  "var l=location.href,o=document.getElementById('open'),m=document.getElementById('missing');" +
  "if(location.hash.length>1){o.href='citeseal://join?link='+encodeURIComponent(l);}" +
  'else{o.hidden=true;m.hidden=false;}' +
  "document.getElementById('copy').addEventListener('click',function(){" +
  "var b=this;navigator.clipboard.writeText(l).then(function(){b.textContent='Copied';});});";
const JOIN_STYLE =
  'body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#1d1c1a;background:#f6f5f2}' +
  'h1{font-size:1.5rem;margin:0 0 .5rem}h2{font-size:1rem;margin:2rem 0 .25rem}p{margin:.5rem 0}' +
  '.b{display:inline-block;font:inherit;font-weight:600;padding:.6rem 1rem;border-radius:8px;border:1px solid #1f3a5f;' +
  'color:#1f3a5f;background:#fff;text-decoration:none;cursor:pointer;margin:.25rem .5rem .25rem 0}' +
  '.p{background:#1f3a5f;color:#fff}.m{color:#5c5952;font-size:.9rem}' +
  '@media(prefers-color-scheme:dark){body{color:#ecebe6;background:#1b1b1a}.b{background:#242422;color:#a9c1e6;' +
  'border-color:#a9c1e6}.p{background:#a9c1e6;color:#1b1b1a}.m{color:#9c998f}}';
const hashOf = (text: string) =>
  `'sha256-${btoa(String.fromCharCode(...(sha256Hex(text).match(/../g) ?? []).map((h) => parseInt(h, 16))))}'`;
/** Nothing loads from anywhere: only this page's own script and style run, each named by its hash. */
const JOIN_PAGE_POLICY = `default-src 'none'; script-src ${hashOf(JOIN_SCRIPT)}; style-src ${hashOf(JOIN_STYLE)}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const JOIN_PAGE =
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<meta name="robots" content="noindex"><title>Join the workspace</title>' +
  `<style>${JOIN_STYLE}</style>` +
  '<h1>You are invited to a CiteSeal workspace</h1>' +
  '<p>The workspace is joined in the CiteSeal app, on your computer. The link works once.</p>' +
  '<p><a class="b p" id="open" href="#">Open in CiteSeal</a>' +
  '<a class="b" href="https://citeseal.org/download/">Download CiteSeal</a></p>' +
  '<p id="missing" hidden><strong>This address is missing its last part (after the #).</strong> Open the whole link you were sent.</p>' +
  '<h2>New to CiteSeal?</h2>' +
  '<p>Download and open the app, then come back to this page and press <strong>Open in CiteSeal</strong>. ' +
  'Or copy this page&rsquo;s address and paste it on the app&rsquo;s first screen, under <strong>Have an invite link?</strong></p>' +
  '<h2>Already using CiteSeal?</h2>' +
  '<p>If the button does nothing, copy this page&rsquo;s address and paste it in the app under ' +
  '<strong>Settings &rsaquo; Workspace server</strong>, in <strong>Invite link</strong>.</p>' +
  '<p><button class="b" id="copy" type="button">Copy this page&rsquo;s address</button></p>' +
  '<p class="m">This page did not receive the secret part of the link: a browser keeps what comes after the # to itself.</p>' +
  `<script>${JOIN_SCRIPT}</script></html>`;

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

  // What a person sees when they open an invite link in a browser: a way into the app, which is where it is joined.
  app.get('/join', (c) => {
    c.header('Content-Security-Policy', JOIN_PAGE_POLICY);
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
    return c.html(JOIN_PAGE);
  });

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
