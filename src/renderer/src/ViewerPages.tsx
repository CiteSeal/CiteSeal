import type { PDFDocumentProxy } from 'pdfjs-dist';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { type HighlightColor, type PageRegion, type ScanWord } from '../../shared/types';
import { SCAN_TEXT_CHARS, squash } from '../../shared/text';
import { readingOrder } from '../../shared/scanOrder';
import { Markdown, warnFailed } from './ui';
import { loadPdfjs } from './pdfjs';

// How a document's pages are drawn on the review screen: PDF pages with their text and marks, plain text, and pictures.

// Shipped with the app (see pdf-assets in electron.vite.config.ts): decoders for scanned pages, and
// the character maps, fonts and color profiles a PDF may rely on without carrying them.
export const pdfAsset = (folder: string) => new URL(`pdfjs/${folder}/`, document.baseURI).href;

/** How far, in pixels, a page may be from the window above or below before it is let go of. */
const KEEP_DRAWN = 6000;

/** The element a page scrolls in: the nearest ancestor that scrolls. Null when none does, which is the window. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return p;
  }
  return null;
}

/**
 * The file review screen: a document, page by page, with the passages people and the assistant have
 * marked, the file's labels, and a place to write a finding about a passage or the whole document. Highlights are
 * found again on the page from their words each time, so they sit in the right place at any zoom.
 */

export type Pdf = PDFDocumentProxy;

/** Something to draw on a page: a highlight, or a passage a finding quotes. */
export interface Mark {
  id: string;
  page: number;
  quote: string;
  region?: PageRegion;
  point?: { x: number; y: number; n: number };
  /** A passage quoted from a workbook: the cells its citation names ("'Bank 2023'!B3:D3"). */
  cells?: string;
  kind: HighlightColor | 'cited';
}

/** What the pointer does on a page: nothing special, drag out an area, or place a numbered point. */
export type Tool = false | 'area' | 'point';

/** A numbered point: a pin in its highlight's color, its tip on the place. */
function Pin({ mark, active, style }: { mark: Mark; active: boolean; style: React.CSSProperties }) {
  return (
    <span className={`pin mark-${mark.kind}${active ? ' active' : ''}`} style={style}>
      <span>{mark.point!.n}</span>
    </span>
  );
}

/** Where a quote sits in a rendered page's text, as rectangles relative to the page. */
export function locate(layer: HTMLElement, quote: string): DOMRect[] {
  const wanted = squash(quote);
  if (!wanted) return [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  // The page's text with all spacing removed, remembering which node and offset each character came from.
  const from: { node: Text; offset: number }[] = [];
  let flat = '';
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const text = node.data.normalize('NFKC');
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue;
      flat += text[i];
      from.push({ node, offset: Math.min(i, node.data.length - 1) });
    }
  }
  const at = flat.indexOf(wanted);
  if (at < 0) return [];
  const start = from[at];
  const end = from[at + wanted.length - 1];
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  const origin = layer.getBoundingClientRect();
  return [...range.getClientRects()]
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height));
}

/**
 * Invisible words placed over a scan where OCR found them. Each is stretched to reach the next word,
 * so a selection runs smoothly along the line; lines end in a break so copied text keeps them apart.
 */
