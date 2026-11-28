import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Annotation, HIGHLIGHT_COLORS, type HighlightColor, type Project, type ViewedDocument } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { errorText, fmtDate, Icon, SealCheck, shortHash } from './ui';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * A document, page by page, with the passages people and the assistant have marked. Highlights are
 * found again on the page from their words each time, so they sit in the right place at any zoom.
 */

type Pdf = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;

/** Something to draw on a page: a highlight, or a passage a finding quotes. */
interface Mark { id: string; page: number; quote: string; kind: HighlightColor | 'cited' }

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

function PdfPage(props: {
  pdf: Pdf; n: number; scale: number; ratio: number; marks: Mark[]; active: string | null;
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
    let cancelled = false;
    let task: { cancel(): void } | null = null;
    void (async () => {
      const page = await pdf.getPage(n);
      if (cancelled) return;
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
      if (cancelled) return;
      const text = layer.current!;
      text.replaceChildren();
      await new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: text, viewport }).render();
      if (!cancelled) setReady((r) => r + 1);
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, n, scale, near]);

  // Find each marked passage in the text now on the page.
  useEffect(() => {
    if (!ready || !layer.current) return;
    setRects(props.marks.flatMap((mark) => locate(layer.current!, mark.quote).map((rect) => ({ mark, rect }))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.marks]);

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
          <span key={`${mark.id}-${i}`} className={`mark mark-${mark.kind}${props.active === mark.id ? ' active' : ''}`} style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />
        ))}
      </div>
      <div ref={layer} className="textLayer" />
      <div className="page-number">page {n}</div>
    </div>
  );
}

