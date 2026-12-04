import { useEffect, useRef, useState } from 'react';
import type { Pdf } from './ViewerPages';

/**
 * One page of a PDF as a picture, drawn with the same pdf.js the document screen uses. It is drawn only once it is
 * about to be seen, so a long list of them costs only what is on screen, and a drawing still under way is dropped when
 * the picture goes or its size changes. The box keeps the page's shape from the start, so nothing moves when it is drawn.
 */
export function PagePicture({
  pdf,
  page,
  width,
  alt,
}: {
  pdf: Pdf;
  /** From 1. */
  page: number;
  /** How wide it is drawn, in CSS pixels. */
  width: number;
  alt: string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Without a way to tell when it is on screen, it is drawn at once.
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  const [state, setState] = useState<'waiting' | 'drawn' | 'failed'>('waiting');
  const [ratio, setRatio] = useState(11 / 8.5);

  useEffect(() => {
    const el = box.current;
    if (near || !el) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '240px' },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let canceled = false;
    let task: { promise: Promise<unknown>; cancel(): void } | undefined;
    void (async () => {
      try {
        const p = await pdf.getPage(page);
        const shape = p.getViewport({ scale: 1 });
        const dpr = window.devicePixelRatio || 1;
        const viewport = p.getViewport({ scale: (width * dpr) / shape.width });
        const c = canvas.current;
        const context = c?.getContext('2d');
        if (canceled || !c || !context) return;
        c.width = Math.ceil(viewport.width);
        c.height = Math.ceil(viewport.height);
        setRatio(shape.height / shape.width);
        task = p.render({ canvas: c, canvasContext: context, viewport });
        await task.promise;
        if (!canceled) setState('drawn');
      } catch (err) {
        // Dropping a drawing on purpose is not a failure.
        if (!canceled && (err as { name?: string })?.name !== 'RenderingCancelledException') setState('failed');
      }
    })();
    return () => {
      canceled = true;
      task?.cancel();
    };
  }, [near, pdf, page, width]);

  return (
    <span ref={box} className={`page-picture ${state}`} style={{ width, aspectRatio: `1 / ${ratio}` }}>
      <canvas ref={canvas} role="img" aria-label={alt} />
      {state === 'failed' && <span className="small muted">Could not be shown</span>}
    </span>
  );
}
