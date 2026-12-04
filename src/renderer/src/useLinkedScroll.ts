import { useCallback, useEffect, useRef, useState } from 'react';
import { linkedScroll, type PaneLayout, pageInView, pagesAgree, pagesByMarks, pagesByNumber } from './paneLayout';

export type Side = 'left' | 'right';
const OTHER: Record<Side, Side> = { left: 'right', right: 'left' };

/** What was measured of a pane, and the size of the pane's content when it was: the same size means the same layout. */
const measured = new WeakMap<HTMLElement, { key: string; layout: PaneLayout }>();

/**
 * A pane's pages as laid out now: each page's box is read as it is, so pages not yet drawn count by the room they hold.
 * Reading every page's box costs a good deal on a long document, and it is asked for on every frame of a scroll, so the
 * reading is kept until the pane's content changes size (a page drawn in place of its room, a zoom, a resized window).
 */
export function measure(pane: HTMLElement): PaneLayout {
  const key = `${pane.scrollHeight}:${pane.clientHeight}:${pane.clientWidth}`;
  const kept = measured.get(pane);
  if (kept?.key === key) return kept.layout;
  const top = pane.getBoundingClientRect().top;
  const layout: PaneLayout = {
    boxes: [...pane.querySelectorAll<HTMLElement>('[data-page]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top - top + pane.scrollTop, height: r.height };
    }),
    scrollHeight: pane.scrollHeight,
    clientHeight: pane.clientHeight,
  };
  measured.set(pane, { key, layout });
  return layout;
}

/** How the two panes are matched: by page number, by the page markers in a transcript, or by how far through each. */
type Matched = 'pages' | 'marks' | 'share';

/** A transcript's pages without its own last one, when that is how many more pages it has than the other document. */
function withoutLast(layout: PaneLayout, marks: (number | null)[] | null, count: number): PaneLayout | null {
  const boxes = marks ? pagesByNumber(layout.boxes, marks, count) : null;
  return boxes ? { ...layout, boxes } : null;
}

/** The marks regrouped into pages of the other pane's document, when the pane has them and they fit. */
function regrouped(layout: PaneLayout, marks: (number | null)[] | null, count: number): PaneLayout | null {
  const boxes = marks ? pagesByMarks(layout.boxes, marks, count) : null;
  return boxes ? { ...layout, boxes } : null;
}

/**
 * Keeps two scrolling panes level by page. Whichever pane is scrolled leads: the other is moved to the same page and the
 * same fraction of the way through it. The moves made here are told apart from the person's by the place they leave
 * the pane at, and ignored, so the panes do not chase each other. Moves are made once a frame.
 *
 * `attach(side)` is the ref of each pane's scrolling element. `matched` says how the two are kept level: page for page
 * when they are divided into the same number of pages; by the "page n of the original" lines of a transcript, which a
 * pane can hand over with `setMarks`, when they are not; and otherwise by how far through the whole each is.
 */
export function useLinkedScroll(linked: boolean) {
  const els = useRef<Record<Side, HTMLElement | null>>({ left: null, right: null });
  /** Where the follower was just put, so the scroll that causes is known for ours. */
  const mine = useRef<Record<Side, number | null>>({ left: null, right: null });
  const forget = useRef<Record<Side, number>>({ left: 0, right: 0 });
  const frame = useRef<{ id: number; side: Side } | null>(null);
  const on = useRef(linked);
  on.current = linked;
  const [matched, setMatched] = useState<Matched>('pages');
  const marks = useRef<Record<Side, (number | null)[] | null>>({ left: null, right: null });

  const follow = useCallback((side: Side) => {
    const from = els.current[side];
    const to = els.current[OTHER[side]];
    if (!from || !to) return;
    let a = measure(from);
    let b = measure(to);
    // A transcript's last page says what it was made from: it sits past the end of the original, which has no page to match.
    a = withoutLast(a, marks.current[side], b.boxes.length) ?? a;
    b = withoutLast(b, marks.current[OTHER[side]], a.boxes.length) ?? b;
    let how: Matched = pagesAgree(a, b) || a.boxes.length === 0 || b.boxes.length === 0 ? 'pages' : 'share';
    if (how === 'share') {
      // Divided differently: a transcript says which page of the original each of its pages is.
      const ga = regrouped(a, marks.current[side], b.boxes.length);
      const gb = regrouped(b, marks.current[OTHER[side]], a.boxes.length);
      if (ga || gb) {
        a = ga ?? a;
        b = gb ?? b;
        how = 'marks';
      }
    }
    setMatched(how);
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

  /** A pane's pages as the pages of the original they are marked as, or null when it has no such marks. */
  const setMarks = useCallback(
    (side: Side, found: (number | null)[] | null) => {
      marks.current[side] = found;
      if (on.current) requestAnimationFrame(() => follow('left'));
    },
    [follow],
  );

  // Handed to the panes' screens, which run an effect on them: the same function each time.
  const marksLeft = useRef((found: (number | null)[] | null) => setMarks('left', found)).current;
  const marksRight = useRef((found: (number | null)[] | null) => setMarks('right', found)).current;

  /** The page in view in a pane, from 1, for leaving the other pane at it. */
  const pageOf = useCallback((side: Side): number | undefined => {
    const el = els.current[side];
    return el ? pageInView(measure(el), el.scrollTop) : undefined;
  }, []);

  return { attachLeft, attachRight, matched, pageOf, marksLeft, marksRight };
}
