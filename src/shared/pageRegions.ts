import type { ScanWord } from './types';

/**
 * Where a scanned page sets lines side by side, worked out from the boxes of the words the recognizer found. Two
 * things are told apart, because a person reads them differently:
 *
 * - pairs: short lines set across from each other that read row by row, as in a pleading's caption ("STATE OF
 *   INDIANA )" beside "IN THE CARROLL CIRCUIT COURT"), a form, or an address beside a date;
 * - columns: blocks that each run down the page, an address block beside another, or running text in two columns,
 *   which read one whole column and then the next.
 *
 * Both the page's text (the main process) and the order the words are laid over the page for selecting (the
 * screen) use this, so a quote selected on the page is the quote the page's text holds. Only two sides, one gutter
 * between them, are looked for; anything else (a table, a list, three columns) is left to be read row by row, as it
 * always was. Boxes are fractions of the page's width and height; `aspect` is the page's height over its width, to
 * compare a gap across with a height down.
 */

const top = (words: ScanWord[]) => Math.min(...words.map((w) => w.y0));
const bottom = (words: ScanWord[]) => Math.max(...words.map((w) => w.y1));
const left = (words: ScanWord[]) => Math.min(...words.map((w) => w.x0));
const right = (words: ScanWord[]) => Math.max(...words.map((w) => w.x1));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** A run of words along one row that sit close together: a line, or a list number and its text. */
export interface Piece {
  /** Left to right. */
  words: ScanWord[];
  /** Indexes, into the lines given, of the recognizer's lines this piece was made of (each line is in one piece only). */
  lines: number[];
}

/** The pieces that share a row of the page, left to right. */
export interface Row {
  pieces: Piece[];
  top: number;
  bottom: number;
}

/**
 * The page's rows, top to bottom. Lines whose middles fall within half the first line's height share a row, so a few
 * pixels of skew do not split it; in a row, pieces that sit close (a gap under about two line heights) are one piece,
 * and pieces farther apart (columns, the cells of a table) stay apart, left to right.
 */
export function pageRows(lines: ScanWord[][], aspect = 11 / 8.5): Row[] {
  const kept = lines.map((words, index) => ({ words, index })).filter((l) => l.words.length > 0);
  const mid = (l: { words: ScanWord[] }) => (top(l.words) + bottom(l.words)) / 2;
  const sorted = [...kept].sort((a, b) => mid(a) - mid(b) || left(a.words) - left(b.words));
  const groups: (typeof kept)[] = [];
  for (const line of sorted) {
    const group = groups.at(-1);
    const first = group?.[0];
    if (group && first && Math.abs(mid(line) - mid(first)) <= (bottom(first.words) - top(first.words)) / 2)
      group.push(line);
    else groups.push([line]);
  }
  return groups.map((group) => {
    const ordered = [...group].sort((a, b) => left(a.words) - left(b.words));
    const pieces: Piece[] = [];
    let current: Piece | null = null;
    for (const line of ordered) {
      const height = (bottom(line.words) - top(line.words)) * aspect;
      // Close enough to run on from the piece before it: a gap under about two line heights.
      if (current && left(line.words) - right(current.words) <= height * 2) {
        current.words = current.words.concat([...line.words].sort((a, b) => a.x0 - b.x0));
        current.lines.push(line.index);
      } else {
        current = { words: [...line.words].sort((a, b) => a.x0 - b.x0), lines: [line.index] };
        pieces.push(current);
      }
    }
    return {
      pieces,
      top: Math.min(...group.map((l) => top(l.words))),
      bottom: Math.max(...group.map((l) => bottom(l.words))),
    };
  });
}

/** A piece that is only a rule or a bracket (the ")" column of a caption): it belongs to the text on its left. */
const RULE_ONLY = /^[)\]}|:;.~_-]+$/;
const isRulePiece = (p: Piece) => p.words.every((w) => RULE_ONLY.test(w.text.trim()));

/** A region of consecutive rows set in two sides. */
export interface Region {
  kind: 'pairs' | 'columns';
  /** Indexes, into the rows given, of its first and last rows. */
  from: number;
  to: number;
  /** Per row from `from` to `to`: its left and right piece, either of which may be absent. */
  sides: { left: Piece | null; right: Piece | null }[];
  /** Whether each side is running text (lines of several words), which only matters for `columns`. */
  prose: boolean;
}

