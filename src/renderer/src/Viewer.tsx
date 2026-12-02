import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type FileNote,
  HIGHLIGHT_COLORS,
  type HighlightColor,
  type Annotation,
  type PageRegion,
  type Resolution,
  type ThreadTarget,
  type Project,
} from '../../shared/types';
import { api } from './api';
import { useViewedDocument } from './useViewedDocument';
import { useFrames } from './useFrames';
import { usePageTracking } from './usePageTracking';
import { marksOf } from './viewerMarks';
import { Thread } from './Thread';
import type { Ctx } from './App';
import { clock } from '../../shared/time';
import { SpeechDialog, SPOKEN } from './Speech';
import { TRANSCRIBABLE, TranscribeDialog } from './Transcribe';
import { count, errorText, Icon, Loading, SealCheck, shortHash } from './ui';
import { pdfAsset, type Pdf, type Tool, placesOf, PdfPage, TextSection, PictureAreas } from './ViewerPages';
import {
  Details,
  DetailsForm,
  FactBox,
  FindingBox,
  FrameStage,
  GrabCard,
  LinkCard,
  LinkForm,
  Note,
} from './ViewerPanel';
import { factWhen } from '../../shared/chronology';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export function DocumentViewer(props: {
  ctx: Ctx;
  project: Project;
  evidenceId: string;
  page?: number;
  readOnly: boolean;
  onClose(): void;
  onOpen(evidenceId: string, page?: number): void;
  /** Shown in a window of its own: Back closes the window, and there is no button to open yet another. */
  standalone?: boolean;
}) {
  const { ctx, project, evidenceId, readOnly } = props;
  const [hearing, setHearing] = useState(false);
  /** Making a formatted transcript of this document with an AI model. */
  const [transcribing, setTranscribing] = useState(false);
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [zoom, setZoom] = useState(1);
  const [base, setBase] = useState(1);
  const [active, setActive] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    page: number;
    quote: string;
    region?: PageRegion;
    point?: { x: number; y: number };
    x: number;
    y: number;
  } | null>(null);
  /** Drawing areas to highlight, for scans and other pages without words to select. */
  const [drawing, setDrawing] = useState<Tool>(false);
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  /** The finding being written: about the selected words, or (no quote) about the document as a whole. */
  const [writing, setWriting] = useState<{ page?: number; quote?: string } | null>(null);
  /** A fact for the chronology being written from the selected words. */
  const [dating, setDating] = useState<{ page: number; quote: string } | null>(null);
  const [editing, setEditing] = useState(false);
  /** Linking this file to another one, and the linked file being fetched to open it. */
  const [linking, setLinking] = useState(false);
  const [openingLinked, setOpeningLinked] = useState(false);
  /** The link just made, or the one just followed to this file: its card is marked as it appears. */
  const [freshLink, setFreshLink] = useState<string | null>(null);
  // Video: the player, the captured frame open over it (if any), and the frames' pictures as they are fetched.
  const video = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  /** The panel beside the page can be put away to give the page the width. Remembered on this computer. */
  const [panel, setPanel] = useState(() => {
    // In a narrow window the details open over the page, so the page is shown first.
    if (matchMedia('(max-width: 760px)').matches) return false;
    try {
      return localStorage.getItem('citeseal:review-panel') !== 'hidden';
    } catch {
      return true;
    }
  });
  const togglePanel = () =>
    setPanel((shown) => {
      try {
        localStorage.setItem('citeseal:review-panel', shown ? 'hidden' : 'shown');
      } catch {
        /* not remembered */
      }
      return !shown;
    });
  const pages = useRef<HTMLDivElement>(null);
  // The document itself, and the project's others to mention, are kept by useViewedDocument; opening another one starts the page view afresh.
  const { doc, load, others } = useViewedDocument(project.id, evidenceId, readOnly, ctx.notify, props.onClose);
  useEffect(() => {
    setPdf(null);
    setLinking(false);
  }, [project.id, evidenceId]);

  const data = doc?.pdf;
  useEffect(() => {
    if (!data) return;
    let canceled = false;
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const task = pdfjs.getDocument({
      data: bytes,
      wasmUrl: pdfAsset('wasm'),
      cMapUrl: pdfAsset('cmaps'),
      cMapPacked: true,
      standardFontDataUrl: pdfAsset('standard_fonts'),
      iccUrl: pdfAsset('iccs'),
    });
    void task.promise
      .then(async (loaded) => {
        if (canceled) return;
        const first = (await loaded.getPage(1)).getViewport({ scale: 1 });
        // Fit the page to the room there is for it.
        const room = (pages.current?.clientWidth ?? 868) - 48;
        setBase(Math.max(0.5, Math.min(1.6, room / first.width)));
        setRatio(first.height / first.width);
        setPdf(loaded);
      })
      .catch((err) => ctx.notify(`This PDF could not be shown: ${errorText(err)}`));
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
        const r = a.region ?? {
          x0: Math.max(0, a.point!.x - 0.12),
          y0: Math.max(0, a.point!.y - 0.06),
          x1: Math.min(1, a.point!.x + 0.12),
          y1: Math.min(1, a.point!.y + 0.06),
        };
        const [x, y] = [Math.floor(r.x0 * c.width), Math.floor(r.y0 * c.height)];
        const [w, h] = [
          Math.max(1, Math.ceil((r.x1 - r.x0) * c.width)),
          Math.max(1, Math.ceil((r.y1 - r.y0) * c.height)),
        ];
        const crop = document.createElement('canvas');
        crop.width = w;
        crop.height = h;
        crop.getContext('2d')!.drawImage(c, x, y, w, h, 0, 0, w, h);
        out[a.id] = crop.toDataURL('image/png');
      } catch {
        /* that picture is left out; the export still lists the area */
      }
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
      const file = await api.exportDocumentReview(project.id, doc.record.id, {
        pictures: await areaPictures(),
        places,
      });
      if (file) ctx.notify(`Comments saved to ${file}.`, 'info');
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setExporting(false);
  };

  const scanWords = useCallback(
    (page: number) => api.scanWords(project.id, evidenceId, page),
    [project.id, evidenceId],
  );

  const { current, typed, setTyped, trackPage, jump, goTo } = usePageTracking(
    pages,
    pdf?.numPages ?? null,
    props.page,
    `${ratio} ${base}`,
  );

  const { here, fromCopies, marksByPage } = useMemo(() => marksOf(doc), [doc]);

  const name = (by: string) => {
    const member = ctx.state.workspace.members.find((m) => m.id === by.replace(/^agent:/, ''))?.name ?? 'someone';
    return by.startsWith('agent:') ? `the AI assistant (for ${member})` : member;
  };

  /** The thread under a highlight or captured frame, with what it takes to add to it. */
  const people = ctx.state.workspace.members
    .filter((m) => m.role === 'owner' || project.memberIds.includes(m.id))
    .map((m) => ({ id: m.id, name: m.name }));
  const threadOf = (
    target: ThreadTarget,
    resolved: Resolution | undefined,
    about: string,
    opening: { text: string; canEdit: boolean; onSave(text: string): Promise<boolean> },
  ) => {
    if (!doc) return null;
    const replies = doc.replies.filter((r) => r.target.kind === target.kind && r.target.id === target.id);
    // A thread that has nothing in it yet is offered only to those who can start it.
    if (readOnly && !opening.text && replies.length === 0 && !resolved) return null;
    const then = async (fn: () => Promise<unknown>) => {
      const ok = await ctx.act(fn);
      if (ok) await load();
      return ok;
    };
    return (
      <Thread
        key={`${target.kind}:${target.id}`}
        replies={replies}
        resolved={resolved}
        canWrite={!readOnly}
        me={ctx.state.workspace.currentMemberId}
        about={about}
        opening={opening}
        name={name}
        docs={others}
        people={people}
        onOpenDoc={props.onOpen}
        onReply={(body) => then(() => api.replyToThread(project.id, target, body))}
        onEdit={(id, body) => then(() => api.editThreadReply(project.id, id, body))}
        onDelete={(id) => then(() => api.deleteThreadReply(project.id, id))}
        onResolve={(yes) => then(() => api.resolveThread(project.id, target, yes))}
      />
    );
  };

  /**
   * A mark chosen on the page: its comment is brought into view in the panel (shown again if it was put away)
   * and washed briefly in the accent, so the eye lands on it.
   */
  const pickOnPage = (id: string) => {
    setActive(id);
    setPanel(true);
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>(`#review-panel [data-mark="${CSS.escape(id)}"]`);
      if (!card) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      card.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
      // Started again on every pick, including a second pick of the same mark.
      card.classList.remove('arrived');
      void card.offsetWidth;
      card.classList.add('arrived');
    });
  };
  const save = async (input: Parameters<typeof api.saveAnnotation>[1]) => {
    try {
      const saved = await api.saveAnnotation(project.id, input);
      setActive(saved.id);
      await load();
      return true;
    } catch (err) {
      ctx.notify(errorText(err));
      return false;
    }
  };
  /** The comment that opens a highlight's thread, saved as the highlight's own. */
  const openingOf = (a: Annotation) => ({
    text: a.comment,
    canEdit: !readOnly,
    onSave: (comment: string) =>
      save({
        id: a.id,
        evidenceId: a.evidenceId,
        page: a.page,
        quote: a.quote,
        color: a.color,
        comment,
      }),
  });
  const highlight = async (color: HighlightColor) => {
    if (!pending || !doc) return;
    const { page, quote, region, point } = pending;
    setPending(null);
    // Its card, with the button to comment on it, is in the panel.
    setPanel(true);
    window.getSelection()?.removeAllRanges();
    await save({
      evidenceId: doc.record.id,
      page,
      quote,
      ...(region ? { region } : {}),
      ...(point ? { point } : {}),
      color,
      comment: '',
    });
  };
  const { openGrab, setOpenGrab, pictures, capture, saveGrab, seek } = useFrames({
    projectId: project.id,
    doc,
    video,
    startAt: props.page,
    load,
    act: ctx.act,
    notify: ctx.notify,
    onCaptured: () => setPanel(true),
  });

  /** Open the file at the other end of a link. It is acquired first if nobody has opened it yet. */
  const openLinked = async (f: FileNote, linkId: string) => {
    setOpeningLinked(true);
    try {
      setFreshLink(linkId);
      props.onOpen(await api.openSourceFile(project.id, f.sourceId, f.fileRef));
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setOpeningLinked(false);
  };

  const startFinding = () => {
    if (!pending) return;
    setWriting({ page: pending.page, quote: pending.quote });
    // The form is in the panel, so bring the panel back if it was put away.
    setPanel(true);
    setPending(null);
  };

  const startFact = () => {
    if (!pending?.quote) return;
    setDating({ page: pending.page, quote: pending.quote });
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
      if (drawingRef.current) {
        setDrawing(false);
        setPending(null);
        return;
      }
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, []);

  if (!doc)
    return (
      <div className="viewer">
        <Loading label="Opening the document…" />
      </div>
    );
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
        {props.standalone ? null : ( // On a Mac the window's own close button is right there; elsewhere the window's frame has one too.
          <button
            autoFocus
            className="icon-btn"
            aria-label="Back to the project"
            title="Back (Esc)"
            onClick={props.onClose}
          >
            <span className="back">
              <Icon name="arrow" size={16} />
            </span>
          </button>
        )}
        <div className="viewer-title">
          <div className="viewer-name">
            <h1>{doc.note?.title || record.name}</h1>
            {!props.standalone && (
              <button
                className="icon-btn ghost small-icon"
                aria-label="Open in a new window"
                title="Open in a new window"
                onClick={() =>
                  void api
                    .openDocumentWindow(project.id, record.id, current > 1 ? current : undefined)
                    .catch((err) => ctx.notify(errorText(err)))
                }
              >
                <Icon name="external" size={14} />
              </button>
            )}
          </div>
          <span className="muted small">
            {doc.note?.title ? `${record.name} · ` : ''}
            {frozenCopy ? 'Frozen copy · ' : ''}SHA-256{' '}
            <span className="mono" title={record.sha256}>
              {shortHash(record.sha256)}
            </span>
            {pdf ? ` · ${count(pdf.numPages, 'page', 'pages')}` : ''}
          </span>
        </div>
        {frozenCopy && <button onClick={() => props.onOpen(record.derivedFrom!.evidenceId)}>Open the original</button>}
        {doc.frozenId && <button onClick={() => props.onOpen(doc.frozenId!)}>Open the frozen copy</button>}
        {pdf && pdf.numPages > 1 && (
          <div className="page-nav" role="group" aria-label="Go to page">
            <button
              className="icon-btn"
              aria-label="Previous page"
              title="Previous page"
              disabled={current <= 1}
              onClick={() => jump(current - 1)}
            >
              <span className="flip">
                <Icon name="chevron" />
              </span>
            </button>
            <input
              aria-label="Page number"
              inputMode="numeric"
              value={typed ?? String(current)}
              onFocus={(e) => {
                setTyped(String(current));
                e.currentTarget.select();
              }}
              onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
              onBlur={() => setTyped(null)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (typed) jump(Number(typed));
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
            />
            <span className="muted small">of {pdf.numPages}</span>
            <button
              className="icon-btn"
              aria-label="Next page"
              title="Next page"
              disabled={current >= pdf.numPages}
              onClick={() => jump(current + 1)}
            >
              <Icon name="chevron" />
            </button>
          </div>
        )}
        {(pdf || picture) && !readOnly && (
          <>
            <button
              className={`icon-btn${drawing === 'area' ? ' on' : ''}`}
              aria-pressed={drawing === 'area'}
              aria-label="Highlight an area"
              title={
                drawing === 'area'
                  ? 'Stop highlighting areas (Esc)'
                  : `Highlight an area: drag a box on the ${picture ? 'picture' : 'page'}`
              }
              onClick={() => {
                setDrawing((d) => (d === 'area' ? false : 'area'));
                setPending(null);
              }}
            >
              <Icon name="area" />
            </button>
            <button
              className={`icon-btn${drawing === 'point' ? ' on' : ''}`}
              aria-pressed={drawing === 'point'}
              aria-label="Place a numbered point"
              title={
                drawing === 'point'
                  ? 'Stop placing points (Esc)'
                  : `Place a numbered point: click a spot on the ${picture ? 'picture' : 'page'}`
              }
              onClick={() => {
                setDrawing((d) => (d === 'point' ? false : 'point'));
                setPending(null);
              }}
            >
              <Icon name="pin" />
            </button>
          </>
        )}
        {pdf && (
          <div className="segmented" aria-label="Zoom">
            <button aria-label="Smaller" onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}>
              −
            </button>
            <button aria-label="Actual size" onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button aria-label="Larger" onClick={() => setZoom((z) => Math.min(2.4, z + 0.2))}>
              +
            </button>
          </div>
        )}
        <button
          disabled={exporting}
          title="Save a PDF of this document with its highlights, followed by the comments and findings"
          onClick={() => void exportComments()}
        >
          {exporting ? 'Exporting…' : 'Export'}
        </button>
        <button
          id="panel-toggle"
          className="icon-btn"
          aria-label={panel ? 'Hide the details panel' : 'Show the details panel'}
          title={panel ? 'Hide details, findings and highlights' : 'Show details, findings and highlights'}
          aria-expanded={panel}
          aria-controls="review-panel"
          onClick={togglePanel}
        >
          <span className="flip">
            <Icon name="panel" />
          </span>
        </button>
      </header>

      {doc.notice && (
        <div className="banner viewer-notice" role="status">
          {doc.notice}
        </div>
      )}
      <div className={`viewer-body${panel ? '' : ' no-panel'}`}>
        <div
          className="viewer-pages"
          ref={pages}
          onScroll={() => {
            if (pending) setPending(null);
            trackPage();
          }}
        >
          {doc.kind === 'pdf' &&
            pdf &&
            Array.from({ length: pdf.numPages }, (_, i) => (
              <PdfPage
                key={i + 1}
                pdf={pdf}
                n={i + 1}
                scale={base * zoom}
                ratio={ratio}
                marks={marksByPage.get(i + 1) ?? []}
                active={active}
                onPick={pickOnPage}
                onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
                scanWords={scanWords}
                drawing={readOnly ? false : drawing}
                picked={pending?.region && pending.page === i + 1 ? pending.region : undefined}
                onArea={(page, region, at) => setPending({ page, quote: '', region, ...at })}
                pickedPoint={pending?.point && pending.page === i + 1 ? pending.point : undefined}
                onPoint={(page, point, at) => setPending({ page, quote: '', point, ...at })}
              />
            ))}
          {doc.kind === 'pdf' && !pdf && <Loading label="Drawing the pages…" />}
          {doc.kind === 'text' &&
            (doc.sections ?? []).map((text, i) => (
              <TextSection
                key={i + 1}
                n={i + 1}
                unit={unit}
                text={text}
                marks={marksByPage.get(i + 1) ?? []}
                active={active}
                markdown={/\.(md|markdown)$/i.test(doc.record.name)}
                onCite={props.onOpen}
                onPick={pickOnPage}
                onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
              />
            ))}
          {doc.kind === 'video' && (
            <div className="video-stage">
              {/* Kept in place while a captured frame is open over it, so it is where it was left. */}
              <video
                ref={video}
                src={doc.media}
                controls
                preload="metadata"
                crossOrigin="anonymous"
                hidden={openGrab !== null}
                onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
                onSeeked={(e) => setNow(e.currentTarget.currentTime)}
                onError={() =>
                  ctx.notify(
                    'This video cannot be played here. Its format may be one the app cannot decode; it is still fingerprinted and recorded.',
                  )
                }
              />
              {openGrab !== null &&
                (() => {
                  const g = doc.grabs.find((x) => x.id === openGrab);
                  return (
                    g && (
                      <FrameStage
                        grab={g}
                        picture={pictures[g.id]}
                        readOnly={readOnly}
                        onAdd={(x, y) => {
                          const id = `fn_${Date.now().toString(36)}`;
                          setFocusNote(id);
                          void saveGrab(g.id, { notes: [...g.notes, { id, x, y, text: '' }] });
                        }}
                      />
                    )
                  );
                })()}
              <div className="video-bar">
                {openGrab !== null ? (
                  <button onClick={() => setOpenGrab(null)}>Back to the video</button>
                ) : (
                  !readOnly && (
                    <button id="capture-frame" className="primary" disabled={!doc.media} onClick={() => void capture()}>
                      Capture this frame
                    </button>
                  )
                )}
                {openGrab === null && canHear && (
                  <button id="transcribe-speech" onClick={() => setHearing(true)}>
                    Transcribe speech…
                  </button>
                )}
                <span className="muted small">
                  {openGrab !== null
                    ? readOnly
                      ? 'A frame captured from the video.'
                      : 'Click the picture to put a note on that spot.'
                    : `At ${clock(now)}. A captured frame is kept as a picture with its moment and its own fingerprint; comment on it in the panel.`}
                </span>
              </div>
            </div>
          )}
          {doc.kind === 'image' && (
            <div className="video-stage">
              {doc.grabs[0] ? (
                <FrameStage grab={doc.grabs[0]} picture={doc.image} readOnly onAdd={() => {}} />
              ) : (
                <PictureAreas
                  src={doc.image}
                  alt={record.name}
                  marks={marksByPage.get(1) ?? []}
                  active={active}
                  drawing={readOnly ? false : drawing}
                  picked={pending?.region && pending.page === 1 ? pending.region : undefined}
                  pickedPoint={pending?.point && pending.page === 1 ? pending.point : undefined}
                  onPick={pickOnPage}
                  onArea={(region, at) => setPending({ page: 1, quote: '', region, ...at })}
                  onPoint={(point, at) => setPending({ page: 1, quote: '', point, ...at })}
                />
              )}
              {doc.grabs[0] && (
                <div className="video-bar">
                  <button onClick={() => props.onOpen(doc.grabs[0].evidenceId, doc.grabs[0].atSeconds)}>
                    Open the video at {clock(doc.grabs[0].atSeconds)}
                  </button>
                  <span className="muted small">
                    Captured from the video. Notes are added from the video's own screen.
                  </span>
                </div>
              )}
            </div>
          )}
          {doc.kind === 'other' && doc.media && (
            <div className="viewer-empty">
              <h2 className="display">Sound recording</h2>
              <audio
                src={doc.media}
                controls
                preload="metadata"
                onError={() =>
                  ctx.notify(
                    'This recording cannot be played here. Its format may be one the app cannot decode; it is still fingerprinted and recorded.',
                  )
                }
              />
              <p className="muted">
                It has no text to mark until its speech is written out. The transcript is saved as a text document under
                this recording, with a time on every line.
              </p>
              {canHear && (
                <button id="transcribe-speech" className="primary" onClick={() => setHearing(true)}>
                  Transcribe speech…
                </button>
              )}
            </div>
          )}
          {doc.kind === 'other' && !doc.media && (
            <div className="viewer-empty">
              <h2 className="display">This file cannot be shown here</h2>
              <p className="muted">
                It is fingerprinted and recorded, and the assistant can inspect its metadata, but it has no text or
                pages to mark.
              </p>
            </div>
          )}
          {transcribing && (
            <TranscribeDialog
              ctx={ctx}
              project={project}
              record={record}
              onClose={() => setTranscribing(false)}
              onDone={(id) => {
                setTranscribing(false);
                props.onOpen(id);
              }}
            />
          )}
          {hearing && (
            <SpeechDialog
              ctx={ctx}
              project={project}
              record={record}
              onClose={() => setHearing(false)}
              onDone={(id) => {
                setHearing(false);
                props.onOpen(id);
              }}
            />
          )}
        </div>

        <aside className="viewer-side" id="review-panel" hidden={!panel}>
          <div className="row between">
            <h2>File details</h2>
            <div className="row">
              {canTranscribe && !editing && (
                <button
                  className="small"
                  title="Have an AI model write it out in the layout of the original, as a PDF saved beside it"
                  onClick={() => setTranscribing(true)}
                >
                  Transcribe…
                </button>
              )}
              {!readOnly && !editing && (
                <button id="details-edit" className="small" onClick={() => setEditing(true)}>
                  Edit
                </button>
              )}
            </div>
          </div>
          {editing ? (
            <DetailsForm
              note={doc.note}
              onCancel={() => setEditing(false)}
              onSave={async (patch) => {
                if (await ctx.act(() => api.saveDocumentNote(project.id, record.id, patch))) {
                  setEditing(false);
                  void load();
                }
              }}
            />
          ) : (
            <Details note={doc.note} readOnly={readOnly} />
          )}

          <div className="row between">
            <h2>Linked files</h2>
            {!readOnly && !linking && (
              <button id="link-add" className="small" onClick={() => setLinking(true)}>
                <Icon name="plus" size={13} /> Link
              </button>
            )}
          </div>
          {linking && (
            <LinkForm
              onCancel={() => setLinking(false)}
              files={() =>
                api.listFileIndex(project.id).then(
                  (index) => [...index.files, ...index.others].filter((f) => f.key !== doc.fileKey),
                  (err) => {
                    ctx.notify(errorText(err));
                    return [];
                  },
                )
              }
              onSave={async (toKey, relation, note) => {
                let made: string | undefined;
                if (
                  await ctx.act(async () => {
                    made = (await api.addFileLink(project.id, record.id, toKey, relation, note)).id;
                  })
                ) {
                  setFreshLink(made ?? null);
                  setLinking(false);
                  void load();
                }
              }}
            />
          )}
          {!linking && doc.links.length === 0 && (
            <p className="muted small">
              {readOnly ? 'This file is not linked to any other.' : 'Not linked to any other file yet.'}
            </p>
          )}
          {doc.links.map((l) => (
            <LinkCard
              key={l.link.id}
              l={l}
              readOnly={readOnly}
              by={name(l.link.by)}
              fresh={freshLink === l.link.id}
              opening={openingLinked}
              onOpen={(f) => void openLinked(f, l.link.id)}
              onRemove={async () => {
                if (await ctx.act(() => api.removeFileLink(project.id, l.link.id))) void load();
              }}
            />
          ))}

          <div className="row between">
            <h2>Findings</h2>
            {!readOnly && !writing && (
              <button id="finding-about" className="small" onClick={() => setWriting({})}>
                <Icon name="plus" size={13} /> Add
              </button>
            )}
          </div>
          {writing && (
            <FindingBox
              docs={others}
              about={record.name}
              unit={unit}
              page={writing.page}
              quote={writing.quote}
              onCancel={() => setWriting(null)}
              onSave={async (f) => {
                const saved = await ctx.act(() =>
                  api.addFinding(project.id, {
                    ...f,
                    citations: writing.quote
                      ? [{ evidenceId: record.id, page: writing.page!, quote: writing.quote }]
                      : [],
                    ...(writing.quote ? {} : { aboutEvidenceId: record.id }),
                  }),
                );
                if (saved) {
                  setWriting(null);
                  window.getSelection()?.removeAllRanges();
                  void load();
                }
              }}
            />
          )}
          {!writing && doc.about.length === 0 && doc.citations.length === 0 && (
            <p className="muted small">
              {readOnly
                ? 'No finding is about this document yet.'
                : doc.kind === 'pdf' || doc.kind === 'text'
                  ? 'Select words in the document to write a finding that quotes them, or add one about the document as a whole.'
                  : 'Add a finding about this file as a whole.'}
            </p>
          )}
          {doc.about.map((f) => (
            <div key={f.findingId} className="hl-note cited">
              <span className="hl-note-where">
                {f.status === 'confirmed' && <SealCheck size={13} />} the whole document · {f.status}
              </span>
              <span>{f.title}</span>
            </div>
          ))}
          {doc.citations.map((c, i) => (
            <button
              key={i}
              className={`hl-note cited${active === `cite-${i}` ? ' active' : ''}`}
              data-mark={`cite-${i}`}
              onClick={() => {
                setActive(`cite-${i}`);
                goTo(c.page);
              }}
            >
              <span className="hl-note-where">
                {c.status === 'confirmed' && <SealCheck size={13} />} {unit} {c.page} · {c.status}
              </span>
              <span className="hl-note-quote">“{c.quote}”</span>
              <span className="muted small">{c.title}</span>
            </button>
          ))}

          <h2>Chronology</h2>
          {dating && (
            <FactBox
              quote={dating.quote}
              page={dating.page}
              unit={unit}
              onCancel={() => setDating(null)}
              onSave={async (input) => {
                try {
                  const saved = await api.addFact(project.id, {
                    ...input,
                    citations: [{ evidenceId: record.id, page: dating.page, quote: dating.quote }],
                  });
                  setDating(null);
                  window.getSelection()?.removeAllRanges();
                  // The new fact takes its place in the panel and is washed in the accent as it arrives.
                  await load();
                  pickOnPage(`fact-${saved.id}`);
                } catch (err) {
                  ctx.notify(errorText(err));
                }
              }}
            />
          )}
          {!dating && doc.facts.length === 0 && (
            <p className="muted small">
              {readOnly || !(doc.kind === 'pdf' || doc.kind === 'text')
                ? 'No fact in the chronology quotes this document.'
                : 'Select the words that show something happening and press Add to chronology.'}
            </p>
          )}
          {doc.facts.map((f, i) => (
            <button
              key={`${f.factId}-${i}`}
              className={`hl-note cited${active === `fact-${f.factId}` ? ' active' : ''}`}
              data-mark={`fact-${f.factId}`}
              onClick={() => {
                setActive(`fact-${f.factId}`);
                goTo(f.page);
              }}
            >
              <span className="hl-note-where">
                {f.status === 'confirmed' && <SealCheck size={13} />} {factWhen(f)} · {unit} {f.page} · {f.status}
              </span>
              <span>{f.statement}</span>
              <span className="hl-note-quote">“{f.quote}”</span>
            </button>
          ))}

          {(doc.kind === 'video' || doc.grabs.length > 0) && (
            <>
              <h2>Captured frames</h2>
              {doc.grabs.length === 0 && (
                <p className="muted small">
                  {readOnly
                    ? 'No frame has been captured from this video.'
                    : 'Pause where something matters and press Capture this frame. Each one is listed here with its moment.'}
                </p>
              )}
              {doc.grabs.map((g) => (
                <GrabCard
                  key={g.id}
                  grab={g}
                  picture={pictures[g.id] ?? (doc.kind === 'image' ? doc.image : undefined)}
                  open={openGrab === g.id}
                  readOnly={readOnly || doc.kind !== 'video'}
                  by={name(g.by)}
                  docs={others}
                  focusNote={focusNote}
                  onOpenDoc={props.onOpen}
                  onOpen={() => {
                    video.current?.pause();
                    setOpenGrab(openGrab === g.id ? null : g.id);
                  }}
                  onSeek={() => (doc.kind === 'video' ? seek(g.atSeconds) : props.onOpen(g.evidenceId, g.atSeconds))}
                  onSave={(patch) => void saveGrab(g.id, patch)}
                  thread={threadOf({ kind: 'frame', id: g.id }, g.resolved, `the frame at ${clock(g.atSeconds)}`, {
                    text: g.comment,
                    // A frame's comment is written on the video's own page.
                    canEdit: !readOnly && doc.kind === 'video',
                    onSave: async (comment) => {
                      await saveGrab(g.id, { comment });
                      return true;
                    },
                  })}
                  onRemove={async () => {
                    if (await ctx.act(() => api.removeFrameGrab(project.id, g.id))) {
                      setOpenGrab(null);
                      void load();
                    }
                  }}
                />
              ))}
            </>
          )}

          {doc.kind !== 'video' && !frame && <h2>Highlights and comments</h2>}
          {doc.kind !== 'video' && !frame && here.length === 0 && fromCopies.length === 0 && (
            <p className="muted small">
              {readOnly
                ? 'Nothing has been marked on this document.'
                : doc.kind === 'pdf'
                  ? 'Select words on the page, or drag a box with the area button at the top, to highlight. Then add a comment here.'
                  : doc.kind === 'text'
                    ? 'Select words in the document to highlight them. Then add a comment here.'
                    : picture
                      ? 'Press the area button at the top and drag a box over the picture to highlight part of it. Then add a comment here.'
                      : 'Nothing has been marked yet.'}
            </p>
          )}
          {here.map((a) => (
            <Note
              key={a.id}
              a={a}
              active={active === a.id}
              readOnly={readOnly}
              by={name(a.by)}
              docs={others}
              onOpen={props.onOpen}
              onPick={() => {
                setActive(a.id);
                goTo(a.page);
              }}
              onSave={(patch) =>
                void save({
                  id: a.id,
                  evidenceId: a.evidenceId,
                  page: a.page,
                  quote: a.quote,
                  color: a.color,
                  comment: a.comment,
                  ...patch,
                })
              }
              onRemove={async () => {
                if (await ctx.act(() => api.removeAnnotation(project.id, a.id))) void load();
              }}
              where={picture ? 'the picture' : `${unit} ${a.page}`}
              thread={threadOf(
                { kind: 'annotation', id: a.id },
                a.resolved,
                `the highlight on ${picture ? 'the picture' : `${unit} ${a.page}`}`,
                openingOf(a),
              )}
              areaOf={picture ? 'picture' : 'page'}
              also={
                a.origin
                  ? `Also recorded against ${a.origin.name}${a.origin.page ? `, ${a.origin.unit} ${a.origin.page}` : ''}`
                  : undefined
              }
            />
          ))}
          {fromCopies.length > 0 && <h2>Marked on a frozen copy of this document</h2>}
          {fromCopies.map((a) => (
            <Note
              key={a.id}
              a={a}
              active={false}
              readOnly
              by={name(a.by)}
              docs={others}
              onOpen={props.onOpen}
              onPick={() => props.onOpen(a.evidenceId, a.page)}
              onSave={() => {}}
              onRemove={() => {}}
              where={
                a.origin?.page
                  ? `${a.origin.unit} ${a.origin.page} here · page ${a.page} of the copy`
                  : `page ${a.page} of the copy`
              }
              also="Select to open it on the frozen copy"
              thread={threadOf(
                { kind: 'annotation', id: a.id },
                a.resolved,
                `the highlight on page ${a.page} of the copy`,
                openingOf(a),
              )}
            />
          ))}
        </aside>
      </div>

      {pending && (
        <div
          className="select-bar"
          style={{ left: pending.x, top: pending.y }}
          role="toolbar"
          aria-label="Highlight the selected words, or write a finding or a fact that quotes them"
        >
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c}
              className={`swatch mark-${c}`}
              aria-label={`Highlight in ${c}`}
              title={`Highlight in ${c}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void highlight(c)}
            />
          ))}
          {!pending.region && !pending.point && (
            <button
              id="select-finding"
              className="small"
              onMouseDown={(e) => e.preventDefault()}
              onClick={startFinding}
            >
              Add a finding
            </button>
          )}
          {!pending.region && !pending.point && !readOnly && (
            <button id="select-fact" className="small" onMouseDown={(e) => e.preventDefault()} onClick={startFact}>
              Add to chronology
            </button>
          )}
        </div>
      )}
    </div>
  );
}
