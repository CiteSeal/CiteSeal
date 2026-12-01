import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Sql } from '../db.ts';
import { newId, verify, wrapSigningInput } from '../relay.ts';
import type { ChatNotice } from '../app.ts';
import type { App, RouteContext } from './context.ts';
import {
  type Role, type Principal, HttpError, MAX_CHAT_CHARS, LOCK_LEASE_MS, MAX_LOCK_WAIT_MS, LOCK_POLL_MS, QUEUE_FALLBACK_MS, MAX_QUEUED_CHARS, MAX_QUEUE_LENGTH, MAX_CONFIG_CHARS, type DeviceRow, key, blob, one,
} from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, now, iso, sleep, live, requireProject } = ctx;

  // ---------- encrypted conversations ----------

  interface ChatRow {
    id: string; project_id: string; member_id: string; head: string; body: string; updated_at: string;
    shared: boolean; version: number; config: string | null; config_version: number; key_epoch: number;
    rekey_needed_at: string | null;
  }
  interface LockRow { chat_id: string; member_id: string; device_id: string; token: string; acquired_at: string; expires_at: string }

  /** Owners and reviewers write; viewers only read. */
  const isWriter = (p: Principal) => p.role === 'owner' || p.role === 'reviewer';
  /** Who may add to a session: its starter, or any writer once it is shared. */
  const canWrite = (p: Principal, chat: ChatRow) => isWriter(p) && (chat.member_id === p.memberId || chat.shared);

  /** Sent after the transaction commits, as a hint: apps also read the queue and the lock themselves. */
  const notify = (chat: ChatRow, p: Principal, change: ChatNotice['change']) => {
    const at = iso();
    live.publish(chat.project_id, { deviceId: p.deviceId, memberId: p.memberId, ciphertext: '', at, event: 'chat', notice: { kind: 'chat', chatId: chat.id, change, at } });
  };
  /** Put what a lock had taken and not finished back in the queue, waiting from `at`. */
  const requeue = (sql: Sql, chatId: string, at: string) =>
    sql.query("UPDATE chat_queue SET state = 'queued', taken_token = NULL, taken_at = NULL, queued_at = $2 WHERE chat_id = $1 AND state = 'taken'", [chatId, at]);

  /**
   * The session, locked for the rest of the transaction, with its lock. A lease that has run out is
   * cleared here, in the request that finds it, and what its holder had taken goes back in the queue,
   * so the next holder carries on where the run stopped. Nothing sweeps in the background.
   */
  const settle = async (sql: Sql, p: Principal, chatId: string) => {
    const chat = await one<ChatRow>(sql, 'SELECT * FROM chats WHERE id = $1 FOR UPDATE', [chatId]);
    if (!chat) throw new HttpError(404, 'Conversation not found.');
    await requireProject(sql, p, chat.project_id);
    let lock: LockRow | null = (await one<LockRow>(sql, 'SELECT * FROM chat_locks WHERE chat_id = $1', [chatId])) ?? null;
    if (lock && lock.expires_at <= iso()) {
      await sql.query('DELETE FROM chat_locks WHERE chat_id = $1', [chatId]);
      // It waits again from the moment the lease ended, not from when this request noticed.
      await requeue(sql, chatId, lock.expires_at);
      lock = null;
    }
    return { chat, lock };
  };
  const lockView = (lock: LockRow | null) => (lock ? { memberId: lock.member_id, deviceId: lock.device_id, acquiredAt: lock.acquired_at, expiresAt: lock.expires_at } : null);
  /** The caller's lock, by its token. */
  const requireLock = (p: Principal, lock: LockRow | null, token: string | undefined) => {
    if (!lock || !token || lock.token !== token || lock.device_id !== p.deviceId) {
      throw new HttpError(409, 'This computer does not hold the session lock, or it ran out. Get the lock again.');
    }
  };

  /** Save the conversation. A shared one is saved only by the computer holding its lock, and only from the latest copy. */
  app.put('/chats/:id', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('id');
    const input = z.object({
      projectId: z.string(), head: blob(20_000), body: blob(MAX_CHAT_CHARS),
      /** The version this save was made from. Refused when someone has saved since. */
      version: z.number().int().min(0).optional(),
      lockToken: z.string().max(100).optional(),
    }).parse(await c.req.json());
    const version = await db.tx(async (sql) => {
      await requireProject(sql, p, input.projectId);
      if (!isWriter(p)) throw new HttpError(403, 'Viewers cannot start or add to a review.');
      const exists = (await sql.query('SELECT 1 FROM chats WHERE id = $1', [id])).rows.length > 0;
      if (!exists) {
        await sql.query('INSERT INTO chats (id, project_id, member_id, head, body, updated_at, version) VALUES ($1,$2,$3,$4,$5,$6,1)', [id, input.projectId, p.memberId, input.head, input.body, iso()]);
        return 1;
      }
      const { chat, lock } = await settle(sql, p, id);
      if (chat.project_id !== input.projectId || !canWrite(p, chat)) throw new HttpError(403, 'Only the person who started this review can add to it.');
      if (chat.shared) requireLock(p, lock, input.lockToken);
      if (input.version !== undefined && input.version !== chat.version) {
        throw new HttpError(409, 'Someone saved this session since this copy was read. Read it again before saving.');
      }
      await sql.query('UPDATE chats SET head = $1, body = $2, updated_at = $3, version = version + 1 WHERE id = $4', [input.head, input.body, iso(), id]);
      return chat.version + 1;
    });
    return c.json({ ok: true, version });
  });

  app.get('/projects/:id/chats', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    await requireProject(db, p, projectId);
    const rows = (await db.query<{ id: string; member_id: string; head: string; updated_at: string; shared: boolean }>(
      'SELECT id, member_id, head, updated_at, shared FROM chats WHERE project_id = $1 ORDER BY updated_at DESC', [projectId])).rows;
    return c.json(rows.map((r) => ({ id: r.id, memberId: r.member_id, head: r.head, updatedAt: r.updated_at, shared: r.shared })));
  });

  app.get('/chats/:id', async (c) => {
    const p = c.get('principal');
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      // The session key is offered only to a writer's computer it was wrapped for.
      const mine = isWriter(p) ? (await one<{ wrapped: string; wrapped_by: string; sig: string; epoch: number }>(sql,
        'SELECT wrapped, wrapped_by, sig, epoch FROM chat_keys WHERE chat_id = $1 AND device_id = $2', [chat.id, p.deviceId])) : undefined;
      const writers = isWriter(p) ? (await sql.query<{ device_id: string }>('SELECT device_id FROM chat_keys WHERE chat_id = $1 AND epoch = $2', [chat.id, chat.key_epoch])).rows.map((r) => r.device_id).sort() : [];
      return {
        id: chat.id, projectId: chat.project_id, memberId: chat.member_id, head: chat.head, body: chat.body, updatedAt: chat.updated_at,
        shared: chat.shared, version: chat.version, canWrite: canWrite(p, chat), lock: lockView(lock),
        ...(isWriter(p) ? {
          config: chat.config, configVersion: chat.config_version, keyEpoch: chat.key_epoch, rekeyNeeded: chat.rekey_needed_at !== null,
          key: mine && mine.epoch === chat.key_epoch ? { wrapped: mine.wrapped, wrappedBy: mine.wrapped_by, sig: mine.sig } : null,
          /** Computers that already hold this epoch's key, so a writer can see whose are missing. */
          keyHolders: writers,
        } : {}),
      };
    });
    return c.json(out);
  });

  /** Open a session to the project's other writers, or close it to them again. Only its starter can. */
  app.patch('/chats/:id', async (c) => {
    const p = c.get('principal');
    const input = z.object({ shared: z.boolean() }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (chat.member_id !== p.memberId) throw new HttpError(403, 'Only the person who started this session can share it.');
      await sql.query('UPDATE chats SET shared = $1 WHERE id = $2', [input.shared, chat.id]);
      return chat;
    });
    notify(chat, p, 'settings');
    return c.json({ ok: true, shared: input.shared });
  });

  const chatKey = z.object({ deviceId: z.string(), wrapped: blob(2000), sig: blob(200) });
  /**
   * Store the session key wrapped for writers' computers. With a higher epoch it is a new key: the
   * old wraps are dropped and the settings, encrypted with the new key, must come in the same request.
   */
  app.put('/chats/:id/keys', async (c) => {
    const p = c.get('principal');
    const input = z.object({
      epoch: z.number().int().min(1), keys: z.array(chatKey).min(1).max(500),
      config: blob(MAX_CONFIG_CHARS).optional(), configVersion: z.number().int().min(0).optional(),
    }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, 'Only the project\'s owners and reviewers can hold a shared session\'s key.');
      const fresh = input.epoch === chat.key_epoch + 1;
      if (!fresh && input.epoch !== chat.key_epoch) {
        throw new HttpError(409, `The session key is at epoch ${chat.key_epoch}; a new key must be epoch ${chat.key_epoch + 1}. Read the session again.`);
      }
      if (!fresh && input.config !== undefined) throw new HttpError(400, 'Settings under the current key are changed with PUT /chats/:id/config.');
      if (fresh) {
        if (chat.config !== null && input.config === undefined) throw new HttpError(400, 'A new session key needs the settings encrypted with it.');
        if (!input.keys.some((k) => k.deviceId === p.deviceId)) throw new HttpError(400, 'A new session key must be wrapped for the computer making it.');
        if (input.configVersion !== undefined && input.configVersion !== chat.config_version) throw new HttpError(409, 'The settings changed since they were read.');
      }
      const signer = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE id = $1', [p.deviceId]);
      for (const k of input.keys) {
        const target = await one<{ role: Role }>(sql,
          `SELECT m.role FROM devices d JOIN members m ON m.id = d.member_id
           JOIN project_members pm ON pm.member_id = m.id AND pm.project_id = $1 WHERE d.id = $2`, [chat.project_id, k.deviceId]);
        if (!target || target.role === 'viewer') throw new HttpError(400, `Computer ${k.deviceId} does not belong to an owner or reviewer of this project.`);
        if (!verify(signer!.sign_pub, wrapSigningInput(`chat:${chat.id}`, k.deviceId, k.wrapped), k.sig)) throw new HttpError(400, 'A wrapped key is not signed by this computer.');
      }
      if (fresh) {
        await sql.query('DELETE FROM chat_keys WHERE chat_id = $1', [chat.id]);
        await sql.query('UPDATE chats SET key_epoch = $1, rekey_needed_at = NULL WHERE id = $2', [input.epoch, chat.id]);
        if (input.config !== undefined) await sql.query('UPDATE chats SET config = $1, config_version = config_version + 1 WHERE id = $2', [input.config, chat.id]);
      }
      for (const k of input.keys) {
        await sql.query(
          `INSERT INTO chat_keys (chat_id, device_id, epoch, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (chat_id, device_id) DO UPDATE SET epoch = EXCLUDED.epoch, wrapped = EXCLUDED.wrapped, wrapped_by = EXCLUDED.wrapped_by, sig = EXCLUDED.sig, created_at = EXCLUDED.created_at`,
          [chat.id, k.deviceId, input.epoch, k.wrapped, p.deviceId, k.sig, iso()]);
      }
      return chat;
    });
    notify(chat, p, 'settings');
    return c.json({ ok: true });
  });

  /** Replace the session's settings, encrypted with the current session key. */
  app.put('/chats/:id/config', async (c) => {
    const p = c.get('principal');
    // `version` is the configVersion last read; `epoch` the session key the settings are encrypted with.
    const input = z.object({ config: blob(MAX_CONFIG_CHARS), version: z.number().int().min(0), epoch: z.number().int().min(1) }).parse(await c.req.json());
    const result = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, 'Only the project\'s owners and reviewers can change a shared session\'s settings.');
      if (input.epoch !== chat.key_epoch) throw new HttpError(409, `The session key is now at epoch ${chat.key_epoch}. Read the session again.`);
      if (input.version !== chat.config_version) throw new HttpError(409, `Someone changed these settings since they were read (now version ${chat.config_version}). Read them again.`);
      await sql.query('UPDATE chats SET config = $1, config_version = config_version + 1 WHERE id = $2', [input.config, chat.id]);
      return { chat, configVersion: chat.config_version + 1 };
    });
    notify(result.chat, p, 'settings');
    return c.json({ version: result.configVersion });
  });

  /** Who holds the session lock, or null. */
  app.get('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const lock = await db.tx(async (sql) => (await settle(sql, p, c.req.param('id'))).lock);
    return c.json({ lock: lockView(lock) });
  });

  /**
   * Get the session lock, waiting up to `waitMs` (at most 10 seconds) for it to come free. A refusal
   * says how long was waited, so an app that wants to wait longer asks again.
   */
  app.post('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const chatId = c.req.param('id');
    const input = z.object({ waitMs: z.number().int().min(0).optional() }).parse(await c.req.json().catch(() => ({})));
    const waitMs = Math.min(input.waitMs ?? 0, MAX_LOCK_WAIT_MS);
    const started = now().getTime();
    for (;;) {
      const got = await db.tx(async (sql) => {
        const { chat, lock } = await settle(sql, p, chatId);
        if (!canWrite(p, chat)) throw new HttpError(403, p.role === 'viewer' ? 'Viewers cannot add to a review.' : 'Only the person who started this review can add to it.');
        if (lock) return { chat, held: lock };
        const token = randomBytes(24).toString('base64url');
        const acquiredAt = iso();
        const expiresAt = new Date(now().getTime() + LOCK_LEASE_MS).toISOString();
        await sql.query('INSERT INTO chat_locks (chat_id, member_id, device_id, token, acquired_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
          [chatId, p.memberId, p.deviceId, token, acquiredAt, expiresAt]);
        return { chat, token, acquiredAt, expiresAt };
      });
      if ('token' in got) {
        notify(got.chat, p, 'lock');
        return c.json({ token: got.token, acquiredAt: got.acquiredAt, expiresAt: got.expiresAt, leaseMs: LOCK_LEASE_MS }, 201);
      }
      const waited = now().getTime() - started;
      if (waited >= waitMs) {
        return c.json({ error: 'Someone else is running this session\'s model.', holder: lockView(got.held), waitedMs: waitMs }, 409);
      }
      await sleep(Math.min(LOCK_POLL_MS, waitMs - waited));
    }
  });

  /** Keep the lock while the model runs. */
  app.post('/chats/:id/lock/renew', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const expiresAt = await db.tx(async (sql) => {
      const { lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const expiresAt = new Date(now().getTime() + LOCK_LEASE_MS).toISOString();
      await sql.query('UPDATE chat_locks SET expires_at = $1 WHERE chat_id = $2', [expiresAt, lock!.chat_id]);
      return expiresAt;
    });
    return c.json({ expiresAt });
  });

  /** Give the lock up. Whatever was taken and not finished goes back in the queue. */
  app.delete('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      await sql.query('DELETE FROM chat_locks WHERE chat_id = $1', [chat.id]);
      await requeue(sql, chat.id, iso());
      return chat;
    });
    notify(chat, p, 'lock');
    return c.json({ ok: true });
  });

  /**
   * Add a message to the session's queue. Every message goes through the queue, model running or not.
   * The app may name it, so a message sent again after a dropped connection is kept once.
   */
  app.post('/chats/:id/messages', async (c) => {
    const p = c.get('principal');
    const input = z.object({ id: z.string().regex(/^msg_[A-Za-z0-9_-]{8,64}$/).optional(), body: blob(MAX_QUEUED_CHARS) }).parse(await c.req.json());
    const out = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat)) throw new HttpError(403, p.role === 'viewer' ? 'Viewers cannot add to a review.' : 'Only the person who started this review can add to it.');
      if (input.id) {
        const had = await one<{ chat_id: string; seq: string; body: string; state: string; member_id: string }>(sql,
          'SELECT chat_id, seq, body, state, member_id FROM chat_queue WHERE id = $1', [input.id]);
        if (had) {
          // A finished message's body is cleared, so it counts as already sent whatever it said.
          const same = had.chat_id === chat.id && had.member_id === p.memberId && (had.state === 'done' || had.body === input.body);
          if (!same) throw new HttpError(409, 'A different message was already sent with that id.');
          return { chat, id: input.id, seq: Number(had.seq), state: had.state, duplicate: true };
        }
      }
      const waiting = Number((await one<{ n: string }>(sql, "SELECT count(*) AS n FROM chat_queue WHERE chat_id = $1 AND state <> 'done'", [chat.id]))!.n);
      if (waiting >= MAX_QUEUE_LENGTH) throw new HttpError(409, `${MAX_QUEUE_LENGTH} messages are already waiting in this session. Wait for the model to catch up.`);
      const id = input.id ?? newId('msg');
      const at = iso();
      const row = await one<{ seq: string }>(sql,
        "INSERT INTO chat_queue (id, chat_id, member_id, device_id, body, state, created_at, queued_at) VALUES ($1,$2,$3,$4,$5,'queued',$6,$6) RETURNING seq",
        [id, chat.id, p.memberId, p.deviceId, input.body, at]);
      return { chat, id, seq: Number(row!.seq), state: 'queued', duplicate: false };
    });
    if (!out.duplicate) notify(out.chat, p, 'queue');
    return c.json({ id: out.id, seq: out.seq, state: out.state, duplicate: out.duplicate }, out.duplicate ? 200 : 201);
  });

  /** The messages not yet answered, oldest first. */
  app.get('/chats/:id/queue', async (c) => {
    const p = c.get('principal');
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      const rows = (await sql.query<{ id: string; seq: string; member_id: string; device_id: string; body: string; state: string; created_at: string; queued_at: string; taken_at: string | null }>(
        "SELECT id, seq, member_id, device_id, body, state, created_at, queued_at, taken_at FROM chat_queue WHERE chat_id = $1 AND state <> 'done' ORDER BY seq", [chat.id])).rows;
      return {
        lock: lockView(lock),
        items: rows.map((r) => ({ id: r.id, seq: Number(r.seq), memberId: r.member_id, deviceId: r.device_id, body: r.body, state: r.state, createdAt: r.created_at, queuedAt: r.queued_at, takenAt: r.taken_at })),
      };
    });
    return c.json(out);
  });

  /**
   * The lock holder takes the next message to run. A message is its sender's to run; once it has waited
   * 30 seconds (since it was sent, or since it last went back in the queue), any writer may run it, so it
   * does not stall while its sender is away. Asking again under the same lock returns the same message.
   */
  app.post('/chats/:id/queue/take', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    type Item = { id: string; seq: string; member_id: string; device_id: string; body: string; created_at: string; queued_at: string };
    const view = (r: Item) => ({ id: r.id, seq: Number(r.seq), memberId: r.member_id, deviceId: r.device_id, body: r.body, state: 'taken' as const, createdAt: r.created_at, queuedAt: r.queued_at });
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const already = await one<Item>(sql, "SELECT * FROM chat_queue WHERE chat_id = $1 AND state = 'taken' AND taken_token = $2", [chat.id, input.token]);
      if (already) return { chat, item: view(already), fresh: false };
      const head = await one<Item>(sql, "SELECT * FROM chat_queue WHERE chat_id = $1 AND state = 'queued' ORDER BY seq LIMIT 1", [chat.id]);
      if (!head) return { chat, item: null, fresh: false };
      if (head.member_id !== p.memberId) {
        const retryAfterMs = QUEUE_FALLBACK_MS - (now().getTime() - new Date(head.queued_at).getTime());
        if (retryAfterMs > 0) {
          return { chat, refused: { id: head.id, memberId: head.member_id, retryAfterMs } };
        }
      }
      await sql.query("UPDATE chat_queue SET state = 'taken', taken_token = $1, taken_at = $2 WHERE id = $3", [input.token, iso(), head.id]);
      return { chat, item: view(head), fresh: true };
    });
    if ('refused' in out) return c.json({ error: 'The next message is its sender\'s to run. Anyone may run it once it has waited 30 seconds.', head: out.refused }, 409);
    if (out.fresh) notify(out.chat, p, 'queue');
    return c.json({ item: out.item });
  });

  /** The message taken has been answered and the answer saved. */
  app.post('/chats/:id/queue/:itemId/done', async (c) => {
    const p = c.get('principal');
    const input = z.object({ token: z.string().max(100) }).parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const item = await one<{ state: string; taken_token: string | null }>(sql, 'SELECT state, taken_token FROM chat_queue WHERE id = $1 AND chat_id = $2', [c.req.param('itemId'), chat.id]);
      if (!item) throw new HttpError(404, 'No such message in this session.');
      if (item.state === 'done') return null;
      if (item.state !== 'taken' || item.taken_token !== input.token) throw new HttpError(409, 'That message was not taken with this lock.');
      // The answer is in the saved conversation; the queued copy is not kept.
      await sql.query("UPDATE chat_queue SET state = 'done', done_at = $1, body = '' WHERE id = $2", [iso(), c.req.param('itemId')]);
      return chat;
    });
    if (chat) notify(chat, p, 'queue');
    return c.json({ ok: true });
  });
}
