import { type DependencyList, useEffect, useRef, useState } from 'react';

/**
 * Keeps a transcript at its latest message. It follows the answer as it comes in only while the
 * reader is at the bottom; once they scroll up to read, it stays put and says, through `atBottom`
 * and `unseen`, that there is a way back down and whether something new has arrived.
 *
 * Only the reader can stop it following. A transcript also moves off its bottom by itself: off-screen
 * turns are laid out late, so its height keeps growing after it has been scrolled, and a session's
 * turns arrive a moment after it is opened. Those are answered by going back to the bottom, not
 * taken for the reader scrolling up.
 *
 * `session` is what is on screen (a change of it opens at the latest message); `content` is whatever
 * makes the transcript longer. `handlers` go on the scrolling element.
 */
export function useTranscriptScroll(session: unknown, content: DependencyList) {
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(false);
  const following = useRef(true);
  /** When the reader last moved the transcript themselves: a wheel, a touch, a key, or a hold on the scrollbar. */
  const touched = useRef(0);
  const held = useRef(false);
  /** True while a smooth scroll to the bottom is on its way there. */
  const gliding = useRef(false);
  /** The height a smooth scroll to the bottom is aiming at, and the jump that ends it should it fall short. */
  const glideTo = useRef(0);
  const glideEnd = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Off-screen turns are laid out lazily (content-visibility), so the height keeps growing for a few frames after
  // the first jump. Keep pinning to the bottom until it stops changing.
  const settle = useRef(0);
  const pin = () => {
    cancelAnimationFrame(settle.current);
    let last = -1,
      still = 0,
      frames = 0;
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
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
    const el = scroller.current;
    if (!el) return;
    if (smooth) {
      gliding.current = true;
      glideTo.current = el.scrollHeight;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      // Turns laid out as the glide passes them make the transcript longer than it aimed for. Should it end short
      // of the bottom, it is finished with a jump.
      clearTimeout(glideEnd.current);
      glideEnd.current = setTimeout(() => {
        if (!gliding.current || !following.current) return;
        gliding.current = false;
        pin();
      }, 900);
    } else pin();
  };
  const byReader = () => held.current || Date.now() - touched.current < 400;
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (bottom) {
      gliding.current = false;
      following.current = true;
      setAtBottom(true);
      setUnseen(false);
    } else if (byReader()) {
      gliding.current = false;
      cancelAnimationFrame(settle.current);
      following.current = false;
      setAtBottom(false);
    } else if (gliding.current && following.current) {
      // The transcript grew under the glide: aim it at the new bottom.
      if (el.scrollHeight > glideTo.current) {
        glideTo.current = el.scrollHeight;
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    } else if (following.current && !gliding.current) {
      // The transcript grew under it, or was moved by the page: back to the latest message.
      pin();
    }
  };
  const touch = () => {
    touched.current = Date.now();
  };
  const handlers = {
    onScroll,
    onWheel: touch,
    onTouchMove: touch,
    onKeyDown: touch,
    // A hold on the scrollbar scrolls for as long as it lasts, with no other sign of the reader.
    onPointerDown: () => {
      held.current = true;
    },
  };
  useEffect(() => {
    const release = () => {
      if (held.current) touch();
      held.current = false;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);
  // A session opens at its latest message, and comes back to it whenever the window regains focus.
  useEffect(() => {
    toBottom();
  }, [session]);
  useEffect(() => {
    const onFocus = () => toBottom();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      cancelAnimationFrame(settle.current);
      clearTimeout(glideEnd.current);
    };
  }, []);
  useEffect(() => {
    if (following.current) pin();
    else setUnseen(true);
  }, content);
  /** The reader's own message brings them back to the bottom to watch the answer. */
  const follow = () => {
    following.current = true;
  };
  return { scroller, atBottom, unseen, toBottom, handlers, follow };
}
