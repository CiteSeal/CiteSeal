import { describe, expect, it } from 'vitest';
import { createApp, ensureBootstrap, LiveHub, type LiveMessage, newOwnerInvite } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { poolOptions } from '../src/db.ts';
import { speaksWith } from '../protocol/index.ts';
import { computer } from '../conformance/index.ts';
import { harness } from './helpers.ts';

// What only a server you run yourself has: its settings, its first start and its shell. The protocol
// itself is checked by conformance.test.ts.

describe('setup', () => {
  it('tells whether a desktop and a server have a protocol in common', () => {
    expect(speaksWith({ protocol: 1 })).toBe(true);
    expect(speaksWith({ protocol: 3, protocolMin: 1 })).toBe(true);
    // A server that has dropped this desktop's protocol, and one that says nothing about older ones.
    expect(speaksWith({ protocol: 3, protocolMin: 2 })).toBe(false);
    expect(speaksWith({ protocol: 2 })).toBe(false);
    expect(speaksWith({ protocol: 0 })).toBe(false);
  });

  it('bootstraps an empty server once', async () => {
    const h = await harness();
    expect(await ensureBootstrap(h.db, { teamName: 'Other', ownerName: 'X', ownerEmail: null })).toBeNull();
  });

  it('makes single sign-on optional and refuses half a configuration', () => {
    const base = { DATABASE_URL: 'postgres://x' };
    expect(loadConfig(base)).toMatchObject({
      oidcIssuer: null,
      publicUrl: 'http://localhost:8787',
      trustForwardedFor: false,
    });
    expect(() => loadConfig({ ...base, OIDC_ISSUER: 'https://idp.example/x' })).toThrow(/both/);
    expect(() =>
      loadConfig({ ...base, OIDC_ISSUER: 'https://login.microsoftonline.com/common/v2.0', OIDC_AUDIENCE: 'a' }),
    ).toThrow(/one Entra tenant/);
    expect(
      loadConfig({ ...base, PUBLIC_URL: 'https://review.example.com/', TRUST_FORWARDED_FOR: 'true' }),
    ).toMatchObject({ publicUrl: 'https://review.example.com', trustForwardedFor: true });
  });

  it('checks a managed database against the certificate authority it is given', () => {
    const url = 'postgres://u:p@db.example:25060/defaultdb?sslmode=require';
    expect(poolOptions(url, null)).toEqual({ connectionString: url });
    const managed = poolOptions(url, '-----BEGIN CERTIFICATE-----\nabc');
    expect(managed.ssl).toEqual({ ca: '-----BEGIN CERTIFICATE-----\nabc', rejectUnauthorized: true });
    // The address must not carry an sslmode that would override the certificate check.
    expect(managed.connectionString).toBe('postgres://u:p@db.example:25060/defaultdb');
    expect(loadConfig({ DATABASE_URL: url, DATABASE_CA_CERT: ' pem ' }).databaseCaCert).toBe('pem');
  });

  it('issues a recovery link for an owner from the server shell', async () => {
    const h = await harness();
    const token = (await newOwnerInvite(h.db))!;
    const recovered = await h.join(`x#${token}`);
    expect(recovered.joined.body).toMatchObject({ role: 'owner', memberId: h.owner.memberId });
  });
});

describe('a hub that loses a listener', () => {
  it("ends that computer's stream, so that it connects again", async () => {
    const h = await harness();
    // A hub shared between copies of a server reaches its listeners over a connection that can drop.
    let drop: (() => void) | undefined;
    class Dropping extends LiveHub {
      override subscribe(channel: string, listener: (m: LiveMessage) => void, lost?: () => void): () => void {
        drop = lost;
        return super.subscribe(channel, listener);
      }
    }
    const app = createApp({
      db: h.db,
      verifyToken: null,
      sso: null,
      publicUrl: 'https://review.example.test',
      now: () => new Date(h.clock.now),
      live: new Dropping(),
    });
    const pc = computer((path, init) => app.request(path, init), h.clock, h.owner.identity);
    const res = await app.request('/events', { headers: { Authorization: pc.authorization('GET', '/events') } });
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: ready');
    drop!();
    expect((await reader.read()).done).toBe(true);
  });
});

describe('a host told when someone loses access', () => {
  it('hears of a lower role, a removed member and a removed computer, inside the change itself', async () => {
    const heard: unknown[] = [];
    let fail = false;
    const h = await harness({
      onAccessLost: async (sql, teamId, lost) => {
        // Inside the transaction: the member and their computers are still there to look up.
        const devices = (
          await sql.query<{ id: string }>('SELECT id FROM devices WHERE team_id = $1 AND member_id = $2', [
            teamId,
            'memberId' in lost ? lost.memberId : '',
          ])
        ).rows.length;
        heard.push({ ...lost, devices });
        if (fail) throw new Error('host refused');
      },
    });
    const otto = await h.member('Otto', 'owner');
    const rev = await h.member('Rev', 'reviewer');
    await h.owner.call('PATCH', `/members/${otto.memberId}`, { role: 'reviewer' });
    await h.owner.call('PATCH', `/members/${otto.memberId}`, { role: 'viewer' });
    // Up, or the same role, is not a loss.
    await h.owner.call('PATCH', `/members/${otto.memberId}`, { role: 'reviewer' });
    await h.owner.call('PATCH', `/members/${otto.memberId}`, { name: 'Otto O' });
    await h.owner.call('DELETE', `/devices/${otto.id}`);
    await h.owner.call('DELETE', `/members/${rev.memberId}`);
    expect(heard).toEqual([
      { memberId: otto.memberId, demotedTo: 'reviewer', devices: 1 },
      { memberId: otto.memberId, demotedTo: 'viewer', devices: 1 },
      { deviceId: otto.id, memberId: otto.memberId, devices: 1 },
      { memberId: rev.memberId, removed: true, devices: 1 },
    ]);
    // A host that fails stops the change.
    fail = true;
    const third = await h.member('Tia', 'reviewer');
    expect((await h.owner.call('DELETE', `/members/${third.memberId}`)).status).toBe(500);
    expect((await h.db.query('SELECT 1 FROM members WHERE id = $1', [third.memberId])).rows).toHaveLength(1);
  });
});

describe("a host's own routes", () => {
  it('are served behind the same signature check, with the signed-in computer and the relay context', async () => {
    const h = await harness({
      routes: (app, ctx) => {
        app.get('/host-extra', async (c) => {
          const p = c.get('principal');
          ctx.requireRole(p, 'owner');
          const team = await ctx.db.query<{ name: string }>('SELECT name FROM teams WHERE id = $1', [p.teamId]);
          return c.json({ memberId: p.memberId, team: team.rows[0].name, at: ctx.iso() });
        });
      },
    });
    const rev = await h.member('Rev', 'reviewer');
    expect(await h.owner.call('GET', '/host-extra')).toMatchObject({
      status: 200,
      body: { memberId: h.owner.memberId, team: 'Test team' },
    });
    expect((await rev.call('GET', '/host-extra')).status).toBe(403);
    expect((await h.newComputer().call('GET', '/host-extra')).status).toBe(401);
  });
});
