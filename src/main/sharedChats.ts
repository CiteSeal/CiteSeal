import crypto from 'node:crypto';
import type {
  ChatConfigBody,
  ChatKeysBody,
  LockBody,
  LockTokenBody,
  QueueMessageBody,
  SaveChatBody,
  ShareChatBody,
} from '../../server/protocol/wire.ts';
import type { Chat, CloudEntry, ModelProfile, Thinking } from '../shared/types';
import { MAX_LOCK_WAIT_MS } from '../../server/protocol/limits.ts';
import type {
  HeldKey,
  LockGranted,
  LockView,
  QueueAnswer,
  RemoteChat,
  SaveChatAnswer,
  TakeAnswer,
} from '../../server/protocol/wire.ts';
import { chatKeyScope as chatScope, decrypt, encrypt, sign, unwrapKey, verify, wrapKey, wrapSigningInput } from './e2e';
import type { Store } from './store';
import { SyncHttpError, type SyncClient } from './sync';

/**
 * Sessions shared with a project's other writers (owners and reviewers), on the workspace server.
 *
 * - Every message goes into the session's queue on the server, encrypted with the project key.
 * - The model runs in the app of whoever holds the session's lock, one queued message per turn,
 *   saving the conversation after every step with the lock's token and the version it read.
 * - The session's settings (the model, its API key, and the sign-in for each cloud folder) are
 *   encrypted with a key of the session's own, wrapped only for writers' computers: viewers hold the
 *   project key and so could read anything encrypted with it.
 */

/** What a shared session runs with. Only ever held in memory, never written to this computer's keychain. */
export interface SessionSettings {
  v: 1;
  profile: Omit<ModelProfile, 'id' | 'hasKey'>;
  apiKey: string | null;
  /** Per source of the project: the cloud sign-in that reads it. Sources on someone's own computer have none. */
  storage: Record<string, { provider: string; tokens: string; endpoints: unknown; root?: CloudEntry | null }>;
}

export interface SharedChatInfo {
  chat: Chat;
  shared: boolean;
  version: number;
  canWrite: boolean;
  lock: LockInfo | null;
  /** Writers only. */
  keyEpoch?: number;
  rekeyNeeded?: boolean;
  keyHolders?: string[];
  config?: string | null;
  configVersion?: number;
  key?: HeldKey | null;
}
export type LockInfo = LockView;
export interface QueueItem {
  id: string;
  seq: number;
  memberId: string;
  deviceId: string;
  text: string;
  thinking?: Thinking;
  state: 'queued' | 'taken';
  queuedAt: string;
}

const keyContext = (chatId: string, deviceId: string) => `wrap|${chatScope(chatId)}|${deviceId}`;
const configContext = (chatId: string, epoch: number) => `chat-config|${chatId}|${epoch}`;
const queueContext = (projectId: string, chatId: string, id: string) => `chat-queue|${projectId}|${chatId}|${id}`;
const headContext = (projectId: string, chatId: string) => `chat-head|${projectId}|${chatId}`;
const bodyContext = (projectId: string, chatId: string) => `chat-body|${projectId}|${chatId}`;

/** What servers from before refusals carried a code said when a session key had been replaced. For those servers only: matching it is the fallback, `stale_key` is the code. */
const LEGACY_STALE_KEY_MESSAGE = 'Settings come with a new key only';

/** The server refused the request because the session key it was made with has been replaced. */
const isStaleEpoch = (err: unknown) =>
  err instanceof SyncHttpError &&
  (err.code === 'stale_key' ||
    err.status === 409 ||
    // Servers from before refusals carried a code said it in these words.
    (err.status === 400 && err.message.includes(LEGACY_STALE_KEY_MESSAGE)));