function drawScanWords(layer: HTMLElement, found: ScanWord[][], w: number, h: number) {
  // Laid down in reading order, so a selection between two points takes in only what lies between them on the page.
  const lines = readingOrder(found, h / w);
  const spans: { el: HTMLSpanElement; width: number; reach: number | null }[] = [];
  for (const line of lines) {
    // Where the line may reach to on the right: the page's edge, or the next piece of the same row (a column).
    const first = line[0];
    const end = line[line.length - 1];
    const beside = lines
      .flatMap((other) => (other === line ? [] : [other[0]]))
      .filter((o) => o.x0 >= end.x1 && o.y0 < first.y1 && o.y1 > first.y0)
      .map((o) => o.x0);
    const reach = Math.min(1, ...beside);
    line.forEach((word, i) => {
      const next = line[i + 1];
      const el = document.createElement('span');
      el.textContent = next ? `${word.text} ` : word.text;
      const size = Math.max(4, (word.y1 - word.y0) * h);
      el.style.cssText = `left:${word.x0 * w}px;top:${word.y0 * h}px;font-size:${size}px;line-height:1;font-family:sans-serif;`;
      layer.append(el);
      spans.push({ el, width: ((next ? next.x0 : word.x1) - word.x0) * w, reach: next ? null : reach });
    });
    layer.append(document.createElement('br'));
  }
  // Measured in one pass after all are placed, so the browser lays out once.
  const natural = spans.map(({ el }) => el.getBoundingClientRect().width);
  spans.forEach(({ el, width, reach }, i) => {
    if (natural[i] <= 0) return;
    const scale = width / natural[i];
    el.style.transform = `scaleX(${scale})`;
    // The last word of a line reaches the page's edge (or the next column), so a drag that ends in the empty space
    // past the line ends at the line's end, not at whatever word is nearest in the page. The reach is drawn by the
    // word's ::after (see styles.css), so the word's own box, and the highlight drawn from it, stay as wide as the word.
    if (reach !== null) {
      el.classList.add('line-end');
      el.style.setProperty('--reach', `${Math.max(0, (reach * w - parseFloat(el.style.left) - width) / scale)}px`);
    }
  });
}

/**
 * Lay a page's text over it so it can be selected and highlighted. A page that was read by OCR (`scan` has its words)
 * gets the words OCR read, and the file's own text is not laid over them when it is more than a stamp: on a scan that
 * carries someone else's text layer, or one that was read poorly, that text is not what the page's text is now, and
 * highlights are found in the text the page was read as. A short own text (a Bates number) is laid with them as before.
 * A page not read by OCR keeps its own text. Stops before drawing the OCR words once `canceled()` is true.
 */
async function layTextLayer(
  page: Awaited<ReturnType<Pdf['getPage']>>,
  container: HTMLElement,
  viewport: ReturnType<Awaited<ReturnType<Pdf['getPage']>>['getViewport']>,
  scan: () => Promise<ScanWord[][] | null>,
  canceled: () => boolean = () => false,
): Promise<void> {
  // Asked for at once, so a page's own text is not held up by it; whether the page was read is known only by asking.
  const asked = scan().catch(warnFailed('scanWords', null));
  const content = await page.getTextContent();
  const { TextLayer } = await loadPdfjs();
  await new TextLayer({ textContentSource: content, container, viewport }).render();
  const own = content.items
    .map((i) => ('str' in i ? i.str : ''))
    .join('')
    .trim();
  const lines = await asked;
  if (canceled() || !lines) return;
  // More than a stamp is the file's old text, which is no longer the page's text.
  if (own.length >= SCAN_TEXT_CHARS) container.replaceChildren();
  drawScanWords(container, lines, viewport.width, viewport.height);
}

/**
 * Where each highlighted quote sits on its page, as boxes in fractions of the page, for drawing the
 * highlights onto a copy of the PDF. Each page's text is laid out off screen as the viewer lays it out.
 */
export async function placesOf(
  pdf: Pdf,
  marks: { id: string; page: number; quote: string }[],
  scanWords: (page: number) => Promise<ScanWord[][] | null>,
): Promise<Record<string, PageRegion[]>> {
  const out: Record<string, PageRegion[]> = {};
  const byPage = new Map<number, typeof marks>();
  for (const m of marks) byPage.set(m.page, [...(byPage.get(m.page) ?? []), m]);
  for (const [n, list] of byPage) {
    const host = document.createElement('div');
    host.className = 'pdf-page';
    host.style.cssText =
      'position:fixed;left:-100000px;top:0;visibility:hidden;--total-scale-factor:1;--scale-round-x:1px;--scale-round-y:1px';
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    host.append(layer);
    document.body.append(host);
    try {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      host.style.width = `${viewport.width}px`;
      host.style.height = `${viewport.height}px`;
      await layTextLayer(page, layer, viewport, () => scanWords(n));
      for (const m of list) {
        out[m.id] = locate(layer, m.quote).map((r) => ({
          x0: r.x / viewport.width,
          y0: r.y / viewport.height,
          x1: (r.x + r.width) / viewport.width,
          y1: (r.y + r.height) / viewport.height,
        }));
      }
    } catch {
      /* those highlights are listed at the end without being drawn on the page */
    } finally {
      host.remove();
    }
  }
  return out;
}