/** Rows farther apart than this many line heights end a region. */
const MAX_REGION_GAP = 3;
/** The fewest rows set across from each other that make a region of pairs. */
const MIN_PAIRED_ROWS = 2;
/** The fewest lines in a row down a side for it to be a column rather than a line set across from another. */
const MIN_COLUMN_LINES = 3;
/** A side with a longer run than this is a block set beside lines (a letterhead's address), not one line of a pair. */
const MAX_PAIR_RUN = 3;
/** Pieces of a pair are short: at most this many words on average and this wide, as a share of the page. */
const MAX_PAIR_WORDS = 5;
const MAX_PAIR_WIDTH = 0.5;
/** Lines of running text have at least this many words on average. */
const PROSE_WORDS = 4;

type Shape = { kind: 'single'; piece: Piece } | { kind: 'pair'; left: Piece; right: Piece } | { kind: 'multi' };

/** A row as one piece, two pieces or more, with a rule piece (")") joined to the text before it. */
function shapeOf(row: Row): Shape {
  const pieces: Piece[] = [];
  for (const p of row.pieces) {
    const before = pieces.at(-1);
    if (before && isRulePiece(p) && !isRulePiece(before))
      pieces[pieces.length - 1] = { words: before.words.concat(p.words), lines: before.lines.concat(p.lines) };
    else pieces.push(p);
  }
  if (pieces.length === 1) return { kind: 'single', piece: pieces[0] };
  if (pieces.length === 2) return { kind: 'pair', left: pieces[0], right: pieces[1] };
  return { kind: 'multi' };
}

