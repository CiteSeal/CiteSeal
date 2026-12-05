import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

/**
 * Which page of a document is in view, and going to another. `pages` is the scrolling pane, whose
 * pages carry their number as data-page. `layout` changes when the pages change size, so that a
 * document opened at a page lands on it once the sizes are known.
 */
export function usePageTracking(
  pages: RefObject<HTMLElement | null>,
  numPages: number | null,
  startPage: number | undefined,
  layout: string,
) {
  const goTo = useCallback(
    (page: number) => {
      pages.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    },
    [pages],
  );

  /** The page in view: the last one whose top has passed a third of the way down the pane. */
  const [current, setCurrent] = useState(1);
  const [typed, setTyped] = useState<string | null>(null);
  /** While a jump is scrolling, the page it is going to is shown, not each page it passes. */
  const jumping = useRef<number | null>(null);
  const trackPage = () => {
    const box = pages.current;
    if (!box) return;
    if (jumping.current !== null) {
      window.clearTimeout(jumping.current);
      jumping.current = window.setTimeout(() => {
        jumping.current = null;
      }, 150);
      return;
    }
    const line = box.getBoundingClientRect().top + box.clientHeight / 3;
    let n = 1;
    for (const el of box.querySelectorAll<HTMLElement>('[data-page]')) {
      if (el.getBoundingClientRect().top <= line) n = Number(el.dataset.page);
      else break;
    }
    setCurrent((c) => (c === n ? c : n));
  };
  // Pages take their real size once the first is measured, so the jump waits for that and lands without animating.
  useEffect(() => {
    if (!numPages || !startPage) return;
    const page = startPage;
    const t = window.setTimeout(() => {
      setCurrent(page);
      pages.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView?.({ block: 'start' });
    }, 0);
    return () => window.clearTimeout(t);
  }, [numPages, startPage, layout, pages]);

  const jump = (n: number) => {
    if (!numPages) return;
    const to = Math.min(numPages, Math.max(1, Math.round(n)));
    setCurrent(to);
    if (jumping.current !== null) window.clearTimeout(jumping.current);
    jumping.current = window.setTimeout(() => {
      jumping.current = null;
    }, 150);
    goTo(to);
  };

  return { current, typed, setTyped, trackPage, jump, goTo };
}
