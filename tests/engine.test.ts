import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EngineCalls, ShellCalls } from '../src/main/engine/contract';
import { startEngine } from '../src/main/engine/index';
import { type RpcMessage, rpcPeer } from '../src/main/rpc';
import { tempDir } from './helpers';

type Calls = Record<string, (...args: never[]) => unknown>;

/** Two peers joined the way two processes are: asynchronously, and only by what structured clone carries. */
function pair(aLocal: Calls, bLocal: Calls) {
  type Any = Record<string, (...args: unknown[]) => unknown>;
  const link: { b?: ReturnType<typeof rpcPeer<Any>> } = {};
  const a = rpcPeer<Any>((msg) => queueMicrotask(() => link.b!.receive(structuredClone(msg))), aLocal);
  const b = (link.b = rpcPeer<Any>((msg) => queueMicrotask(() => a.receive(structuredClone(msg))), bLocal));
  return { a, b };
}

describe('rpc', () => {
  it('calls the other side and gets its answer, both ways', async () => {
    const { a, b } = pair({ twice: (n: number) => n * 2 }, { greet: async (name: string) => `hello ${name}` });
    expect(await b.call('twice', 21)).toBe(42);
    expect(await a.call('greet', 'engine')).toBe('hello engine');
  });

  it('carries a failure back as an error with its message', async () => {
    const { a, b } = pair(
      {
        boom: () => {
          throw new Error('no key saved');
        },
      },
      {},
    );
    await expect(b.call('boom')).rejects.toThrow('no key saved');
    await expect(a.call('missing')).rejects.toThrow('No such call: missing.');
  });

  it('delivers notes in the order they were sent, before a later answer', async () => {
    const seen: string[] = [];
    const { a } = pair({}, { note: (s: string) => void seen.push(s), last: () => seen.join(',') });
    a.note('note', 'one');
    a.note('note', 'two');
    expect(await a.call('last')).toBe('one,two');
  });

  it('fails calls still waiting when the other side goes', async () => {
    const sent: RpcMessage[] = [];
    const peer = rpcPeer((msg) => void sent.push(msg), {});
    const waiting = peer.call('anything');
    peer.fail('The engine stopped.');
    await expect(waiting).rejects.toThrow('The engine stopped.');
    expect(peer.receive({ not: 'rpc' })).toBe(false);
  });

  it('does not run what is only inherited, such as toString', async () => {
    const { b } = pair({}, {});
    await expect(b.call('toString')).rejects.toThrow('No such call');
  });
});

describe('engine', () => {
  /** The engine with a stand-in shell, joined to it only by plain messages. */
  function withShell(overrides: Partial<ShellCalls> = {}) {
    const events: string[] = [];
    const offered: string[] = [];
    // Stands in for the keychain: reversible, and never the plain text.
    const shell: Partial<ShellCalls> = {
      encrypt: async (plain) => new Uint8Array(Buffer.from([...plain].reverse().join(''))),
      decrypt: async (data) => ({ plain: [...Buffer.from(data).toString()].reverse().join(''), stale: false }),
      emit: (e) => void events.push(e.type),
      changed: () => {},
      offerMedia: (token) => void offered.push(token),
      ...overrides,
    };
    const link: { shell?: ReturnType<typeof rpcPeer> } = {};
    const engine = startEngine((msg) => queueMicrotask(() => link.shell!.receive(structuredClone(msg))));
    const toShell = (link.shell = rpcPeer<EngineCalls & Record<string, never>>(
      (msg) => queueMicrotask(() => engine.receive(structuredClone(msg))),
      shell as unknown as Calls,
    ));
    const call = toShell.call as (name: string, ...args: unknown[]) => Promise<unknown>;
    const api = async (method: string, ...args: unknown[]) => {
      const r = (await call('api', method, args)) as { ok: boolean; value?: unknown; error?: string };
      if (!r.ok) throw new Error(r.error);
      return r.value;
    };
    return { call, api, events, offered };
  }

  it('opens the data folder itself and answers the screens through the contract', async () => {
    const dataDir = path.join(tempDir(), 'fresh', 'data');
    const { call, api } = withShell();
    expect((await call('api', 'getState', [])) as object).toMatchObject({ ok: false });
    await call('init', { dataDir, appVersion: '9.9.9' });

    const project = (await api('createProject', { name: 'Through the engine', description: '' })) as { id: string };
    expect(project.id).toBeTruthy();
    await call('shutdown');

    expect(fs.existsSync(path.join(dataDir, 'citeseal.db'))).toBe(true);
    const audit = fs.readFileSync(path.join(dataDir, 'audit.jsonl'), 'utf8').trim().split('\n');
    expect(JSON.parse(audit[0])).toMatchObject({ action: 'app.start', detail: { version: '9.9.9' } });
    expect(audit.some((l) => JSON.parse(l).action === 'project.create')).toBe(true);
  });

  it('keeps keys in the engine, encrypted on disk by the shell, and readable after a restart', async () => {
    const dataDir = tempDir();
    const first = withShell();
    await first.call('init', { dataDir, appVersion: '1' });
    const id = await first.api(
      'saveModelProfile',
      { name: 'Local', kind: 'openai-compatible', model: 'm', baseUrl: 'http://127.0.0.1:1/v1', dataPolicy: 'test' },
      'sk-secret-value',
    );
    await first.call('shutdown');
    expect(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf8')).not.toContain('sk-secret-value');

    const second = withShell();
    await second.call('init', { dataDir, appVersion: '1' });
    const state = (await second.api('getState')) as { settings: { modelProfiles: { id: string; hasKey?: boolean }[] } };
    expect(state.settings.modelProfiles.find((p) => p.id === id)?.hasKey).toBe(true);
    await second.call('shutdown');
  });

  it('gives a failed call back as a message, not a crash', async () => {
    const { call, api } = withShell();
    await call('init', { dataDir: tempDir(), appVersion: '1' });
    await expect(api('getChat', 'chat_nope')).rejects.toThrow();
    await call('shutdown');
  });
});