export function DocumentViewer(props: {
  ctx: Ctx; project: Project; evidenceId: string; page?: number; readOnly: boolean; onClose(): void; onOpen(evidenceId: string, page?: number): void;
}) {
  const { ctx, project, evidenceId, readOnly } = props;
  const [doc, setDoc] = useState<ViewedDocument | null>(null);
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [zoom, setZoom] = useState(1);
  const [base, setBase] = useState(1);
  const [active, setActive] = useState<string | null>(null);
  const [pending, setPending] = useState<{ page: number; quote: string; x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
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

  const data = doc?.pdf;
  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const task = pdfjs.getDocument({ data: bytes });
    void task.promise.then(async (loaded) => {
      if (cancelled) return;
      const first = (await loaded.getPage(1)).getViewport({ scale: 1 });
      // Fit the page to the room there is for it.
      const room = (pages.current?.clientWidth ?? 868) - 48;
      setBase(Math.max(0.5, Math.min(1.6, room / first.width)));
      setRatio(first.height / first.width);
      setPdf(loaded);
    }).catch((err) => ctx.notify(`This PDF could not be shown: ${errorText(err)}`));
    return () => {
      cancelled = true;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const goTo = useCallback((page: number) => {
    pages.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);
  useEffect(() => { if (pdf && props.page) goTo(props.page); }, [pdf, props.page, goTo]);

  const here = useMemo(() => (doc ? doc.annotations.filter((a) => a.evidenceId === doc.record.id) : []), [doc]);
  /** Made on a copy of this document: shown here because a mark on the copy is a mark on this. */
  const fromCopies = useMemo(() => (doc ? doc.annotations.filter((a) => a.evidenceId !== doc.record.id) : []), [doc]);
  const marks = useMemo<Mark[]>(() => (doc ? [
    ...doc.citations.map((c, i) => ({ id: `cite-${i}`, page: c.page, quote: c.quote, kind: 'cited' as const })),
    ...here.map((a) => ({ id: a.id, page: a.page, quote: a.quote, kind: a.color })),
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
    const { page, quote } = pending;
    setPending(null);
    window.getSelection()?.removeAllRanges();
    await save({ evidenceId: doc.record.id, page, quote, color, comment: '' });
  };
  const freeze = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      props.onOpen(await api.freezeDocument(project.id, doc.record.id));
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };

  // Escape goes back to the project, and focus returns to whatever opened the document.
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.matches('input, textarea, select');
      if (e.key === 'Escape' && !typing && !e.defaultPrevented) closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);

  if (!doc) return <div className="viewer"><div className="viewer-empty muted">Opening the document…</div></div>;
  const { record } = doc;
  const frozenCopy = record.derivedFrom?.method === 'frozen-pdf';

  return (
    <div className="viewer">
      <header className="viewer-head">
        <button autoFocus className="icon-btn" aria-label="Back to the project" title="Back (Esc)" onClick={props.onClose}><span className="back"><Icon name="arrow" size={16} /></span></button>
        <div className="viewer-title">
          <h1>{record.name}</h1>
          <span className="muted small">
            {frozenCopy ? 'Frozen copy · ' : ''}SHA-256 <span className="mono" title={record.sha256}>{shortHash(record.sha256)}</span>
            {pdf ? ` · ${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}` : ''}
          </span>
        </div>
        {frozenCopy && <button onClick={() => props.onOpen(record.derivedFrom!.evidenceId)}>Open the original</button>}
        {doc.frozenId && <button onClick={() => props.onOpen(doc.frozenId!)}>Open the frozen copy</button>}
        {pdf && (
          <div className="segmented" aria-label="Zoom">
            <button aria-label="Smaller" onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}>−</button>
            <button aria-label="Actual size" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button aria-label="Larger" onClick={() => setZoom((z) => Math.min(2.4, z + 0.2))}>+</button>
          </div>
        )}
      </header>

      <div className="viewer-body">
        <div className="viewer-pages" ref={pages} onScroll={() => pending && setPending(null)}>
          {doc.kind === 'pdf' && pdf && Array.from({ length: pdf.numPages }, (_, i) => (
            <PdfPage
              key={i + 1} pdf={pdf} n={i + 1} scale={base * zoom} ratio={ratio} marks={marksByPage.get(i + 1) ?? []} active={active}
              onPick={setActive} onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
            />
          ))}
          {doc.kind === 'pdf' && !pdf && <div className="viewer-empty muted">Drawing the pages…</div>}
          {doc.kind === 'text' && (
            <div className="viewer-empty">
              <h2 className="display">This document has no fixed pages</h2>
              <p className="muted">
                A text document flows differently wherever it is opened, so there is no page to point a highlight at.
                Freezing makes a PDF of its text that never changes. What you mark on the frozen copy is recorded
                against this document too.
              </p>
              {doc.frozenId
                ? <button className="primary" onClick={() => props.onOpen(doc.frozenId!)}>Open the frozen copy</button>
                : !readOnly && <button className="primary" disabled={busy} onClick={() => void freeze()}>{busy ? 'Freezing…' : 'Freeze it to highlight and comment'}</button>}
            </div>
          )}
          {doc.kind === 'other' && (
            <div className="viewer-empty">
              <h2 className="display">This file cannot be shown here</h2>
              <p className="muted">It is fingerprinted and recorded, and the assistant can inspect its metadata, but it has no text or pages to mark.</p>
            </div>
          )}
        </div>

        <aside className="viewer-side">
          <h2>Highlights and comments</h2>
          {here.length === 0 && fromCopies.length === 0 && (
            <p className="muted small">
              {doc.kind === 'pdf' ? (readOnly ? 'Nothing has been marked on this document.' : 'Select words on the page to highlight them, then add a comment here.') : 'Nothing has been marked yet.'}
            </p>
          )}
          {here.map((a) => (
            <Note key={a.id} a={a} active={active === a.id} readOnly={readOnly} by={name(a.by)}
              onPick={() => { setActive(a.id); goTo(a.page); }}
              onSave={(patch) => void save({ id: a.id, evidenceId: a.evidenceId, page: a.page, quote: a.quote, color: a.color, comment: a.comment, ...patch })}
              onRemove={async () => { if (await ctx.act(() => api.removeAnnotation(project.id, a.id))) void load(); }}
              where={`page ${a.page}`}
              also={a.origin ? `Also recorded against ${a.origin.name}${a.origin.page ? `, ${a.origin.unit} ${a.origin.page}` : ''}` : undefined}
            />
          ))}
          {fromCopies.length > 0 && <h2>Marked on a frozen copy of this document</h2>}
          {fromCopies.map((a) => (
            <Note key={a.id} a={a} active={false} readOnly by={name(a.by)}
              onPick={() => props.onOpen(a.evidenceId, a.page)} onSave={() => {}} onRemove={() => {}}
              where={a.origin?.page ? `${a.origin.unit} ${a.origin.page} here · page ${a.page} of the copy` : `page ${a.page} of the copy`}
              also="Select to open it on the frozen copy"
            />
          ))}
          {doc.citations.length > 0 && <h2>Quoted in findings</h2>}
          {doc.citations.map((c, i) => (
            <button key={i} className={`hl-note cited${active === `cite-${i}` ? ' active' : ''}`} onClick={() => { setActive(`cite-${i}`); goTo(c.page); }}>
              <span className="hl-note-where">{c.status === 'confirmed' && <SealCheck size={13} />} page {c.page} · {c.status}</span>
              <span className="hl-note-quote">“{c.quote}”</span>
              <span className="muted small">{c.title}</span>
            </button>
          ))}
        </aside>
      </div>

      {pending && (
        <div className="select-bar" style={{ left: pending.x, top: pending.y }} role="toolbar" aria-label="Highlight the selected words">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch mark-${c}`} aria-label={`Highlight in ${c}`} title={`Highlight in ${c}`} onMouseDown={(e) => e.preventDefault()} onClick={() => void highlight(c)} />
          ))}
        </div>
      )}
    </div>
  );
}

function Note(props: {
  a: Annotation; active: boolean; readOnly: boolean; by: string; where: string; also?: string;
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
        <span className={`swatch mark-${a.color}`} aria-hidden="true" />
        <span className="hl-note-where">{props.where}</span>
      </button>
      <span className="hl-note-quote">“{a.quote.length > 220 ? `${a.quote.slice(0, 220)}…` : a.quote}”</span>
      {props.readOnly
        ? a.comment && <p className="hl-note-comment">{a.comment}</p>
        : (
          <textarea
            ref={box} rows={Math.min(6, Math.max(2, comment.split('\n').length))} value={comment} placeholder="Add a comment" aria-label={`Comment on the highlight on ${props.where}`}
            onChange={(e) => setComment(e.target.value)} onBlur={() => comment.trim() !== a.comment && props.onSave({ comment })}
          />
        )}
      <span className="muted small">By {props.by} · {fmtDate(a.updatedAt ?? a.at)}</span>
      {props.also && <span className="muted small">{props.also}</span>}
      {!props.readOnly && (
        <div className="hl-note-tools">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch mark-${c}${c === a.color ? ' on' : ''}`} aria-label={`Change to ${c}`} aria-pressed={c === a.color} onClick={() => c !== a.color && props.onSave({ color: c })} />
          ))}
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>Remove</button>
        </div>
      )}
    </div>
  );
}
