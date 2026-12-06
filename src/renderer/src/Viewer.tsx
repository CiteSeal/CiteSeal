import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type DocumentLink,
  type FileNote,
  HIGHLIGHT_COLORS,
  type HighlightColor,
  type Annotation,
  type PageRegion,
  type Resolution,
  type ThreadTarget,
  type EvidenceRecord,
  type Finding,
  type Project,
  type PassageLinkView,
} from '../../shared/types';
import { PassageLinks } from './PassageLinks';
import { HighlightTagList } from './HighlightTags';
import { BesideChooser } from './BesideChooser';
import { openLink, openLinks } from '../../shared/brand';
import { api, onProjectChanged } from './api';
import { mentionable, useViewedDocument } from './useViewedDocument';
import { useFrames } from './useFrames';
import { usePageTracking } from './usePageTracking';
import { byPage, marksOf } from './viewerMarks';
import { showSpeechLine, SpeechPane, useSpeechTranscript, useSubtitles } from './ViewerSpeech';
import { speechMoment, speechRows as rowsOf } from '../../shared/speechLines';
import type { Mark } from './ViewerPages';
import { Thread } from './Thread';
import type { Ctx } from './App';
import { clock } from '../../shared/time';
import { partsOfFile, standsAlone } from '../../shared/parts';
import { pageSpans } from '../../shared/text';
import { recall, remember, REVIEW_PANEL_KEY, typingIn } from './remembered';
import { SpeechDialog, SPOKEN } from './Speech';
import { TRANSCRIBABLE, TranscribeDialog } from './Transcribe';
import { SplitReview } from './SplitReview';
import { ocrCount, useOcrJob } from './useOcrJob';
import { NAMED, PagesNamed } from './PagesNamed';
import { originalPageMark } from './paneLayout';
import { pagesText } from './reviewParts';
import { derivedKind, madeBy } from './derived';
import { canDeleteCopy, copyNoun, DeleteCopy } from './DeleteCopy';
import { Overflow, type OverflowItem } from './Overflow';
import { type ParsedVersion, parsedVersions } from './parsedVersions';
import { type Embedded, SideBySide } from './SideBySide';
import { anchorAt, type Anchor, scrollAtAnchor } from './paneLayout';
import { measure, type Side } from './useLinkedScroll';

/** What text recognition can read again: PDFs, pictures and HEIC photographs. */
const READABLE_AGAIN = /\.(pdf|png|jpe?g|webp|gif|bmp|heic|heif)$/i;
import { UnlockDocument } from './UnlockDocument';
import { ExportChoices } from './ProjectMenu';
import { ConfirmButton, count, errorText, Icon, Loading, SealCheck, shortHash, warnFailed } from './ui';
import { loadPdfjs } from './pdfjs';
import { pdfAsset, type Pdf, type Tool, placesOf, PdfPage, TextSection, PictureAreas } from './ViewerPages';
import { type PickedCell, type Seek, SheetSection } from './ViewerSheet';
import { EmailSection, MAILBOX_WINDOW, MailboxWindow, ThreadBar } from './ViewerEmail';
import { CHAT_WINDOW, ChatBar, ChatSection, ChatWindow } from './ViewerChat';
import { stretchAt } from '../../shared/mailbox';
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

/** The pages whose words are kept at hand: enough for those on screen and either side of them. */
const WORDS_KEPT = 40;

/** A page's shape (long side over short) before the first one is measured: A4 and Letter both come near it. */
const PAGE_RATIO = 1.414;
/** A page's width at actual size, in pixels, before the first one is measured: what the unmeasured pages are held open at. */
const PAGE_WIDTH = 820;

/** A page with no marks is handed the same empty list each time, so its marks are not placed again on every render. */
const NO_MARKS: Mark[] = [];

export interface ViewerProps {
  ctx: Ctx;
  project: Project;
  evidenceId: string;
  page?: number;
  /**
   * The words the document is opened for. When they are in a speech transcript, the recording is opened
   * instead, at the moment they were said, with the transcript beside it.
   */
  quote?: string;
  readOnly: boolean;
  onClose(): void;
  onOpen(evidenceId: string, page?: number): void;
  /** Shown in a window of its own: Back closes the window, and there is no button to open yet another. */
  standalone?: boolean;
}

/**
 * Two documents side by side. A document and a version of it (the original on the left, the version on the right,
 * scrolled together); or, as `pair`, any two of the project's documents, or one document twice, each pane scrolled on
 * its own and opened at its own page.
 */
export interface Pair {
  kind?: 'version' | 'pair';
  left: string;
  right: string;
  /** Every version the right pane can show, and what each is called. Empty for a pair. */
  versions: ParsedVersion[];
  /** The side of the document the person started from. */
  start: Side;
  /** The page in view when the two were opened, for both panes to start at. */
  page?: number;
  /** For a pair: the page each pane opens at. */
  pages?: Partial<Record<Side, number>>;
}

/** Whether a document is one of the two shown. */
const inPair = (p: Pair, id: string) =>
  id === p.left || (p.kind === 'pair' ? id === p.right : p.versions.some((v) => v.id === id));

/**
 * The document screen: one document, or two side by side (see `Pair`), shown by the same screen twice, each pane its
 * own document with its own marks.
 */
export function DocumentViewer(props: ViewerProps) {
  const [pair, setPair] = useState<Pair | null>(null);
  /** A page asked for from inside a pane, for both panes to go to. */
  const [pin, setPin] = useState<number | undefined>();
  /** In a pair, a page asked for from inside a pane, for that pane alone. */
  const [pins, setPins] = useState<Partial<Record<Side, number>>>({});
  const { evidenceId } = props;
  // A document opened from elsewhere (a citation, a search) is shown on its own, unless it is one of these: then
  // both panes stay, the right one showing it if it is a version.
  useEffect(() => {
    setPin(undefined);
    setPair((p) => {
      // The page the two were opened at gives way to a page asked for since.
      const fresh = p && p.page !== undefined ? { ...p, page: undefined } : p;
      if (!fresh || evidenceId === fresh.left || evidenceId === fresh.right) return fresh;
      return fresh.kind !== 'pair' && fresh.versions.some((v) => v.id === evidenceId)
        ? { ...fresh, right: evidenceId }
        : null;
    });
  }, [evidenceId, props.page]);
  /** Shows two documents side by side; the screen is then the left one's, so it is opened if it was not. */
  const showPair = (p: Pair) => {
    setPins({});
    setPin(undefined);
    setPair(p);
    if (!inPair(p, evidenceId)) props.onOpen(p.left);
  };
  const beside = pair && inPair(pair, evidenceId) ? pair : null;
  if (!beside) return <DocumentPane {...props} onBeside={showPair} />;

  /** Close a pane: what is left is the other document, on its own screen, at the page it was scrolled to. */
  const closePane = (side: Side, page?: number) => {
    setPair(null);
    props.onOpen(side === 'left' ? beside.right : beside.left, page && page > 1 ? page : undefined);
  };
  const open = (side: Side) => (id: string, page?: number) => {
    if (beside.kind === 'pair') {
      // A page of a document shown goes to its own pane: this one, when both show the same document.
      const at: Side | null =
        id === (side === 'left' ? beside.left : beside.right)
          ? side
          : id === beside.left
            ? 'left'
            : id === beside.right
              ? 'right'
              : null;
      // Asked for again, a page is gone to again, though the pane was scrolled away from it since.
      if (at) {
        setPins((p) => ({ ...p, [at]: 0 }));
        window.setTimeout(() => setPins((p) => ({ ...p, [at]: page })), 0);
      } else props.onOpen(id, page);
    } else if (id === beside.left || id === beside.right) setPin(page);
    else if (beside.versions.some((v) => v.id === id)) {
      setPair({ ...beside, right: id });
      setPin(page);
    } else props.onOpen(id, page);
  };
  return (
    <SideBySide
      mode={beside.kind === 'pair' ? 'pair' : 'version'}
      same={beside.left === beside.right}
      start={beside.start}
      versions={beside.versions}
      right={beside.right}
      onRight={(id) => setPair({ ...beside, right: id })}
      onClosePane={closePane}
      onBack={props.onClose}
      standalone={props.standalone}
      pane={(side, embedded) => {
        const id = side === 'left' ? beside.left : beside.right;
        return (
          <DocumentPane
            key={`${side}:${id}`}
            ctx={props.ctx}
            project={props.project}
            evidenceId={id}
            page={
              beside.kind === 'pair'
                ? pins[side] === 0
                  ? undefined
                  : (pins[side] ?? beside.pages?.[side])
                : (pin ?? beside.page ?? props.page)
            }
            readOnly={props.readOnly}
            embedded={embedded}
            readingOf={beside.kind === 'pair' ? undefined : beside.left}
            onClose={() => closePane(side)}
            onOpen={open(side)}
            onBeside={showPair}
          />
        );
      }}
    />
  );
}

/** Where a pane's details are drawn: where they are, or, in a pane of a side-by-side view, in the one column they share. */
function PanelSlot(props: { embedded?: Embedded; children: ReactNode }) {
  if (!props.embedded) return props.children;
  return props.embedded.panelHost ? createPortal(props.children, props.embedded.panelHost) : null;
}