export function PdfPage(props: {
  pdf: Pdf;
  n: number;
  scale: number;
  ratio: number;
  /** The width the page is held open at until it is drawn: the first page's, at this scale. */
  width?: number;
  marks: Mark[];
  active: string | null;
  /** The OCR words of a scanned page, with their places, when the page has no text of its own. */
  scanWords(page: number): Promise<ScanWord[][] | null>;
  /** While on, dragging on the page draws an area to highlight instead of selecting words. */
  drawing: Tool;
  /** An area just drawn on this page, shown until a color is picked or it is dropped. */
  picked?: PageRegion;
  onArea(page: number, region: PageRegion, at: { x: number; y: number }): void;
  onPoint(page: number, point: { x: number; y: number }, at: { x: number; y: number }): void;
  pickedPoint?: { x: number; y: number };
  onPick(id: string): void;
  onSelect(page: number, quote: string, at: { x: number; y: number }): void;
}) {
  const { pdf, n, scale } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [near, setNear] = useState(n <= 2);
  const [ready, setReady] = useState(0);
  const [rects, setRects] = useState<{ mark: Mark; rect: DOMRect }[]>([]);

  // Pages are drawn as they come near the window, so a long document opens at once.
  useEffect(() => {
    if (near || !box.current) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '900px' },
    );
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [near]);

  // A long document is not kept drawn from end to end: a page far above or below the window gives back its picture's
  // pixels and the words laid over it (a scan of 250 pages holds some 100,000 of them), and is drawn again on return.
  useEffect(() => {
    const el = box.current;
    if (!near || n <= 2 || !el || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.every((e) => !e.isIntersecting)) setNear(false);
      },
      { root: scrollParent(el), rootMargin: `${KEEP_DRAWN}px` },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [near, n]);
  useEffect(() => {
    if (near) return;
    // A canvas of no size holds no pixels.
    if (canvas.current) canvas.current.width = canvas.current.height = 0;
    layer.current?.replaceChildren();
    setReady(0);
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let canceled = false;
    let task: { cancel(): void } | null = null;
    void (async () => {
      const page = await pdf.getPage(n);
      if (canceled) return;
      const viewport = page.getViewport({ scale });
      setSize({ w: viewport.width, h: viewport.height });
      const c = canvas.current!;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(viewport.width * dpr);
      c.height = Math.floor(viewport.height * dpr);
      const render = page.render({
        canvas: c,
        canvasContext: c.getContext('2d')!,
        viewport,
        transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
      });
      task = render;
      try {
        await render.promise;
      } catch {
        return; // superseded by a newer draw of the same page
      }
      if (canceled) return;
      const text = layer.current!;
      text.replaceChildren();
      await layTextLayer(
        page,
        text,
        viewport,
        () => props.scanWords(n),
        () => canceled,
      );
      if (!canceled) setReady((r) => r + 1);
    })();
    return () => {
      canceled = true;
      task?.cancel();
    };
  }, [pdf, n, scale, near]);

  // Find each marked passage in the text now on the page. Areas need only the page's size, so they are
  // drawn as soon as it is known, without waiting for the text (on a scan, for OCR) to be laid over it.
  useEffect(() => {
    const words =
      ready && layer.current
        ? props.marks
            .filter((m) => !m.region && m.quote)
            .flatMap((mark) => locate(layer.current!, mark.quote).map((rect) => ({ mark, rect })))
        : [];
    const areas = size
      ? props.marks
          .filter((m) => m.region)
          .map((mark) => {
            const r = mark.region!;
            return {
              mark,
              rect: new DOMRect(r.x0 * size.w, r.y0 * size.h, (r.x1 - r.x0) * size.w, (r.y1 - r.y0) * size.h),
            };
          })
      : [];
    setRects([...areas, ...words]);
  }, [ready, props.marks, size]);

  const { drag, onDown, onMove, onUp, cancel } = useAreaDrag(box, (region, at) => props.onArea(n, region, at));

  const onMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !layer.current) return;
    const quote = sel.toString().trim();
    if (!quote || !layer.current.contains(sel.anchorNode) || !layer.current.contains(sel.focusNode)) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    props.onSelect(n, quote, { x: r.left + r.width / 2, y: r.top });
  };

  // The text sits above the marks so it can be selected; a plain click is passed down to the mark under it.
  const onClick = (e: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed || !box.current) return;
    const o = box.current.getBoundingClientRect();
    const [x, y] = [e.clientX - o.left, e.clientY - o.top];
    const pin =
      size && props.marks.find((m) => m.point && Math.hypot(m.point.x * size.w - x, m.point.y * size.h - 11 - y) < 14);
    if (pin) {
      props.onPick(pin.id);
      return;
    }
    const hit = rects.find(({ rect }) => x >= rect.x && x <= rect.right && y >= rect.y && y <= rect.bottom);
    if (hit) props.onPick(hit.mark.id);
  };

  return (
    <div
      ref={box}
      className="pdf-page"
      data-page={n}
      onMouseUp={onMouseUp}
      onClick={onClick}
      style={{
        width: size?.w ?? props.width ?? 820,
        height: size?.h ?? (props.width ?? 820) * props.ratio,
        ['--total-scale-factor' as string]: scale,
        ['--scale-round-x' as string]: '1px',
        ['--scale-round-y' as string]: '1px',
      }}
    >
      <canvas ref={canvas} style={{ width: size?.w, height: size?.h }} />
      <div className="marks" aria-hidden="true">
        {rects.map(({ mark, rect }, i) => (
          <span
            key={`${mark.id}-${i}`}
            className={`mark mark-${mark.kind}${mark.region ? ' mark-area' : ''}${props.active === mark.id ? ' active' : ''}`}
            style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
          />
        ))}
      </div>
      <div ref={layer} className="textLayer" />
      {props.picked && !drag && size && (
        <span
          className="area-preview picked"
          style={{
            left: props.picked.x0 * size.w,
            top: props.picked.y0 * size.h,
            width: (props.picked.x1 - props.picked.x0) * size.w,
            height: (props.picked.y1 - props.picked.y0) * size.h,
          }}
        />
      )}
      {size &&
        props.marks
          .filter((m) => m.point)
          .map((m) => (
            <Pin
              key={m.id}
              mark={m}
              active={props.active === m.id}
              style={{ left: m.point!.x * size.w, top: m.point!.y * size.h }}
            />
          ))}
      {props.pickedPoint && size && (
        <span className="pin pending" style={{ left: props.pickedPoint.x * size.w, top: props.pickedPoint.y * size.h }}>
          <span>+</span>
        </span>
      )}
      {props.drawing === 'area' && (
        <div
          className="area-draw"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={cancel}
        >
          {drag && (
            <span
              className="area-preview"
              style={{
                left: Math.min(drag.x0, drag.x1),
                top: Math.min(drag.y0, drag.y1),
                width: Math.abs(drag.x1 - drag.x0),
                height: Math.abs(drag.y1 - drag.y0),
              }}
            />
          )}
        </div>
      )}
      {props.drawing === 'point' && (
        <div
          className="area-draw point-draw"
          onClick={(e) => {
            const o = e.currentTarget.getBoundingClientRect();
            props.onPoint(
              n,
              { x: (e.clientX - o.left) / o.width, y: (e.clientY - o.top) / o.height },
              { x: e.clientX, y: e.clientY - 18 },
            );
          }}
        />
      )}
      <div className="page-number">page {n}</div>
    </div>
  );
}