export function createSharedChats(deps: {
  sync: SyncClient;
  store: Store;
  projectKey(projectId: string): Buffer | null;
  /** A computer whose keys this one has checked (or is this one): only those are given a session key, or trusted to have wrapped one. */
  isVerified(device: { id: string; signPub: string; dhPub: string }): boolean;
}) {
  const { sync, store } = deps;
  const db = store.db;
  const sessionKeys = new Map<string, { epoch: number; key: Buffer }>();

  const needProjectKey = (projectId: string) => {
    const key = deps.projectKey(projectId);
    if (!key) throw new Error("This computer does not have the key for that session's project.");
    return key;
  };

  /** Writers' computers in the project that this computer has verified. */
  const writerDevices = (projectId: string) => {
    const project = db.projects.find((p) => p.id === projectId);
    const writers = new Set(
      db.workspace.members
        .filter((m) => (m.role === 'owner' || m.role === 'reviewer') && (project?.memberIds ?? []).includes(m.id))
        .map((m) => m.id),
    );
    return db.devices.filter((d) => writers.has(d.memberId) && deps.isVerified(d));
  };
  const wrapFor = (chatId: string, key: Buffer, device: { id: string; dhPub: string }) => {
    const wrapped = wrapKey(key, device.dhPub, keyContext(chatId, device.id));
    return {
      deviceId: device.id,
      wrapped,
      sig: sign(sync.keys(), wrapSigningInput(chatScope(chatId), device.id, wrapped)),
    };
  };

  const read = async (chatId: string): Promise<SharedChatInfo> => {
    const r = await sync.request<RemoteChat>('GET', `/chats/${chatId}`);
    const pk = needProjectKey(r.projectId);
    const head = JSON.parse(decrypt(pk, r.head, headContext(r.projectId, r.id)).toString('utf8')) as {
      title: string;
      createdAt: string;
      modelLabel: string;
    };
    const body = JSON.parse(decrypt(pk, r.body, bodyContext(r.projectId, r.id)).toString('utf8')) as {
      turns: Chat['turns'];
    };
    const chat: Chat = {
      id: r.id,
      projectId: r.projectId,
      title: head.title,
      createdAt: head.createdAt,
      createdBy: r.memberId,
      modelProfileId: '',
      modelLabel: head.modelLabel,
      turns: body.turns,
    };
    return {
      chat,
      shared: r.shared,
      version: r.version,
      canWrite: r.canWrite,
      lock: r.lock,
      keyEpoch: r.keyEpoch,
      rekeyNeeded: r.rekeyNeeded,
      keyHolders: r.keyHolders,
      config: r.config,
      configVersion: r.configVersion,
      key: r.key,
    };
  };

  /** The session key, from the copy wrapped for this computer, when a verified writer's computer wrapped it. */
  const sessionKey = (info: SharedChatInfo): Buffer | null => {
    const epoch = info.keyEpoch ?? 0;
    const known = sessionKeys.get(info.chat.id);
    if (known && known.epoch === epoch) return known.key;
    if (!info.key) return null;
    const by = db.devices.find((d) => d.id === info.key!.wrappedBy);
    if (
      !by ||
      !deps.isVerified(by) ||
      !verify(by.signPub, wrapSigningInput(chatScope(info.chat.id), sync.deviceId, info.key.wrapped), info.key.sig)
    ) {
      throw new Error(
        "The key for this shared session was not wrapped by a computer this one has verified. Verify your teammates' computers under Team.",
      );
    }
    const key = unwrapKey(info.key.wrapped, sync.keys(), keyContext(info.chat.id, sync.deviceId));
    sessionKeys.set(info.chat.id, { epoch, key });
    return key;
  };

  return {
    read,
    sessionKey,

    settingsOf(info: SharedChatInfo): SessionSettings | null {
      if (!info.config) return null;
      const key = sessionKey(info);
      if (!key)
        throw new Error(
          "This computer has not been given the key to this shared session's settings yet. Ask its starter to open it.",
        );
      return JSON.parse(
        decrypt(key, info.config, configContext(info.chat.id, info.keyEpoch ?? 0)).toString('utf8'),
      ) as SessionSettings;
    },

    /**
     * Make a new session key, wrap it for every writer's verified computer, and store the settings
     * encrypted with it. Used when a session is first shared, and when someone who held the key lost
     * write access.
     */
    async rekey(info: SharedChatInfo, settings: SessionSettings, retried = false): Promise<void> {
      const epoch = (info.keyEpoch ?? 0) + 1;
      const key = crypto.randomBytes(32);
      const devices = writerDevices(info.chat.projectId);
      if (!devices.some((d) => d.id === sync.deviceId))
        throw new Error("Only an owner or reviewer of the project can hold a shared session's key.");
      try {
        await sync.request('PUT', `/chats/${info.chat.id}/keys`, {
          epoch,
          keys: devices.map((d) => wrapFor(info.chat.id, key, d)),
          config: encrypt(key, JSON.stringify(settings), configContext(info.chat.id, epoch)),
          configVersion: info.configVersion ?? 0,
        } satisfies ChatKeysBody);
      } catch (err) {
        // Another computer (or an earlier try) changed the key since `info` was read: our epoch is now the current one.
        if (retried || !isStaleEpoch(err)) throw err;
        const fresh = await read(info.chat.id);
        const freshKey = (fresh.keyEpoch ?? 0) > (info.keyEpoch ?? 0) && !fresh.rekeyNeeded ? sessionKey(fresh) : null;
        if (freshKey && fresh.keyEpoch) {
          // That new key will do: keep it, and save these settings with it.
          await sync.request('PUT', `/chats/${info.chat.id}/config`, {
            config: encrypt(freshKey, JSON.stringify(settings), configContext(info.chat.id, fresh.keyEpoch)),
            version: fresh.configVersion ?? 0,
            epoch: fresh.keyEpoch,
          } satisfies ChatConfigBody);
          return;
        }
        return this.rekey(fresh, settings, true);
      }
      sessionKeys.set(info.chat.id, { epoch, key });
    },

    /** Give the key to writers' computers that do not have it yet: a new reviewer, a teammate's new laptop. */
    async shareKeyWithNewWriters(info: SharedChatInfo): Promise<void> {
      const key = sessionKey(info);
      if (!key || !info.keyEpoch) return;
      const missing = writerDevices(info.chat.projectId).filter((d) => !(info.keyHolders ?? []).includes(d.id));
      if (missing.length === 0) return;
      await sync.request('PUT', `/chats/${info.chat.id}/keys`, {
        epoch: info.keyEpoch,
        keys: missing.map((d) => wrapFor(info.chat.id, key, d)),
      } satisfies ChatKeysBody);
    },

    async saveSettings(info: SharedChatInfo, settings: SessionSettings): Promise<void> {
      const key = sessionKey(info);
      if (!key || !info.keyEpoch) return this.rekey(info, settings);
      await sync.request('PUT', `/chats/${info.chat.id}/config`, {
        config: encrypt(key, JSON.stringify(settings), configContext(info.chat.id, info.keyEpoch)),
        version: info.configVersion ?? 0,
        epoch: info.keyEpoch,
      } satisfies ChatConfigBody);
    },

    setShared: (chatId: string, shared: boolean) =>
      sync.request('PATCH', `/chats/${chatId}`, { shared } satisfies ShareChatBody),

    async enqueue(projectId: string, chatId: string, id: string, text: string, thinking?: Thinking): Promise<void> {
      const body = encrypt(
        needProjectKey(projectId),
        JSON.stringify({ text, ...(thinking ? { thinking } : {}) }),
        queueContext(projectId, chatId, id),
      );
      await sync.request('POST', `/chats/${chatId}/messages`, { id, body } satisfies QueueMessageBody);
    },

    async queue(projectId: string, chatId: string): Promise<{ lock: LockInfo | null; items: QueueItem[] }> {
      const pk = needProjectKey(projectId);
      const r = await sync.request<QueueAnswer>('GET', `/chats/${chatId}/queue`);
      const items: QueueItem[] = [];
      for (const i of r.items) {
        try {
          const m = JSON.parse(decrypt(pk, i.body, queueContext(projectId, chatId, i.id)).toString('utf8')) as {
            text: string;
            thinking?: Thinking;
          };
          items.push({
            id: i.id,
            seq: i.seq,
            memberId: i.memberId,
            deviceId: i.deviceId,
            text: m.text,
            ...(m.thinking ? { thinking: m.thinking } : {}),
            state: i.state,
            queuedAt: i.queuedAt,
          });
        } catch (err) {
          console.debug('[shared chat] queued message not readable: left out', err);
        }
      }
      return { lock: r.lock, items };
    },

    /** Get the lock within `budgetMs`, asking again in waits the server allows. Null when someone else kept it. */
    async lock(chatId: string, budgetMs: number): Promise<{ token: string } | null> {
      const until = Date.now() + budgetMs;
      for (;;) {
        try {
          return await sync.request<LockGranted>('POST', `/chats/${chatId}/lock`, {
            waitMs: Math.max(0, Math.min(MAX_LOCK_WAIT_MS, until - Date.now())),
          } satisfies LockBody);
        } catch (err) {
          if (!(err instanceof SyncHttpError) || err.status !== 409) throw err;
          if (Date.now() >= until) return null;
        }
      }
    },
    renew: (chatId: string, token: string) =>
      sync.request('POST', `/chats/${chatId}/lock/renew`, { token } satisfies LockTokenBody),
    release: (chatId: string, token: string) =>
      sync.request('DELETE', `/chats/${chatId}/lock`, { token } satisfies LockTokenBody),

    /** The next message to run, or null: none waiting, or the next is its sender's to run for now. */
    async take(projectId: string, chatId: string, token: string): Promise<QueueItem | null> {
      let r: TakeAnswer;
      try {
        r = await sync.request('POST', `/chats/${chatId}/queue/take`, { token } satisfies LockTokenBody);
      } catch (err) {
        if (err instanceof SyncHttpError && err.status === 409) return null;
        throw err;
      }
      if (!r.item) return null;
      const m = JSON.parse(
        decrypt(needProjectKey(projectId), r.item.body, queueContext(projectId, chatId, r.item.id)).toString('utf8'),
      ) as { text: string; thinking?: Thinking };
      const { id, seq, memberId, deviceId, queuedAt } = r.item;
      return {
        id,
        seq,
        memberId,
        deviceId,
        queuedAt,
        text: m.text,
        ...(m.thinking ? { thinking: m.thinking } : {}),
        state: 'taken',
      };
    },
    done: (chatId: string, itemId: string, token: string) =>
      sync.request('POST', `/chats/${chatId}/queue/${itemId}/done`, { token } satisfies LockTokenBody),

    /** Save the conversation under the lock, from the version last saved. Returns the new version. */
    async save(chat: Chat, version: number, token: string): Promise<number> {
      const pk = needProjectKey(chat.projectId);
      const head = {
        title: chat.title,
        createdAt: chat.createdAt,
        createdBy: chat.createdBy,
        modelLabel: chat.modelLabel ?? '',
      };
      const turns = chat.turns.map((t) => (t.role === 'assistant' ? { ...t, raw: undefined } : t));
      const r = await sync.request<SaveChatAnswer>('PUT', `/chats/${chat.id}`, {
        projectId: chat.projectId,
        version,
        lockToken: token,
        head: encrypt(pk, JSON.stringify(head), headContext(chat.projectId, chat.id)),
        body: encrypt(pk, JSON.stringify({ turns }), bodyContext(chat.projectId, chat.id)),
      } satisfies SaveChatBody);
      return r.version;
    },
  };
}

export type SharedChats = ReturnType<typeof createSharedChats>;
