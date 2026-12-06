import { type DependencyList, useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../shared/text';
import { onProjectChanged } from './api';

/**
 * An effect that starts something asynchronous: `live()` says whether the effect is still the current one, so
 * an answer that arrives after the screen has moved on (or the effect run again) is dropped. What `effect`
 * returns is its clean-up, run after `live()` has turned false.
 */
export function useLiveEffect(effect: (live: () => boolean) => void | (() => void), deps: DependencyList) {
  useEffect(() => {
    let alive = true;
    const off = effect(() => alive);
    return () => {
      alive = false;
      off?.();
    };
    // The caller lists what the effect depends on; `effect` itself is new each render by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Something read from one project's log, read again when that log has moved. */
export function useLoader<T>(
  projectId: string,
  load: () => Promise<T>,
  notify: (message: string) => void,
): [T | null, () => Promise<void>] {
  const [value, setValue] = useState<T | null>(null);
  // Settles once the value is in, or the failure has been told.
  const reload = useCallback(
    () =>
      load()
        .then(setValue)
        .catch((err: unknown) => notify(errorText(err))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notify],
  );
  useEffect(() => void reload(), [reload]);
  // A teammate changed something and this computer has fetched it: show it without a click.
  useEffect(() => onProjectChanged(projectId, ['project'], () => void reload()), [projectId, reload]);
  return [value, reload];
}

/**
 * A long list drawn as it is scrolled: `more` goes on the element after the last item drawn, `scroller` on the
 * element that scrolls, and `onMore` is called as that end comes within reach. `ready` is for a list drawn only
 * once something else has arrived: the end is watched again then, when it first exists.
 */
export function useDrawMore(hasMore: boolean, drawn: number, onMore: () => void, ready = true) {
  const scroller = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const latest = useRef(onMore);
  latest.current = onMore;
  useEffect(() => {
    if (!hasMore || !more.current || !scroller.current) return;
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((e) => e.isIntersecting)) latest.current();
      },
      { root: scroller.current, rootMargin: '1200px 0px' },
    );
    watch.observe(more.current);
    return () => watch.disconnect();
  }, [hasMore, drawn, ready]);
  return { scroller, more };
}

// ---------- Findings ----------
