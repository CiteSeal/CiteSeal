import { describe, expect, it } from 'vitest';
import { createLiveSteps } from './liveSteps';

describe('live steps', () => {
  it('keeps the thinking and answer written so far until the step is saved', () => {
    const live = createLiveSteps();
    live.track({ chatId: 'c', type: 'reasoning', delta: 'Let me ' });
    live.track({ chatId: 'c', type: 'reasoning', delta: 'look.' });
    live.track({ chatId: 'c', type: 'typing', by: 'm' });
    live.track({ chatId: 'c', type: 'text', delta: 'Here' });
    expect(live.get('c')).toEqual({ text: 'Here', reasoning: 'Let me look.', call: null, helpers: [] });
    const call = { id: 't1', name: 'list_sources', args: {} };
    live.track({ chatId: 'c', type: 'tool_start', call } as never);
    expect(live.get('c')?.call).toEqual(call);
    live.track({ chatId: 'c', type: 'turn_saved' });
    expect(live.get('c')).toBeNull();
    expect(live.get('other')).toBeNull();
  });

  it('keeps each helper where it has got to until it reports', () => {
    const live = createLiveSteps();
    const status = { callId: 'd1', title: 'Read exhibits', steps: 2, doing: null };
    live.track({ chatId: 'c', type: 'helper', status });
    live.track({ chatId: 'c', type: 'turn_saved' });
    expect(live.get('c')?.helpers).toEqual([status]);
    live.track({
      chatId: 'c',
      type: 'tool_end',
      result: { id: 'd1', name: 'delegate_task', content: 'r', isError: false },
    });
    expect(live.get('c')).toBeNull();
  });
});
