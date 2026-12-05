import { describe, expect, it } from 'vitest';
import { createLiveSteps } from './liveSteps';

describe('live steps', () => {
  it('keeps the thinking and answer written so far until the step is saved', () => {
    const live = createLiveSteps();
    live.track({ chatId: 'c', type: 'reasoning', delta: 'Let me ' });
    live.track({ chatId: 'c', type: 'reasoning', delta: 'look.' });
    live.track({ chatId: 'c', type: 'typing', by: 'm' });
    live.track({ chatId: 'c', type: 'text', delta: 'Here' });
    expect(live.get('c')).toEqual({ text: 'Here', reasoning: 'Let me look.', call: null, helpers: [], results: [] });
    const call = { id: 't1', name: 'list_sources', args: {} };
    live.track({ chatId: 'c', type: 'tool_start', call } as never);
    expect(live.get('c')?.call).toEqual(call);
    live.track({ chatId: 'c', type: 'turn_saved' });
    // The step written so far is gone with its saving; what is left is when the answer last did something.
    expect(live.get('c')).toEqual({
      text: '',
      reasoning: '',
      call: null,
      helpers: [],
      results: [],
      since: expect.any(Number),
    });
    expect(live.get('other')).toBeNull();
  });

  it('keeps each helper where it has got to until it reports, and its report until the answer ends', () => {
    const live = createLiveSteps();
    const status = { callId: 'd1', title: 'Read exhibits', steps: 2, doing: null };
    const other = { callId: 'd2', title: 'Read letters', steps: 5, doing: null };
    live.track({ chatId: 'c', type: 'helper', status });
    live.track({ chatId: 'c', type: 'helper', status: other });
    live.track({ chatId: 'c', type: 'turn_saved' });
    expect(live.get('c')?.helpers).toEqual([status, other]);
    const report = { id: 'd1', name: 'delegate_task', content: 'r', isError: false };
    live.track({ chatId: 'c', type: 'tool_end', result: report });
    // The batch is not saved until d2 reports too: a screen opened now still gets d1's report.
    expect(live.get('c')).toMatchObject({ helpers: [other], results: [report] });
    live.track({ chatId: 'c', type: 'turn_saved' });
    expect(live.get('c')?.results).toEqual([report]);
    live.track({ chatId: 'c', type: 'done' });
    expect(live.get('c')).toBeNull();
  });
});
