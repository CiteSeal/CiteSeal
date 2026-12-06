// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRecording } from './ViewerMedia';

// The review screen while a recording plays: it is drawn again as the second changes, not on every report of the time.

describe('a recording playing on the review screen', () => {
  it('keeps the whole second, so reports within one second draw nothing again', () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useRecording(null);
    });
    const before = renders;
    // A player reports its time about four times a second.
    act(() => {
      for (const t of [0.25, 0.5, 0.75]) result.current.setNow(t);
    });
    expect(result.current.now).toBe(0);
    expect(renders).toBe(before);
    act(() => {
      for (const t of [1.0, 1.25, 1.5, 1.75]) result.current.setNow(t);
    });
    expect(result.current.now).toBe(1);
    expect(renders).toBe(before + 1);
    // Going to a moment in between lands on its second.
    act(() => result.current.setNow(42.9));
    expect(result.current.now).toBe(42);
  });
});
