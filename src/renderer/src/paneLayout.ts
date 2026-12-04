/**
 * What a document beside its transcription needs that is not drawing: where the divider can go, and where one pane is
 * scrolled to when the other is. No React and no DOM in here, so it is tested on its own (tests/sideBySide.test.ts).
 */

/** The narrowest either pane may be, in pixels. */
export const MIN_PANE = 300;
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
export interface PageBox {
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
