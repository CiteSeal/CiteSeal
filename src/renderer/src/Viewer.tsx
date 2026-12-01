import { clip } from '../../shared/text';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Annotation, type FileNote, type FileNotePatch, type Finding, type FrameGrab, type FrameNote, HIGHLIGHT_COLORS, type HighlightColor, type PageRegion, type Project, type ScanWord, type ViewedDocument } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { MentionArea, type MentionDoc, Mentions } from './Mention';
import { clock } from '../../shared/time';
import { SpeechDialog, SPOKEN } from './Speech';
import { TRANSCRIBABLE, TranscribeDialog } from './Transcribe';
import { count, errorText, Field, fmtDate, Icon, Loading, Markdown, SealCheck, shortHash, warnFailed } from './ui';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
// Shipped with the app (see pdf-assets in electron.vite.config.ts): decoders for scanned pages, and
// the character maps, fonts and color profiles a PDF may rely on without carrying them.
const pdfAsset = (folder: string) => new URL(`pdfjs/${folder}/`, document.baseURI).href;

/**
 * The file review screen: a document, page by page, with the passages people and the assistant have
 * marked, the file's labels, and a place to write a finding about a passage or the whole document. Highlights are
 * found again on the page from their words each time, so they sit in the right place at any zoom.
 */

type Pdf = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;

/** Something to draw on a page: a highlight, or a passage a finding quotes. */
interface Mark { id: string; page: number; quote: string; region?: PageRegion; point?: { x: number; y: number; n: number }; kind: HighlightColor | 'cited' }

/** What the pointer does on a page: nothing special, drag out an area, or place a numbered point. */
type Tool = false | 'area' | 'point';

/** A numbered point: a pin in its highlight's color, its tip on the place. */
function Pin({ mark, active, style }: { mark: Mark; active: boolean; style: React.CSSProperties }) {
  return <span className={`pin mark-${mark.kind}${active ? ' active' : ''}`} style={style}><span>{mark.point!.n}</span></span>;
}

const squash = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');

/** Where a quote sits in a rendered page's text, as rectangles relative to the page. */
function locate(layer: HTMLElement, quote: string): DOMRect[] {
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

/** Below this many characters a PDF page may be a scan; the same rule as when its text is read. */
const SCAN_TEXT_CHARS = 200;

/**
 * Invisible words placed over a scan where OCR found them. Each is stretched to reach the next word,
 * so a selection runs smoothly along the line; lines end in a break so copied text keeps them apart.
 */
function drawScanWords(layer: HTMLElement, lines: ScanWord[][], w: number, h: number) {
  const spans: { el: HTMLSpanElement; width: number }[] = [];
  for (const line of lines) {
    line.forEach((word, i) => {
      const next = line[i + 1];
      const el = document.createElement('span');
      el.textContent = next ? `${word.text} ` : word.text;
      const size = Math.max(4, (word.y1 - word.y0) * h);
      el.style.cssText = `left:${word.x0 * w}px;top:${word.y0 * h}px;font-size:${size}px;line-height:1;font-family:sans-serif;`;
      layer.append(el);
      spans.push({ el, width: ((next ? next.x0 : word.x1) - word.x0) * w });
    });
    layer.append(document.createElement('br'));
  }
  // Measured in one pass after all are placed, so the browser lays out once.
  const natural = spans.map(({ el }) => el.getBoundingClientRect().width);
  spans.forEach(({ el, width }, i) => { if (natural[i] > 0) el.style.transform = `scaleX(${width / natural[i]})`; });
}

/**
 * Lay a page's own text over it, and when it has too little (maybe a scan), the words OCR read, so they can
 * be selected and highlighted. Stops before drawing the OCR words once `canceled()` is true.
 */
async function layTextLayer(
  page: Awaited<ReturnType<Pdf['getPage']>>, container: HTMLElement, viewport: ReturnType<Awaited<ReturnType<Pdf['getPage']>>['getViewport']>,
  scan: () => Promise<ScanWord[][] | null>, canceled: () => boolean = () => false,
): Promise<void> {
  const content = await page.getTextContent();
  await new pdfjs.TextLayer({ textContentSource: content, container, viewport }).render();
  const own = content.items.map((i) => ('str' in i ? i.str : '')).join('').trim();
  if (own.length < SCAN_TEXT_CHARS) {
    const lines = await scan().catch(warnFailed('scanWords', null));
    if (canceled()) return;
    if (lines) drawScanWords(container, lines, viewport.width, viewport.height);
  }
}

/**
 * Where each highlighted quote sits on its page, as boxes in fractions of the page, for drawing the
 * highlights onto a copy of the PDF. Each page's text is laid out off screen as the viewer lays it out.
 */
async function placesOf(pdf: Pdf, marks: { id: string; page: number; quote: string }[], scanWords: (page: number) => Promise<ScanWord[][] | null>): Promise<Record<string, PageRegion[]>> {
  const out: Record<string, PageRegion[]> = {};
  const byPage = new Map<number, typeof marks>();
  for (const m of marks) byPage.set(m.page, [...(byPage.get(m.page) ?? []), m]);
  for (const [n, list] of byPage) {
    const host = document.createElement('div');
    host.className = 'pdf-page';
    host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;--total-scale-factor:1;--scale-round-x:1px;--scale-round-y:1px';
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
          x0: r.x / viewport.width, y0: r.y / viewport.height, x1: (r.x + r.width) / viewport.width, y1: (r.y + r.height) / viewport.height,
        }));
      }
    } catch { /* those highlights are listed at the end without being drawn on the page */ } finally {
      host.remove();
    }
  }
  return out;
}

