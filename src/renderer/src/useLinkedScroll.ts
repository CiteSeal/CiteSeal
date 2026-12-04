import { useCallback, useEffect, useRef, useState } from 'react';
import { linkedScroll, type PaneLayout, pageInView, pagesAgree } from './paneLayout';

export type Side = 'left' | 'right';
const OTHER: Record<Side, Side> = { left: 'right', right: 'left' };

/** A pane's pages as laid out now: each page's box is read as it is, so pages not yet drawn count by the room they hold. */
export function measure(pane: HTMLElement): PaneLayout {
  const top = pane.getBoundingClientRect().top;
  return {
    boxes: [...pane.querySelectorAll<HTMLElement>('[data-page]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top - top + pane.scrollTop, height: r.height };
    }),
    scrollHeight: pane.scrollHeight,
    clientHeight: pane.clientHeight,
  };
}

/**
 * Keeps two scrolling panes level by page. Whichever pane is scrolled leads: the other is moved to the same page and the
 * same fraction of the way through it. The moves made here are told apart from the person's by the place they leave
 * the pane at, and ignored, so the panes do not chase each other. Moves are made once a frame.
 *
 * `attach(side)` is the ref of each pane's scrolling element. `aligned` says whether the two are divided into the same
 * number of pages (when not, they are matched by how far through the whole each is).
 */
export function useLinkedScroll(linked: boolean) {
  const els = useRef<Record<Side, HTMLElement | null>>({ left: null, right: null });
  /** Where the follower was just put, so the scroll that causes is known for ours. */
  const mine = useRef<Record<Side, number | null>>({ left: null, right: null });
  const forget = useRef<Record<Side, number>>({ left: 0, right: 0 });
  const frame = useRef<{ id: number; side: Side } | null>(null);
  const on = useRef(linked);
  on.current = linked;
  const [aligned, setAligned] = useState(true);

  const follow = useCallback((side: Side) => {
    const from = els.current[side];
    const to = els.current[OTHER[side]];
    if (!from || !to) return;
    const a = measure(from);
    const b = measure(to);
    setAligned(pagesAgree(a, b) || a.boxes.length === 0 || b.boxes.length === 0);
    const target = linkedScroll(a, b, from.scrollTop);
    if (Math.abs(to.scrollTop - target) < 1) return;
    const other = OTHER[side];
    to.scrollTop = target;
    // The pane keeps what it can reach: its own place is what its scroll event will report.
    mine.current[other] = to.scrollTop;
    window.clearTimeout(forget.current[other]);
    forget.current[other] = window.setTimeout(() => (mine.current[other] = null), 250);
  }, []);

  const scrolled = useCallback(
    (side: Side) => {
      const el = els.current[side];
      if (!el || !on.current) return;
      const expected = mine.current[side];
      if (expected !== null && Math.abs(el.scrollTop - expected) <= 2) {
        mine.current[side] = null;
        return;
      }
      mine.current[side] = null;
      // The latest scroll of the pane being moved by the person wins; the next frame follows where it has got to.
      if (frame.current) cancelAnimationFrame(frame.current.id);
      frame.current = {
        side,
        id: requestAnimationFrame(() => {
          frame.current = null;
          follow(side);
        }),
      };
    },
    [follow],
  );

  const listeners = useRef<Record<Side, (() => void) | null>>({ left: null, right: null });
  const attach = useCallback(
    (side: Side) => (el: HTMLElement | null) => {
      const old = els.current[side];
      if (old === el) return;
      if (old && listeners.current[side]) old.removeEventListener('scroll', listeners.current[side]!);
      els.current[side] = el;
      listeners.current[side] = null;
      if (!el) return;
      const handler = () => scrolled(side);
      listeners.current[side] = handler;
      el.addEventListener('scroll', handler, { passive: true });
      // A pane that appears while linked is brought level with the left one.
      if (on.current) requestAnimationFrame(() => follow('left'));
    },
    [scrolled, follow],
  );
  const attachLeft = useRef(attach('left')).current;
  const attachRight = useRef(attach('right')).current;

  // Turning linking on brings the right pane level with the left.
  useEffect(() => {
    if (linked) follow('left');
  }, [linked, follow]);

  useEffect(
    () => () => {
      for (const side of ['left', 'right'] as const) {
        window.clearTimeout(forget.current[side]);
        const el = els.current[side];
        if (el && listeners.current[side]) el.removeEventListener('scroll', listeners.current[side]!);
      }
      if (frame.current) cancelAnimationFrame(frame.current.id);
    },
    [],
  );

  /** The page in view in a pane, from 1, for leaving the other pane at it. */
  const pageOf = useCallback((side: Side): number | undefined => {
    const el = els.current[side];
    return el ? pageInView(measure(el), el.scrollTop) : undefined;
  }, []);

  return { attachLeft, attachRight, aligned, pageOf };
}
