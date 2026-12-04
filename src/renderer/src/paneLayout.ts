/**
 * What a document beside its transcription needs that is not drawing: where the divider can go, and where one pane is
 * scrolled to when the other is. No React and no DOM in here, so it is tested on its own (tests/sideBySide.test.ts).
 */

/**
 * The narrowest either pane may be, in pixels: the least that holds a pane's name and actions on one row and its page
 * and zoom controls on another (the styles for `.viewer.embedded` are sized to it).
 */
export const MIN_PANE = 330;
/** The width of the divider between them, in pixels. */
export const DIVIDER = 8;
/** Where the divider starts: half and half. */
export const HALF = 0.5;

/**
 * The share of the width, from 0 to 1, that the left pane takes, kept so that neither pane is narrower than `min`.
 * Where there is not room for both at that width the split is half and half, and the screen says so instead.
 */
export function clampSplit(fraction: number, area: number, min = MIN_PANE): number {
  const room = area - DIVIDER;
  if (!(room > 0) || room < min * 2) return HALF;
  const lo = min / room;
  const f = Number.isFinite(fraction) ? fraction : HALF;
  return Math.min(1 - lo, Math.max(lo, f));
}

/** The split the pointer asks for: it is at `x`, in a row that starts at `left` and is `area` wide. */
export function splitAtPointer(x: number, left: number, area: number, min = MIN_PANE): number {
  const room = area - DIVIDER;
  return clampSplit(room > 0 ? (x - left - DIVIDER / 2) / room : HALF, area, min);
}

/** The split after an arrow key: a small step, or a large one with Shift. Direction is -1 for left, 1 for right. */
export function nudgeSplit(fraction: number, direction: -1 | 1, area: number, large = false, min = MIN_PANE): number {
  return clampSplit(fraction + direction * (large ? 0.1 : 0.02), area, min);
}

/** A split read back from what was remembered; anything that is not a share of the width is half and half. */
export function storedSplit(text: string | null): number {
  const n = text === null ? NaN : Number(text);
  return Number.isFinite(n) && n > 0.05 && n < 0.95 ? n : HALF;
}

// ---------- Scrolling ----------

/** Where one page sits in the pane's scrolled content: its top, measured from the top of that content, and its height. */
interface PageBox {
  top: number;
  height: number;
}

/** A scrolling pane as measured: where each of its pages is, and how tall the content and the window onto it are. */
export interface PaneLayout {
  boxes: PageBox[];
  scrollHeight: number;
  clientHeight: number;
}

/** The farthest a pane can be scrolled. */
const reach = (l: PaneLayout) => Math.max(0, l.scrollHeight - l.clientHeight);

/**
 * Whether the two panes are divided the same way. Only then is page n of one page n of the other; otherwise the panes
 * are matched by how far through the whole of each they are.
 */
export function pagesAgree(a: PaneLayout, b: PaneLayout): boolean {
  return a.boxes.length > 0 && a.boxes.length === b.boxes.length;
}

/** How far a page's own stretch goes: from its top to the top of the next page, so the gap between them belongs to it. */
function stretch(boxes: PageBox[], i: number): number {
  return i + 1 < boxes.length ? boxes[i + 1].top - boxes[i].top : boxes[i].height;
}