function PdfPage(props: {
  pdf: Pdf; n: number; scale: number; ratio: number; marks: Mark[]; active: string | null;
  /** The OCR words of a scanned page, with their places, when the page has no text of its own. */
  scanWords(page: number): Promise<ScanWord[][] | null>;
  /** While on, dragging on the page draws an area to highlight instead of selecting words. */
  drawing: Tool;
  /** An area just drawn on this page, shown until a color is picked or it is dropped. */
  picked?: PageRegion;
  onArea(page: number, region: PageRegion, at: { x: number; y: number }): void;
  onPoint(page: number, point: { x: number; y: number }, at: { x: number; y: number }): void;
  pickedPoint?: { x: number; y: number };
  onPick(id: string): void; onSelect(page: number, quote: string, at: { x: number; y: number }): void;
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
    const watch = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: '900px' });
    watch.observe(box.current);
    return () => watch.disconnect();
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
      const render = page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
      task = render;
      try {
        await render.promise;
      } catch {
        return; // superseded by a newer draw of the same page
      }
      if (canceled) return;
      const text = layer.current!;
      text.replaceChildren();
      await layTextLayer(page, text, viewport, () => props.scanWords(n), () => canceled);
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
    const words = ready && layer.current ? props.marks.filter((m) => !m.region && m.quote).flatMap((mark) => locate(layer.current!, mark.quote).map((rect) => ({ mark, rect }))) : [];
    const areas = size ? props.marks.filter((m) => m.region).map((mark) => {
      const r = mark.region!;
      return { mark, rect: new DOMRect(r.x0 * size.w, r.y0 * size.h, (r.x1 - r.x0) * size.w, (r.y1 - r.y0) * size.h) };
    }) : [];
    setRects([...areas, ...words]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const pin = size && props.marks.find((m) => m.point && Math.hypot(m.point.x * size.w - x, m.point.y * size.h - 11 - y) < 14);
    if (pin) { props.onPick(pin.id); return; }
    const hit = rects.find(({ rect }) => x >= rect.x && x <= rect.right && y >= rect.y && y <= rect.bottom);
    if (hit) props.onPick(hit.mark.id);
  };

  return (
    <div
      ref={box} className="pdf-page" data-page={n} onMouseUp={onMouseUp} onClick={onClick}
      style={{ width: size?.w ?? 820, height: size?.h ?? 820 * props.ratio, ['--total-scale-factor' as string]: scale, ['--scale-round-x' as string]: '1px', ['--scale-round-y' as string]: '1px' }}
    >
      <canvas ref={canvas} style={{ width: size?.w, height: size?.h }} />
      <div className="marks" aria-hidden="true">
        {rects.map(({ mark, rect }, i) => (
          <span key={`${mark.id}-${i}`} className={`mark mark-${mark.kind}${mark.region ? ' mark-area' : ''}${props.active === mark.id ? ' active' : ''}`} style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />
        ))}
      </div>
      <div ref={layer} className="textLayer" />
      {props.picked && !drag && size && (
        <span className="area-preview picked" style={{
          left: props.picked.x0 * size.w, top: props.picked.y0 * size.h,
          width: (props.picked.x1 - props.picked.x0) * size.w, height: (props.picked.y1 - props.picked.y0) * size.h,
        }} />
      )}
      {size && props.marks.filter((m) => m.point).map((m) => (
        <Pin key={m.id} mark={m} active={props.active === m.id} style={{ left: m.point!.x * size.w, top: m.point!.y * size.h }} />
      ))}
      {props.pickedPoint && size && <span className="pin pending" style={{ left: props.pickedPoint.x * size.w, top: props.pickedPoint.y * size.h }}><span>+</span></span>}
      {props.drawing === 'area' && (
        <div className="area-draw" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={cancel}>
          {drag && <span className="area-preview" style={{ left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }} />}
        </div>
      )}
      {props.drawing === 'point' && (
        <div className="area-draw point-draw" onClick={(e) => {
          const o = e.currentTarget.getBoundingClientRect();
          props.onPoint(n, { x: (e.clientX - o.left) / o.width, y: (e.clientY - o.top) / o.height }, { x: e.clientX, y: e.clientY - 18 });
        }} />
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
function useAreaDrag(box: React.RefObject<HTMLElement | null>, onArea: (region: PageRegion, at: { x: number; y: number }) => void) {
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const dragRef = useRef(drag);
  const setDragBoth = (d: typeof drag) => { dragRef.current = d; setDrag(d); };
  const at = (e: React.PointerEvent) => {
    const o = box.current!.getBoundingClientRect();
    return { x: Math.min(o.width, Math.max(0, e.clientX - o.left)), y: Math.min(o.height, Math.max(0, e.clientY - o.top)) };
  };
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Keeps the drag going when the pointer leaves the box; not essential, so a refusal is ignored.
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* drawing works without it */ }
    const p = at(e);
    setDragBoth({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d) { const p = at(e); setDragBoth({ ...d, x1: p.x, y1: p.y }); }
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
    onArea({ x0: left / o.width, y0: top / o.height, x1: right / o.width, y1: bottom / o.height }, { x: o.left + (left + right) / 2, y: o.top + top });
  };
  return { drag, onDown, onMove, onUp, cancel: () => setDragBoth(null) };
}

/**
 * One section of a text document (plain text, Word, source code), shown as the app stores and checks it.
 * Selecting words highlights them against this section, as selecting words on a PDF page does.
 */
function TextSection(props: {
  n: number; unit: string; text: string; marks: Mark[]; active: string | null;
  /** A Markdown file, shown formatted. Its words are the same; quotes from it are checked against them. */
  markdown?: boolean;
  onPick(id: string): void; onSelect(page: number, quote: string, at: { x: number; y: number }): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [rects, setRects] = useState<{ mark: Mark; rect: DOMRect }[]>([]);
  // The text reflows with the window's width, so the marks are found again whenever its size changes.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const place = () => setRects(props.marks.flatMap((mark) => (mark.quote ? locate(el, mark.quote).map((rect) => ({ mark, rect })) : [])));
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [props.marks, props.text]);

  const onMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !body.current) return;
    const quote = sel.toString().trim();
    if (!quote || !body.current.contains(sel.anchorNode) || !body.current.contains(sel.focusNode)) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    props.onSelect(props.n, quote, { x: r.left + r.width / 2, y: r.top });
  };
  const onClick = (e: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed || !body.current) return;
    const o = body.current.getBoundingClientRect();
    const [x, y] = [e.clientX - o.left, e.clientY - o.top];
    const hit = rects.find(({ rect }) => x >= rect.x && x <= rect.right && y >= rect.y && y <= rect.bottom);
    if (hit) props.onPick(hit.mark.id);
  };
  return (
    <div ref={box} className="text-section" data-page={props.n} onMouseUp={onMouseUp} onClick={onClick}>
      <div className="text-section-inner">
        <div className="marks" aria-hidden="true">
          {rects.map(({ mark, rect }, i) => (
            <span key={`${mark.id}-${i}`} className={`mark mark-${mark.kind}${props.active === mark.id ? ' active' : ''}`} style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />
          ))}
        </div>
        {props.markdown
          ? <div ref={body} className="text-section-body formatted"><Markdown text={props.text} /></div>
          : <div ref={body} className="text-section-body">{props.text}</div>}
      </div>
      <div className="page-number">{props.unit} {props.n}</div>
    </div>
  );
}

