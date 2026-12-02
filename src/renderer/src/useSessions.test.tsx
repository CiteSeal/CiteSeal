// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent, Chat, ChatMeta, StateChange } from '../../shared/types';
import { useSessions } from './useSessions';

// The review screen's sessions, driven the way the main process drives them: answers to its calls,
// and the events it sends while an assistant works.

const meta = (id: string, over: Partial<ChatMeta> = {}): ChatMeta => ({
  id,
  projectId: 'proj_1',
  title: id,
  createdAt: '2026-12-01T10:00:00.000Z',
  createdBy: 'mem_1',
  modelProfileId: 'model_1',
  ...over,
});
const saved = (id: string, turns: Chat['turns'] = []): Chat => ({ ...meta(id), turns });

function bridge(start: { chats: ChatMeta[]; saved: Record<string, Chat> }) {
  const world = {
    ...start,
    queued: {} as Record<string, unknown[]>,
    live: {} as Record<string, unknown>,
    calls: [] as string[],
  };
  let onEvent: (ev: AgentEvent) => void = () => {};
  let onChange: (change?: StateChange) => void = () => {};
  window.bridge = {
    invoke: async (method, ...args) => {
      world.calls.push(`${method}(${args.join(',')})`);
      if (method === 'listChats') return { ok: true, value: world.chats };
      if (method === 'getChat')
        return world.saved[args[0] as string]
          ? { ok: true, value: world.saved[args[0] as string] }
          : { ok: false, error: 'That session is gone.' };
      if (method === 'listQueued') return { ok: true, value: world.queued[args[0] as string] ?? [] };
      if (method === 'liveStep') return { ok: true, value: world.live[args[0] as string] ?? null };
      return { ok: false, error: `unexpected call ${method}` };
    },
    onAgentEvent: (handler) => {
      onEvent = handler;
      return () => {
        onEvent = () => {};
      };
    },
    onStateChanged: (handler) => {
      onChange = handler;
      return () => {
        onChange = () => {};
      };
    },
  };
  return {
    world,
    send: (ev: AgentEvent) => act(() => onEvent(ev)),
    change: (c: StateChange) => act(() => onChange(c)),
  };
}

const notify = vi.fn();
const project = { id: 'proj_1' };
beforeEach(() => {
  notify.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the sessions of a project', () => {
  it('opens the latest session, and offers a new one when there are none', async () => {
    bridge({
      chats: [meta('chat_b'), meta('chat_a')],
      saved: { chat_b: saved('chat_b', [{ role: 'user', text: 'Hello', by: 'mem_1', at: 't' }]) },
    });
    const some = renderHook(() => useSessions(project, notify, null));
    await waitFor(() => expect(some.result.current.chat?.id).toBe('chat_b'));
    expect([some.result.current.chats.length, some.result.current.composing, some.result.current.isRunning]).toEqual([
      2,
      false,
      false,
    ]);

    bridge({ chats: [], saved: {} });
    const none = renderHook(() => useSessions(project, notify, null));
    await waitFor(() => expect(none.result.current.composing).toBe(true));
    expect(none.result.current.chatId).toBeNull();
  });

  it('opens the session it was asked for, and says so when it cannot be read', async () => {
    bridge({ chats: [meta('chat_b'), meta('chat_a')], saved: {} });
    const h = renderHook(() => useSessions(project, notify, 'chat_a'));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('That session is gone.'));
    expect([h.result.current.chatId, h.result.current.chat]).toEqual(['chat_a', null]);
  });

  it('knows from the list which sessions are running on this computer', async () => {
    const b = bridge({ chats: [meta('chat_a', { running: true })], saved: { chat_a: saved('chat_a') } });
    const h = renderHook(() => useSessions(project, notify, null));
    await waitFor(() => expect(h.result.current.isRunning).toBe(true));
    b.world.chats = [meta('chat_a', { running: false })];
    await b.change({ scope: 'chats', projectId: 'proj_1' });
    await waitFor(() => expect(h.result.current.isRunning).toBe(false));
  });

  it("reads the list again only when this project's sessions changed", async () => {
    const b = bridge({ chats: [meta('chat_a')], saved: { chat_a: saved('chat_a') } });
    const h = renderHook(() => useSessions(project, notify, null));
    await waitFor(() => expect(h.result.current.chat).not.toBeNull());
    const lists = () => b.world.calls.filter((c) => c.startsWith('listChats')).length;
    const before = lists();
    await b.change({ scope: 'chats', projectId: 'proj_other' });
    await b.change({ scope: 'files', projectId: 'proj_1' });
    await b.change({ scope: 'project', projectId: 'proj_1' });
    expect(lists()).toBe(before);
    await b.change({ scope: 'chats', projectId: 'proj_1' });
    await b.change({ scope: 'team' });
    await waitFor(() => expect(lists()).toBe(before + 2));
  });
});

