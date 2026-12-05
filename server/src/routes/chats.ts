import { randomBytes } from 'node:crypto';
import {
  chatConfigRequest,
  chatKeyScope,
  chatKeysRequest,
  type ChatNotice,
  LOCK_LEASE_MS,
  LOCK_POLL_LISTENING_MS,
  LOCK_POLL_MS,
  type LockGranted,
  type LockView,
  lockRequest,
  lockTokenRequest,
  MAX_LOCK_WAIT_MS,
  MAX_QUEUE_LENGTH,
  QUEUE_FALLBACK_MS,
  type QueueAnswer,
  queueMessageRequest,
  type RemoteChat,
  type RemoteChatHead,
  type RemoteQueueItem,
  type SaveChatAnswer,
  saveChatRequest,
  shareChatRequest,
  type TakeAnswer,
} from '../../protocol/index.ts';
import type { Sql } from '../db.ts';
import { newId, sha256Hex, verify, wrapSigningInput } from '../relay.ts';
import type { App, RouteContext } from './context.ts';
import { type Role, type Principal, HttpError, type DeviceRow, one } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, now, iso, sleep, live, eventsChannel, announce, changed, requireProject } = ctx;

  // ---------- encrypted conversations ----------

  /** The session's own columns, without its head, body or settings: those are read only where they are sent. */
  interface ChatRow {
    id: string;
    project_id: string;
    member_id: string;
    updated_at: string;
    shared: boolean;
    version: number;
    config_version: number;
    key_epoch: number;
    rekey_needed_at: string | null;
    /** Whether settings are stored, without reading them: they can be 100 KB. */
    has_config: boolean;
  }
  /** Only the hash of a lock's token is kept. */
  interface LockRow {
    chat_id: string;
    member_id: string;
    device_id: string;
    token_sha256: string;
    acquired_at: string;
    expires_at: string;
  }

  /** Owners and reviewers write; viewers only read. */
  const isWriter = (p: Principal) => p.role === 'owner' || p.role === 'reviewer';
  /** Who may add to a session: its starter, or any writer once it is shared. */
  const canWrite = (p: Principal, chat: ChatRow) => isWriter(p) && (chat.member_id === p.memberId || chat.shared);

  /** Sent after the transaction commits, as a hint: apps also read the queue and the lock themselves. */
  const notify = (c: { executionCtx: unknown }, chat: ChatRow, p: Principal, change: ChatNotice['change']) => {
    const at = iso();
    announce(c, eventsChannel(p.teamId), {
      deviceId: p.deviceId,
      memberId: p.memberId,
      ciphertext: '',
      at,
      event: 'chat',
      notice: { kind: 'chat', chatId: chat.id, change, at },
      projectId: chat.project_id,
    });
  };
  /** Put what a lock had taken and not finished back in the queue, waiting from `at`. */
  const requeue = (sql: Sql, teamId: string, chatId: string, at: string) =>
    sql.query(
      "UPDATE chat_queue SET state = 'queued', taken_by = NULL, taken_at = NULL, queued_at = $3 WHERE team_id = $1 AND chat_id = $2 AND state = 'taken'",
      [teamId, chatId, at],
    );

  /**
   * The session, locked for the rest of the transaction, with its lock. A lease that has run out is
   * cleared here, in the request that finds it, and what its holder had taken goes back in the queue,
   * so the next holder carries on where the run stopped. Nothing sweeps in the background.
   *
   * The conversation itself is never read here: the body can be megabytes, and most routes that come
   * here (the queue, the lock, a save) have no use for it. Reading it on every lock renewal and queue
   * poll was most of the database's network transfer. GET /chats/:id reads it separately.
   */
  const settle = async (sql: Sql, p: Principal, chatId: string) => {
    const chat = await one<ChatRow>(
      sql,
      `SELECT id, project_id, member_id, updated_at, shared, version, config_version, key_epoch, rekey_needed_at,
              config IS NOT NULL AS has_config
       FROM chats WHERE team_id = $1 AND id = $2 FOR UPDATE`,
      [p.teamId, chatId],
    );
    if (!chat) throw new HttpError(404, 'Conversation not found.');
    await requireProject(sql, p, chat.project_id);
    let lock: LockRow | null =
      (await one<LockRow>(sql, 'SELECT * FROM chat_locks WHERE team_id = $1 AND chat_id = $2', [p.teamId, chatId])) ??
      null;
    if (lock && lock.expires_at <= iso()) {
      await sql.query('DELETE FROM chat_locks WHERE team_id = $1 AND chat_id = $2', [p.teamId, chatId]);
      // It waits again from the moment the lease ended, not from when this request noticed.
      await requeue(sql, p.teamId, chatId, lock.expires_at);
      lock = null;
    }
    return { chat, lock };
  };
  const lockView = (lock: LockRow | null): LockView | null =>
    lock
      ? { memberId: lock.member_id, deviceId: lock.device_id, acquiredAt: lock.acquired_at, expiresAt: lock.expires_at }
      : null;
  /** The caller's lock, by its token. */
  const requireLock = (p: Principal, lock: LockRow | null, token: string | undefined) => {
    if (!lock || !token || lock.token_sha256 !== sha256Hex(token) || lock.device_id !== p.deviceId) {
      throw new HttpError(409, 'This computer does not hold the session lock, or it ran out. Get the lock again.');
    }
  };

  /** Save the conversation. A shared one is saved only by the computer holding its lock, and only from the latest copy. */
  app.put('/chats/:id', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('id');
    const input = saveChatRequest.parse(await c.req.json());
    const version = await db.tx(async (sql) => {
      await requireProject(sql, p, input.projectId);
      if (!isWriter(p)) throw new HttpError(403, 'Viewers cannot start or add to a review.');
      const exists =
        (await sql.query('SELECT 1 FROM chats WHERE team_id = $1 AND id = $2', [p.teamId, id])).rows.length > 0;
      if (!exists) {
        await sql.query(
          'INSERT INTO chats (team_id, id, project_id, member_id, head, body, updated_at, version) VALUES ($1,$2,$3,$4,$5,$6,$7,1)',
          [p.teamId, id, input.projectId, p.memberId, input.head, input.body, iso()],
        );
        return 1;
      }
      const { chat, lock } = await settle(sql, p, id);
      if (chat.project_id !== input.projectId || !canWrite(p, chat))
        throw new HttpError(403, 'Only the person who started this review can add to it.');
      if (chat.shared) requireLock(p, lock, input.lockToken);
      if (input.version !== undefined && input.version !== chat.version) {
        throw new HttpError(409, 'Someone saved this session since this copy was read. Read it again before saving.');
      }
      await sql.query(
        'UPDATE chats SET head = $1, body = $2, updated_at = $3, version = version + 1 WHERE team_id = $4 AND id = $5',
        [input.head, input.body, iso(), p.teamId, id],
      );
      return chat.version + 1;
    });
    changed(c, p, { type: 'chat.updated', projectId: input.projectId, chatId: id });
    return c.json({ ok: true, version } satisfies SaveChatAnswer);
  });

  app.get('/projects/:id/chats', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    await requireProject(db, p, projectId);
    const rows = (
      await db.query<{ id: string; member_id: string; head: string; updated_at: string; shared: boolean }>(
        'SELECT id, member_id, head, updated_at, shared FROM chats WHERE team_id = $1 AND project_id = $2 ORDER BY updated_at DESC',
        [p.teamId, projectId],
      )
    ).rows;
    return c.json(
      rows.map((r): RemoteChatHead => ({
        id: r.id,
        memberId: r.member_id,
        head: r.head,
        updatedAt: r.updated_at,
        shared: r.shared,
      })),
    );
  });

  app.get('/chats/:id', async (c) => {
    const p = c.get('principal');
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      // The one route that sends the conversation reads it here, on the row settle has already locked.
      const content = (await one<{ head: string; body: string; config: string | null }>(
        sql,
        'SELECT head, body, config FROM chats WHERE team_id = $1 AND id = $2',
        [p.teamId, chat.id],
      ))!;
      // The session key is offered only to a writer's computer it was wrapped for.
      const mine = isWriter(p)
        ? await one<{ wrapped: string; wrapped_by: string; sig: string; epoch: number }>(
            sql,
            'SELECT wrapped, wrapped_by, sig, epoch FROM chat_keys WHERE team_id = $1 AND chat_id = $2 AND device_id = $3',
            [p.teamId, chat.id, p.deviceId],
          )
        : undefined;
      const writers = isWriter(p)
        ? (
            await sql.query<{ device_id: string }>(
              'SELECT device_id FROM chat_keys WHERE team_id = $1 AND chat_id = $2 AND epoch = $3',
              [p.teamId, chat.id, chat.key_epoch],
            )
          ).rows
            .map((r) => r.device_id)
            .sort()
        : [];
      return {
        id: chat.id,
        projectId: chat.project_id,
        memberId: chat.member_id,
        head: content.head,
        body: content.body,
        updatedAt: chat.updated_at,
        shared: chat.shared,
        version: chat.version,
        canWrite: canWrite(p, chat),
        lock: lockView(lock),
        ...(isWriter(p)
          ? {
              config: content.config,
              configVersion: chat.config_version,
              keyEpoch: chat.key_epoch,
              rekeyNeeded: chat.rekey_needed_at !== null,
              key:
                mine && mine.epoch === chat.key_epoch
                  ? { wrapped: mine.wrapped, wrappedBy: mine.wrapped_by, sig: mine.sig }
                  : null,
              /** Computers that already hold this epoch's key, so a writer can see whose are missing. */
              keyHolders: writers,
            }
          : {}),
      } satisfies RemoteChat;
    });
    return c.json(out);
  });

  /** Open a session to the project's other writers, or close it to them again. Only its starter can. */
  app.patch('/chats/:id', async (c) => {
    const p = c.get('principal');
    const input = shareChatRequest.parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (chat.member_id !== p.memberId)
        throw new HttpError(403, 'Only the person who started this session can share it.');
      await sql.query('UPDATE chats SET shared = $1 WHERE team_id = $2 AND id = $3', [input.shared, p.teamId, chat.id]);
      return chat;
    });
    notify(c, chat, p, 'settings');
    return c.json({ ok: true, shared: input.shared });
  });

  /**
   * Store the session key wrapped for writers' computers. With a higher epoch it is a new key: the
   * old wraps are dropped and the settings, encrypted with the new key, must come in the same request.
   */
  app.put('/chats/:id/keys', async (c) => {
    const p = c.get('principal');
    const input = chatKeysRequest.parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat))
        throw new HttpError(403, "Only the project's owners and reviewers can hold a shared session's key.");
      const fresh = input.epoch === chat.key_epoch + 1;
      if (!fresh && input.epoch !== chat.key_epoch) {
        throw new HttpError(
          409,
          `The session key is at epoch ${chat.key_epoch}; a new key must be epoch ${chat.key_epoch + 1}. Read the session again.`,
          'stale_key',
        );
      }
      if (!fresh && input.config !== undefined)
        throw new HttpError(
          400,
          'Settings come with a new key only; use PUT /chats/:id/config to change them.',
          'stale_key',
        );
      if (fresh) {
        if (chat.has_config && input.config === undefined)
          throw new HttpError(400, 'A new session key needs the settings encrypted with it.');
        if (!input.keys.some((k) => k.deviceId === p.deviceId))
          throw new HttpError(400, 'A new session key must be wrapped for the computer making it.');
        if (input.configVersion !== undefined && input.configVersion !== chat.config_version)
          throw new HttpError(409, 'The settings changed since they were read.');
      }
      const signer = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE team_id = $1 AND id = $2', [
        p.teamId,
        p.deviceId,
      ]);
      for (const k of input.keys) {
        const target = await one<{ role: Role }>(
          sql,
          `SELECT m.role FROM devices d JOIN members m ON m.team_id = d.team_id AND m.id = d.member_id
           JOIN project_members pm ON pm.team_id = m.team_id AND pm.member_id = m.id AND pm.project_id = $2
           WHERE d.team_id = $1 AND d.id = $3`,
          [p.teamId, chat.project_id, k.deviceId],
        );
        if (!target || target.role === 'viewer')
          throw new HttpError(400, `Computer ${k.deviceId} does not belong to an owner or reviewer of this project.`);
        if (!verify(signer!.sign_pub, wrapSigningInput(chatKeyScope(chat.id), k.deviceId, k.wrapped), k.sig))
          throw new HttpError(400, 'A wrapped key is not signed by this computer.');
      }
      if (fresh) {
        await sql.query('DELETE FROM chat_keys WHERE team_id = $1 AND chat_id = $2', [p.teamId, chat.id]);
        await sql.query('UPDATE chats SET key_epoch = $1, rekey_needed_at = NULL WHERE team_id = $2 AND id = $3', [
          input.epoch,
          p.teamId,
          chat.id,
        ]);
        if (input.config !== undefined)
          await sql.query(
            'UPDATE chats SET config = $1, config_version = config_version + 1 WHERE team_id = $2 AND id = $3',
            [input.config, p.teamId, chat.id],
          );
      }
      for (const k of input.keys) {
        await sql.query(
          `INSERT INTO chat_keys (team_id, chat_id, device_id, epoch, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (team_id, chat_id, device_id) DO UPDATE SET epoch = EXCLUDED.epoch, wrapped = EXCLUDED.wrapped, wrapped_by = EXCLUDED.wrapped_by, sig = EXCLUDED.sig, created_at = EXCLUDED.created_at`,
          [p.teamId, chat.id, k.deviceId, input.epoch, k.wrapped, p.deviceId, k.sig, iso()],
        );
      }
      return chat;
    });
    notify(c, chat, p, 'settings');
    return c.json({ ok: true });
  });

  /** Replace the session's settings, encrypted with the current session key. */
  app.put('/chats/:id/config', async (c) => {
    const p = c.get('principal');
    const input = chatConfigRequest.parse(await c.req.json());
    const result = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat))
        throw new HttpError(403, "Only the project's owners and reviewers can change a shared session's settings.");
      if (input.epoch !== chat.key_epoch)
        throw new HttpError(
          409,
          `The session key is now at epoch ${chat.key_epoch}. Read the session again.`,
          'stale_key',
        );
      if (input.version !== chat.config_version)
        throw new HttpError(
          409,
          `Someone changed these settings since they were read (now version ${chat.config_version}). Read them again.`,
        );
      await sql.query(
        'UPDATE chats SET config = $1, config_version = config_version + 1 WHERE team_id = $2 AND id = $3',
        [input.config, p.teamId, chat.id],
      );
      return { chat, configVersion: chat.config_version + 1 };
    });
    notify(c, result.chat, p, 'settings');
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
    const input = lockRequest.parse(await c.req.json().catch(() => ({})));
    const waitMs = Math.min(input.waitMs ?? 0, MAX_LOCK_WAIT_MS);
    const started = now().getTime();
    // While it waits, the request listens for the notice that this session's lock changed, so it
    // looks again at once instead of at the next poll. The poll stays: a notice can be missed.
    let wake: (() => void) | null = null;
    let stopListening: (() => void) | null = null;
    // How long to wait before looking again: longer once the notice is being listened for.
    let listeningPoll = LOCK_POLL_MS;
    try {
      for (;;) {
        const got = await db.tx(async (sql) => {
          const { chat, lock } = await settle(sql, p, chatId);
          if (!canWrite(p, chat))
            throw new HttpError(
              403,
              p.role === 'viewer'
                ? 'Viewers cannot add to a review.'
                : 'Only the person who started this review can add to it.',
            );
          if (lock) return { chat, held: lock };
          const token = randomBytes(24).toString('base64url');
          const acquiredAt = iso();
          const expiresAt = new Date(now().getTime() + LOCK_LEASE_MS).toISOString();
          await sql.query(
            'INSERT INTO chat_locks (team_id, chat_id, member_id, device_id, token_sha256, acquired_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [p.teamId, chatId, p.memberId, p.deviceId, sha256Hex(token), acquiredAt, expiresAt],
          );
          const granted: LockGranted = { token, acquiredAt, expiresAt, leaseMs: LOCK_LEASE_MS };
          return { chat, granted };
        });
        if (got.granted) {
          notify(c, got.chat, p, 'lock');
          return c.json(got.granted, 201);
        }
        const waited = now().getTime() - started;
        if (waited >= waitMs) {
          return c.json(
            { error: "Someone else is running this session's model.", holder: lockView(got.held), waitedMs: waitMs },
            409,
          );
        }
        stopListening ??= await Promise.resolve(
          live.subscribe(eventsChannel(p.teamId), (m) => {
            if (m.notice?.chatId === chatId && m.notice.change === 'lock') wake?.();
          }),
        ).then(
          (stop) => {
            listeningPoll = LOCK_POLL_LISTENING_MS;
            return stop;
          },
          () => () => {},
        );
        await Promise.race([
          sleep(Math.min(listeningPoll, waitMs - waited)),
          new Promise<void>((resolve) => {
            wake = resolve;
          }),
        ]);
        wake = null;
      }
    } finally {
      stopListening?.();
    }
  });

  /** Keep the lock while the model runs. */
  app.post('/chats/:id/lock/renew', async (c) => {
    const p = c.get('principal');
    const input = lockTokenRequest.parse(await c.req.json());
    const expiresAt = await db.tx(async (sql) => {
      const { lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const expiresAt = new Date(now().getTime() + LOCK_LEASE_MS).toISOString();
      await sql.query('UPDATE chat_locks SET expires_at = $1 WHERE team_id = $2 AND chat_id = $3', [
        expiresAt,
        p.teamId,
        lock!.chat_id,
      ]);
      return expiresAt;
    });
    return c.json({ expiresAt });
  });

  /** Give the lock up. Whatever was taken and not finished goes back in the queue. */
  app.delete('/chats/:id/lock', async (c) => {
    const p = c.get('principal');
    const input = lockTokenRequest.parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      await sql.query('DELETE FROM chat_locks WHERE team_id = $1 AND chat_id = $2', [p.teamId, chat.id]);
      await requeue(sql, p.teamId, chat.id, iso());
      return chat;
    });
    notify(c, chat, p, 'lock');
    return c.json({ ok: true });
  });

  /**
   * Add a message to the session's queue. Every message goes through the queue, model running or not.
   * The app may name it, so a message sent again after a dropped connection is kept once.
   */
  app.post('/chats/:id/messages', async (c) => {
    const p = c.get('principal');
    const input = queueMessageRequest.parse(await c.req.json());
    const out = await db.tx(async (sql) => {
      const { chat } = await settle(sql, p, c.req.param('id'));
      if (!canWrite(p, chat))
        throw new HttpError(
          403,
          p.role === 'viewer'
            ? 'Viewers cannot add to a review.'
            : 'Only the person who started this review can add to it.',
        );
      if (input.id) {
        const had = await one<{ chat_id: string; seq: string; body: string; state: string; member_id: string }>(
          sql,
          'SELECT chat_id, seq, body, state, member_id FROM chat_queue WHERE team_id = $1 AND id = $2',
          [p.teamId, input.id],
        );
        if (had) {
          // A finished message's body is cleared, so it counts as already sent whatever it said.
          const same =
            had.chat_id === chat.id &&
            had.member_id === p.memberId &&
            (had.state === 'done' || had.body === input.body);
          if (!same) throw new HttpError(409, 'A different message was already sent with that id.');
          return { chat, id: input.id, seq: Number(had.seq), state: had.state, duplicate: true };
        }
      }
      const waiting = Number(
        (await one<{ n: string }>(
          sql,
          "SELECT count(*) AS n FROM chat_queue WHERE team_id = $1 AND chat_id = $2 AND state <> 'done'",
          [p.teamId, chat.id],
        ))!.n,
      );
      if (waiting >= MAX_QUEUE_LENGTH)
        throw new HttpError(
          409,
          `${MAX_QUEUE_LENGTH} messages are already waiting in this session. Wait for the model to catch up.`,
        );
      const id = input.id ?? newId('msg');
      const at = iso();
      const row = await one<{ seq: string }>(
        sql,
        "INSERT INTO chat_queue (team_id, id, chat_id, member_id, device_id, body, state, created_at, queued_at) VALUES ($1,$2,$3,$4,$5,$6,'queued',$7,$7) RETURNING seq",
        [p.teamId, id, chat.id, p.memberId, p.deviceId, input.body, at],
      );
      return { chat, id, seq: Number(row!.seq), state: 'queued', duplicate: false };
    });
    if (!out.duplicate) notify(c, out.chat, p, 'queue');
    return c.json({ id: out.id, seq: out.seq, state: out.state, duplicate: out.duplicate }, out.duplicate ? 200 : 201);
  });

  /** The messages not yet answered, oldest first. */
  app.get('/chats/:id/queue', async (c) => {
    const p = c.get('principal');
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      const rows = (
        await sql.query<{
          id: string;
          seq: string;
          member_id: string;
          device_id: string;
          body: string;
          state: 'queued' | 'taken';
          created_at: string;
          queued_at: string;
          taken_at: string | null;
        }>(
          "SELECT id, seq, member_id, device_id, body, state, created_at, queued_at, taken_at FROM chat_queue WHERE team_id = $1 AND chat_id = $2 AND state <> 'done' ORDER BY seq",
          [p.teamId, chat.id],
        )
      ).rows;
      return {
        lock: lockView(lock),
        items: rows.map((r) => ({
          id: r.id,
          seq: Number(r.seq),
          memberId: r.member_id,
          deviceId: r.device_id,
          body: r.body,
          state: r.state,
          createdAt: r.created_at,
          queuedAt: r.queued_at,
          takenAt: r.taken_at,
        })),
      } satisfies QueueAnswer;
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
    const input = lockTokenRequest.parse(await c.req.json());
    type Item = {
      id: string;
      seq: string;
      member_id: string;
      device_id: string;
      body: string;
      created_at: string;
      queued_at: string;
    };
    const view = (r: Item): RemoteQueueItem => ({
      id: r.id,
      seq: Number(r.seq),
      memberId: r.member_id,
      deviceId: r.device_id,
      body: r.body,
      state: 'taken' as const,
      createdAt: r.created_at,
      queuedAt: r.queued_at,
    });
    const out = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const already = await one<Item>(
        sql,
        "SELECT * FROM chat_queue WHERE team_id = $1 AND chat_id = $2 AND state = 'taken' AND taken_by = $3 ORDER BY seq LIMIT 1",
        [p.teamId, chat.id, sha256Hex(input.token)],
      );
      if (already) return { chat, item: view(already), fresh: false };
      const head = await one<Item>(
        sql,
        "SELECT * FROM chat_queue WHERE team_id = $1 AND chat_id = $2 AND state = 'queued' ORDER BY seq LIMIT 1",
        [p.teamId, chat.id],
      );
      if (!head) return { chat, item: null, fresh: false };
      if (head.member_id !== p.memberId) {
        const retryAfterMs = QUEUE_FALLBACK_MS - (now().getTime() - new Date(head.queued_at).getTime());
        if (retryAfterMs > 0) {
          return { chat, refused: { id: head.id, memberId: head.member_id, retryAfterMs } };
        }
      }
      await sql.query(
        "UPDATE chat_queue SET state = 'taken', taken_by = $1, taken_at = $2 WHERE team_id = $3 AND id = $4",
        [sha256Hex(input.token), iso(), p.teamId, head.id],
      );
      return { chat, item: view(head), fresh: true };
    });
    if ('refused' in out)
      return c.json(
        {
          error: "The next message is its sender's to run. Anyone may run it once it has waited 30 seconds.",
          head: out.refused,
        },
        409,
      );
    if (out.fresh) notify(c, out.chat, p, 'queue');
    return c.json({ item: out.item } satisfies TakeAnswer);
  });

  /** The message taken has been answered and the answer saved. */
  app.post('/chats/:id/queue/:itemId/done', async (c) => {
    const p = c.get('principal');
    const input = lockTokenRequest.parse(await c.req.json());
    const chat = await db.tx(async (sql) => {
      const { chat, lock } = await settle(sql, p, c.req.param('id'));
      requireLock(p, lock, input.token);
      const item = await one<{ state: string; taken_by: string | null }>(
        sql,
        'SELECT state, taken_by FROM chat_queue WHERE team_id = $1 AND chat_id = $2 AND id = $3',
        [p.teamId, chat.id, c.req.param('itemId')],
      );
      if (!item) throw new HttpError(404, 'No such message in this session.');
      if (item.state === 'done') return null;
      if (item.state !== 'taken' || item.taken_by !== sha256Hex(input.token))
        throw new HttpError(409, 'That message was not taken with this lock.');
      // The answer is in the saved conversation; the queued copy is not kept.
      await sql.query(
        "UPDATE chat_queue SET state = 'done', done_at = $1, body = '', taken_by = NULL WHERE team_id = $2 AND id = $3",
        [iso(), p.teamId, c.req.param('itemId')],
      );
      return chat;
    });
    if (chat) notify(c, chat, p, 'queue');
    return c.json({ ok: true });
  });
}