/** The longest run of consecutive rows that have a piece on a side and sit one under the next. */
function longestRun(pieces: (Piece | null)[], rows: Row[], near: number): number {
  let best = 0;
  let run = 0;
  for (let k = 0; k < pieces.length; k++) {
    if (!pieces[k]) run = 0;
    else run = run > 0 && rows[k].top - rows[k - 1].bottom <= near ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

/**
 * The regions of a page where two sides are set across from each other. A region starts at a row of two pieces and
 * takes in the rows after it while a gutter stays clear between the sides: a row of two pieces whose gap is where
 * the gutter is, or a line that sits on one side only. It ends at a row that crosses the gutter, at a row of three
 * pieces or more (a table or a form), or at a gap of more than three line heights. It is kept when at least two rows
 * have a piece on each side, and is then one of:
 * - columns, when each side has a run of at least three lines one under the next (blocks, running text);
 * - pairs, when it is not, one side's lines each stand alone (none directly under another), the other's run is no
 *   more than three lines, and the lines are short
 *   (at most five words on average, no more than half the page wide);
 * - nothing, when it is neither: two lines of a date over two lines of a place, or long lines in a region this
 *   short, are blocks or running text, and are left as they were.
 */
export function findRegions(rows: Row[]): Region[] {
  const shapes = rows.map(shapeOf);
  const heights = rows.map((r) => r.bottom - r.top);
  const usual = median(heights);
  const out: Region[] = [];
  let i = 0;
  while (i < rows.length) {
    const start = shapes[i];
    if (start.kind !== 'pair') {
      i++;
      continue;
    }
    // The gutter between the sides: clear of every word of the rows taken in so far.
    let gutterFrom = right(start.left.words);
    let gutterTo = left(start.right.words);
    let last = i;
    let end = i;
    for (let j = i + 1; j < rows.length; j++) {
      if (rows[j].top - rows[last].bottom > MAX_REGION_GAP * usual) break;
      const shape = shapes[j];
      if (shape.kind === 'multi') break;
      if (shape.kind === 'pair') {
        const nextFrom = Math.max(gutterFrom, right(shape.left.words));
        const nextTo = Math.min(gutterTo, left(shape.right.words));
        if (nextFrom >= nextTo) break;
        gutterFrom = nextFrom;
        gutterTo = nextTo;
        end = j;
      } else {
        // A line on one side only: it stops short of the right-hand text, or starts after the left-hand text ends.
        const p = shape.piece;
        if (right(p.words) > gutterTo && left(p.words) < gutterFrom) break;
      }
      last = j;
    }
    const members = rows.slice(i, end + 1).map((r, k) => ({ row: r, shape: shapes[i + k] }));
    // Single lines are put on the side they sit on.
    const middle = (gutterFrom + gutterTo) / 2;
    const sides = members.map(({ shape }) => {
      if (shape.kind === 'pair') return { left: shape.left, right: shape.right };
      if (shape.kind === 'single') {
        return left(shape.piece.words) >= middle
          ? { left: null, right: shape.piece }
          : { left: shape.piece, right: null };
      }
      return { left: null, right: null };
    });
    const paired = sides.filter((s) => s.left && s.right).length;
    if (paired >= MIN_PAIRED_ROWS) {
      // How far a side runs down the page is measured past the region too: a block does not end where a row of three
      // pieces broke the region off. A row that crosses the gutter ends it.
      const near = 1.6 * usual;
      const onSide = (row: Row, side: 'left' | 'right') =>
        row.pieces.some((p) => (side === 'left' ? right(p.words) <= middle : left(p.words) >= middle));
      const crosses = (row: Row) => row.pieces.some((p) => left(p.words) < middle && right(p.words) > middle);
      let first = i;
      while (first > 0 && !crosses(rows[first - 1]) && rows[first].top - rows[first - 1].bottom <= near) first--;
      let lastRow = end;
      while (
        lastRow < rows.length - 1 &&
        !crosses(rows[lastRow + 1]) &&
        rows[lastRow + 1].top - rows[lastRow].bottom <= near
      )
        lastRow++;
      const window = rows.slice(first, lastRow + 1);
      const runLeft = longestRun(
        window.map((r) => (onSide(r, 'left') ? r.pieces[0] : null)),
        window,
        near,
      );
      const runRight = longestRun(
        window.map((r) => (onSide(r, 'right') ? r.pieces[0] : null)),
        window,
        near,
      );
      const words = (side: 'left' | 'right') => sides.flatMap((s) => (s[side] ? [s[side]!.words.length] : []));
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
      const meanLeft = mean(words('left'));
      const meanRight = mean(words('right'));
      if (runLeft >= MIN_COLUMN_LINES && runRight >= MIN_COLUMN_LINES) {
        out.push({
          kind: 'columns',
          from: i,
          to: end,
          sides,
          prose: meanLeft >= PROSE_WORDS && meanRight >= PROSE_WORDS,
        });
      } else {
        const wide = sides.some((s) =>
          [s.left, s.right].some((p) => p && right(p.words) - left(p.words) > MAX_PAIR_WIDTH),
        );
        // One side's lines each stand alone (no two one under the other), so each is set across from a line of the other.
        if (
          Math.min(runLeft, runRight) === 1 &&
          Math.max(runLeft, runRight) <= MAX_PAIR_RUN &&
          meanLeft <= MAX_PAIR_WORDS &&
          meanRight <= MAX_PAIR_WORDS &&
          !wide
        )
          out.push({ kind: 'pairs', from: i, to: end, sides, prose: false });
      }
    }
    i = Math.max(end + 1, i + 1);
  }
  return out;
}

/** What to write for a page's pairs: the lines to write in place of the first line of each region, and the lines to leave out. */
export interface PairedRows {
  /** For the index of a region's first line (in the lines given): the text lines that stand in its place. */
  instead: Map<number, string[]>;
  /** The indexes of the other lines of every region, whose words are written in those lines. */
  dropped: Set<number>;
}

/** Three spaces between the pieces of a row: enough to see they are two, few enough to stay one line. */
const BETWEEN = '   ';

/**
 * The rows to write for the pairs a page holds, each row as its left piece and then its right, or null when the page
 * holds none (so it is written as it was). `text` is how a line's words are written.
 */
export function pairedRows(
  lines: ScanWord[][],
  text: (words: ScanWord[]) => string,
  aspect = 11 / 8.5,
): PairedRows | null {
  const rows = pageRows(lines, aspect);
  const regions = findRegions(rows).filter((r) => r.kind === 'pairs');
  if (regions.length === 0) return null;
  const instead = new Map<number, string[]>();
  const dropped = new Set<number>();
  for (const region of regions) {
    const written = region.sides.map((s) =>
      [s.left, s.right]
        .filter((p) => p !== null)
        .map((p) => text(p.words))
        .join(BETWEEN),
    );
    const members = region.sides.flatMap((s) => [s.left, s.right].flatMap((p) => (p ? p.lines : [])));
    const first = Math.min(...members);
    instead.set(first, written);
    for (const m of members) if (m !== first) dropped.add(m);
  }
  return { instead, dropped };
}