/**
 * Drawing an area by dragging over a page or a picture: from where the pointer went down to where it
 * is, in pixels of the box. Kept in a ref as well, so a quick drag is not lost between redraws. Calls
 * `onArea` with the area as fractions of the box's width and height.
 */
function useAreaDrag(
  box: React.RefObject<HTMLElement | null>,
  onArea: (region: PageRegion, at: { x: number; y: number }) => void,
) {
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const dragRef = useRef(drag);
  const setDragBoth = (d: typeof drag) => {
    dragRef.current = d;
    setDrag(d);
  };
  const at = (e: React.PointerEvent) => {
    const o = box.current!.getBoundingClientRect();
    return {
      x: Math.min(o.width, Math.max(0, e.clientX - o.left)),
      y: Math.min(o.height, Math.max(0, e.clientY - o.top)),
    };
  };
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Keeps the drag going when the pointer leaves the box; not essential, so a refusal is ignored.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* drawing works without it */
    }
    const p = at(e);
    setDragBoth({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d) {
      const p = at(e);
      setDragBoth({ ...d, x1: p.x, y1: p.y });
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d0 = dragRef.current;
    if (!d0 || !box.current) return;
    const p = at(e);
    const d = { ...d0, x1: p.x, y1: p.y };
    setDragBoth(null);
    const o = box.current.getBoundingClientRect();
    const [left, right] = [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)];
    const [top, bottom] = [Math.min(d.y0, d.y1), Math.max(d.y0, d.y1)];
    // A click, or a drag too small to see, is not an area.
    if (right - left < 6 || bottom - top < 6) return;
    onArea(
      { x0: left / o.width, y0: top / o.height, x1: right / o.width, y1: bottom / o.height },
      { x: o.left + (left + right) / 2, y: o.top + top },
    );
  };
  return { drag, onDown, onMove, onUp, cancel: () => setDragBoth(null) };
}

