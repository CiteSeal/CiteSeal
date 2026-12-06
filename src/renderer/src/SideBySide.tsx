import { type CSSProperties, Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { CopyButton, Icon, InfoPop, InfoTip } from './ui';
import { clampSplit, DIVIDER, HALF, MIN_PANE, nudgeSplit, splitAtPointer, storedSplit } from './paneLayout';
import { recall, remember, REVIEW_PANEL_KEY, typingIn } from './remembered';
import { type Side, useLinkedScroll } from './useLinkedScroll';
import type { ParsedVersion } from './parsedVersions';
import { Picker } from './Picker';

/** What a pane says of its document, for the title at the top of the screen and for the (i) in its own bar. */
export interface PaneFacts {
  /** What the document is called: its title when it has one, else its file name. */
  title: string;
  name: string;
  sha256: string;
  /** How long it is, in its own words: "8 pages", "3 sections". */
  length: string;
  /** For a document the app made from another: who or what made it. */
  madeBy?: string;
}

/** What a document screen shown as one of the two panes is told, to take its place among them. */
export interface Embedded {
  side: Side;
  /** What this pane's document is called in the words of the screen: "the original", "the transcription". */
  role: string;
  /** Whether this pane was touched last: its details are the ones in the side panel. */
  active: boolean;
  /** Where its details panel is drawn: one column beside both panes, shared. Null until that column exists. */
  panelHost: HTMLElement | null;
  /** Whether the side panel is shown at all, and a way to show or put it away. */
  panel: boolean;
  setPanel(shown: boolean): void;
  /** Hands over the element this pane's pages scroll in, so the other pane can follow it. */
  onScroller(el: HTMLElement | null): void;
  /**
   * Hands over which page of the original each page of this pane's document says it is, when it says (a transcript's
   * "page 4 of the original" lines), one entry a page, so the other pane can be kept level with them.
   */
  onMarks(marks: (number | null)[] | null): void;
  /** Where the pane's page and zoom controls, and its menu, are drawn: in its bar, which the screen draws. */
  barNav: HTMLElement | null;
  barMore: HTMLElement | null;
  /** Hands over what the pane's document is, to be named at the top and in its bar. */
  onFacts(facts: PaneFacts | null): void;
}

const KEY = 'citeseal:side-by-side';

/** Below this, two panes of any use do not fit. */
const NARROW = 640;
/** Below this, the details panel is laid over the panes instead of beside them. */
const TIGHT = 1000;
/**
 * Below this, a pane's bar puts its page and zoom controls on a second row, under the name and the menu: the name, the
 * (i), "Details shown", page, zoom, menu and close do not fit in one.
 */
const ONE_ROW = 540;
/**
 * How the bar of a pane this wide fits what it holds: on one row, or the page and zoom controls on a row of their own
 * ("stacked"); and once they start to run out of room, the page count ("of 1116") and then the zoom figure ("100%")
 * left out, so the name and the buttons keep theirs ("tight", "tighter"). On one row the name shares the row, so
 * that comes sooner.
 */
export function barRoom(width: number, chooser: boolean, nameless = false): string {
  // A bar with no name (one document shown twice) keeps its place and buttons on one row far longer.
  const oneRow = nameless ? ONE_ROW_NAMELESS : chooser ? ONE_ROW_CHOOSER : ONE_ROW;
  const stacked = width < oneRow;
  // On a row of their own the controls run short only in a narrow pane; on one row, sooner.
  const [tight, tighter] = stacked ? [400, 360] : [oneRow + 180, oneRow + 100];
  return [stacked && 'stacked', width < tight && 'tight', width < tighter && 'tighter'].filter(Boolean).join(' ');
}
/** The same, for the right pane when it has a list to choose a transcription from, which wants room to be read. */
const ONE_ROW_CHOOSER = 620;
const ONE_ROW_NAMELESS = 300;

/**
 * Two document screens and a divider between them: a document beside its transcription, scrolled together; or, as
 * `pair`, any two documents, or one document twice, each scrolled on its own until they are linked.
 */
export function SideBySide(props: {
  mode?: 'version' | 'pair';
  /** A pair that is one document shown twice. */
  same?: boolean;
  /** The side the person started from: its details are shown first. */
  start: Side;
  /** The versions the right pane can show, and the one it shows now. */
  versions: ParsedVersion[];
  right: string;
  onRight(id: string): void;
  /** Close a pane, leaving the other as a document screen of its own, at the page given. */
  onClosePane(side: Side, page?: number): void;
  /** Leave the side-by-side view for the project. */
  onBack(): void;
  standalone?: boolean;
  /** One of the two document screens. */
  pane(side: Side, embedded: Embedded): ReactNode;
}) {
  const [split, setSplit] = useState(() => storedSplit(recall(KEY)));
  const [active, setActive] = useState<Side>(props.start);
  const pairMode = props.mode === 'pair';
  // Two different documents rarely match page for page; one document twice is shown to see two places at once.
  const [linked, setLinked] = useState(!pairMode);
  const [panel, setPanel] = useState(() => {
    // Two panes and a panel need room: in a window not wide, the details start put away and open when something is marked.
    if (typeof matchMedia === 'function' && !matchMedia('(min-width: 1400px)').matches) return false;
    return recall(REVIEW_PANEL_KEY) !== 'hidden';
  });
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [navLeft, setNavLeft] = useState<HTMLElement | null>(null);
  const [navRight, setNavRight] = useState<HTMLElement | null>(null);
  const [moreLeft, setMoreLeft] = useState<HTMLElement | null>(null);
  const [moreRight, setMoreRight] = useState<HTMLElement | null>(null);
  const [facts, setFacts] = useState<Record<Side, PaneFacts | null>>({ left: null, right: null });
  const factsLeft = useCallback((f: PaneFacts | null) => setFacts((all) => ({ ...all, left: f })), []);
  const factsRight = useCallback((f: PaneFacts | null) => setFacts((all) => ({ ...all, right: f })), []);
  const [width, setWidth] = useState(Infinity);
  /** How wide the two panes together are, which the divider's share is of. */
  const [room, setRoom] = useState(1200);
  const root = useRef<HTMLDivElement>(null);
  const panes = useRef<HTMLDivElement>(null);
  const { attachLeft, attachRight, matched, pageOf, marksLeft, marksRight } = useLinkedScroll(linked);

  useEffect(() => {
    const el = root.current;
    const both = panes.current;
    if (!el || !both || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // A box with no width is not laid out (hidden, or no screen): it is not taken for a narrow one.
      setWidth(el.clientWidth || Infinity);
      setRoom(both.clientWidth || 1200);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    watch.observe(both);
    measure();
    return () => watch.disconnect();
  }, []);

  // Escape goes back to the project, unless a pane used it first (to leave drawing areas, say).
  const back = useRef(props.onBack);
  back.current = props.onBack;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !typingIn(e) && !e.defaultPrevented) back.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, []);

  /** Moves the divider and remembers where it is. */
  const commitSplit = (f: number) => {
    setSplit(f);
    remember(KEY, String(f));
  };
  const area = () => {
    const box = panes.current?.getBoundingClientRect();
    return box && box.width ? box : { left: 0, width: room };
  };
  const dragging = useRef(false);
  const shown = clampSplit(split, room);

  const togglePanel = () =>
    setPanel((on) => {
      remember(REVIEW_PANEL_KEY, on ? 'hidden' : 'shown');
      return !on;
    });

  const narrow = width < NARROW;
  const tight = width < TIGHT;
  const names = pairMode
    ? ({ left: 'the left document', right: 'the right document' } as const)
    : ({ left: 'the original', right: 'the transcription' } as const);
  const embedded = (side: Side): Embedded => ({
    side,
    // Two documents are each called by name; one document shown twice, by its side.
    role: pairMode && !props.same && facts[side] ? facts[side]!.title : names[side],
    active: active === side,
    panelHost: host,
    panel,
    setPanel,
    onScroller: side === 'left' ? attachLeft : attachRight,
    onMarks: side === 'left' ? marksLeft : marksRight,
    barNav: side === 'left' ? navLeft : navRight,
    barMore: side === 'left' ? moreLeft : moreRight,
    onFacts: side === 'left' ? factsLeft : factsRight,
  });
  const close = (side: Side) => props.onClosePane(side, pageOf(side === 'left' ? 'right' : 'left'));
  const current = props.versions.find((v) => v.id === props.right);
  /**
   * The screen is named for the original: its title when it has one, else its file name. Two documents are named for
   * both, and one document shown twice for itself.
   */
  const name = pairMode
    ? facts.left && facts.right
      ? props.same
        ? facts.left.title
        : 'Side by side'
      : 'Side by side'
    : facts.left?.title || 'The original beside its transcription';
  const heading = useRef<HTMLHeadingElement>(null);
  /** The name is cut short by the window: the whole of it is in a tooltip then, and not otherwise. */
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const h = heading.current;
    if (!h) return;
    const check = () => setCut(h.scrollWidth > h.clientWidth);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(check);
    watch.observe(h);
    return () => watch.disconnect();
  }, [name]);
  /** How the two are matched, said only when it is not page for page: that is the one a person should know. */
  const note =
    matched === 'share'
      ? 'These have different numbers of pages, so scrolling keeps to how far through each you are.'
      : matched === 'marks' && !pairMode
        ? 'The transcription has more pages, so scrolling follows its “page n of the original” lines.'
        : null;

  /** How wide a pane is: the divider's share of the room, as the styles give it, and not under the least a pane takes. */
  const paneWidth = (side: Side) => {
    const left = Math.max(MIN_PANE, (room - DIVIDER) * shown);
    return side === 'left' ? left : Math.max(MIN_PANE, room - DIVIDER - left);
  };
  const identity = (side: Side) => {
    const mine = facts[side];
    if (!mine) return null;
    const made = !pairMode && side === 'right' && mine.madeBy;
    return (
      <InfoPop
        label={`About the ${pairMode ? `${side} document's` : side === 'left' ? 'original' : 'transcription'} file`}
      >
        <dl className="tip-facts">
          <dt>File</dt>
          <dd>{mine.name}</dd>
          <dt>SHA-256</dt>
          <dd className="mono">{mine.sha256}</dd>
          {mine.length && (
            <>
              <dt>Length</dt>
              <dd>{mine.length}</dd>
            </>
          )}
          {made && facts.left && (
            <>
              <dt>Made from</dt>
              <dd>{facts.left.name}</dd>
            </>
          )}
          {made && (
            <>
              <dt>Made by</dt>
              <dd>{mine.madeBy}</dd>
            </>
          )}
        </dl>
        <CopyButton value={mine.sha256} label="Copy the hash" />
      </InfoPop>
    );
  };

  const bar = (side: Side) => (
    <div
      className={`sbs-bar ${barRoom(paneWidth(side), !pairMode && side === 'right' && props.versions.length > 1, pairMode && props.same)}`}
    >
      <div className="sbs-lead">
        {pairMode && props.same ? null : pairMode ? (
          <span className="sbs-tag" title={facts[side]?.name}>
            {facts[side]?.title ?? (side === 'left' ? 'Left' : 'Right')}
          </span>
        ) : side === 'left' ? (
          <span className="sbs-tag">Original</span>
        ) : props.versions.length > 1 ? (
          <Picker aria-label="Transcription shown" value={props.right} onChange={(v) => props.onRight(v)}>
            {props.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </Picker>
        ) : (
          <span className="sbs-tag" title={current?.label}>
            {current?.label ?? 'Transcription'}
          </span>
        )}
        {identity(side)}
      </div>
      <span className="sbs-nav" ref={side === 'left' ? setNavLeft : setNavRight} />
      <span className="sbs-more" ref={side === 'left' ? setMoreLeft : setMoreRight} />
      <button
        className="icon-btn ghost small-icon"
        aria-label={`Close ${names[side]}`}
        title={`Close ${names[side]} and keep ${names[side === 'left' ? 'right' : 'left']}`}
        onClick={() => close(side)}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );

  return (
    <div
      ref={root}
      className={`viewer sbs${props.standalone ? ' standalone' : ''}${tight ? ' tight' : ''}`}
      role="group"
      aria-label={pairMode ? 'Two documents side by side' : 'The original beside its transcription'}
    >
      <header className="viewer-head">
        {props.standalone ? null : (
          <button
            autoFocus
            className="icon-btn"
            aria-label="Back to the project"
            title="Back (Esc)"
            onClick={props.onBack}
          >
            <span className="back">
              <Icon name="arrow" size={16} />
            </span>
          </button>
        )}
        <div className="viewer-title">
          <h1 ref={heading} title={cut ? name : undefined}>
            {name}
          </h1>
        </div>
        {linked && note && <InfoTip text={note} align="end" />}
        <button
          aria-pressed={linked}
          title={
            linked
              ? 'Scroll one and the other follows. Press to scroll each on its own, to look at page 3 against page 4.'
              : 'Scroll each on its own. Press to keep the two on the same page again.'
          }
          onClick={() => setLinked((on) => !on)}
        >
          Link scrolling
        </button>
        <button
          className="icon-btn"
          aria-label={panel ? 'Hide the details panel' : 'Show the details panel'}
          title={panel ? 'Hide details, findings and highlights' : 'Show details, findings and highlights'}
          aria-expanded={panel}
          onClick={togglePanel}
        >
          <span className="flip">
            <Icon name="panel" />
          </span>
        </button>
      </header>
      {narrow && (
        <div className="viewer-empty">
          <h2 className="display">This window is too narrow for two documents</h2>
          <p className="muted">Make it wider to see them side by side, or close one of them.</p>
          <div className="row">
            <button onClick={() => close('left')}>Close {names.left}</button>
            <button onClick={() => close('right')}>Close {names.right}</button>
          </div>
        </div>
      )}
      <div className="sbs-body" hidden={narrow}>
        <div
          className="sbs-panes"
          ref={panes}
          // The two bars share the first row of this grid, so they are always the same height: the taller sets it.
          style={
            {
              '--sbs-left': `clamp(${MIN_PANE}px, calc((100% - ${DIVIDER}px) * ${shown}), calc(100% - ${MIN_PANE + DIVIDER}px))`,
            } as CSSProperties
          }
        >
          {(['left', 'right'] as const).map((side) => (
            <Fragment key={side}>
              <section
                className={`sbs-pane ${side}${active === side ? ' active' : ''}`}
                aria-label={
                  pairMode
                    ? side === 'left'
                      ? 'Left document'
                      : 'Right document'
                    : side === 'left'
                      ? 'Original'
                      : 'Transcription'
                }
                onPointerDownCapture={() => setActive(side)}
                onFocusCapture={() => setActive(side)}
              >
                {bar(side)}
                {props.pane(side, embedded(side))}
              </section>
              {side === 'left' && (
                <div
                  className="sbs-split"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Width of the two documents. Arrow keys move the divider; Home shares the width equally."
                  title="Drag, or use the arrow keys, to resize. Double-click, or press Home, to share the width equally."
                  tabIndex={0}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(shown * 100)}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragging.current = true;
                    document.body.classList.add('resizing-split');
                  }}
                  onPointerMove={(e) => {
                    if (!dragging.current) return;
                    const a = area();
                    setSplit(splitAtPointer(e.clientX, a.left, a.width));
                  }}
                  onPointerUp={() => {
                    dragging.current = false;
                    document.body.classList.remove('resizing-split');
                    remember(KEY, String(shown));
                  }}
                  onPointerCancel={() => {
                    dragging.current = false;
                    document.body.classList.remove('resizing-split');
                  }}
                  onDoubleClick={() => commitSplit(HALF)}
                  onKeyDown={(e) => {
                    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
                    if (step) {
                      e.preventDefault();
                      commitSplit(nudgeSplit(shown, step, area().width, e.shiftKey));
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      commitSplit(HALF);
                    }
                  }}
                />
              )}
            </Fragment>
          ))}
        </div>
        <div className="sbs-panel" ref={setHost} />
      </div>
    </div>
  );
}
