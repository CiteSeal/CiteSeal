import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import type { AgentEvent } from '../src/shared/types';
import { fixture, tempDir } from './helpers';

/** A model that answers a review's messages only when told to, so a run can be held open. Naming a new review is answered at once. */
function heldModel() {
  const asked: string[] = [];
  const waiting: (() => void)[] = [];
  return {
    asked,
    /** Let the oldest unanswered message's answer finish. */
    release: () => waiting.shift()?.(),
    provider: {
      async run(req: { system: string; tools: unknown[]; turns: { role: string; text?: string }[] }) {
        if (req.tools.length === 0) return { text: 'A title', toolCalls: [], stop: 'end' as const, servedModel: 'm' };
        asked.push(req.turns.filter((t) => t.role === 'user').at(-1)?.text ?? '');
        await new Promise<void>((resolve) => waiting.push(resolve));
        return { text: 'answered', toolCalls: [], stop: 'end' as const, servedModel: 'm' };
      },
    },
  };
}

const until = async (check: () => boolean, what = '') => {
  if (process.env.QDEBUG) console.log('until', what);
  for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

describe('messages sent while the assistant answers', () => {
  async function setup() {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const fx = fixture();
    const model = heldModel();
    const events: AgentEvent[] = [];
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {},
      emit: (e) => events.push(e),
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      modelProviderFor: () => model.provider as never,
    });
    const profile = await api.saveModelProfile({
      name: 'Local',
      kind: 'openai-compatible',
      model: 'm',
      baseUrl: 'http://localhost:11434/v1',
      dataPolicy: '',
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const chat = await api.createChat(project.id, profile);
    return { api, model, events, chat };
  }
  const userTurns = async (api: Awaited<ReturnType<typeof setup>>['api'], id: string) =>
    (await api.getChat(id)).turns.filter((t) => t.role === 'user').map((t) => (t as { text: string }).text);

  it('queues them, and sends each in order once the answer before it is finished', async () => {
    const { api, model, events, chat } = await setup();
    expect(await api.sendMessage(chat.id, 'first')).toEqual({ queued: false });
    // The new session names itself first; that request is answered straight away.
    await until(() => model.asked.length === 1);
    expect(await api.sendMessage(chat.id, 'second')).toEqual({ queued: true });
    expect(await api.sendMessage(chat.id, 'third')).toEqual({ queued: true });
    expect((await api.listQueued(chat.id)).map((m) => m.text)).toEqual(['second', 'third']);
    expect(await userTurns(api, chat.id)).toEqual(['first']);

    model.release();
    await until(() => events.some((e) => e.type === 'started' && e.text === 'second'));
    expect((await api.listQueued(chat.id)).map((m) => m.text)).toEqual(['third']);
    model.release();
    await until(() => events.some((e) => e.type === 'started' && e.text === 'third'));
    model.release();
    await until(() => events.filter((e) => e.type === 'done').length === 3);
    expect(await userTurns(api, chat.id)).toEqual(['first', 'second', 'third']);
    expect(await api.listQueued(chat.id)).toEqual([]);
  });

  it('pauses the queue when the assistant is stopped, until it is sent on or emptied', async () => {
    const { api, model, events, chat } = await setup();
    await api.sendMessage(chat.id, 'first');
    await until(() => model.asked.length === 1);
    await api.sendMessage(chat.id, 'second');
    const third = (await api.sendMessage(chat.id, 'third'), (await api.listQueued(chat.id))[1]);
    await api.cancelRun(chat.id);
    model.release();
    await until(() => events.some((e) => e.type === 'done'));
    await new Promise((r) => setTimeout(r, 30));
    expect(events.some((e) => e.type === 'started' && e.text === 'second')).toBe(false);
    // Sending while paused adds to the queue rather than jumping it.
    expect(await api.sendMessage(chat.id, 'fourth')).toEqual({ queued: true });
    await api.removeQueued(chat.id, third.id);
    await api.resumeQueue(chat.id);
    await until(() => events.some((e) => e.type === 'started' && e.text === 'second'));
    model.release();
    await until(() => events.some((e) => e.type === 'started' && e.text === 'fourth'));
    model.release();
    await until(() => events.filter((e) => e.type === 'done').length === 3);
    expect(await userTurns(api, chat.id)).toEqual(['first', 'second', 'fourth']);
  });
});