/**
 * The marks on a body of text that reflows with the window, found again from their words whenever its size or
 * text changes; and what selecting words in it, or clicking on a mark, does.
 */
export function useTextMarks(
  body: RefObject<HTMLElement | null>,
  marks: Mark[],
  text: unknown,
  n: number,
  onSelect: (page: number, quote: string, at: { x: number; y: number }) => void,
) {
  const [rects, setRects] = useState<{ mark: Mark; rect: DOMRect }[]>([]);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const place = () =>
      setRects(marks.flatMap((mark) => (mark.quote ? locate(el, mark.quote).map((rect) => ({ mark, rect })) : [])));
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [body, marks, text]);

  const onMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !body.current) return;
    const quote = sel.toString().trim();
    if (!quote || !body.current.contains(sel.anchorNode) || !body.current.contains(sel.focusNode)) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    onSelect(n, quote, { x: r.left + r.width / 2, y: r.top });
  };
  /** The mark under a click, if any. */
  const markAt = (e: React.MouseEvent): Mark | undefined => {
    if (!body.current) return undefined;
    const o = body.current.getBoundingClientRect();
    const [x, y] = [e.clientX - o.left, e.clientY - o.top];
    return rects.find(({ rect }) => x >= rect.x && x <= rect.right && y >= rect.y && y <= rect.bottom)?.mark;
  };
  return { rects, onMouseUp, markAt };
}

/** The marks found by useTextMarks, drawn under the words. */
export function MarkLayer(props: { rects: { mark: Mark; rect: DOMRect }[]; active: string | null }) {
  return (
    <div className="marks" aria-hidden="true">
      {props.rects.map(({ mark, rect }, i) => (
        <span
          key={`${mark.id}-${i}`}
          className={`mark mark-${mark.kind}${props.active === mark.id ? ' active' : ''}`}
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        />
      ))}
    </div>
  );
}

/**
 * One section of a text document (plain text, Word, source code), shown as the app stores and checks it.
 * Selecting words highlights them against this section, as selecting words on a PDF page does.
 */