/** A picture file, with its area highlights drawn over it and, while drawing, a box to drag out a new one. */
function PictureAreas(props: {
  src?: string; alt: string; marks: Mark[]; active: string | null; picked?: PageRegion; pickedPoint?: { x: number; y: number }; drawing: Tool;
  onPick(id: string): void; onArea(region: PageRegion, at: { x: number; y: number }): void; onPoint(point: { x: number; y: number }, at: { x: number; y: number }): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { drag, onDown, onMove, onUp, cancel } = useAreaDrag(box, props.onArea);
  const areas = props.marks.filter((m) => m.region);
  const pct = (r: PageRegion) => ({ left: `${r.x0 * 100}%`, top: `${r.y0 * 100}%`, width: `${(r.x1 - r.x0) * 100}%`, height: `${(r.y1 - r.y0) * 100}%` });
  // A click on a marked area picks its highlight in the panel.
  const onClick = (e: React.MouseEvent) => {
    if (!box.current) return;
    const o = box.current.getBoundingClientRect();
    const [x, y] = [(e.clientX - o.left) / o.width, (e.clientY - o.top) / o.height];
    const pin = props.marks.find((m) => m.point && Math.hypot((m.point.x - x) * o.width, (m.point.y - y) * o.height - 11) < 14);
    if (pin) { props.onPick(pin.id); return; }
    const hit = areas.find((m) => x >= m.region!.x0 && x <= m.region!.x1 && y >= m.region!.y0 && y <= m.region!.y1);
    if (hit) props.onPick(hit.id);
  };
  return (
    <div ref={box} className="frame-wrap picture-areas" onClick={onClick}>
      <img className="frame-picture" src={props.src} alt={props.alt} draggable={false} />
      <div className="marks" aria-hidden="true">
        {areas.map((m) => <span key={m.id} className={`mark mark-${m.kind} mark-area${props.active === m.id ? ' active' : ''}`} style={pct(m.region!)} />)}
      </div>
      {props.marks.filter((m) => m.point).map((m) => <Pin key={m.id} mark={m} active={props.active === m.id} style={{ left: `${m.point!.x * 100}%`, top: `${m.point!.y * 100}%` }} />)}
      {props.pickedPoint && <span className="pin pending" style={{ left: `${props.pickedPoint.x * 100}%`, top: `${props.pickedPoint.y * 100}%` }}><span>+</span></span>}
      {props.picked && !drag && <span className="area-preview picked" style={pct(props.picked)} />}
      {props.drawing === 'point' && (
        <div className="area-draw point-draw" onClick={(e) => {
          const o = e.currentTarget.getBoundingClientRect();
          props.onPoint({ x: (e.clientX - o.left) / o.width, y: (e.clientY - o.top) / o.height }, { x: e.clientX, y: e.clientY - 18 });
        }} />
      )}
      {props.drawing === 'area' && (
        <div className="area-draw" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={cancel}>
          {drag && <span className="area-preview" style={{ left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }} />}
        </div>
      )}
    </div>
  );
}

export function DocumentViewer(props: {
  ctx: Ctx; project: Project; evidenceId: string; page?: number; readOnly: boolean; onClose(): void; onOpen(evidenceId: string, page?: number): void;
  /** Shown in a window of its own: Back closes the window, and there is no button to open yet another. */
  standalone?: boolean;
}) {
  const { ctx, project, evidenceId, readOnly } = props;
  const [doc, setDoc] = useState<ViewedDocument | null>(null);
  const [hearing, setHearing] = useState(false);
  /** Making a formatted transcript of this document with an AI model. */
  const [transcribing, setTranscribing] = useState(false);
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [zoom, setZoom] = useState(1);
  const [base, setBase] = useState(1);
  const [active, setActive] = useState<string | null>(null);
  const [pending, setPending] = useState<{ page: number; quote: string; region?: PageRegion; point?: { x: number; y: number }; x: number; y: number } | null>(null);
  /** Drawing areas to highlight, for scans and other pages without words to select. */
  const [drawing, setDrawing] = useState<Tool>(false);
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  /** The finding being written: about the selected words, or (no quote) about the document as a whole. */
  const [writing, setWriting] = useState<{ page?: number; quote?: string } | null>(null);
  const [editing, setEditing] = useState(false);
  // Video: the player, the captured frame open over it (if any), and the frames' pictures as they are fetched.
  const video = useRef<HTMLVideoElement>(null);
  const [openGrab, setOpenGrab] = useState<string | null>(null);
  const [pictures, setPictures] = useState<Record<string, string>>({});
  const [now, setNow] = useState(0);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  /** The panel beside the page can be put away to give the page the width. Remembered on this computer. */
  const [panel, setPanel] = useState(() => {
    try { return localStorage.getItem('citeseal:review-panel') !== 'hidden'; } catch { return true; }
  });
  const togglePanel = () => setPanel((shown) => {
    try { localStorage.setItem('citeseal:review-panel', shown ? 'hidden' : 'shown'); } catch { /* not remembered */ }
    return !shown;
  });
  /** The project's other documents, for mentioning one in a comment or a finding. */
  const [others, setOthers] = useState<MentionDoc[]>([]);
  useEffect(() => {
    if (readOnly) return;
    void api.listEvidence(project.id).then((list) => setOthers(list.filter((d) => !d.derivedFrom && d.id !== evidenceId).map((d) => ({ id: d.id, name: d.name })))).catch(warnFailed('listEvidence'));
  }, [project.id, evidenceId, readOnly]);
  const pages = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setDoc(await api.viewDocument(project.id, evidenceId));
    } catch (err) {
      ctx.notify(errorText(err));
      props.onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, evidenceId]);
  useEffect(() => { setDoc(null); setPdf(null); void load(); }, [load]);
  // While this screen shows the document, its copy is kept, so reading it does not fetch it again.
  useEffect(() => {
    void api.keepOpen(project.id, evidenceId, true).catch(warnFailed('keepOpen'));
    return () => { void api.keepOpen(project.id, evidenceId, false).catch(warnFailed('keepOpen')); };
  }, [project.id, evidenceId]);

  const data = doc?.pdf;
  useEffect(() => {
    if (!data) return;
    let canceled = false;
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const task = pdfjs.getDocument({
      data: bytes, wasmUrl: pdfAsset('wasm'), cMapUrl: pdfAsset('cmaps'), cMapPacked: true,
      standardFontDataUrl: pdfAsset('standard_fonts'), iccUrl: pdfAsset('iccs'),
    });
    void task.promise.then(async (loaded) => {
      if (canceled) return;
      const first = (await loaded.getPage(1)).getViewport({ scale: 1 });
      // Fit the page to the room there is for it.
      const room = (pages.current?.clientWidth ?? 868) - 48;
      setBase(Math.max(0.5, Math.min(1.6, room / first.width)));
      setRatio(first.height / first.width);
      setPdf(loaded);
    }).catch((err) => ctx.notify(`This PDF could not be shown: ${errorText(err)}`));
    return () => {
      canceled = true;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  /** Pictures of each area highlight, cut from its page, so the export shows what was marked. */
  const areaPictures = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    if (!pdf || !doc) return out;
    for (const a of doc.annotations.filter((x) => (x.region || x.point) && x.evidenceId === doc.record.id)) {
      try {
        const page = await pdf.getPage(a.page);
        const viewport = page.getViewport({ scale: 2 });
        const c = document.createElement('canvas');
        c.width = Math.floor(viewport.width);
        c.height = Math.floor(viewport.height);
        await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport }).promise;
        // A point is shown with the page around it, so the reader can see what it marks.
        const r = a.region ?? { x0: Math.max(0, a.point!.x - 0.12), y0: Math.max(0, a.point!.y - 0.06), x1: Math.min(1, a.point!.x + 0.12), y1: Math.min(1, a.point!.y + 0.06) };
        const [x, y] = [Math.floor(r.x0 * c.width), Math.floor(r.y0 * c.height)];
        const [w, h] = [Math.max(1, Math.ceil((r.x1 - r.x0) * c.width)), Math.max(1, Math.ceil((r.y1 - r.y0) * c.height))];
        const crop = document.createElement('canvas');
        crop.width = w;
        crop.height = h;
        crop.getContext('2d')!.drawImage(c, x, y, w, h, 0, 0, w, h);
        out[a.id] = crop.toDataURL('image/png');
      } catch { /* that picture is left out; the export still lists the area */ }
    }
    return out;
  };
  const [exporting, setExporting] = useState(false);
  const exportComments = async () => {
    if (!doc) return;
    setExporting(true);
    try {
      const words = doc.annotations.filter((a) => !a.region && !a.point && a.evidenceId === doc.record.id);
      const places = pdf ? await placesOf(pdf, words, scanWords) : {};
      const file = await api.exportDocumentReview(project.id, doc.record.id, { pictures: await areaPictures(), places });
      if (file) ctx.notify(`Comments saved to ${file}.`, 'info');
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setExporting(false);
  };

  const scanWords = useCallback((page: number) => api.scanWords(project.id, evidenceId, page), [project.id, evidenceId]);

  const goTo = useCallback((page: number) => {
    pages.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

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
      jumping.current = window.setTimeout(() => { jumping.current = null; }, 150);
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
    if (!pdf || !props.page) return;
    const page = props.page;
    const t = window.setTimeout(() => {
      setCurrent(page);
      pages.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start' });
    }, 0);
    return () => window.clearTimeout(t);
  }, [pdf, props.page, ratio, base]);

  const jump = (n: number) => {
    if (!pdf) return;
    const to = Math.min(pdf.numPages, Math.max(1, Math.round(n)));
    setCurrent(to);
    if (jumping.current !== null) window.clearTimeout(jumping.current);
    jumping.current = window.setTimeout(() => { jumping.current = null; }, 150);
    goTo(to);
  };

  const here = useMemo(() => (doc ? doc.annotations.filter((a) => a.evidenceId === doc.record.id) : []), [doc]);
  /** Made on a copy of this document: shown here because a mark on the copy is a mark on this. */
  const fromCopies = useMemo(() => (doc ? doc.annotations.filter((a) => a.evidenceId !== doc.record.id) : []), [doc]);
  const marks = useMemo<Mark[]>(() => (doc ? [
    ...doc.citations.map((c, i) => ({ id: `cite-${i}`, page: c.page, quote: c.quote, kind: 'cited' as const })),
    ...here.map((a) => ({ id: a.id, page: a.page, quote: a.quote, region: a.region, point: a.point, kind: a.color })),
  ] : []), [doc, here]);
  const marksByPage = useMemo(() => {
    const map = new Map<number, Mark[]>();
    for (const m of marks) map.set(m.page, [...(map.get(m.page) ?? []), m]);
    return map;
  }, [marks]);

  const name = (by: string) => {
    const member = ctx.state.workspace.members.find((m) => m.id === by.replace(/^agent:/, ''))?.name ?? 'someone';
    return by.startsWith('agent:') ? `the AI assistant (for ${member})` : member;
  };

  const save = async (input: Parameters<typeof api.saveAnnotation>[1]) => {
    try {
      const saved = await api.saveAnnotation(project.id, input);
      setActive(saved.id);
      await load();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  const highlight = async (color: HighlightColor) => {
    if (!pending || !doc) return;
    const { page, quote, region, point } = pending;
    setPending(null);
    // The comment box for it is in the panel.
    setPanel(true);
    window.getSelection()?.removeAllRanges();
    await save({ evidenceId: doc.record.id, page, quote, ...(region ? { region } : {}), ...(point ? { point } : {}), color, comment: '' });
  };
  // Each captured frame's picture is fetched once, as the list shows it.
  const grabIds = doc ? doc.grabs.map((g) => g.id).join(' ') : '';
  useEffect(() => {
    if (!doc) return;
    let canceled = false;
    void (async () => {
      for (const g of doc.grabs) {
        if (canceled || pictures[g.id]) continue;
        const url = await api.frameImage(project.id, g.id).catch(warnFailed('frameImage', null));
        if (url && !canceled) setPictures((p) => ({ ...p, [g.id]: url }));
      }
    })();
    return () => { canceled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grabIds, project.id]);
  // Opened at a moment (from a captured frame's own page): go there once the video can.
  useEffect(() => {
    const v = video.current;
    if (!v || doc?.kind !== 'video' || !props.page) return;
    const go = () => { v.currentTime = props.page!; };
    if (v.readyState >= 1) go();
    else v.addEventListener('loadedmetadata', go, { once: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.media, props.page]);

  /** Keep the picture the player is showing right now, with its moment. */
  const capture = async () => {
    const v = video.current;
    if (!v || !doc || !v.videoWidth) return;
    v.pause();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      canvas.getContext('2d')!.drawImage(v, 0, 0);
      const url = canvas.toDataURL('image/jpeg', 0.92);
      const grab = await api.captureFrame(project.id, { evidenceId: doc.record.id, atSeconds: v.currentTime, jpeg: url.slice(url.indexOf(',') + 1) });
      setPictures((p) => ({ ...p, [grab.id]: url }));
      setPanel(true);
      setOpenGrab(grab.id);
      await load();
    } catch (err) {
      ctx.notify(`The frame could not be captured: ${errorText(err)}`);
    }
  };
  const saveGrab = async (id: string, patch: { comment?: string; notes?: FrameNote[] }) => {
    if (await ctx.act(() => api.saveFrameGrab(project.id, { id, ...patch }))) void load();
  };
  const seek = (seconds: number) => {
    setOpenGrab(null);
    const v = video.current;
    if (v) { v.currentTime = seconds; v.focus(); }
  };

  const startFinding = () => {
    if (!pending) return;
    setWriting({ page: pending.page, quote: pending.quote });
    // The form is in the panel, so bring the panel back if it was put away.
    setPanel(true);
    setPending(null);
  };

  // Escape goes back to the project, and focus returns to whatever opened the document.
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.matches('input, textarea, select');
      if (e.key !== 'Escape' || typing || e.defaultPrevented) return;
      // Esc first leaves area drawing, then closes the document.
      if (drawingRef.current) { setDrawing(false); setPending(null); return; }
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);

  if (!doc) return <div className="viewer"><Loading label="Opening the document…" /></div>;
  const { record } = doc;
  const frozenCopy = record.derivedFrom?.method === 'frozen-pdf';
  const canHear = !readOnly && !record.derivedFrom && SPOKEN.test(record.name);
  const canTranscribe = !readOnly && !record.derivedFrom && TRANSCRIBABLE.test(record.name);
  /** A frame captured from a video: its notes are made on the video's own screen, not highlighted here. */
  const frame = doc.kind === 'image' && doc.grabs.length > 0;
  /** A picture file, which takes area highlights as a page does. */
  const picture = doc.kind === 'image' && !frame;
  /** What a text document's parts are called: sections, or pages when its text was read page by page. */
  const unit = doc.kind === 'text' ? (doc.unit ?? 'section') : 'page';

  return (
    <div className={`viewer${props.standalone ? ' standalone' : ''}`}>
      <header className="viewer-head">
        {props.standalone
          // On a Mac the window's own close button is right there; elsewhere the window's frame has one too.
          ? null
          : <button autoFocus className="icon-btn" aria-label="Back to the project" title="Back (Esc)" onClick={props.onClose}><span className="back"><Icon name="arrow" size={16} /></span></button>}
        <div className="viewer-title">
          <div className="viewer-name">
            <h1>{doc.note?.title || record.name}</h1>
            {!props.standalone && (
              <button
                className="icon-btn ghost small-icon" aria-label="Open in a new window" title="Open in a new window"
                onClick={() => void api.openDocumentWindow(project.id, record.id, current > 1 ? current : undefined).catch((err) => ctx.notify(errorText(err)))}
              ><Icon name="external" size={14} /></button>
            )}
          </div>
          <span className="muted small">
            {doc.note?.title ? `${record.name} · ` : ''}{frozenCopy ? 'Frozen copy · ' : ''}SHA-256 <span className="mono" title={record.sha256}>{shortHash(record.sha256)}</span>
            {pdf ? ` · ${count(pdf.numPages, 'page', 'pages')}` : ''}
          </span>
        </div>
        {frozenCopy && <button onClick={() => props.onOpen(record.derivedFrom!.evidenceId)}>Open the original</button>}
        {doc.frozenId && <button onClick={() => props.onOpen(doc.frozenId!)}>Open the frozen copy</button>}
        {pdf && pdf.numPages > 1 && (
          <div className="page-nav" role="group" aria-label="Go to page">
            <button className="icon-btn" aria-label="Previous page" title="Previous page" disabled={current <= 1} onClick={() => jump(current - 1)}>‹</button>
            <input
              aria-label="Page number" inputMode="numeric" value={typed ?? String(current)}
              onFocus={(e) => { setTyped(String(current)); e.currentTarget.select(); }}
              onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
              onBlur={() => setTyped(null)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { if (typed) jump(Number(typed)); e.currentTarget.blur(); }
                else if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur(); }
              }}
            />
            <span className="muted small">of {pdf.numPages}</span>
            <button className="icon-btn" aria-label="Next page" title="Next page" disabled={current >= pdf.numPages} onClick={() => jump(current + 1)}>›</button>
          </div>
        )}
        {(pdf || picture) && !readOnly && (
          <>
            <button
              className={`icon-btn${drawing === 'area' ? ' on' : ''}`} aria-pressed={drawing === 'area'} aria-label="Highlight an area"
              title={drawing === 'area' ? 'Stop highlighting areas (Esc)' : `Highlight an area: drag a box on the ${picture ? 'picture' : 'page'}`}
              onClick={() => { setDrawing((d) => (d === 'area' ? false : 'area')); setPending(null); }}
            ><Icon name="area" /></button>
            <button
              className={`icon-btn${drawing === 'point' ? ' on' : ''}`} aria-pressed={drawing === 'point'} aria-label="Place a numbered point"
              title={drawing === 'point' ? 'Stop placing points (Esc)' : `Place a numbered point: click a spot on the ${picture ? 'picture' : 'page'}`}
              onClick={() => { setDrawing((d) => (d === 'point' ? false : 'point')); setPending(null); }}
            ><Icon name="pin" /></button>
          </>
        )}
        {pdf && (
          <div className="segmented" aria-label="Zoom">
            <button aria-label="Smaller" onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}>−</button>
            <button aria-label="Actual size" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button aria-label="Larger" onClick={() => setZoom((z) => Math.min(2.4, z + 0.2))}>+</button>
          </div>
        )}
        <button disabled={exporting} title="Save a PDF of this document with its highlights, followed by the comments and findings" onClick={() => void exportComments()}>
          {exporting ? 'Exporting…' : 'Export'}
        </button>
        <button id="panel-toggle" className="icon-btn" aria-label={panel ? 'Hide the details panel' : 'Show the details panel'} title={panel ? 'Hide details, findings and highlights' : 'Show details, findings and highlights'}
          aria-expanded={panel} aria-controls="review-panel" onClick={togglePanel}><span className="flip"><Icon name="panel" /></span></button>
      </header>

      {doc.notice && <div className="banner viewer-notice" role="status">{doc.notice}</div>}
      <div className={`viewer-body${panel ? '' : ' no-panel'}`}>
        <div className="viewer-pages" ref={pages} onScroll={() => { if (pending) setPending(null); trackPage(); }}>
          {doc.kind === 'pdf' && pdf && Array.from({ length: pdf.numPages }, (_, i) => (
            <PdfPage
              key={i + 1} pdf={pdf} n={i + 1} scale={base * zoom} ratio={ratio} marks={marksByPage.get(i + 1) ?? []} active={active}
              onPick={setActive} onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
              scanWords={scanWords} drawing={readOnly ? false : drawing} picked={pending?.region && pending.page === i + 1 ? pending.region : undefined} onArea={(page, region, at) => setPending({ page, quote: '', region, ...at })}
              pickedPoint={pending?.point && pending.page === i + 1 ? pending.point : undefined} onPoint={(page, point, at) => setPending({ page, quote: '', point, ...at })}
            />
          ))}
          {doc.kind === 'pdf' && !pdf && <Loading label="Drawing the pages…" />}
          {doc.kind === 'text' && (doc.sections ?? []).map((text, i) => (
            <TextSection
              key={i + 1} n={i + 1} unit={unit} text={text} marks={marksByPage.get(i + 1) ?? []} active={active} markdown={/\.(md|markdown)$/i.test(doc.record.name)}
              onPick={setActive} onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
            />
          ))}
          {doc.kind === 'video' && (
            <div className="video-stage">
              {/* Kept in place while a captured frame is open over it, so it is where it was left. */}
              <video
                ref={video} src={doc.media} controls preload="metadata" crossOrigin="anonymous" hidden={openGrab !== null}
                onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} onSeeked={(e) => setNow(e.currentTarget.currentTime)}
                onError={() => ctx.notify('This video cannot be played here. Its format may be one the app cannot decode; it is still fingerprinted and recorded.')}
              />
              {openGrab !== null && (() => {
                const g = doc.grabs.find((x) => x.id === openGrab);
                return g && (
                  <FrameStage grab={g} picture={pictures[g.id]} readOnly={readOnly}
                    onAdd={(x, y) => {
                      const id = `fn_${Date.now().toString(36)}`;
                      setFocusNote(id);
                      void saveGrab(g.id, { notes: [...g.notes, { id, x, y, text: '' }] });
                    }} />
                );
              })()}
              <div className="video-bar">
                {openGrab !== null
                  ? <button onClick={() => setOpenGrab(null)}>Back to the video</button>
                  : !readOnly && <button id="capture-frame" className="primary" disabled={!doc.media} onClick={() => void capture()}>Capture this frame</button>}
                {openGrab === null && canHear && <button id="transcribe-speech" onClick={() => setHearing(true)}>Transcribe speech…</button>}
                <span className="muted small">
                  {openGrab !== null
                    ? (readOnly ? 'A frame captured from the video.' : 'Click the picture to put a note on that spot.')
                    : `At ${clock(now)}. A captured frame is kept as a picture with its moment and its own fingerprint; comment on it in the panel.`}
                </span>
              </div>
            </div>
          )}
          {doc.kind === 'image' && (
            <div className="video-stage">
              {doc.grabs[0]
                ? <FrameStage grab={doc.grabs[0]} picture={doc.image} readOnly onAdd={() => {}} />
                : (
                  <PictureAreas
                    src={doc.image} alt={record.name} marks={marksByPage.get(1) ?? []} active={active} drawing={readOnly ? false : drawing}
                    picked={pending?.region && pending.page === 1 ? pending.region : undefined}
                    pickedPoint={pending?.point && pending.page === 1 ? pending.point : undefined}
                    onPick={setActive} onArea={(region, at) => setPending({ page: 1, quote: '', region, ...at })}
                    onPoint={(point, at) => setPending({ page: 1, quote: '', point, ...at })}
                  />
                )}
              {doc.grabs[0] && (
                <div className="video-bar">
                  <button onClick={() => props.onOpen(doc.grabs[0].evidenceId, doc.grabs[0].atSeconds)}>Open the video at {clock(doc.grabs[0].atSeconds)}</button>
                  <span className="muted small">Captured from the video. Notes are added from the video's own screen.</span>
                </div>
              )}
            </div>
          )}
          {doc.kind === 'other' && doc.media && (
            <div className="viewer-empty">
              <h2 className="display">Sound recording</h2>
              <audio src={doc.media} controls preload="metadata" onError={() => ctx.notify('This recording cannot be played here. Its format may be one the app cannot decode; it is still fingerprinted and recorded.')} />
              <p className="muted">It has no text to mark until its speech is written out. The transcript is saved as a text document under this recording, with a time on every line.</p>
              {canHear && <button id="transcribe-speech" className="primary" onClick={() => setHearing(true)}>Transcribe speech…</button>}
            </div>
          )}
          {doc.kind === 'other' && !doc.media && (
            <div className="viewer-empty">
              <h2 className="display">This file cannot be shown here</h2>
              <p className="muted">It is fingerprinted and recorded, and the assistant can inspect its metadata, but it has no text or pages to mark.</p>
            </div>
          )}
          {transcribing && (
            <TranscribeDialog ctx={ctx} project={project} record={record} onClose={() => setTranscribing(false)}
              onDone={(id) => { setTranscribing(false); props.onOpen(id); }} />
          )}
          {hearing && (
            <SpeechDialog ctx={ctx} project={project} record={record} onClose={() => setHearing(false)}
              onDone={(id) => { setHearing(false); props.onOpen(id); }} />
          )}
        </div>

        <aside className="viewer-side" id="review-panel" hidden={!panel}>
          <div className="row between">
            <h2>File details</h2>
            <div className="row">
              {canTranscribe && !editing && (
                <button className="small" title="Have an AI model write it out in the layout of the original, as a PDF saved beside it" onClick={() => setTranscribing(true)}>Transcribe…</button>
              )}
              {!readOnly && !editing && <button id="details-edit" className="small" onClick={() => setEditing(true)}>Edit</button>}
            </div>
          </div>
          {editing
            ? <DetailsForm note={doc.note} onCancel={() => setEditing(false)} onSave={async (patch) => {
                if (await ctx.act(() => api.saveDocumentNote(project.id, record.id, patch))) { setEditing(false); void load(); }
              }} />
            : <Details note={doc.note} readOnly={readOnly} />}

          <div className="row between">
            <h2>Findings</h2>
            {!readOnly && !writing && <button id="finding-about" className="small" onClick={() => setWriting({})}><Icon name="plus" size={13} /> Add</button>}
          </div>
          {writing && (
            <FindingBox docs={others} about={record.name} unit={unit} page={writing.page} quote={writing.quote} onCancel={() => setWriting(null)} onSave={async (f) => {
              const saved = await ctx.act(() => api.addFinding(project.id, {
                ...f,
                citations: writing.quote ? [{ evidenceId: record.id, page: writing.page!, quote: writing.quote }] : [],
                ...(writing.quote ? {} : { aboutEvidenceId: record.id }),
              }));
              if (saved) { setWriting(null); window.getSelection()?.removeAllRanges(); void load(); }
            }} />
          )}
          {!writing && doc.about.length === 0 && doc.citations.length === 0 && (
            <p className="muted small">{readOnly ? 'No finding is about this document yet.' : doc.kind === 'pdf' || doc.kind === 'text' ? 'Select words in the document to write a finding that quotes them, or add one about the document as a whole.' : 'Add a finding about this file as a whole.'}</p>
          )}
          {doc.about.map((f) => (
            <div key={f.findingId} className="hl-note cited">
              <span className="hl-note-where">{f.status === 'confirmed' && <SealCheck size={13} />} the whole document · {f.status}</span>
              <span>{f.title}</span>
            </div>
          ))}
          {doc.citations.map((c, i) => (
            <button key={i} className={`hl-note cited${active === `cite-${i}` ? ' active' : ''}`} onClick={() => { setActive(`cite-${i}`); goTo(c.page); }}>
              <span className="hl-note-where">{c.status === 'confirmed' && <SealCheck size={13} />} {unit} {c.page} · {c.status}</span>
              <span className="hl-note-quote">“{c.quote}”</span>
              <span className="muted small">{c.title}</span>
            </button>
          ))}

          {(doc.kind === 'video' || doc.grabs.length > 0) && (
            <>
              <h2>Captured frames</h2>
              {doc.grabs.length === 0 && <p className="muted small">{readOnly ? 'No frame has been captured from this video.' : 'Pause where something matters and press Capture this frame. Each one is listed here with its moment.'}</p>}
              {doc.grabs.map((g) => (
                <GrabCard key={g.id} grab={g} picture={pictures[g.id] ?? (doc.kind === 'image' ? doc.image : undefined)} open={openGrab === g.id} readOnly={readOnly || doc.kind !== 'video'}
                  by={name(g.by)} docs={others} focusNote={focusNote} onOpenDoc={props.onOpen}
                  onOpen={() => { video.current?.pause(); setOpenGrab(openGrab === g.id ? null : g.id); }}
                  onSeek={() => (doc.kind === 'video' ? seek(g.atSeconds) : props.onOpen(g.evidenceId, g.atSeconds))}
                  onSave={(patch) => void saveGrab(g.id, patch)}
                  onRemove={async () => { if (await ctx.act(() => api.removeFrameGrab(project.id, g.id))) { setOpenGrab(null); void load(); } }}
                />
              ))}
            </>
          )}

          {doc.kind !== 'video' && !frame && <h2>Highlights and comments</h2>}
          {doc.kind !== 'video' && !frame && here.length === 0 && fromCopies.length === 0 && (
            <p className="muted small">
              {readOnly ? 'Nothing has been marked on this document.'
                : doc.kind === 'pdf' ? 'Select words on the page, or drag a box with the area button at the top, to highlight. Then add a comment here.'
                  : doc.kind === 'text' ? 'Select words in the document to highlight them. Then add a comment here.'
                  : picture ? 'Press the area button at the top and drag a box over the picture to highlight part of it. Then add a comment here.'
                    : 'Nothing has been marked yet.'}
            </p>
          )}
          {here.map((a) => (
            <Note key={a.id} a={a} active={active === a.id} readOnly={readOnly} by={name(a.by)} docs={others} onOpen={props.onOpen}
              onPick={() => { setActive(a.id); goTo(a.page); }}
              onSave={(patch) => void save({ id: a.id, evidenceId: a.evidenceId, page: a.page, quote: a.quote, color: a.color, comment: a.comment, ...patch })}
              onRemove={async () => { if (await ctx.act(() => api.removeAnnotation(project.id, a.id))) void load(); }}
              where={picture ? 'the picture' : `${unit} ${a.page}`} areaOf={picture ? 'picture' : 'page'}
              also={a.origin ? `Also recorded against ${a.origin.name}${a.origin.page ? `, ${a.origin.unit} ${a.origin.page}` : ''}` : undefined}
            />
          ))}
          {fromCopies.length > 0 && <h2>Marked on a frozen copy of this document</h2>}
          {fromCopies.map((a) => (
            <Note key={a.id} a={a} active={false} readOnly by={name(a.by)} docs={others} onOpen={props.onOpen}
              onPick={() => props.onOpen(a.evidenceId, a.page)} onSave={() => {}} onRemove={() => {}}
              where={a.origin?.page ? `${a.origin.unit} ${a.origin.page} here · page ${a.page} of the copy` : `page ${a.page} of the copy`}
              also="Select to open it on the frozen copy"
            />
          ))}
        </aside>
      </div>

      {pending && (
        <div className="select-bar" style={{ left: pending.x, top: pending.y }} role="toolbar" aria-label="Highlight the selected words, or write a finding that quotes them">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch mark-${c}`} aria-label={`Highlight in ${c}`} title={`Highlight in ${c}`} onMouseDown={(e) => e.preventDefault()} onClick={() => void highlight(c)} />
          ))}
          {!pending.region && !pending.point && <button id="select-finding" className="small" onMouseDown={(e) => e.preventDefault()} onClick={startFinding}>Add a finding</button>}
        </div>
      )}
    </div>
  );
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const sayDate = (d: string) => {
  const [y, m, day] = d.split('-');
  return [day && String(Number(day)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
};

/** The file's labels, as they stand. */
function Details({ note, readOnly }: { note: FileNote | null; readOnly: boolean }) {
  if (!note || !(note.title || note.category || note.tags.length > 0 || note.authoredAt)) {
    return <p className="muted small">{readOnly ? 'This file has no labels yet.' : 'No title, category, tags or date yet. Add them here, or ask the assistant to label the files.'}</p>;
  }
  return (
    <dl className="doc-details">
      {note.title && <><dt>Title</dt><dd>{note.title}</dd></>}
      {note.category && <><dt>Category</dt><dd>{note.category}</dd></>}
      {note.tags.length > 0 && <><dt>Tags</dt><dd className="row wrap">{note.tags.map((t) => <span key={t} className="chip">{t}</span>)}</dd></>}
      {note.authoredAt && <><dt>Written</dt><dd>{sayDate(note.authoredAt)}{note.authoredBasis && <div className="muted small">{note.authoredBasis}</div>}</dd></>}
    </dl>
  );
}

function DetailsForm({ note, onSave, onCancel }: { note: FileNote | null; onSave(patch: FileNotePatch): Promise<void>; onCancel(): void }) {
  const [title, setTitle] = useState(note?.title ?? '');
  const [category, setCategory] = useState(note?.category ?? '');
  const [tags, setTags] = useState((note?.tags ?? []).join(', '));
  const [authoredAt, setAuthoredAt] = useState(note?.authoredAt ?? '');
  const [basis, setBasis] = useState(note?.authoredBasis ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const date = authoredAt.trim();
    await onSave({
      title, category, tags: tags.split(',').map((t) => t.trim()).filter(Boolean), authoredAt: date,
      // A date somebody typed says so, unless they said where it comes from.
      authoredBasis: date ? (basis.trim() || 'entered by a reviewer') : '',
    });
    setBusy(false);
  };
  return (
    <form className="side-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label="Title" hint="What the document is, in the words of its own heading."><input id="details-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label="Category" hint="One broad kind: contract, email, transcript."><input id="details-category" value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)} /></Field>
      <Field label="Tags" hint="Separated by commas."><input id="details-tags" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
      <Field label="Date written" hint="YYYY, YYYY-MM or YYYY-MM-DD: the date on the document, not the file's."><input id="details-date" value={authoredAt} placeholder="YYYY-MM-DD" onChange={(e) => setAuthoredAt(e.target.value)} /></Field>
      <Field label="Where that date comes from"><input id="details-basis" value={basis} maxLength={200} placeholder="date at the top of the letter" onChange={(e) => setBasis(e.target.value)} /></Field>
      <div className="row end">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button id="details-save" type="submit" className="primary" disabled={busy}>Save</button>
      </div>
    </form>
  );
}

/** Writing a finding from the document: one that quotes the selected words, or one about the document as a whole. */
function FindingBox(props: {
  about: string; unit: string; page?: number; quote?: string; docs: MentionDoc[]; onCancel(): void;
  onSave(f: { title: string; summary: string; severity: Finding['severity'] }): Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<Finding['severity']>('info');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await props.onSave({ title, summary, severity });
    setBusy(false);
  };
  return (
    <form className="side-form" aria-label={props.quote ? 'A finding that quotes the selected words' : 'A finding about this document'} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {props.quote
        ? (
          <div className="hl-note cited">
            <span className="hl-note-where">{props.unit} {props.page}</span>
            <span className="hl-note-quote">“{clip(props.quote, 400)}”</span>
            <span className="muted small">The app checks these words against the stored {props.unit} when you save.</span>
          </div>
        )
        : <p className="muted small">About {props.about} as a whole. It quotes nothing, so it is saved as a note with your name; select words in the document first to quote them.</p>}
      <Field label="Title"><input id="doc-finding-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label="What you found" hint="Type @ to mention another document."><MentionArea id="doc-finding-summary" rows={3} value={summary} docs={props.docs} onChange={setSummary} /></Field>
      <Field label="Severity">
        <select className="fit" id="doc-finding-severity" value={severity} onChange={(e) => setSeverity(e.target.value as Finding['severity'])}>
          <option value="info">Info</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
        </select>
      </Field>
      <div className="row end">
        <button type="button" onClick={props.onCancel}>Cancel</button>
        <button id="doc-finding-save" type="submit" className="primary" disabled={busy || !title.trim() || !summary.trim()}>Save</button>
      </div>
    </form>
  );
}

/** A captured frame, large, with the notes placed on it. Clicking the picture places a new one. */
function FrameStage({ grab, picture, readOnly, onAdd }: { grab: FrameGrab; picture?: string; readOnly: boolean; onAdd(x: number, y: number): void }) {
  if (!picture) return <Loading compact label="Fetching the picture…" />;
  return (
    <div className="frame-wrap">
      <img
        className={`frame-picture${readOnly ? '' : ' can-note'}`} src={picture} alt={`Frame at ${clock(grab.atSeconds)}`}
        onClick={(e) => {
          if (readOnly) return;
          const r = e.currentTarget.getBoundingClientRect();
          onAdd((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        }}
      />
      {grab.notes.map((n, i) => (
        <span key={n.id} className="frame-pin" style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }} title={n.text || 'A note with nothing written yet'}>{i + 1}</span>
      ))}
    </div>
  );
}

/** One captured frame in the panel: its picture and moment, a comment, and the notes placed on the picture. */
function GrabCard(props: {
  grab: FrameGrab; picture?: string; open: boolean; readOnly: boolean; by: string; docs: MentionDoc[]; focusNote: string | null;
  onOpen(): void; onSeek(): void; onSave(patch: { comment?: string; notes?: FrameNote[] }): void; onRemove(): void; onOpenDoc(evidenceId: string): void;
}) {
  const g = props.grab;
  const [comment, setComment] = useState(g.comment);
  useEffect(() => setComment(g.comment), [g.comment]);
  const setNote = (id: string, text: string) => props.onSave({ notes: g.notes.map((n) => (n.id === id ? { ...n, text } : n)) });
  return (
    <div className={`hl-note grab${props.open ? ' active' : ''}`}>
      <div className="grab-head">
        <button className="grab-thumb" onClick={props.onOpen} aria-pressed={props.open} aria-label={`${props.open ? 'Close' : 'Open'} the frame at ${clock(g.atSeconds)}`}>
          {props.picture ? <img src={props.picture} alt="" /> : <span className="muted small">…</span>}
        </button>
        <div className="grab-meta">
          <button className="doc-link" title="Go to this moment in the video" onClick={props.onSeek}>{clock(g.atSeconds)}</button>
          <span className="muted small">By {props.by} · {fmtDate(g.updatedAt ?? g.at)}</span>
        </div>
      </div>
      {props.readOnly
        ? g.comment && <p className="hl-note-comment"><Mentions text={g.comment} onOpen={props.onOpenDoc} /></p>
        : (
          <MentionArea
            id={`grab-comment-${g.id}`} rows={2} value={comment} docs={props.docs} placeholder="What does this frame show? Type @ to mention a document."
            ariaLabel={`Comment on the frame at ${clock(g.atSeconds)}`} onChange={setComment} onBlur={() => comment.trim() !== g.comment && props.onSave({ comment })}
          />
        )}
      {g.notes.length > 0 && (
        <ol className="grab-notes">
          {g.notes.map((n) => (
            <li key={n.id}>
              {props.readOnly
                ? <span>{n.text || <span className="muted">Nothing written</span>}</span>
                : (
                  <>
                    <input defaultValue={n.text} autoFocus={props.focusNote === n.id} placeholder="What is at this spot?" aria-label={`Note ${g.notes.indexOf(n) + 1} on the frame`}
                      onBlur={(e) => e.target.value.trim() !== n.text && setNote(n.id, e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                    <button className="chip-x" aria-label={`Remove note ${g.notes.indexOf(n) + 1}`} onClick={() => props.onSave({ notes: g.notes.filter((x) => x.id !== n.id) })}>×</button>
                  </>
                )}
            </li>
          ))}
        </ol>
      )}
      {!props.readOnly && (
        <div className="hl-note-tools">
          <span className="muted small">{props.open ? 'Click the picture to add a note.' : 'Open it to put notes on the picture.'}</span>
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>Remove frame</button>
        </div>
      )}
    </div>
  );
}

function Note(props: {
  a: Annotation; active: boolean; readOnly: boolean; by: string; where: string; also?: string; docs: MentionDoc[]; onOpen(evidenceId: string): void;
  /** What an area highlight is an area of: "page", or "picture" on a picture file. */
  areaOf?: string;
  onPick(): void; onSave(patch: { comment?: string; color?: HighlightColor }): void; onRemove(): void;
}) {
  const { a } = props;
  const [comment, setComment] = useState(a.comment);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setComment(a.comment), [a.comment]);
  // A highlight just made is waiting for its comment.
  useEffect(() => { if (props.active && !props.readOnly && a.comment === '') box.current?.focus(); }, [props.active, props.readOnly, a.comment]);
  return (
    <div className={`hl-note${props.active ? ' active' : ''}`}>
      <button className="hl-note-head" onClick={props.onPick}>
        <span className={`swatch hl-note-dot mark-${a.color}`} aria-hidden="true">{a.point?.n}</span>
        <span className="hl-note-where">{props.where}</span>
      </button>
      {a.point
        ? <span className="hl-note-quote muted">Point {a.point.n} on the {props.areaOf ?? 'page'}</span>
        : a.region
        ? <span className="hl-note-quote muted">An area of the {props.areaOf ?? 'page'}</span>
        : <span className="hl-note-quote">“{clip(a.quote, 220)}”</span>}
      {props.readOnly
        ? a.comment && <p className="hl-note-comment"><Mentions text={a.comment} onOpen={props.onOpen} /></p>
        : (
          <>
            <MentionArea
              boxRef={box} id={`comment-${a.id}`} rows={Math.min(6, Math.max(2, comment.split('\n').length))} value={comment} docs={props.docs}
              placeholder="Add a comment. Type @ to mention another document." ariaLabel={`Comment on the highlight on ${props.where}`}
              onChange={setComment} onBlur={() => comment.trim() !== a.comment && props.onSave({ comment })}
            />
            {/* While it can be edited the comment shows as typed; what it mentions is offered as links beneath. */}
            {/@\[/.test(a.comment) && <div className="hl-note-mentions"><Mentions text={a.comment} onOpen={props.onOpen} /></div>}
          </>
        )}
      <span className="muted small">By {props.by} · {fmtDate(a.updatedAt ?? a.at)}</span>
      {props.also && <span className="muted small">{props.also}</span>}
      {!props.readOnly && (
        <div className="hl-note-tools">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch mark-${c}${c === a.color ? ' on' : ''}`} aria-label={`Change the highlight to ${c}`} aria-pressed={c === a.color} onClick={() => c !== a.color && props.onSave({ color: c })} />
          ))}
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>Remove highlight</button>
        </div>
      )}
    </div>
  );
}
