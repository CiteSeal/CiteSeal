import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deviceIdOf, encrypt, generateDeviceKeys, sign, wrapKey, wrapSigningInput } from '../src/main/e2e';
import { createSharedChats, type SessionSettings } from '../src/main/sharedChats';
import type { Store } from '../src/main/store';
import { SyncHttpError, type SyncClient } from '../src/main/sync';

const settings: SessionSettings = {
  v: 1,
  profile: { name: 'Claude', provider: 'anthropic', model: 'm' } as unknown as SessionSettings['profile'],
  apiKey: null,
  storage: {},
};
const STALE = 'Settings come with a new key only; use PUT /chats/:id/config to change them.';

/** A server with one shared chat at epoch `start`, where another computer may already have moved the key on. */
function setup(opts: { start: number; serverEpoch: number; rekeyNeeded: boolean; staleStatus?: number }) {
  const keys = generateDeviceKeys();
  const deviceId = deviceIdOf(keys.signPublic, keys.dhPublic);
  const pk = crypto.randomBytes(32);
  const chatId = 'chat_1';
  const projectId = 'prj_1';
  const serverKey = crypto.randomBytes(32);
  const server = { epoch: opts.serverEpoch, rekeyNeeded: opts.rekeyNeeded, configVersion: 3 };
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];

  const sync = {
    deviceId,
    keys: () => keys,
    async request(method: string, path: string, body?: Record<string, unknown>) {
      calls.push({ method, path, body });
      if (method === 'GET') {
        const wrapped = wrapKey(serverKey, keys.dhPublic, `wrap|chat:${chatId}|${deviceId}`);
        return {
          id: chatId,
          projectId,
          memberId: 'mem_1',
          shared: true,
          version: 1,
          canWrite: true,
          lock: null,
          head: encrypt(
            pk,
            JSON.stringify({ title: 't', createdAt: 'now', modelLabel: 'm' }),
            `chat-head|${projectId}|${chatId}`,
          ),
          body: encrypt(pk, JSON.stringify({ turns: [] }), `chat-body|${projectId}|${chatId}`),
          keyEpoch: server.epoch,
          rekeyNeeded: server.rekeyNeeded,
          keyHolders: [deviceId],
          config: null,
          configVersion: server.configVersion,
          key: { wrapped, wrappedBy: deviceId, sig: sign(keys, wrapSigningInput(`chat:${chatId}`, deviceId, wrapped)) },
        };
      }
      if (path.endsWith('/keys')) {
        if (body!.epoch !== server.epoch + 1) throw new SyncHttpError(opts.staleStatus ?? 400, STALE);
        server.epoch += 1;
        server.rekeyNeeded = false;
      }
      return {};
    },
  } as unknown as SyncClient;

  const store = {
    db: {
      projects: [{ id: projectId, memberIds: ['mem_1'] }],
      workspace: { members: [{ id: 'mem_1', role: 'owner' }] },
      devices: [{ id: deviceId, memberId: 'mem_1', signPub: keys.signPublic, dhPub: keys.dhPublic }],
    },
  } as unknown as Store;

  const sc = createSharedChats({ sync, store, projectKey: () => pk, isVerified: () => true });
  const info = {
    chat: { id: chatId, projectId } as never,
    shared: true,
    version: 1,
    canWrite: true,
    lock: null,
    keyEpoch: opts.start,
    rekeyNeeded: true,
    configVersion: 3,
  };
  return { sc, info, calls, server };
}

describe('shared session rekey', () => {
  it('keeps a key another computer already replaced, and saves the settings with it', async () => {
    const { sc, info, calls, server } = setup({ start: 1, serverEpoch: 2, rekeyNeeded: false });
    await sc.rekey(info, settings);
    expect(calls.map((c) => `${c.method} ${c.path.split('/').pop()}`)).toEqual([
      'PUT keys',
      'GET chat_1',
      'PUT config',
    ]);
    expect(calls[2].body).toMatchObject({ epoch: 2, version: 3 });
    expect(server.epoch).toBe(2);
  });

  it('retries once with the fresh epoch when a new key is still needed', async () => {
    const { sc, info, calls, server } = setup({ start: 1, serverEpoch: 2, rekeyNeeded: true });
    await sc.rekey(info, settings);
    expect(calls.map((c) => `${c.method} ${c.path.split('/').pop()}`)).toEqual(['PUT keys', 'GET chat_1', 'PUT keys']);
    expect(calls[2].body).toMatchObject({ epoch: 3 });
    expect(server.epoch).toBe(3);
  });

  it('treats a 409 the same way', async () => {
    const { sc, info, calls } = setup({ start: 1, serverEpoch: 2, rekeyNeeded: true, staleStatus: 409 });
    await sc.rekey(info, settings);
    expect(calls.filter((c) => c.path.endsWith('/keys'))).toHaveLength(2);
  });

  it('gives up after one retry', async () => {
    const { sc, info, calls } = setup({ start: 1, serverEpoch: 2, rekeyNeeded: true });
    await expect(sc.rekey(info, settings, true)).rejects.toThrow(STALE);
    expect(calls).toHaveLength(1);
  });
});