export function TextSection(props: {
  n: number;
  unit: string;
  text: string;
  marks: Mark[];
  active: string | null;
  /** A Markdown file, shown formatted. Its words are the same; quotes from it are checked against them. */
  markdown?: boolean;
  /** Opens the document a citation in a saved document points to, at its page. */
  onCite?(evidenceId: string, page: number): void;
  onPick(id: string): void;
  onSelect(page: number, quote: string, at: { x: number; y: number }): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { rects, onMouseUp, markAt } = useTextMarks(body, props.marks, props.text, props.n, props.onSelect);
  const onClick = (e: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed) return;
    const hit = markAt(e);
    if (hit) props.onPick(hit.id);
  };
  return (
    <div ref={box} className="text-section" data-page={props.n} onMouseUp={onMouseUp} onClick={onClick}>
      <div className="text-section-inner">
        <MarkLayer rects={rects} active={props.active} />
        {props.markdown ? (
          <div ref={body} className="text-section-body formatted">
            <Markdown text={props.text} onCite={props.onCite} />
          </div>
        ) : (
          <div ref={body} className="text-section-body">
            {props.text}
          </div>
        )}
      </div>
      <div className="page-number">
        {props.unit} {props.n}
      </div>
    </div>
  );
}

/** A picture file, with its area highlights drawn over it and, while drawing, a box to drag out a new one. */
export function PictureAreas(props: {
  src?: string;
  alt: string;
  marks: Mark[];
  active: string | null;
  picked?: PageRegion;
  pickedPoint?: { x: number; y: number };
  drawing: Tool;
  onPick(id: string): void;
  onArea(region: PageRegion, at: { x: number; y: number }): void;
  onPoint(point: { x: number; y: number }, at: { x: number; y: number }): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { drag, onDown, onMove, onUp, cancel } = useAreaDrag(box, props.onArea);
  const areas = props.marks.filter((m) => m.region);
  const pct = (r: PageRegion) => ({
    left: `${r.x0 * 100}%`,
    top: `${r.y0 * 100}%`,
    width: `${(r.x1 - r.x0) * 100}%`,
    height: `${(r.y1 - r.y0) * 100}%`,
  });
  // A click on a marked area picks its highlight in the panel.
  const onClick = (e: React.MouseEvent) => {
    if (!box.current) return;
    const o = box.current.getBoundingClientRect();
    const [x, y] = [(e.clientX - o.left) / o.width, (e.clientY - o.top) / o.height];
    const pin = props.marks.find(
      (m) => m.point && Math.hypot((m.point.x - x) * o.width, (m.point.y - y) * o.height - 11) < 14,
    );
    if (pin) {
      props.onPick(pin.id);
      return;
    }
    const hit = areas.find((m) => x >= m.region!.x0 && x <= m.region!.x1 && y >= m.region!.y0 && y <= m.region!.y1);
    if (hit) props.onPick(hit.id);
  };
  return (
    <div ref={box} className="frame-wrap picture-areas" onClick={onClick}>
      <img className="frame-picture" src={props.src} alt={props.alt} draggable={false} />
      <div className="marks" aria-hidden="true">
        {areas.map((m) => (
          <span
            key={m.id}
            className={`mark mark-${m.kind} mark-area${props.active === m.id ? ' active' : ''}`}
            style={pct(m.region!)}
          />
        ))}
      </div>
      {props.marks
        .filter((m) => m.point)
        .map((m) => (
          <Pin
            key={m.id}
            mark={m}
            active={props.active === m.id}
            style={{ left: `${m.point!.x * 100}%`, top: `${m.point!.y * 100}%` }}
          />
        ))}
      {props.pickedPoint && (
        <span
          className="pin pending"
          style={{ left: `${props.pickedPoint.x * 100}%`, top: `${props.pickedPoint.y * 100}%` }}
        >
          <span>+</span>
        </span>
      )}
      {props.picked && !drag && <span className="area-preview picked" style={pct(props.picked)} />}
      {props.drawing === 'point' && (
        <div
          className="area-draw point-draw"
          onClick={(e) => {
            const o = e.currentTarget.getBoundingClientRect();
            props.onPoint(
              { x: (e.clientX - o.left) / o.width, y: (e.clientY - o.top) / o.height },
              { x: e.clientX, y: e.clientY - 18 },
            );
          }}
        />
      )}
      {props.drawing === 'area' && (
        <div
          className="area-draw"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={cancel}
        >
          {drag && (
            <span
              className="area-preview"
              style={{
                left: Math.min(drag.x0, drag.x1),
                top: Math.min(drag.y0, drag.y1),
                width: Math.abs(drag.x1 - drag.x0),
                height: Math.abs(drag.y1 - drag.y0),
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
