// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTranscriptScroll } from './useTranscriptScroll';

/** A transcript whose height is set by the test, since jsdom lays nothing out. */
function Transcript({ session, content, height }: { session: string; content: number; height: { value: number } }) {
  const { scroller, atBottom, handlers } = useTranscriptScroll(session, [content]);
  return (
    <div
      data-testid="t"
      data-bottom={String(atBottom)}
      {...handlers}
      ref={(el) => {
        (scroller as { current: HTMLDivElement | null }).current = el;
        if (el && !Object.getOwnPropertyDescriptor(el, 'scrollHeight')) {
          Object.defineProperty(el, 'scrollHeight', { get: () => height.value });
          Object.defineProperty(el, 'clientHeight', { get: () => 500 });
        }
      }}
    />
  );
}

describe('a session opens at its latest message', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const frames = (n: number) =>
    act(() => {
      vi.advanceTimersByTime(n * 16);
    });

  it('stays at the bottom while late layout makes the transcript longer, and when its turns arrive after it is opened', () => {
    const height = { value: 600 };
    const view = render(<Transcript session="a" content={0} height={height} />);
    const el = view.getByTestId('t');
    frames(2);
    expect(el.scrollTop).toBe(600);

    // Turns above are laid out late: the transcript grows, which leaves it short of its bottom and fires a scroll.
    height.value = 4000;
    fireEvent.scroll(el);
    frames(2);
    expect(el.scrollTop).toBe(4000);
    expect(el.dataset.bottom).toBe('true');

    // Another session is opened; its turns come in a moment later, after the first jump has settled.
    view.rerender(<Transcript session="b" content={0} height={height} />);
    frames(10);
    height.value = 9000;
    fireEvent.scroll(el);
    view.rerender(<Transcript session="b" content={1} height={height} />);
    frames(5);
    expect(el.scrollTop).toBe(9000);
    expect(el.dataset.bottom).toBe('true');
  });

  it('stops following only when the reader scrolls up, and follows again once they are back at the bottom', () => {
    const height = { value: 4000 };
    const view = render(<Transcript session="a" content={0} height={height} />);
    const el = view.getByTestId('t');
    frames(5);

    fireEvent.wheel(el);
    el.scrollTop = 1000;
    fireEvent.scroll(el);
    expect(el.dataset.bottom).toBe('false');
    height.value = 5000;
    view.rerender(<Transcript session="a" content={1} height={height} />);
    frames(5);
    expect(el.scrollTop).toBe(1000);

    fireEvent.wheel(el);
    el.scrollTop = 4480;
    fireEvent.scroll(el);
    expect(el.dataset.bottom).toBe('true');
    height.value = 6000;
    view.rerender(<Transcript session="a" content={2} height={height} />);
    frames(5);
    expect(el.scrollTop).toBe(6000);
  });
});