describe('an assistant at work in the open session', () => {
  async function open() {
    const b = bridge({
      chats: [meta('chat_a'), meta('chat_z')],
      saved: { chat_a: saved('chat_a'), chat_z: saved('chat_z') },
    });
    const h = renderHook(() => useSessions(project, notify, 'chat_a'));
    await waitFor(() => expect(h.result.current.chat?.id).toBe('chat_a'));
    return { ...b, h, now: () => h.result.current };
  }

  it('shows the message that went out, the answer as it is written, each step, and then the saved conversation', async () => {
    const s = await open();
    await s.send({ chatId: 'chat_a', type: 'started', text: 'Find the invoices', by: 'mem_1' } as AgentEvent);
    expect(s.now().isRunning).toBe(true);
    expect(s.now().chat?.turns).toMatchObject([{ role: 'user', text: 'Find the invoices' }]);
    // The same message reported twice is shown once.
    await s.send({ chatId: 'chat_a', type: 'started', text: 'Find the invoices', by: 'mem_1' } as AgentEvent);
    expect(s.now().chat?.turns).toHaveLength(1);

    // Text comes in small pieces and is drawn a few times a second, not once per piece.
    await s.send({ chatId: 'chat_a', type: 'reasoning', delta: 'Looking. ' } as AgentEvent);
    await s.send({ chatId: 'chat_a', type: 'text', delta: 'There are ' } as AgentEvent);
    await s.send({ chatId: 'chat_a', type: 'text', delta: 'three.' } as AgentEvent);
    expect(s.now().streamText).toBe('');
    await waitFor(() => expect(s.now().streamText).toBe('There are three.'));
    expect(s.now().streamReasoning).toBe('Looking. ');

    const call = { id: 'call_1', name: 'search_documents', input: {} };
    await s.send({ chatId: 'chat_a', type: 'tool_start', call } as AgentEvent);
    expect(s.now().liveCall).toEqual(call);
    await s.send({ chatId: 'chat_a', type: 'tool_end', result: { id: 'call_1', content: '{}' } } as AgentEvent);
    expect([s.now().liveCall, s.now().results.get('call_1')]).toEqual([null, { id: 'call_1', content: '{}' }]);

    // A step was saved: what was drawn live gives way to the conversation as stored.
    s.world.saved.chat_a = saved('chat_a', [
      { role: 'user', text: 'Find the invoices', by: 'mem_1', at: 't' },
      { role: 'assistant', text: 'There are three.' },
    ] as Chat['turns']);
    await s.send({ chatId: 'chat_a', type: 'turn_saved' } as AgentEvent);
    await waitFor(() => expect(s.now().chat?.turns).toHaveLength(2));
    expect([s.now().streamText, s.now().streamReasoning, s.now().liveCall]).toEqual(['', '', null]);

    await s.send({ chatId: 'chat_a', type: 'done' } as AgentEvent);
    expect(s.now().isRunning).toBe(false);
  });

  it("keeps another session's work out of the open one, but remembers that it is running and what waits in it", async () => {
    const s = await open();
    await s.send({ chatId: 'chat_z', type: 'started', text: 'Elsewhere', by: 'mem_1' } as AgentEvent);
    await s.send({ chatId: 'chat_z', type: 'text', delta: 'Not for this screen' } as AgentEvent);
    await s.send({ chatId: 'chat_z', type: 'tool_start', call: { id: 'c', name: 'x', input: {} } } as AgentEvent);
    await s.send({ chatId: 'chat_z', type: 'queue', queue: [{ id: 'q1', text: 'Next', at: 't' }] } as AgentEvent);
    await new Promise((r) => setTimeout(r, 200));
    expect([s.now().streamText, s.now().liveCall, s.now().chat?.turns.length, s.now().isRunning]).toEqual([
      '',
      null,
      0,
      false,
    ]);
    expect([s.now().running.has('chat_z'), s.now().queued.get('chat_z')?.length]).toEqual([true, 1]);

    // Opening it starts from what is saved, with nothing left over from the session just left.
    act(() => s.now().setChatId('chat_z'));
    await waitFor(() => expect(s.now().chat?.id).toBe('chat_z'));
    expect(s.now().isRunning).toBe(true);
  });

  it('takes back the cut-off answer when the connection dropped and the step is sent again, and keeps running', async () => {
    const s = await open();
    await s.send({ chatId: 'chat_a', type: 'started', text: 'Go', by: 'mem_1' } as AgentEvent);
    await s.send({ chatId: 'chat_a', type: 'reasoning', delta: 'Half a thought' } as AgentEvent);
    await s.send({ chatId: 'chat_a', type: 'text', delta: 'Half an ans' } as AgentEvent);
    await waitFor(() => expect(s.now().streamText).toBe('Half an ans'));
    await s.send({ chatId: 'chat_a', type: 'retrying' } as AgentEvent);
    expect([s.now().streamText, s.now().streamReasoning, s.now().isRunning]).toEqual(['', '', true]);
    await s.send({ chatId: 'chat_a', type: 'text', delta: 'The whole answer.' } as AgentEvent);
    await waitFor(() => expect(s.now().streamText).toBe('The whole answer.'));
  });

  it("shows, when a session is opened again, the helpers' reports that came in while it was elsewhere", async () => {
    const s = await open();
    const report = { id: 'd1', name: 'delegate_task', content: 'Day 7: twelve entries added.', isError: false };
    const working = { callId: 'd2', title: 'Day 8', steps: 3, doing: null };
    s.world.live.chat_z = { text: '', reasoning: '', call: null, helpers: [working], results: [report] };
    act(() => s.now().setChatId('chat_z'));
    await waitFor(() => expect(s.now().results.get('d1')).toEqual(report));
    expect(s.now().helpers.get('d2')).toEqual(working);
  });

  it('reports a failed run and stops showing it as running', async () => {
    const s = await open();
    await s.send({ chatId: 'chat_a', type: 'started', text: 'Go', by: 'mem_1' } as AgentEvent);
    await s.send({ chatId: 'chat_a', type: 'error', message: 'The model endpoint refused the key.' } as AgentEvent);
    expect(notify).toHaveBeenCalledWith('The model endpoint refused the key.');
    expect(s.now().isRunning).toBe(false);
  });

  it('shows who is typing, for a few seconds', async () => {
    const s = await open();
    vi.useFakeTimers();
    await s.send({ chatId: 'chat_a', type: 'typing', by: 'mem_2' } as AgentEvent);
    expect(s.now().typing).toMatchObject({ chatId: 'chat_a', by: 'mem_2' });
    act(() => {
      vi.advanceTimersByTime(6100);
    });
    expect(s.now().typing).toBeNull();
  });
});