/** The last page whose top is at or above `y`, or -1 when `y` is above the first. */
function pageIndexAt(boxes: PageBox[], y: number): number {
  let lo = 0;
  let hi = boxes.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (boxes[mid].top <= y) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/**
 * Where the other pane is scrolled to when this one is at `scrollTop`: the same page, and the same fraction of the way
 * through it, so a page of text and a picture of that page, which are not the same height, stay level. Above the first
 * page the offset above it is kept. When the panes are not divided the same way, the same share of the whole.
 */
export function linkedScroll(from: PaneLayout, to: PaneLayout, scrollTop: number): number {
  const clamp = (y: number) => Math.min(reach(to), Math.max(0, y));
  if (!pagesAgree(from, to)) {
    const far = reach(from);
    return clamp((far > 0 ? Math.min(1, Math.max(0, scrollTop / far)) : 0) * reach(to));
  }
  const i = pageIndexAt(from.boxes, scrollTop);
  if (i < 0) return clamp(to.boxes[0].top - (from.boxes[0].top - scrollTop));
  const span = stretch(from.boxes, i);
  const fraction = span > 0 ? Math.min(1, Math.max(0, (scrollTop - from.boxes[i].top) / span)) : 0;
  return clamp(to.boxes[i].top + fraction * stretch(to.boxes, i));
}

// ---------- A transcript's own page markers ----------

/**
 * The page of the original a transcript's page says it holds, from "page 4 of the original" on its first line: the
 * mark the app prints before each page of the original it transcribes. Null when the text has none, and when it has
 * more than one (a transcript page that holds two pages of the original cannot be told apart by where it begins).
 */
export function originalPageMark(pageText: string): number | null {
  const found = [...pageText.matchAll(/\bpage\s+(\d+)\s+of\s+the\s+original\b/gi)];
  if (found.length === 1) return Number(found[0][1]);
  // The last page of a transcript made now is about the transcript; it holds no page of the original.
  return found.length === 0 && /^\s*about this transcript\b/i.test(pageText) ? ABOUT_PAGE : null;
}

/** The mark of a transcript's last page, which says what it was made from and belongs to no page of the original. */
export const ABOUT_PAGE = 0;

/**
 * A transcript made now has one printed page for each page of the original, then its own last page: its boxes without that
 * one, so the two documents are laid out page for page. Null for any other transcript: an older one, whose pages do not
 * line up, is matched by `pagesByMarks`.
 */
export function pagesByNumber(boxes: PageBox[], marks: (number | null)[], count: number): PageBox[] | null {
  if (count < 1 || boxes.length !== count + 1 || marks.length !== boxes.length) return null;
  const upright = marks.every((m, i) => (i < count ? m === i + 1 : m === ABOUT_PAGE));
  return upright ? boxes.slice(0, count) : null;
}

/**
 * A transcript's pages regrouped to the pages of the original they were made from, one box a page of the original,
 * from the top of the first transcript page that is marked as it to the bottom of the last that carries on from it (a
 * page of the original that ran over onto a second transcript page). `marks` has one entry a transcript page, and the
 * marks must count 1, 2, 3 up to `count` in order, once each: a transcript that skips, repeats or has an unmarked
 * page between its first and last marks is not matched this way, and the answer is null. Pages before the first mark
 * (a cover) belong to no page of the original.
 */
export function pagesByMarks(boxes: PageBox[], marks: (number | null)[], count: number): PageBox[] | null {
  if (count < 1 || boxes.length === 0 || marks.length !== boxes.length) return null;
  const starts: number[] = [];
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    if (m === null) continue;
    if (m !== starts.length + 1) return null;
    starts.push(i);
  }
  if (starts.length !== count) return null;
  return starts.map((start, n) => {
    const last = (n + 1 < starts.length ? starts[n + 1] : boxes.length) - 1;
    const top = boxes[start].top;
    return { top, height: boxes[last].top + boxes[last].height - top };
  });
}

/** The page in view, from 1: the last whose top has passed a third of the way down the pane, as the page navigator counts it. */
export function pageInView(layout: PaneLayout, scrollTop: number): number {
  return Math.max(1, pageIndexAt(layout.boxes, scrollTop + layout.clientHeight / 3) + 1);
}

/** A place in a pane that survives its pages changing size: a page, from 0, and how far down its stretch. */
export interface Anchor {
  page: number;
  fraction: number;
}

/** The place `scrollTop` is, as an anchor. */
export function anchorAt(layout: PaneLayout, scrollTop: number): Anchor | null {
  if (layout.boxes.length === 0) return null;
  const i = Math.max(0, pageIndexAt(layout.boxes, scrollTop));
  const span = stretch(layout.boxes, i);
  return { page: i, fraction: span > 0 ? Math.min(1, Math.max(0, (scrollTop - layout.boxes[i].top) / span)) : 0 };
}

/** Where an anchor is now, once the pages have changed size. */
export function scrollAtAnchor(layout: PaneLayout, at: Anchor): number {
  const i = Math.min(layout.boxes.length - 1, at.page);
  if (i < 0) return 0;
  return Math.min(reach(layout), Math.max(0, layout.boxes[i].top + at.fraction * stretch(layout.boxes, i)));
}
