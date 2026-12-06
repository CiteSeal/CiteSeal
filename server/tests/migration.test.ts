import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync, sign as edSign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  chainHash,
  deviceAuthorization,
  deviceIdOf,
  entrySigningInput,
  GENESIS_HASH,
  requestSigningInput,
} from '../protocol/index.ts';
import { createApp } from '../src/app.ts';
import { migrate } from '../src/db.ts';
import { memoryDb } from './helpers.ts';

const MIGRATIONS = path.join(import.meta.dirname, '../src/migrations');
const PROJECT = 'proj_0123456789abcdef';
const AT = '2026-11-01T10:00:00.000Z';

describe('upgrading a server from before rows named their workspace', () => {
  it('keeps every account, key, entry and conversation, and the log still checks out', async () => {
    const db = await memoryDb();
    // The database as an earlier version of the server left it.
    await db.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at text NOT NULL)');
    for (const name of ['001_relay.sql', '002_shared_sessions.sql']) {
      await db.query(fs.readFileSync(path.join(MIGRATIONS, name), 'utf8'));
      await db.query('INSERT INTO schema_migrations (name, applied_at) VALUES ($1, $2)', [name, AT]);
    }
    const s = generateKeyPairSync('ed25519');
    const d = generateKeyPairSync('x25519');
    const der = (k: { export(o: { format: 'der'; type: 'spki' }): Buffer }) =>
      k.export({ format: 'der', type: 'spki' }).toString('base64');
    const keys = { signPub: der(s.publicKey), dhPub: der(d.publicKey) };
    const device = deviceIdOf(keys.signPub, keys.dhPub);
    const e1 = { projectId: PROJECT, seq: 1, id: 'e-0001', deviceId: device, ciphertext: 'CIPHER-1', sig: 'SIG-1' };
    const h1 = chainHash(GENESIS_HASH, e1);
    const e2 = { projectId: PROJECT, seq: 2, id: 'e-0002', deviceId: device, ciphertext: 'CIPHER-2', sig: 'SIG-2' };
    const h2 = chainHash(h1, e2);
    const rows: [string, unknown[]][] = [
      ['INSERT INTO teams (id, name, created_at) VALUES ($1,$2,$3)', ['team_1', 'Old team', AT]],
      [
        'INSERT INTO members (id, team_id, name, email, role, subject, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        ['mem_1', 'team_1', 'Olive', 'olive@example.test', 'owner', 'idp|olive', AT],
      ],
      [
        'INSERT INTO members (id, team_id, name, email, role, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        ['mem_2', 'team_1', 'Rev', null, 'reviewer', AT],
      ],
      [
        'INSERT INTO devices (id, member_id, sign_pub, dh_pub, created_at) VALUES ($1,$2,$3,$4,$5)',
        [device, 'mem_1', keys.signPub, keys.dhPub, AT],
      ],
      [
        'INSERT INTO devices (id, member_id, sign_pub, dh_pub, created_at) VALUES ($1,$2,$3,$4,$5)',
        ['dev_other', 'mem_2', 'S', 'D', AT],
      ],
      [
        'INSERT INTO projects (id, team_id, created_by, created_at) VALUES ($1,$2,$3,$4)',
        [PROJECT, 'team_1', 'mem_1', AT],
      ],
      ['INSERT INTO project_members (project_id, member_id) VALUES ($1,$2), ($1,$3)', [PROJECT, 'mem_1', 'mem_2']],
      [
        'INSERT INTO project_keys (project_id, device_id, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [PROJECT, device, 'WRAPPED', device, 'WSIG', AT],
      ],
      [
        'INSERT INTO entries (project_id, seq, id, device_id, member_id, ciphertext, sig, received_at, prev_hash, hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [PROJECT, 1, e1.id, device, 'mem_1', e1.ciphertext, e1.sig, AT, GENESIS_HASH, h1],
      ],
      [
        'INSERT INTO entries (project_id, seq, id, device_id, member_id, ciphertext, sig, received_at, prev_hash, hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [PROJECT, 2, e2.id, device, 'mem_1', e2.ciphertext, e2.sig, AT, h1, h2],
      ],
      [
        'INSERT INTO chats (id, project_id, member_id, head, body, updated_at, shared, version, config, config_version, key_epoch) VALUES ($1,$2,$3,$4,$5,$6,true,3,$7,1,1)',
        ['chat_1', PROJECT, 'mem_1', 'HEAD', 'BODY', AT, 'CONFIG'],
      ],
      [
        'INSERT INTO chat_keys (chat_id, device_id, epoch, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,1,$3,$2,$4,$5)',
        ['chat_1', device, 'CK', 'CKSIG', AT],
      ],
      [
        'INSERT INTO chat_locks (chat_id, member_id, device_id, token, acquired_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
        ['chat_1', 'mem_2', 'dev_other', 'OLD-TOKEN', AT, '2099-01-01T00:00:00.000Z'],
      ],
      [
        "INSERT INTO chat_queue (id, chat_id, member_id, device_id, body, state, taken_token, created_at, queued_at, taken_at) VALUES ($1,$2,$3,$4,$5,'taken',$6,$7,$7,$7)",
        ['msg_taken_0001', 'chat_1', 'mem_2', 'dev_other', 'Q-TAKEN', 'OLD-TOKEN', AT],
      ],
      [
        "INSERT INTO chat_queue (id, chat_id, member_id, device_id, body, state, created_at, queued_at) VALUES ($1,$2,$3,$4,$5,'queued',$6,$6)",
        ['msg_queued_0001', 'chat_1', 'mem_1', device, 'Q-WAITING', AT],
      ],
      [
        'INSERT INTO server_log (team_id, at, actor, action, detail) VALUES ($1,$2,$3,$4,$5)',
        ['team_1', AT, 'system', 'team.create', '{}'],
      ],
    ];
    for (const [text, params] of rows) await db.query(text, params);

    expect(await migrate(db)).toEqual(['003_workspace_keys.sql', '005_drop_workspace_provider.sql']);

    // The same computer, with the keys it always had, reads everything back through the server.
    const clock = Date.parse('2026-12-01T12:00:00.000Z');
    const app = createApp({
      db,
      verifyToken: null,
      sso: null,
      publicUrl: 'https://review.example.test',
      now: () => new Date(clock),
    });
    const call = async (method: string, route: string, body?: unknown) => {
      const text = body !== undefined ? JSON.stringify(body) : '';
      const sig = edSign(
        null,
        Buffer.from(requestSigningInput(method, route, String(clock), method === 'GET' ? '' : text)),
        s.privateKey,
      ).toString('base64');
      const res = await app.request(route, {
        method,
        headers: {
          Authorization: deviceAuthorization(device, String(clock), sig),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? text : undefined,
      });
      return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any -- the JSON reply is read loosely by the test
    };
    expect((await call('GET', '/me')).body).toMatchObject({
      memberId: 'mem_1',
      deviceId: device,
      teamId: 'team_1',
      role: 'owner',
    });
    expect(
      (await call('GET', '/members')).body.map((m: { id: string; devices: unknown[] }) => [m.id, m.devices.length]),
    ).toEqual([
      ['mem_1', 1],
      ['mem_2', 1],
    ]);
    expect((await call('GET', '/projects')).body).toMatchObject([
      {
        id: PROJECT,
        memberIds: ['mem_1', 'mem_2'],
        key: { wrapped: 'WRAPPED', wrappedBy: device, sig: 'WSIG' },
        devicesWithKey: [device],
        headSeq: 2,
      },
    ]);
    const { entries } = (await call('GET', `/projects/${PROJECT}/entries`)).body;
    expect(
      entries.map((e: { seq: number; id: string; ciphertext: string; prevHash: string; hash: string }) => [
        e.seq,
        e.id,
        e.ciphertext,
        e.prevHash,
        e.hash,
      ]),
    ).toEqual([
      [1, 'e-0001', 'CIPHER-1', GENESIS_HASH, h1],
      [2, 'e-0002', 'CIPHER-2', h1, h2],
    ]);
    // Entries are as unchangeable as before.
    await expect(db.query(`UPDATE entries SET ciphertext = 'x' WHERE seq = 1`, [])).rejects.toThrow(
      /cannot be changed/,
    );

    // The conversation is whole. The lock held during the upgrade is gone, and what it had taken waits again.
    expect((await call('GET', '/chats/chat_1')).body).toMatchObject({
      head: 'HEAD',
      body: 'BODY',
      shared: true,
      version: 3,
      config: 'CONFIG',
      configVersion: 1,
      keyEpoch: 1,
      lock: null,
      key: { wrapped: 'CK', wrappedBy: device, sig: 'CKSIG' },
      keyHolders: [device],
    });
    expect(
      (await call('GET', '/chats/chat_1/queue')).body.items.map((i: { id: string; state: string; body: string }) => [
        i.id,
        i.state,
        i.body,
      ]),
    ).toEqual([
      ['msg_taken_0001', 'queued', 'Q-TAKEN'],
      ['msg_queued_0001', 'queued', 'Q-WAITING'],
    ]);
    // And the server carries on from there: a new entry chains onto the old ones, and the session can be locked again.
    const sig = edSign(null, Buffer.from(entrySigningInput(PROJECT, 'e-new-0003', 'CIPHER-3')), s.privateKey).toString(
      'base64',
    );
    const added = await call('POST', `/projects/${PROJECT}/entries`, {
      entries: [{ id: 'e-new-0003', ciphertext: 'CIPHER-3', sig }],
    });
    expect(added.body.results).toEqual([
      {
        id: 'e-new-0003',
        seq: 3,
        duplicate: false,
        hash: chainHash(h2, {
          projectId: PROJECT,
          seq: 3,
          id: 'e-new-0003',
          deviceId: device,
          ciphertext: 'CIPHER-3',
          sig,
        }),
      },
    ]);
    expect((await call('POST', '/chats/chat_1/lock', {})).status).toBe(201);
    expect((await call('GET', '/server-log')).body.map((r: { action: string }) => r.action)).toContain('team.create');

    // Removing a member still takes their computers and keys with them.
    expect((await call('DELETE', '/members/mem_2')).status).toBe(200);
    expect((await db.query('SELECT id FROM devices', [])).rows).toEqual([{ id: device }]);
    expect((await db.query('SELECT member_id FROM project_members', [])).rows).toEqual([{ member_id: 'mem_1' }]);
    // Deleting the project takes its log and conversations with it.
    expect((await call('DELETE', `/projects/${PROJECT}`)).status).toBe(200);
    for (const table of [
      'entries',
      'chats',
      'chat_keys',
      'chat_locks',
      'chat_queue',
      'project_keys',
      'project_members',
    ]) {
      expect([table, (await db.query(`SELECT 1 FROM ${table}`, [])).rows.length]).toEqual([table, 0]);
    }
  });
});
