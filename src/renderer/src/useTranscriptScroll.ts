import { type DependencyList, useEffect, useRef, useState } from 'react';

/**
 * Keeps a transcript at its latest message. It follows the answer as it comes in only while the
 * reader is at the bottom; once they scroll up to read, it stays put and says, through `atBottom`
 * and `unseen`, that there is a way back down and whether something new has arrived.
 *
 * `session` is what is on screen (a change of it opens at the latest message); `content` is whatever
 * makes the transcript longer.
 */
export function useTranscriptScroll(session: unknown, content: DependencyList) {
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(false);
  const following = useRef(true);
  // Off-screen turns are laid out lazily (content-visibility), so the height keeps growing for a few frames after
  // the first jump. Keep pinning to the bottom until it stops changing.
  const settle = useRef(0);
  const pin = () => {
    cancelAnimationFrame(settle.current);
    let last = -1, still = 0, frames = 0;
    const step = () => {
      const el = scroller.current;
      if (!el || !following.current) return;
      el.scrollTop = el.scrollHeight;
      still = el.scrollHeight === last ? still + 1 : 0;
      last = el.scrollHeight;
      if (still < 3 && ++frames < 60) settle.current = requestAnimationFrame(step);
    };
    settle.current = requestAnimationFrame(step);
  };
  const toBottom = (smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else pin();
  };
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    following.current = bottom;
    setAtBottom(bottom);
    if (bottom) setUnseen(false);
  };
  // A session opens at its latest message, and comes back to it whenever the window regains focus.
  useEffect(() => { toBottom(); }, [session]);
  useEffect(() => {
    const onFocus = () => toBottom();
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener('focus', onFocus); cancelAnimationFrame(settle.current); };
  }, []);
  useEffect(() => {
    if (following.current) pin();
    else setUnseen(true);
  }, content);
  /** The reader's own message brings them back to the bottom to watch the answer. */
  const follow = () => { following.current = true; };
  return { scroller, atBottom, unseen, toBottom, onScroll, follow };
}
