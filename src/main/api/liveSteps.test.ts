import { describe, expect, it } from 'vitest';
import { createLiveSteps } from './liveSteps';

describe('live steps', () => {
  it('keeps the thinking and answer written so far until the step is saved', () => {
    const live = createLiveSteps();
    live.track({ chatId: 'c', type: 'reasoning', delta: 'Let me ' });
    live.track({ chatId: 'c', type: 'reasoning', delta: 'look.' });
    live.track({ chatId: 'c', type: 'typing', by: 'm' });
    live.track({ chatId: 'c', type: 'text', delta: 'Here' });
    expect(live.get('c')).toEqual({ text: 'Here', reasoning: 'Let me look.', call: null });
    const call = { id: 't1', name: 'list_sources', args: {} };
    live.track({ chatId: 'c', type: 'tool_start', call } as never);
    expect(live.get('c')?.call).toEqual(call);
    live.track({ chatId: 'c', type: 'turn_saved' });
    expect(live.get('c')).toBeNull();
    expect(live.get('other')).toBeNull();
  });
});
