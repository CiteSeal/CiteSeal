import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveSteps } from '../src/main/api/liveSteps';

afterEach(() => vi.useRealTimers());

describe('the wait shown for an answer under way', () => {
  it('is counted from the last thing the answer did, so a screen opened again later counts on from there', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const live = createLiveSteps();
    live.track({ chatId: 'c1', type: 'started', text: 'Read it', by: 'm' } as never);
    expect(live.get('c1')?.since).toBe(1_000_000);
    vi.setSystemTime(1_005_000);
    live.track({ chatId: 'c1', type: 'tool_start', call: { id: 't1', name: 'read_pages', input: {} } } as never);
    // The words of the answer as they come do not start the count again; nor does news of other work.
    vi.setSystemTime(1_009_000);
    live.track({ chatId: 'c1', type: 'reasoning', delta: 'Thinking…' } as never);
    live.track({ chatId: 'c1', type: 'queue', items: [] } as never);
    expect(live.get('c1')?.since).toBe(1_005_000);
    // Another session's steps are its own.
    expect(live.get('c2')).toBeNull();
    // Once the answer ends there is no wait to show.
    live.track({ chatId: 'c1', type: 'done' } as never);
    expect(live.get('c1')).toBeNull();
  });
});