function DocumentPane(
  props: ViewerProps & {
    embedded?: Embedded;
    onBeside?(pair: Pair): void;
    /** The document whose reading this one waits on, when it is made from it (a pane beside its original). */
    readingOf?: string;
  },
) {
  const { ctx, project, evidenceId, readOnly, embedded } = props;
  const [hearing, setHearing] = useState(false);
  /** Making a formatted transcript of this document with an AI model. */
  const [transcribing, setTranscribing] = useState(false);
  /** What Transcribe… opens on: left out, the project's choice; "pictures" when a model is to read unsure pages. */
  const [transcribeFrom, setTranscribeFrom] = useState<'ocr' | 'pictures' | undefined>(undefined);
  /** Reviewing where the documents inside this file start and end, to split it. */
  const [splitting, setSplitting] = useState(false);
  /** Counts files split from this one, so the list of its parts is read again. */
  const [partsKey, setPartsKey] = useState(0);
  /** The document is being read again by text recognition. */
  const [rereading, setRereading] = useState(false);
  /** This document is being saved as a searchable PDF. */
  const [makingSearchable, setMakingSearchable] = useState(false);
  /** Counts readings made again, so the pages are drawn again with the new words. */
  const [readKey, setReadKey] = useState(0);
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [showing, setShowing] = useState<'pages' | 'thread'>('pages');
  /** A long mailbox is shown a stretch of messages at a time (`MAILBOX_WINDOW`): the first shown, from 0. */
  const [shownFrom, setShownFrom] = useState(0);
  useEffect(() => setShowing('pages'), [props.evidenceId]);
  const [ratio, setRatio] = useState(PAGE_RATIO);
  const [zoom, setZoom] = useState(1);
  const [base, setBase] = useState(1);
  /** The first page's width at actual size, which the pages not yet drawn are held open at. */
  const [firstWidth, setFirstWidth] = useState(PAGE_WIDTH);
  const [active, setActive] = useState<string | null>(null);
  /** On a workbook: the cell chosen on a sheet, named in the bar above it. */
  const [cell, setCell] = useState<(PickedCell & { evidenceId: string }) | null>(null);
  /** On a workbook: the highlight or citation to bring into view on its sheet. */
  const [sought, setSought] = useState<Seek | null>(null);
  /** On a workbook: cells shown in full, on as many lines as they take. Remembered on this computer. */
  const [wrap, setWrap] = useState(() => recall('citeseal:sheet-wrap') === 'on');
  const toggleWrap = () =>
    setWrap((on) => {
      remember('citeseal:sheet-wrap', on ? 'off' : 'on');
      return !on;
    });
  const [pending, setPending] = useState<{
    page: number;
    quote: string;
    region?: PageRegion;
    point?: { x: number; y: number };
    x: number;
    y: number;
    /** The words are in the speech transcript shown beside the recording, not in the document itself. */
    inSpeech?: boolean;
    /** Scrolled out of view: the bar is hidden until the spot comes back. */
    away?: boolean;
  } | null>(null);
  /** Drawing areas to highlight, for scans and other pages without words to select. */
  const [drawing, setDrawing] = useState<Tool>(false);
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  /** The finding being written: about the selected words, or (no quote) about the document as a whole. */
  const [writing, setWriting] = useState<{ page?: number; quote?: string; inSpeech?: boolean } | null>(null);
  /** A fact for the chronology being written from the selected words. */
  const [dating, setDating] = useState<{ page: number; quote: string; inSpeech?: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  /** The finding being changed in the panel, with its words as they stand. */
  const [changing, setChanging] = useState<Finding | null>(null);
  /** Linking this file to another one, and the linked file being fetched to open it. */
  const [linking, setLinking] = useState(false);
  const [openingLinked, setOpeningLinked] = useState(false);
  /** The link just made, or the one just followed to this file: its card is marked as it appears. */
  const [freshLink, setFreshLink] = useState<string | null>(null);
  // Video: the player, the captured frame open over it (if any), and the frames' pictures as they are fetched.
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [now, setNow] = useState(0);
  /** The pane the recording's speech transcript scrolls in. */
  const speechPane = useRef<HTMLDivElement>(null);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  /** The note on a captured frame that has the reader's attention: its pin and its line in the panel are marked together. */
  const [hotNote, setHotNote] = useState<string | null>(null);
  /** Counts captures, so the shutter is drawn afresh for each. */
  const [shutter, setShutter] = useState(0);
  /** The panel beside the page can be put away to give the page the width. Remembered on this computer. */
  const [ownPanel, setOwnPanel] = useState(() => {
    // In a narrow window the details open over the page, so the page is shown first.
    if (matchMedia('(max-width: 760px)').matches) return false;
    return recall(REVIEW_PANEL_KEY) !== 'hidden';
  });
  /** Beside another document, the panel is one shared column, and shows the details of the pane touched last. */
  const panel = embedded ? embedded.panel && embedded.active : ownPanel;
  const setPanel = (shown: boolean) => (embedded ? embedded.setPanel(shown) : setOwnPanel(shown));
  const togglePanel = () => {
    remember(REVIEW_PANEL_KEY, panel ? 'hidden' : 'shown');
    setPanel(!panel);
  };
  const pages = useRef<HTMLDivElement>(null);
  const panelBox = useRef<HTMLElement>(null);
  /** Where the pages were scrolled to last, so the color bar can follow them. */
  const scrolled = useRef({ left: 0, top: 0 });
  /** Where the speech transcript beside a recording was scrolled to last. */
  const speechScrolled = useRef({ left: 0, top: 0 });

  /**
   * The color bar is fixed to the window, so when the pane under it scrolls it moves by as much rather
   * than closing: a selection or a drawn area is still there after a scroll. It is hidden while the spot
   * it points at is scrolled out of that pane, and back when it returns.
   */
  const follow = (el: HTMLElement, last: { current: { left: number; top: number } }, inSpeech = false) => {
    const dx = el.scrollLeft - last.current.left;
    const dy = el.scrollTop - last.current.top;
    last.current = { left: el.scrollLeft, top: el.scrollTop };
    // The transcript scrolls on its own, carrying only what was selected in it; the pages carry both.
    if (!pending || (inSpeech && !pending.inSpeech) || (!dx && !dy)) return;
    const box = el.getBoundingClientRect();
    setPending((p) => {
      if (!p) return p;
      const x = p.x - dx;
      const y = p.y - dy;
      const away = y < box.top || y > box.bottom || x < box.left || x > box.right;
      return { ...p, x, y, away };
    });
  };
  // The document itself is kept by useViewedDocument; opening another one starts the page view afresh.
  const {
    doc,
    load,
    showStretch,
    readNow,
    gone,
    hide,
    show: unhide,
  } = useViewedDocument(project.id, evidenceId, ctx.notify, props.onClose);
  /** Takes something off the screen now and off the record when its Undo notice goes (see Ctx.removeLater). */
  const removeLater = (id: string, said: string, remove: () => Promise<unknown>) => {
    hide(id);
    ctx.removeLater(
      said,
      async () => {
        await remove();
        await load();
        void ctx.refresh();
      },
      () => unhide(id),
    );
  };
  // A document read for the first time is not shown until its pages are read: say how far that has got.
  const reading = useOcrJob(evidenceId, ctx.state.ocrJobs, props.readingOf);
  useEffect(() => {
    setPdf(null);
    setLinking(false);
  }, [project.id, evidenceId]);

  // Beside another document, the pane's scrolling element is handed over so the other pane can follow it.
  const onScroller = embedded?.onScroller;
  const loaded = Boolean(doc);
  useEffect(() => {
    onScroller?.(pages.current);
    return () => onScroller?.(null);
  }, [onScroller, loaded]);

  // A model's transcript marks each page of the original it was made from; beside the original, those marks keep the
  // two level even when the transcript runs to more pages (a cover, a page that ran over).
  const onMarks = embedded?.onMarks;
  const transcript = doc?.record.derivedFrom?.method === 'model-transcript';
  useEffect(() => {
    if (!onMarks || !pdf || !transcript) return;
    let canceled = false;
    void (async () => {
      const found: (number | null)[] = [];
      for (let n = 1; n <= pdf.numPages && !canceled; n++) {
        const content = await (await pdf.getPage(n)).getTextContent();
        found.push(originalPageMark(content.items.map((i) => ('str' in i ? i.str : '')).join(' ')));
      }
      if (!canceled) onMarks(found);
    })().catch(warnFailed('page marks', null));
    return () => {
      canceled = true;
      onMarks(null);
    };
  }, [onMarks, pdf, transcript]);

  /** An original PDF, which can be split into the documents it holds. */
  const original = doc?.kind === 'pdf' && !doc.record.derivedFrom;
  /**
   * The project's documents, asked for once and read again when this one is read again, gets a new version or is
   * split: the versions that can be shown beside it, the parts split from it and the others to mention come from it.
   */
  const [listed, setListed] = useState<EvidenceRecord[] | null>(null);
  const versionKey = doc?.textVersionId;
  const wantList = !embedded || !readOnly || original;
  useEffect(() => {
    if (!wantList) return;
    let current = true;
    api.listEvidence(project.id).then(
      (list) => current && setListed(list),
      (err: unknown) => console.warn('[listEvidence] failed', err),
    );
    return () => {
      current = false;
    };
  }, [project.id, evidenceId, readKey, versionKey, partsKey, wantList]);
  /** The versions made of this document, or of the one this is a version of: what can be shown beside it. */
  const parsed = useMemo(
    () => (!embedded && doc && listed ? parsedVersions(listed, doc.record, doc.textVersionId) : null),
    [embedded, doc, listed],
  );
  /** The documents already split from this file, in page order. */
  const parts = useMemo(
    () => (original && listed ? partsOfFile(listed, evidenceId) : []),
    [original, listed, evidenceId],
  );
  /** The project's other documents, to mention one in a comment. */
  const others = useMemo(
    () => (readOnly || !listed ? [] : mentionable(listed, evidenceId)),
    [readOnly, listed, evidenceId],
  );

  const data = doc?.pdf;
  useEffect(() => {
    if (!data) return;
    let canceled = false;
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    let task: PDFDocumentLoadingTask | null = null;
    void loadPdfjs()
      .then((pdfjs) => {
        if (canceled) return null;
        task = pdfjs.getDocument({
          data: bytes,
          wasmUrl: pdfAsset('wasm'),
          cMapUrl: pdfAsset('cmaps'),
          cMapPacked: true,
          standardFontDataUrl: pdfAsset('standard_fonts'),
          iccUrl: pdfAsset('iccs'),
        });
        return task.promise;
      })
      .then(async (loaded) => {
        if (!loaded) return;
        if (canceled) return;
        const first = (await loaded.getPage(1)).getViewport({ scale: 1 });
        // Fit the page to the room there is for it.
        const room = (pages.current?.clientWidth ?? 868) - 48;
        setBase(Math.max(embedded ? 0.3 : 0.5, Math.min(1.6, room / first.width)));
        setFirstWidth(first.width);
        setRatio(first.height / first.width);
        setPdf(loaded);
      })
      .catch((err) => ctx.notify(`This PDF could not be shown: ${errorText(err)}`));
    return () => {
      canceled = true;
      void task?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads the PDF for this data and key; the other props it reads must not reload it
  }, [data, readKey]);

  /** Pictures of each area highlight, cut from its page, so the export shows what was marked. */
  const areaPictures = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    if (!pdf || !doc) return out;
    // Each page is drawn once, however many marks are on it; one that cannot be drawn leaves its marks without pictures.
    const drawn = new Map<number, Promise<HTMLCanvasElement>>();
    const drawPage = async (n: number) => {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 2 });
      const c = document.createElement('canvas');
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport }).promise;
      return c;
    };
    for (const a of doc.annotations.filter(
      (x) => (x.region || x.point) && (x.evidenceId === doc.record.id || x.markedOn),
    )) {
      try {
        if (!drawn.has(a.page)) drawn.set(a.page, drawPage(a.page));
        const c = await drawn.get(a.page)!;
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
  const readAgain = async () => {
    setRereading(true);
    try {
      await api.readAgain(project.id, evidenceId);
      // The pages are drawn again, so the words laid over them are the ones just read.
      setPdf(null);
      setReadKey((k) => k + 1);
      await load();
      ctx.notify(`${doc?.record.name ?? 'The document'} was read again.`, 'info');
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setRereading(false);
  };
  const makeSearchable = async () => {
    setMakingSearchable(true);
    try {
      const file = await api.saveSearchablePdf(project.id, evidenceId);
      if (file)
        ctx.notify(`Saved as ${file.split(/[\\/]/).pop()}. Any PDF reader can search and copy its text.`, 'info');
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setMakingSearchable(false);
  };
  /** The choice of what to export the comments as is open. */
  const [exporting, setExporting] = useState(false);
  /** Choosing what to show beside this document. */
  const [choosingBeside, setChoosingBeside] = useState(false);
  const exportComments = async (format: 'pdf' | 'docx') => {
    if (!doc) return null;
    const words = doc.annotations.filter(
      (a) => !a.region && !a.point && (a.evidenceId === doc.record.id || a.markedOn),
    );
    // Where each highlight sits is drawn only on the PDF's pages; the Word document lists them.
    const places = pdf && format === 'pdf' ? await placesOf(pdf, words, scanWords) : {};
    return api.exportDocumentReview(project.id, doc.record.id, { pictures: await areaPictures(), places }, format);
  };

  // The words read on a page do not change until the document is read again: a page drawn a second time (one that was
  // let go of while far off, say) has them from here, not by another round trip. Only the pages drawn last are kept,
  // so a long scan read through does not hold every page's words.
  const wordsKept = useRef(new Map<number, Promise<Awaited<ReturnType<typeof api.scanWords>>>>());
  useEffect(() => {
    wordsKept.current.clear();
  }, [project.id, evidenceId, readKey]);
  const scanWords = useCallback(
    (page: number) => {
      const kept = wordsKept.current.get(page);
      if (kept) {
        // Used again, so it is the last to be let go of.
        wordsKept.current.delete(page);
        wordsKept.current.set(page, kept);
        return kept;
      }
      const asked = api.scanWords(project.id, evidenceId, page).then((words) => {
        // Answered, so the document has been read: what its reading shows can now be added to the panel.
        readNow();
        // A page with no words yet may have them once it is read: only words are kept.
        if (words === null) wordsKept.current.delete(page);
        return words;
      });
      wordsKept.current.set(page, asked);
      if (wordsKept.current.size > WORDS_KEPT) wordsKept.current.delete(wordsKept.current.keys().next().value!);
      asked.catch(() => wordsKept.current.delete(page));
      return asked;
    },
    [project.id, evidenceId, readNow],
  );

  /** A long WhatsApp chat: laid out a stretch of its sections at a time, all of them sent (they are its plain text). */
  const longChat = doc?.kind === 'text' && doc.chat && (doc.sections?.length ?? 0) > CHAT_WINDOW;
  /** How many sections (a mailbox's messages, a chat's sections) a stretch of a long document holds. */
  const stretchSize = longChat ? CHAT_WINDOW : MAILBOX_WINDOW;
  // A text document (sections, sheets, messages) goes to the section asked for as a PDF goes to its page; a long
  // mailbox or chat shown a stretch at a time goes there itself (below).
  const sectionCount =
    doc?.kind === 'text' &&
    !longChat &&
    !(doc.email && doc.unit === 'message' && (doc.sections?.length ?? 0) > MAILBOX_WINDOW)
      ? (doc.sections?.length ?? null)
      : null;
  const { current, typed, setTyped, trackPage, jump, goTo } = usePageTracking(
    pages,
    pdf?.numPages ?? sectionCount,
    props.page,
    // Beside another document the pages are fitted again as the divider moves; that is not a reason to go back to the page asked for.
    embedded ? 'fitted' : `${ratio} ${base}`,
  );

  /** How many messages a mailbox shown a stretch at a time has, or sections a chat has; 0 for any other document. */
  const windowed =
    longChat ||
    (doc?.kind === 'text' && doc.email && doc.unit === 'message' && (doc.sections?.length ?? 0) > MAILBOX_WINDOW)
      ? doc!.sections!.length
      : 0;
  /** The message to go to once its stretch of the mailbox is on screen. */
  const [soughtMessage, setSoughtMessage] = useState<number | null>(null);
  // A long mailbox opens at the stretch holding the message asked for (a search hit, a citation), and goes to it.
  useEffect(() => {
    if (!windowed) return;
    setShownFrom(stretchAt(props.page ?? 1, stretchSize));
    if (props.page) setSoughtMessage(props.page);
  }, [windowed, stretchSize, doc?.record.id, props.page]);
  /**
   * The stretch of a long mailbox that has come: its first message, from 0. Not the one wanted while it is fetched. A
   * chat's sections are all here, so the stretch wanted is the one here.
   */
  const stretchHere = windowed ? (longChat ? shownFrom : (doc?.mailbox?.from ?? 0)) : 0;
  // The stretch wanted is asked for when it is not the one here; once it is, the message sought is gone to.
  useEffect(() => {
    if (!windowed) return;
    if (stretchHere !== shownFrom) {
      void showStretch(shownFrom);
      return;
    }
    if (soughtMessage === null) return;
    const page = soughtMessage;
    const t = window.setTimeout(() => {
      goTo(page);
      setSoughtMessage(null);
    }, 0);
    return () => window.clearTimeout(t);
  }, [windowed, stretchHere, shownFrom, showStretch, goTo, soughtMessage]);

  // Beside another document the pages are fitted to the pane again when the divider has stopped moving, and the
  // place the reader was at is kept through it.
  const paned = Boolean(embedded);
  const fitWidth = useRef(firstWidth);
  fitWidth.current = firstWidth;
  const anchor = useRef<Anchor | null>(null);
  useEffect(() => {
    const el = pages.current;
    if (!paned || !pdf || !el || typeof ResizeObserver === 'undefined') return;
    let last = el.clientWidth;
    let timer = 0;
    const watch = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (Math.abs(el.clientWidth - last) < 8) return;
        last = el.clientWidth;
        anchor.current = anchorAt(measure(el), el.scrollTop);
        setBase(Math.max(0.3, Math.min(1.6, (el.clientWidth - 48) / fitWidth.current)));
      }, 200);
    });
    watch.observe(el);
    return () => {
      window.clearTimeout(timer);
      watch.disconnect();
    };
  }, [paned, pdf]);
  useEffect(() => {
    const at = anchor.current;
    const el = pages.current;
    if (!at || !el) return;
    const put = () => {
      el.scrollTop = scrollAtAnchor(measure(el), at);
    };
    put();
    // The pages already drawn take their new size a moment after the others do.
    const later = window.setTimeout(() => {
      put();
      anchor.current = null;
    }, 250);
    return () => window.clearTimeout(later);
  }, [base]);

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
        onDelete={(id) => {
          removeLater(id, 'Reply deleted.', () => api.deleteThreadReply(project.id, id));
          return Promise.resolve(true);
        }}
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
      const card = panelBox.current?.querySelector<HTMLElement>(`[data-mark="${CSS.escape(id)}"]`);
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
  /** A mark made on a part of this file is changed through the file: the page it has here is not the part's page. */
  const editedOn = (a: Annotation) => (a.markedOn && doc ? doc.record.id : a.evidenceId);
  /** The comment that opens a highlight's thread, saved as the highlight's own. */
  const openingOf = (a: Annotation) => ({
    text: a.comment,
    canEdit: !readOnly,
    onSave: (comment: string) =>
      save({
        id: a.id,
        evidenceId: editedOn(a),
        page: a.page,
        quote: a.quote,
        color: a.color,
        comment,
      }),
  });
  const highlight = async (color: HighlightColor) => {
    if (!pending || !doc) return;
    const { page, quote, region, point, inSpeech } = pending;
    setPending(null);
    // Its card, with the button to comment on it, is in the panel.
    setPanel(true);
    window.getSelection()?.removeAllRanges();
    await save({
      evidenceId: inSpeech && speech ? speech.record.id : doc.record.id,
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
    // The frame just captured takes its place in the panel: its card is brought into view and washed in the accent.
    onCaptured: pickOnPage,
  });
  /** A pin chosen on the picture: what is written at it is shown in the panel, ready to be typed into. */
  const pickNote = (noteId: string) => {
    setHotNote(noteId);
    setPanel(true);
    requestAnimationFrame(() => {
      const line = panelBox.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(noteId)}"]`);
      line?.scrollIntoView({ block: 'nearest' });
      line?.querySelector('input')?.focus();
    });
  };

  // The player keeps the address it started with. Each reading of the document is given a new one, and handing
  // that to the player would start the recording over every time something is saved.
  const played = useRef<{ id: string; url: string } | null>(null);
  if (doc?.media && played.current?.id !== doc.record.id) played.current = { id: doc.record.id, url: doc.media };
  const media = doc?.media ? played.current?.url : undefined;

  // A recording's speech transcript is read beside it: its lines follow the player, and words marked or quoted in it carry their time.
  const { speech, rows: speechRows, cues } = useSpeechTranscript(project.id, doc);
  const { subtitles, setSubtitles } = useSubtitles(video, cues, media);
  const speechId = speech?.record.id;
  /** Highlights made on the transcript, and what is drawn on it: those and the passages findings quote from it. */
  const onSpeech = useMemo(
    () => (doc && speechId ? doc.annotations.filter((a) => a.evidenceId === speechId) : []),
    [doc, speechId],
  );
  /** The passages this document's highlights are linked to, and the tags already given to the project's highlights. */
  const [passageLinks, setPassageLinks] = useState<PassageLinkView[]>([]);
  const [tagChoices, setTagChoices] = useState<string[]>([]);
  const markKey = doc ? doc.annotations.map((a) => a.id).join(',') : '';
  const loadPassageLinks = useCallback(() => {
    const ids = markKey ? markKey.split(',') : [];
    if (ids.length === 0) return setPassageLinks([]);
    void api.listPassageLinks(project.id, ids).then((l) => setPassageLinks(l ?? []), warnFailed('Linked passages'));
  }, [project.id, markKey]);
  useEffect(loadPassageLinks, [loadPassageLinks]);
  useEffect(() => {
    if (readOnly) return;
    void api.listHighlightTags(project.id).then((t) => setTagChoices((t ?? []).map((x) => x.tag)), warnFailed('Tags'));
  }, [project.id, readOnly, doc]);
  /** Under a highlight's card: the passages it is linked to, and linking it to another. */
  const linksOf = (a: Annotation) => (
    <PassageLinks
      annotationId={a.id}
      links={passageLinks}
      readOnly={readOnly}
      highlights={() => api.listHighlights(project.id)}
      onOpen={(id, page) => props.onOpen(id, page)}
      onSideBySide={
        props.onBeside
          ? (here, there) =>
              props.onBeside!({
                kind: 'pair',
                left: here.evidenceId,
                right: there.evidenceId,
                versions: [],
                start: 'left',
                pages: { left: here.page, right: there.page },
              })
          : undefined
      }
      onLink={async (to, note) => {
        try {
          await api.linkPassages(project.id, a.id, to, note);
          loadPassageLinks();
          return true;
        } catch (err) {
          ctx.notify(errorText(err));
          return false;
        }
      }}
      onUnlink={(linkId) => {
        setPassageLinks((all) => all.filter((l) => l.id !== linkId));
        ctx.removeLater(
          'Link removed.',
          async () => {
            await api.unlinkPassages(project.id, linkId);
            loadPassageLinks();
          },
          loadPassageLinks,
        );
      }}
    />
  );
  const speechMarks = useMemo(() => {
    const marks: Mark[] = [
      ...(speech?.citations ?? []).map((c, i) => ({
        id: `speech-cite-${i}`,
        page: c.page,
        quote: c.quote,
        kind: 'cited' as const,
      })),
      ...onSpeech.map((a) => ({ id: a.id, page: a.page, quote: a.quote, kind: a.color })),
    ];
    return { marks, byPage: byPage(marks) };
  }, [speech, onSpeech]);
  /**
   * When words quoted from the transcript were said, in seconds, if their line has a time. Worked out once per
   * transcript, not on each of the player's ticks, for every card that names a moment.
   */
  const saidAt = useMemo(() => {
    const known = new Map<string, ReturnType<typeof speechMoment> | null>();
    return (page: number, quote: string) => {
      const key = `${page}\u0000${quote}`;
      if (!known.has(key)) {
        const section = speechRows?.[page - 1];
        known.set(key, section ? speechMoment(section, quote) : null);
      }
      return known.get(key)!;
    };
  }, [speechRows]);
  /** Take the recording to a moment, leaving the keyboard where it is. */
  const goToMoment = (seconds: number, play: boolean) => {
    const el = video.current ?? audio.current;
    if (!el) return;
    setOpenGrab(null);
    el.currentTime = seconds;
    setNow(seconds);
    if (play) void el.play().catch(() => {});
  };
  /** Words in the transcript chosen from the panel: the recording goes to where they were said and their line comes into view. */
  const showSaid = (id: string, page: number, quote: string) => {
    setActive(id);
    const at = saidAt(page, quote);
    if (!at) return;
    goToMoment(at.start, false);
    showSpeechLine(speechPane.current, page, at.start);
  };
  /** A mark chosen in the transcript: its card comes into view and the recording goes to its line. */
  const pickInSpeech = (id: string) => {
    pickOnPage(id);
    const mark = speechMarks.marks.find((m) => m.id === id);
    const at = mark && saidAt(mark.page, mark.quote);
    if (at) goToMoment(at.start, false);
  };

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

  // The links change when a comment or finding that mentions a document is written, edited or deleted, here or on
  // another screen: they are read again then, without reading the whole document.
  const [freshLinks, setFreshLinks] = useState<DocumentLink[] | null>(null);
  useEffect(() => setFreshLinks(null), [doc]);
  useEffect(
    () =>
      onProjectChanged(project.id, ['files'], () => {
        api.documentLinks(project.id, evidenceId).then(setFreshLinks, () => {});
      }),
    [project.id, evidenceId],
  );
  const links = (freshLinks ?? doc?.links ?? []).filter((l) => !gone.has(l.link.id));

  const startFinding = () => {
    if (!pending) return;
    setWriting({ page: pending.page, quote: pending.quote, inSpeech: pending.inSpeech });
    // The form is in the panel, so bring the panel back if it was put away.
    setPanel(true);
    setPending(null);
  };

  const startFact = () => {
    if (!pending?.quote) return;
    setDating({ page: pending.page, quote: pending.quote, inSpeech: pending.inSpeech });
    setPanel(true);
    setPending(null);
  };

  // Opened for words quoted from a speech transcript: go to the recording, at the moment they were said.
  const heard = useMemo(() => {
    const from = doc?.record.derivedFrom;
    if (!doc || doc.record.id !== evidenceId || from?.method !== 'speech-transcript') return null;
    if (!props.quote || !props.page || !doc.sections) return null;
    const at = speechMoment(rowsOf(doc.sections[props.page - 1] ?? ''), props.quote);
    return at ? { evidenceId: from.evidenceId, at: at.start } : null;
  }, [doc, evidenceId, props.quote, props.page]);
  const openRef = useRef(props.onOpen);
  openRef.current = props.onOpen;
  useEffect(() => {
    if (heard) openRef.current(heard.evidenceId, heard.at);
  }, [heard]);

  // Beside another document, what this one is goes up to the screen: its title for the top of it, and the facts its
  // own (i) shows. They are handed over again as they change (the page count, once the pages are known), and taken
  // back when the pane goes.
  const onFacts = embedded?.onFacts;
  const factsRecord = doc?.record;
  const factsTitle = doc?.note?.title;
  const factsPages = pdf?.numPages;
  const factsSections = doc?.kind === 'text' ? doc.sections?.length : undefined;
  const factsUnit = doc?.unit ?? 'section';
  const factsPart = doc?.partOf;
  useEffect(() => {
    if (!onFacts || !factsRecord) return;
    const length =
      factsPages !== undefined
        ? count(factsPages, 'page', 'pages')
        : factsSections !== undefined
          ? count(factsSections, factsUnit, `${factsUnit}s`)
          : '';
    onFacts({
      title: factsTitle || factsRecord.name,
      name: factsRecord.name,
      sha256: factsRecord.sha256,
      length:
        length && factsPart
          ? `${length} (${pagesText(factsPart.from, factsPart.to).toLowerCase()} of the file)`
          : length,
      ...(factsRecord.derivedFrom ? { madeBy: madeBy(factsRecord) } : {}),
    });
  }, [onFacts, factsRecord, factsTitle, factsPages, factsSections, factsUnit, factsPart]);
  useEffect(() => () => onFacts?.(null), [onFacts]);

  // Escape goes back to the project, and focus returns to whatever opened the document.
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || typingIn(e) || e.defaultPrevented) return;
      // Esc first leaves area drawing, then closes the document. Beside another document the screen around both closes it.
      if (drawingRef.current) {
        setDrawing(false);
        setPending(null);
        e.preventDefault();
        return;
      }
      if (!paned) closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (!paned) before?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- installed once; the handlers read current values through refs
  }, []);

  if (!doc || heard)
    return (
      // A pane beside another keeps to its own place while it opens, instead of covering both.
      <div className={`viewer${embedded ? ' embedded' : ''}`}>
        {reading ? (
          <Loading
            label="Reading the pages with text recognition"
            detail={`${ocrCount(reading) ?? 'This picture'} · it opens when the reading ends`}
            progress={reading.total > 1 ? reading.done / reading.total : null}
          />
        ) : (
          <Loading label="Opening the document…" />
        )}
      </div>
    );
  const { record } = doc;
  const frozenCopy = record.derivedFrom?.method === 'frozen-pdf';
  const canHear = !readOnly && !record.derivedFrom && SPOKEN.test(record.name);
  const canTranscribe = !readOnly && !record.derivedFrom && TRANSCRIBABLE.test(record.name);
  const canSplit = !readOnly && original;
  /** A PDF the recognizer read, an original or a part of one: it can be saved as a searchable PDF, by anyone who can open it. */
  const canSearchable =
    doc.kind === 'pdf' && Boolean(doc.ocrRead) && (standsAlone(record) || record.derivedFrom?.method === 'split-pdf');
  /** The part's pages in the file it was split from, for the lines that say where it sits. */
  const partOf = doc.partOf;
  const partPages = partOf ? pagesText(partOf.from, partOf.to).toLowerCase() : '';
  const canReadAgain = !readOnly && standsAlone(record) && READABLE_AGAIN.test(record.name);
  /** A transcript the app made, which can be deleted when it is wrong and nothing cites it. */
  const canDelete = !readOnly && canDeleteCopy(record);
  /** Confirms or rejects a proposed finding from its card here; every card of that finding then shows the decision. */
  const decide = readOnly
    ? null
    : (findingId: string) => (status: 'confirmed' | 'rejected') =>
        void ctx
          .act(() => api.setFindingStatus(findingId, status))
          .then((ok) => {
            if (ok) void load();
          });
  const editOf = readOnly
    ? null
    : (findingId: string) => () =>
        void api
          .listFindings(project.id)
          .then((all) => setChanging(all.find((f) => f.id === findingId) ?? null))
          .catch((err) => ctx.notify(errorText(err)));
  const deleteOf = readOnly
    ? null
    : (findingId: string) => () =>
        ctx
          .act(() => api.deleteFinding(findingId))
          .then((ok) => {
            if (ok) void load();
          });
  /** Props for a finding's card: confirm or reject it while proposed, change or delete it once decided. */
  const cardActions = (findingId: string) =>
    decide && editOf && deleteOf
      ? { onDecide: decide(findingId), onEdit: editOf(findingId), onDelete: deleteOf(findingId) }
      : {};
  /** What can be done to this document, in one menu at the head of its details. */
  const actions: OverflowItem[] = [
    ...(readOnly ? [] : [{ label: 'Edit details', icon: 'pencil' as const, onSelect: () => setEditing(true) }]),
    ...(canTranscribe
      ? [
          {
            label: 'Transcribe…',
            icon: 'ai' as const,
            hint: 'Have an AI model write it out in the layout of the original, as a PDF saved beside it',
            onSelect: () => {
              setTranscribeFrom(undefined);
              setTranscribing(true);
            },
          },
        ]
      : []),
    ...(canSplit
      ? [
          {
            label: 'Split into documents…',
            icon: 'layers' as const,
            hint: 'Look for the documents inside this file, and make each one a document of its own',
            onSelect: () => setSplitting(true),
          },
        ]
      : []),
    ...(canSearchable
      ? [
          {
            label: makingSearchable ? 'Saving searchable PDF…' : 'Save searchable PDF…',
            icon: 'search' as const,
            hint: 'Save this PDF where you choose with the words read by OCR laid over its pages as hidden text, so any PDF reader can search and copy it',
            disabled: makingSearchable || reading !== null,
            onSelect: () => void makeSearchable(),
          },
        ]
      : []),
    ...(canReadAgain
      ? [
          {
            label: rereading ? 'Reading again…' : 'Read again with text recognition',
            icon: 'eye' as const,
            hint: 'Throw away the words read from the pages and read them again with text recognition',
            disabled: rereading || reading !== null,
            apart: true,
            onSelect: () => void readAgain(),
          },
        ]
      : []),
  ];
  /** Findings that cite this transcript, or are about it: deleted with it. */
  const citingFindings = new Set([...doc.about, ...doc.citations].map((f) => f.findingId)).size;
  /** Deleted: beside its original, its pane closes and the original stays; on its own, the original opens in its place. */
  const afterDelete = () => {
    if (embedded) props.onClose();
    else props.onOpen(record.derivedFrom!.evidenceId);
  };
  const unsure = doc.unsurePages ?? [];
  /** Pages an earlier version of the app left unread, when it read at most 300 pages of a document. */
  const unreadScans = doc.unreadPages ?? [];
  /** A frame captured from a video: its notes are made on the video's own screen, not highlighted here. */
  const frame = doc.kind === 'image' && doc.grabs.length > 0;
  /** A picture file, which takes area highlights as a page does. */
  const picture = doc.kind === 'image' && !frame;
  /** What a text document's parts are called: sections, or pages when its text was read page by page. */
  const unit = doc.kind === 'text' ? (doc.unit ?? 'section') : 'page';
  const sheets = unit === 'sheet';
  const chosen = cell && cell.evidenceId === record.id ? cell : null;
  /** A highlight or citation chosen in the panel: its page is brought into view, or on a sheet its cells. */
  const show = (id: string, page: number) => {
    setActive(id);
    // A message of a long mailbox outside the stretch shown is brought into it first.
    if (windowed && stretchAt(page, stretchSize) !== shownFrom) {
      setSoughtMessage(page);
      setShownFrom(stretchAt(page, stretchSize));
      return;
    }
    if (!sheets) return goTo(page);
    setCell(null);
    setSought((s) => ({ id, n: (s?.n ?? 0) + 1 }));
  };
  /** Another stretch of a long mailbox's messages, shown from its first. */
  const showMessages = (from: number) => {
    setShownFrom(from);
    pages.current?.scrollTo({ top: 0 });
  };
  /** What the bar names on a workbook: the chosen cell, or the cells of the citation being looked at. */
  const citedCells = active?.startsWith('cite-') ? doc.citations[Number(active.slice(5))]?.cells : undefined;
  const named = chosen ? chosen.label : citedCells;
  /** The recording is shown with its speech transcript beside it. */
  const withSpeech = doc.media && speech && speechRows ? { speech, rows: speechRows } : null;
  /** Where a finding or fact being written takes its words from: the transcript beside the recording, or the document. */
  const quoted = (from: { inSpeech?: boolean }) =>
    from.inSpeech && speech
      ? { id: speech.record.id, name: speech.record.name, unit: speech.unit ?? 'section' }
      : { id: record.id, name: record.name, unit };
  const said = (page: number, quote: string) => {
    const at = saidAt(page, quote);
    return at ? `${clock(at.start)} in the transcript` : 'the transcript';
  };
  /** A sound recording that can be played here: its screen is a video's without the picture. */
  const sound = doc.kind === 'other' && Boolean(doc.media);
  /** A document whose own words or picture can be highlighted here. A recording is marked through its transcript. */
  const markable = doc.kind !== 'video' && !frame && !sound;
  /** The captured frame open over the player. The player stays until the frame is there to take its place. */
  const openFrame = openGrab === null ? undefined : doc.grabs.find((g) => g.id === openGrab);
  /** In a CiteSeal Cloud workspace: links to the document, at the page on screen, and to each highlight. */
  const cloudLinks = openLinks(ctx.state.sync);
  /** Changing or removing a highlight from its card in the panel. */
  const noteActions = (a: Annotation) => ({
    onSave: (patch: { comment?: string; color?: HighlightColor; tags?: string[] }) =>
      void save({
        id: a.id,
        evidenceId: editedOn(a),
        page: a.page,
        quote: a.quote,
        color: a.color,
        comment: a.comment,
        ...patch,
      }),
    onRemove: () => removeLater(a.id, 'Highlight removed.', () => api.removeAnnotation(project.id, a.id)),
  });
  const copies = fromCopies.filter((a) => !withSpeech || a.evidenceId !== speechId);

  const pageNav = pdf && pdf.numPages > 1 && (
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
        aria-label={`Page number, of ${pdf.numPages}`}
        title={`Page ${current} of ${pdf.numPages}`}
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
      <span className="muted small page-of">
        of {pdf.numPages}
        {partOf ? ` (page ${partOf.from + current - 1} of the file)` : ''}
      </span>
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
  );
  const zoomBox = pdf && (
    <div className="segmented" role="group" aria-label="Zoom">
      <button aria-label="Zoom out" title="Zoom out" onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}>
        −
      </button>
      {/* Named by the figure it shows, so the name read out is the one on the button. */}
      <button
        className="zoom-figure"
        aria-label={`${Math.round(zoom * 100)}%, back to actual size`}
        title="Back to actual size (100%)"
        onClick={() => setZoom(1)}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button aria-label="Zoom in" title="Zoom in" onClick={() => setZoom((z) => Math.min(2.4, z + 0.2))}>
        +
      </button>
    </div>
  );
  // What the header's buttons and a pane's menu both offer, said once.
  const canDraw = Boolean(pdf || picture) && !readOnly;
  const surface = picture ? 'picture' : 'page';
  const toolHint = (t: 'area' | 'point') =>
    t === 'area'
      ? drawing === 'area'
        ? 'Stop highlighting areas (Esc)'
        : `Highlight an area: drag a box on the ${surface}`
      : drawing === 'point'
        ? 'Stop placing points (Esc)'
        : `Place a numbered point: click a spot on the ${surface}`;
  const toggleTool = (t: 'area' | 'point') => {
    setDrawing((d) => (d === t ? false : t));
    setPending(null);
  };
  const EXPORT_HINT =
    'Save this document with its highlights, comments and findings as a PDF, or the comments and findings as a Word document';
  const partHint = partOf && `Open ${partOf.name}, the file this was split from, at the page you are on`;
  const openPartFile = () => partOf && props.onOpen(partOf.evidenceId, partOf.from + current - 1);

  /** Beside another document, the controls that stay in the pane's bar are the page and the zoom; the rest are one menu. */
  const menu: OverflowItem[] = [];
  if (frozenCopy)
    menu.push({
      label: 'Open the original',
      icon: 'arrow',
      onSelect: () => props.onOpen(record.derivedFrom!.evidenceId),
    });
  if (doc.frozenId)
    menu.push({ label: 'Open the frozen copy', icon: 'layers', onSelect: () => props.onOpen(doc.frozenId!) });
  if (partOf)
    menu.push({
      label: 'Open the file',
      icon: 'external',
      hint: partHint!,
      onSelect: openPartFile,
    });
  if (canDraw)
    menu.push(
      {
        label: drawing === 'area' ? 'Stop highlighting areas' : 'Highlight an area',
        icon: 'area',
        hint: toolHint('area'),
        onSelect: () => toggleTool('area'),
      },
      {
        label: drawing === 'point' ? 'Stop placing points' : 'Place a numbered point',
        icon: 'pin',
        hint: toolHint('point'),
        onSelect: () => toggleTool('point'),
      },
    );
  if (props.onBeside)
    menu.push({
      label: 'Side by side…',
      icon: 'columns',
      hint: 'Show this document beside another one, or beside itself, in place of the two shown now',
      onSelect: () => setChoosingBeside(true),
    });
  menu.push({
    label: 'Export…',
    icon: 'external',
    apart: menu.length > 0,
    hint: EXPORT_HINT,
    onSelect: () => setExporting(true),
  });
  const paneTools = embedded && (
    <>
      {embedded.barNav &&
        createPortal(
          <>
            {pageNav}
            {zoomBox}
            {/* A document of sections has no page buttons: its bar says where in it the pane is, which tells two
                places in one document apart. */}
            {!pdf && sectionCount && sectionCount > 1 ? (
              <span className="muted small pane-at">
                {doc.unit} {current} of {sectionCount}
              </span>
            ) : null}
          </>,
          embedded.barNav,
        )}
      {embedded.barMore &&
        createPortal(
          <>
            {/* A tool that is on is shown outside the menu, so it is not forgotten and can be put away at a press. */}
            {drawing && (
              <button
                className="icon-btn on"
                aria-pressed
                aria-label={drawing === 'area' ? 'Stop highlighting areas' : 'Stop placing points'}
                title={toolHint(drawing)}
                onClick={() => toggleTool(drawing)}
              >
                <Icon name={drawing === 'area' ? 'area' : 'pin'} />
              </button>
            )}
            <Overflow compact label={`More for ${embedded.role}`} items={menu} />
          </>,
          embedded.barMore,
        )}
    </>
  );
  return (
    <div className={`viewer${props.standalone && !embedded ? ' standalone' : ''}${embedded ? ' embedded' : ''}`}>
      {embedded ? (
        paneTools
      ) : (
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
              {cloudLinks && (
                <CopyDocumentLink href={openLink(project.id, { kind: 'document', id: record.id }, current)} />
              )}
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
              {partOf ? ` (${partPages} of the file)` : ''}
            </span>
          </div>
          {frozenCopy && (
            <button onClick={() => props.onOpen(record.derivedFrom!.evidenceId)}>Open the original</button>
          )}
          {record.derivedFrom?.method === 'speech-transcript' && (
            <button
              title="Open the recording this was written out from, with this transcript beside it"
              onClick={() => props.onOpen(record.derivedFrom!.evidenceId)}
            >
              Open the recording
            </button>
          )}
          {doc.frozenId && <button onClick={() => props.onOpen(doc.frozenId!)}>Open the frozen copy</button>}
          {partOf && (
            <button title={partHint} onClick={openPartFile}>
              Open the file
            </button>
          )}
          {parsed && !embedded && props.onBeside && (
            <button
              title={
                parsed.isVersion
                  ? 'Show the original beside this, scrolled together'
                  : 'Show its transcription beside it, scrolled together'
              }
              onClick={() =>
                props.onBeside!({
                  left: parsed.original,
                  right: parsed.isVersion ? record.id : parsed.versions[0].id,
                  versions: parsed.versions,
                  start: parsed.isVersion ? 'right' : 'left',
                  ...(current > 1 ? { page: current } : {}),
                })
              }
            >
              {parsed.isVersion ? 'View original' : 'View transcript'}
            </button>
          )}
          {props.onBeside && (
            <button
              className="icon-btn"
              aria-label="Side by side…"
              title="Show another document beside this one, or this one twice"
              onClick={() => setChoosingBeside(true)}
            >
              <Icon name="columns" />
            </button>
          )}
          {pageNav}
          {canDraw && (
            <>
              <button
                className={`icon-btn${drawing === 'area' ? ' on' : ''}`}
                aria-pressed={drawing === 'area'}
                aria-label="Highlight an area"
                title={toolHint('area')}
                onClick={() => toggleTool('area')}
              >
                <Icon name="area" />
              </button>
              <button
                className={`icon-btn${drawing === 'point' ? ' on' : ''}`}
                aria-pressed={drawing === 'point'}
                aria-label="Place a numbered point"
                title={toolHint('point')}
                onClick={() => toggleTool('point')}
              >
                <Icon name="pin" />
              </button>
            </>
          )}
          {sheets && (
            <>
              {named && (
                <output className="name-box" aria-label="Cells" title={chosen?.formula ?? named}>
                  <span>{named}</span>
                  {chosen?.formula !== undefined && <code>{chosen.formula}</code>}
                </output>
              )}
              <button
                aria-pressed={wrap}
                title={wrap ? 'Show each cell on one line' : 'Show each cell in full, on as many lines as it takes'}
                onClick={toggleWrap}
              >
                Wrap text
              </button>
            </>
          )}
          {zoomBox}
          <button title={EXPORT_HINT} onClick={() => setExporting(true)}>
            Export…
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
      )}

      {doc.notice && (
        <div className="banner viewer-notice" role="status">
          {doc.notice}
        </div>
      )}
      <div className={`viewer-body${panel && !embedded ? '' : ' no-panel'}`}>
        <div
          className={`viewer-pages${withSpeech ? ' with-speech' : ''}${sheets ? ' sheets' : ''}`}
          ref={pages}
          onScroll={(e) => {
            follow(e.currentTarget, scrolled);
            trackPage();
          }}
        >
          {doc.email && doc.kind !== 'pdf' && (
            <ThreadBar email={doc.email} pdf={false} showing={showing} onShow={setShowing} whole={doc.mailbox} />
          )}
          {doc.chat && doc.kind === 'text' && <ChatBar chat={doc.chat} />}
          {doc.kind === 'pdf' &&
            pdf &&
            Array.from({ length: pdf.numPages }, (_, i) => (
              <PdfPage
                key={i + 1}
                pdf={pdf}
                n={i + 1}
                scale={base * zoom}
                ratio={ratio}
                width={firstWidth * base * zoom}
                marks={marksByPage.get(i + 1) ?? NO_MARKS}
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
            sheets &&
            (doc.sections ?? []).map((text, i) => (
              <SheetSection
                key={i + 1}
                n={i + 1}
                text={text}
                marks={marksByPage.get(i + 1) ?? NO_MARKS}
                active={active}
                wrap={wrap}
                current={chosen?.page === i + 1 ? chosen.ref : null}
                seek={sought}
                onPick={pickOnPage}
                onCell={(picked) => setCell({ ...picked, evidenceId: record.id })}
                onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
              />
            ))}
          {windowed > 0 && !longChat && <MailboxWindow from={shownFrom} total={windowed} onShow={showMessages} />}
          {windowed > 0 && stretchHere !== shownFrom && (
            <Loading
              label={`Reading messages ${(shownFrom + 1).toLocaleString('en-US')} to ${Math.min(windowed, shownFrom + MAILBOX_WINDOW).toLocaleString('en-US')}…`}
            />
          )}
          {doc.kind === 'text' &&
            doc.email &&
            stretchHere === shownFrom &&
            (doc.sections ?? []).map((text, i) =>
              windowed && (i < shownFrom || i >= shownFrom + MAILBOX_WINDOW) ? null : (
                <EmailSection
                  key={i + 1}
                  n={i + 1}
                  unit={unit}
                  text={text}
                  thread={doc.email!.thread}
                  // A mailbox shows each message's attachments on its own page; an email, its one message's.
                  attachments={doc.email!.attachments.filter((a) => a.message === (unit === 'message' ? i : 0))}
                  marks={marksByPage.get(i + 1) ?? NO_MARKS}
                  active={active}
                  onPick={pickOnPage}
                  onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
                  onAttachment={(part) =>
                    void api
                      .openEmailAttachment(project.id, record.id, part)
                      .then((id) => props.onOpen(id))
                      .catch((err) => ctx.notify(errorText(err)))
                  }
                />
              ),
            )}
          {windowed > 0 && !longChat && <MailboxWindow from={shownFrom} total={windowed} onShow={showMessages} />}
          {longChat && <ChatWindow from={shownFrom} total={windowed} unit={unit} onShow={showMessages} />}
          {doc.kind === 'text' &&
            doc.chat &&
            !doc.email &&
            (doc.sections ?? []).map((text, i) =>
              windowed && (i < shownFrom || i >= shownFrom + CHAT_WINDOW) ? null : (
                <ChatSection
                  key={i + 1}
                  n={i + 1}
                  unit={unit}
                  text={text}
                  chat={doc.chat!}
                  marks={marksByPage.get(i + 1) ?? NO_MARKS}
                  active={active}
                  onPick={pickOnPage}
                  onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
                  onAttachment={(a) =>
                    void (
                      a.evidenceId
                        ? Promise.resolve(a.evidenceId)
                        : api.openSourceFile(project.id, a.file!.sourceId, a.file!.fileRef)
                    )
                      .then((id) => props.onOpen(id))
                      .catch((err) => ctx.notify(errorText(err)))
                  }
                />
              ),
            )}
          {longChat && <ChatWindow from={shownFrom} total={windowed} unit={unit} onShow={showMessages} />}
          {doc.kind === 'text' &&
            !sheets &&
            !doc.email &&
            !doc.chat &&
            (doc.sections ?? []).map((text, i) => (
              <TextSection
                key={i + 1}
                n={i + 1}
                unit={unit}
                text={text}
                marks={marksByPage.get(i + 1) ?? NO_MARKS}
                active={active}
                markdown={/\.(md|markdown)$/i.test(doc.record.name)}
                onCite={props.onOpen}
                onPick={pickOnPage}
                onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at })}
              />
            ))}
          {doc.kind === 'video' && (
            <div className="video-stage">
              <div className="stage-view">
                {/* Kept in place while a captured frame is open over it, so it is where it was left. */}
                <video
                  ref={video}
                  src={media}
                  controls
                  preload="metadata"
                  crossOrigin="anonymous"
                  hidden={Boolean(openFrame)}
                  onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
                  onSeeked={(e) => setNow(e.currentTarget.currentTime)}
                  onError={() =>
                    ctx.notify(
                      'This video cannot be played here. Its format may be one the app cannot decode; it is still fingerprinted and recorded.',
                    )
                  }
                />
                {openFrame && (
                  <FrameStage
                    grab={openFrame}
                    picture={pictures[openFrame.id]}
                    readOnly={readOnly}
                    hot={hotNote}
                    fresh={focusNote}
                    onPick={pickNote}
                    onAdd={(x, y) => {
                      const id = `fn_${Date.now().toString(36)}`;
                      setFocusNote(id);
                      void saveGrab(openFrame.id, { notes: [...openFrame.notes, { id, x, y, text: '' }] });
                    }}
                  />
                )}
                {/* The shutter: a brief flash over the picture as the frame is taken. */}
                {shutter > 0 && <span key={shutter} className="shutter" aria-hidden="true" />}
              </div>
              <div className="video-bar">
                {openFrame ? (
                  <button onClick={() => setOpenGrab(null)}>Back to the video</button>
                ) : (
                  !readOnly && (
                    <button
                      id="capture-frame"
                      className="primary"
                      disabled={!doc.media}
                      onClick={() => {
                        setShutter((n) => n + 1);
                        void capture();
                      }}
                    >
                      Capture this frame
                    </button>
                  )
                )}
                {!openFrame && canHear && (
                  <button id="transcribe-speech" onClick={() => setHearing(true)}>
                    Transcribe speech…
                  </button>
                )}
                {!openFrame && withSpeech && (
                  <button
                    id="subtitles"
                    aria-pressed={subtitles}
                    title="Show the speech transcript's lines over the video as they are said"
                    onClick={() => setSubtitles(!subtitles)}
                  >
                    {subtitles ? 'Hide subtitles' : 'Show subtitles'}
                  </button>
                )}
                <span className="muted small">
                  {openFrame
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
                <FrameStage
                  grab={doc.grabs[0]}
                  picture={doc.image}
                  readOnly
                  hot={hotNote}
                  onPick={pickNote}
                  onAdd={() => {}}
                />
              ) : (
                <PictureAreas
                  src={doc.image}
                  alt={record.name}
                  marks={marksByPage.get(1) ?? NO_MARKS}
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
          {sound && (
            <div className="video-stage">
              <audio
                ref={audio}
                src={media}
                controls
                preload="metadata"
                onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
                onSeeked={(e) => setNow(e.currentTarget.currentTime)}
                onError={() =>
                  ctx.notify(
                    'This recording cannot be played here. Its format may be one the app cannot decode; it is still fingerprinted and recorded.',
                  )
                }
              />
              <div className="video-bar">
                {canHear && (
                  // The one thing to do with a recording that has no transcript yet.
                  <button
                    id="transcribe-speech"
                    className={doc.speechId ? undefined : 'primary'}
                    onClick={() => setHearing(true)}
                  >
                    Transcribe speech…
                  </button>
                )}
                <span className="muted small">
                  At {clock(now)}.
                  {withSpeech &&
                    !readOnly &&
                    ' Highlights, findings and facts are made on the transcript, and keep the time the words were said.'}
                </span>
              </div>
            </div>
          )}
          {(sound || doc.kind === 'video') && doc.media && !doc.speechId && (
            <section className="spoken-pane none" aria-label="Speech transcript">
              <div className="spoken-pane-head">
                <div>
                  <h2>Speech transcript</h2>
                  <span className="muted small">
                    {canHear
                      ? 'What is said has not been written out yet. Press Transcribe speech… and the transcript is shown here, with a time on every line, following the recording as it plays.'
                      : 'What is said in this recording has not been written out.'}
                  </span>
                </div>
              </div>
            </section>
          )}
          {withSpeech && (
            <SpeechPane
              pane={speechPane}
              name={withSpeech.speech.record.name}
              rows={withSpeech.rows}
              marks={speechMarks.byPage}
              active={active}
              // With a captured frame open, the line marked is the one being said at the frame's moment.
              now={openFrame ? openFrame.atSeconds : now}
              readOnly={readOnly}
              onScroll={() => {
                if (speechPane.current) follow(speechPane.current, speechScrolled, true);
              }}
              onOpen={() => props.onOpen(withSpeech.speech.record.id)}
              onSeek={(seconds) => goToMoment(seconds, true)}
              onPick={pickInSpeech}
              onSelect={(page, quote, at) => !readOnly && setPending({ page, quote, ...at, inSpeech: true })}
            />
          )}
          {doc.kind === 'other' &&
            !doc.media &&
            (doc.passwordRequired ? (
              // A document saved with a password to open asks for it, and is shown once it is given.
              <UnlockDocument project={project} record={record} onOpened={() => void load()} />
            ) : (
              <div className="viewer-empty">
                <h2 className="display">This file cannot be shown here</h2>
                <p className="muted">
                  It is fingerprinted and recorded, and the assistant can inspect its metadata, but it has no text or
                  pages to mark.
                </p>
              </div>
            ))}
          {transcribing && (
            <TranscribeDialog
              ctx={ctx}
              project={project}
              record={record}
              from={transcribeFrom}
              onClose={() => setTranscribing(false)}
              onDone={(id) => {
                setTranscribing(false);
                props.onOpen(id);
              }}
            />
          )}
          {!readOnly && <HighlightTagList tags={tagChoices} />}
          {choosingBeside && (
            <BesideChooser
              name={doc.note?.title || record.name}
              fileKey={doc.fileKey}
              files={() => api.listFileIndex(project.id).then((index) => [...index.files, ...index.others])}
              onClose={() => setChoosingBeside(false)}
              onSame={() => {
                setChoosingBeside(false);
                props.onBeside?.({
                  kind: 'pair',
                  left: record.id,
                  right: record.id,
                  versions: [],
                  start: 'left',
                  pages: { left: current, right: current },
                });
              }}
              onFile={async (f) => {
                try {
                  const other = await api.openSourceFile(project.id, f.sourceId, f.fileRef);
                  setChoosingBeside(false);
                  props.onBeside?.({
                    kind: 'pair',
                    left: record.id,
                    right: other,
                    versions: [],
                    start: 'left',
                    pages: { left: current },
                  });
                } catch (err) {
                  return `${f.name} could not be opened: ${errorText(err)}`;
                }
              }}
            />
          )}
          {exporting && (
            <ExportChoices<'pdf' | 'docx'>
              ctx={ctx}
              title="Export comments"
              choices={[
                {
                  format: 'pdf',
                  title: 'PDF',
                  busyTitle: 'Preparing the PDF…',
                  text:
                    doc.kind === 'pdf'
                      ? 'The document’s own pages with each highlight drawn in place and numbered, then the comments and findings. A scan goes out with its text searchable.'
                      : 'The comments and findings, with the document’s fingerprint. The document itself is not included.',
                  saved: 'PDF saved',
                },
                {
                  format: 'docx',
                  title: 'Word document',
                  busyTitle: 'Writing the document…',
                  text: 'The comments and findings to edit or paste from, with the document’s fingerprint. The document’s pages are not included.',
                  saved: 'Word document saved',
                },
              ]}
              save={exportComments}
              note="Each export is noted in the audit log with the file's fingerprint."
              onClose={() => setExporting(false)}
            />
          )}
          {splitting && (
            <SplitReview
              ctx={ctx}
              project={project}
              record={record}
              pdf={pdf}
              onClose={() => setSplitting(false)}
              onOpen={(id) => {
                setSplitting(false);
                props.onOpen(id);
              }}
              onDone={(made) => {
                setSplitting(false);
                setPartsKey((k) => k + 1);
                void load();
                ctx.notify(`${record.name} was split into ${count(made.length, 'document', 'documents')}.`, 'info');
              }}
            />
          )}
          {hearing && (
            <SpeechDialog
              ctx={ctx}
              project={project}
              record={record}
              onClose={() => setHearing(false)}
              onDone={() => {
                // The new transcript takes its place beside the recording.
                setHearing(false);
                void load();
              }}
            />
          )}
        </div>

        <PanelSlot embedded={embedded}>
          <aside
            ref={panelBox}
            className="viewer-side"
            id={embedded ? `review-panel-${embedded.side}` : 'review-panel'}
            hidden={!panel}
          >
            {embedded && <p className="panel-for small">Details of {embedded.role}</p>}
            <div className="row between">
              <h2>File details</h2>
              <div className="row">
                {actions.length > 0 && !editing && (
                  <Overflow label="Actions on this document" text="Actions" items={actions} />
                )}
              </div>
            </div>
            {partOf && (
              <p className="small">
                This document is {partPages} of{' '}
                <button
                  className="doc-link"
                  title="Open the file at the first of these pages"
                  onClick={() => props.onOpen(partOf.evidenceId, partOf.from)}
                >
                  {partOf.name}
                </button>
                .{partOf.from !== partOf.to ? ` Its page 1 is page ${partOf.from} there.` : ''}
              </p>
            )}
            {canSplit && (doc.holdsDocuments ?? 0) > parts.length && (
              <div className="banner info row between">
                <span>This file looks like it holds {doc.holdsDocuments} documents.</span>
                <button className="small" onClick={() => setSplitting(true)}>
                  Review
                </button>
              </div>
            )}
            {parts.length > 0 && (
              <>
                <h2>Documents in this file</h2>
                <p className="muted small">
                  {count(parts.length, 'document was', 'documents were')} split from this file.
                </p>
                {parts.map((e) => (
                  <div key={e.id}>
                    <button className="doc-link" title="Open" onClick={() => props.onOpen(e.id)}>
                      {e.name}
                    </button>
                    <div className="muted small">{derivedKind(e)}</div>
                  </div>
                ))}
              </>
            )}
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

            {(unsure.length > 0 || unreadScans.length > 0 || reading) && (
              <>
                <h2>Text recognition</h2>
                {reading && (
                  <p className="muted small" role="status">
                    Reading the pages now
                    <span aria-hidden="true">{ocrCount(reading) ? ` · ${ocrCount(reading)}` : ''}</span>. What it is
                    unsure of is listed here when it ends.
                  </p>
                )}
                {unsure.length > 0 && (
                  <p className="muted small">
                    Text recognition was unsure of {count(unsure.length, 'page', 'pages')} (
                    <PagesNamed pages={unsure} onGo={goTo} />
                    ). The words it read there may be wrong.
                  </p>
                )}
                {unreadScans.length > 0 && !reading && (
                  <p className="muted small">
                    Text recognition has not read {unreadScans.length === 1 ? 'page' : 'pages'} {pageSpans(unreadScans)}
                    : an earlier version of the app read at most 300 pages of a document. They show the text the file
                    holds of its own, which can be wrong or empty.{' '}
                    {canReadAgain
                      ? 'Read again with text recognition reads every page.'
                      : partOf
                        ? 'Reading the file it was split from again reads every page.'
                        : ''}
                  </p>
                )}
                <div className="row">
                  {unsure.length > NAMED && (
                    <button
                      className="small"
                      onClick={() => goTo(unsure.find((n) => n > current) ?? unsure[0])}
                      title="Go to the next page text recognition was unsure of"
                    >
                      Next unsure page
                    </button>
                  )}
                  {unsure.length > 0 && canTranscribe && (
                    <button
                      className="small"
                      title="Have an AI model that reads pictures write the pages out"
                      onClick={() => {
                        setTranscribeFrom('pictures');
                        setTranscribing(true);
                      }}
                    >
                      Have a model read this document
                    </button>
                  )}
                </div>
              </>
            )}

            {canDelete && (
              <>
                <h2>This {copyNoun(record)}</h2>
                <p className="muted small">
                  {record.derivedFrom?.method === 'ocr-text' ? 'Text recognition' : madeBy(record) || 'The app'} made it
                  from the original.
                  {record.derivedFrom?.method !== 'speech-transcript' &&
                    " A finding made here is recorded on the original's same page, so its quote has to read the same there."}{' '}
                  If it is wrong (blank or garbled pages, the wrong document), delete it and make it again.
                </p>
                <div className="row">
                  <DeleteCopy
                    ctx={ctx}
                    project={project}
                    record={record}
                    findings={citingFindings}
                    className="small"
                    label={`Delete this ${copyNoun(record)}…`}
                    onDeleted={afterDelete}
                  />
                </div>
              </>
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
            {!linking && links.length === 0 && (
              <p className="muted small">
                {readOnly ? 'This file is not linked to any other.' : 'Not linked to any other file yet.'}
              </p>
            )}
            {links.map((l) => (
              <LinkCard
                key={l.link.id}
                l={l}
                readOnly={readOnly}
                by={name(l.link.by)}
                fresh={freshLink === l.link.id}
                opening={openingLinked}
                onOpen={(f) => void openLinked(f, l.link.id)}
                onOpenPlace={(m) => props.onOpen(m.evidenceId, m.page ?? m.atSeconds)}
                onRemove={() =>
                  removeLater(l.link.id, 'Link removed.', () => api.removeFileLink(project.id, l.link.id))
                }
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
                about={quoted(writing).name}
                unit={quoted(writing).unit}
                page={writing.page}
                quote={writing.quote}
                onCancel={() => setWriting(null)}
                onSave={async (f) => {
                  const saved = await ctx.act(() =>
                    api.addFinding(project.id, {
                      ...f,
                      citations: writing.quote
                        ? [{ evidenceId: quoted(writing).id, page: writing.page!, quote: writing.quote }]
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
            {!writing &&
              doc.about.length === 0 &&
              doc.citations.length === 0 &&
              !withSpeech?.speech.citations.length && (
                <p className="muted small">
                  {readOnly
                    ? 'No finding is about this document yet.'
                    : doc.kind === 'pdf' || doc.kind === 'text'
                      ? 'Select words in the document to write a finding that quotes them, or add one about the document as a whole.'
                      : withSpeech
                        ? 'Select words in the transcript to write a finding that quotes them, or add one about this file as a whole.'
                        : 'Add a finding about this file as a whole.'}
                </p>
              )}
            {changing && (
              <FindingBox
                docs={others}
                about={record.name}
                unit={unit}
                editing={changing}
                onCancel={() => setChanging(null)}
                onSave={async (f) => {
                  const saved = await ctx.act(() => api.editFinding(changing.id, f));
                  if (saved) {
                    setChanging(null);
                    void load();
                  }
                }}
              />
            )}
            {doc.about.map((f) => (
              <CitedCard
                key={f.findingId}
                id={`about-${f.findingId}`}
                active={active}
                status={f.status}
                where="the whole document"
                {...cardActions(f.findingId)}
              >
                <span>{f.title}</span>
              </CitedCard>
            ))}
            {doc.citations.map((c, i) => (
              <CitedCard
                key={i}
                id={`cite-${i}`}
                active={active}
                status={c.status}
                where={`${unit} ${c.page}${c.cells ? `, ${c.cells}` : ''}`}
                onClick={() => show(`cite-${i}`, c.page)}
                {...cardActions(c.findingId)}
              >
                <span className="hl-note-quote">“{c.quote}”</span>
                <span className="muted small">{c.title}</span>
              </CitedCard>
            ))}
            {withSpeech?.speech.citations.map((c, i) => (
              <CitedCard
                key={`speech-${i}`}
                id={`speech-cite-${i}`}
                active={active}
                status={c.status}
                where={said(c.page, c.quote)}
                onClick={() => showSaid(`speech-cite-${i}`, c.page, c.quote)}
                {...cardActions(c.findingId)}
              >
                <span className="hl-note-quote">“{c.quote}”</span>
                <span className="muted small">{c.title}</span>
              </CitedCard>
            ))}

            <h2>Chronology</h2>
            {dating && (
              <FactBox
                quote={dating.quote}
                page={dating.page}
                unit={quoted(dating).unit}
                onCancel={() => setDating(null)}
                onSave={async (input) => {
                  try {
                    const saved = await api.addFact(project.id, {
                      ...input,
                      citations: [{ evidenceId: quoted(dating).id, page: dating.page, quote: dating.quote }],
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
            {!dating && doc.facts.length === 0 && !withSpeech?.speech.facts.length && (
              <p className="muted small">
                {!readOnly && withSpeech
                  ? 'Select the words in the transcript that show an event and press Add to chronology.'
                  : readOnly || !(doc.kind === 'pdf' || doc.kind === 'text')
                    ? 'No fact in the chronology quotes this document.'
                    : 'Select the words that show an event and press Add to chronology.'}
              </p>
            )}
            {doc.facts.map((f, i) => (
              <CitedCard
                key={`${f.factId}-${i}`}
                id={`fact-${f.factId}`}
                active={active}
                status={f.status}
                where={`${factWhen(f)} · ${unit} ${f.page}`}
                onClick={() => {
                  setActive(`fact-${f.factId}`);
                  goTo(f.page);
                }}
              >
                <span>{f.statement}</span>
                <span className="hl-note-quote">“{f.quote}”</span>
              </CitedCard>
            ))}
            {withSpeech?.speech.facts.map((f, i) => (
              <CitedCard
                key={`speech-${f.factId}-${i}`}
                id={`speech-fact-${f.factId}`}
                active={active}
                status={f.status}
                where={`${factWhen(f)} · ${said(f.page, f.quote)}`}
                onClick={() => showSaid(`speech-fact-${f.factId}`, f.page, f.quote)}
              >
                <span>{f.statement}</span>
                <span className="hl-note-quote">“{f.quote}”</span>
              </CitedCard>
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
                    sha256={g.frameSha256}
                    docs={others}
                    focusNote={focusNote}
                    hot={hotNote}
                    onHot={setHotNote}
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
                    onRemove={() => {
                      setOpenGrab(null);
                      removeLater(g.id, 'Frame removed.', () => api.removeFrameGrab(project.id, g.id));
                    }}
                  />
                ))}
              </>
            )}

            {markable && <h2>Highlights and comments</h2>}
            {markable && here.length === 0 && copies.length === 0 && (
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
                onPick={() => show(a.id, a.page)}
                {...noteActions(a)}
                link={cloudLinks ? openLink(project.id, { kind: 'highlight', id: a.id }) : undefined}
                where={picture ? 'the picture' : `${unit} ${a.page}`}
                links={linksOf(a)}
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
            {withSpeech && <h2>Highlights on the transcript</h2>}
            {withSpeech && onSpeech.length === 0 && (
              <p className="muted small">
                {readOnly
                  ? 'Nothing has been highlighted in the transcript.'
                  : 'Select words in the transcript to highlight them. The highlight keeps the time they were said.'}
              </p>
            )}
            {withSpeech &&
              onSpeech.map((a) => (
                <Note
                  key={a.id}
                  a={a}
                  active={active === a.id}
                  readOnly={readOnly}
                  by={name(a.by)}
                  docs={others}
                  onOpen={props.onOpen}
                  onPick={() => showSaid(a.id, a.page, a.quote)}
                  {...noteActions(a)}
                  link={cloudLinks ? openLink(project.id, { kind: 'highlight', id: a.id }) : undefined}
                  where={said(a.page, a.quote)}
                  links={linksOf(a)}
                  thread={threadOf(
                    { kind: 'annotation', id: a.id },
                    a.resolved,
                    `the highlight at ${said(a.page, a.quote)}`,
                    openingOf(a),
                  )}
                />
              ))}
            {copies.length > 0 && <h2>Marked on a frozen copy of this document</h2>}
            {copies.map((a) => (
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
        </PanelSlot>
      </div>

      {pending && !pending.away && (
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

/** A passage a finding cites or a fact quotes, in the panel: where it is and its status, then what is said of it. */
function CitedCard(props: {
  id: string;
  active: string | null;
  status: string;
  where: string;
  /** Goes to where it quotes; absent for a finding about the document as a whole. */
  onClick?(): void;
  /** A proposed finding can be confirmed or rejected here, as on the Findings tab. */
  onDecide?(status: 'confirmed' | 'rejected'): void;
  /** A decided one can be changed, or deleted. */
  onEdit?(): void;
  onDelete?(): Promise<unknown>;
  children: ReactNode;
}) {
  const head = (
    <>
      <span className="hl-note-where">
        {props.status === 'confirmed' && <SealCheck size={13} />} {props.where} · {props.status}
      </span>
      {props.children}
    </>
  );
  return (
    <div className={`hl-note cited${props.active === props.id ? ' active' : ''}`} data-mark={props.id}>
      {props.onClick ? (
        <button className="cited-open" onClick={props.onClick}>
          {head}
        </button>
      ) : (
        <div className="cited-open">{head}</div>
      )}
      {props.onDecide && props.status === 'proposed' && (
        <div className="hl-note-tools cited-decide">
          <button className="small" onClick={() => props.onDecide!('rejected')}>
            Reject
          </button>
          <button className="primary small" onClick={() => props.onDecide!('confirmed')}>
            Confirm
          </button>
        </div>
      )}
      {props.status !== 'proposed' && (props.onEdit || props.onDelete) && (
        <div className="hl-note-tools cited-decide">
          {props.onDelete && (
            <ConfirmButton
              className="small"
              label="Delete"
              title="Delete this finding?"
              confirm="Delete finding"
              onConfirm={props.onDelete}
            >
              <p>It goes from the project: from Findings, from this document and from the reports.</p>
              <p className="muted small">
                The audit log keeps it whole, with who deleted it. This cannot be undone. To set it aside instead, leave
                it rejected.
              </p>
            </ConfirmButton>
          )}
          {props.onEdit && (
            <button className="small" onClick={props.onEdit}>
              Edit
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Copies a CiteSeal Cloud link to the document at the page on screen, which a teammate's phone or tablet opens. */
function CopyDocumentLink({ href }: { href: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="icon-btn ghost small-icon"
      aria-label={copied ? 'Link copied' : 'Copy a link to this page'}
      title="Copy a link to this page for a teammate. On a phone or tablet with the CiteSeal app, it opens there."
      onClick={() =>
        void navigator.clipboard.writeText(href).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      <Icon name={copied ? 'check' : 'link'} size={14} />
    </button>
  );
}
