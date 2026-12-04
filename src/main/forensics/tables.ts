import type { ScanWord } from '../../shared/types';
import { bodyHeight, charWidth, median } from './layout';

/**
 * Tables on a scanned page. Text recognition reads a table as a run of words, often column by
 * column or with one row split over several lines, so the order and the empty cells are lost. This
 * pools the words, rebuilds the rows from where the words sit, and keeps a block of rows as a
 * table only when its columns line up. Cell text is the recognizer's words, verbatim, joined by
 * single spaces and never moved from one cell to another: a star or a parenthesis in a DNA profile
 * changes what it means. Boxes are fractions of the page's width and height.
 */

/** A table found on a page. */
export interface FoundTable {
  /** Cells by row then column; '' for an empty cell. Every row has the same number of columns. */
  rows: string[][];
  /** The table's box on the page, in fractions. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Indexes, into the `lines` given, of the lines the table took its words from. */
  lines: number[];
}

/**
 * A gap between two words wider than this many character widths starts a new cell. A space between
 * words is about one character wide, and justified text stretches it to two at most; the gutter
 * between columns is three or more.
 */
const CELL_GAP = 2.5;
/**
 * A column is cut from the next where a strip of the page stays clear of the middle of every word, or of
 * all but a few rows' words. A word's middle is its box less this many character widths on each side, so
 * a number set tight against the text beside it still leaves a strip.
 */
const CORE_TRIM = 0.3;
/**
 * A clear strip is a gutter when it lies inside a gap that some row was cut into cells at, and it is at least this many
 * character widths wide beyond the trimmed ends of its words, or begins where the next cell of that gap begins (a number
 * set tight against the text before it, under a heading that starts where the number does).
 */
const GUTTER_WIDTH = 1.5;
/** How close, in character widths, a strip's far edge is to the cell after its gap for the cell to count as beginning there. */
const GUTTER_EDGE = 1;
/** A line that sits no further than this many body line heights under the last, and has only one cell, goes on a cell of the row above. */
const CONTINUATION_GAP = 0.6;
/** A first or last row set this many times the usual spacing from the next is a title or a caption, not a row. */
const APART_PITCH = 1.8;
/** Rows above a gap in the table's spacing this many times the usual are a heading set over several lines. */
const HEADING_GAP = 1.6;
/** A heading set over at most this many lines is joined into one row. */
const MAX_HEADING_LINES = 4;
/** Of this many one-cell lines in a row, the table is cut off: they are running text. */
const MAX_SPARSE_RUN = 2;
/** Cell edges closer than this many character widths count as lined up. */
const ALIGN_TOLERANCE = 1.5;
/** A table is at least this many rows. */
const MIN_ROWS = 3;
/** Rows further apart than this many body line heights are not one table. */
const MAX_ROW_GAP = 2;
/** A column has lined up when at least this many cells are in it and this share of them share an edge or a center. */
const MIN_ALIGNED_CELLS = 3;
const ALIGNED_SHARE = 0.6;
/** At least this share of a table's cells have words in them: a "table" of mostly empty cells is running text cut where its gaps fall. */
const MIN_FILL = 0.65;
/** A table has at most this many columns for each of its rows. */
const MAX_COLUMNS_PER_ROW = 2;
/** A table needs this many columns that have lined up. */
const MIN_ALIGNED_COLUMNS = 2;
/** With only two columns, the middle cell of each is at most this many characters; running text is not a table. */
const SHORT_CELL_CHARS = 24;
/** In three or more columns, a column whose middle cell has this many words is running text; most of them being so is not a table. */
const PROSE_CELL_WORDS = 6;
/** Rule lines this many body heights above or below the table's rows belong to its border. */
const BORDER_REACH = 0.6;

/** What the lines of a ruled table come back as: bars, dashes, underscores, brackets and box-drawing characters. */
const RULE_TOKEN = /^(?:[|¦‖—–_[\]=~─-╿]+|-{2,})$/;
/** A mark the ruling leaves behind, read as a word: only dots, colons, dashes, quotes. Told from a real dash by how thin it is. */
const DEBRIS_TOKEN = /^[.:;,'"`´‘’_\-–—|¦!~^]+$/;
/** A column of these down the page, as in a pleading's caption, is a divider, not a column of data. */
const BRACKET_CELL = /^[()]+$/;
/** A cell that is a label and its value, "Date: March 31, 2006": a column of these is a form's or a letterhead's, not a table's. */
const LABEL_CELL = /^[^:]{1,25}:(?:\s|$)/;
/** A line number or list marker: "7", "12.", "3)", "(4)", "a.". */
const MARKER_CELL = /^\(?(?:\d{1,3}|[A-Za-z])[.)]?$/;

/** One word and the line it came from. */
interface Item {
  word: ScanWord;
  line: number;
  /** The row the word was set in, counted down the page: a cell of several lines reads in this order. */
  seq?: number;
}

/**
 * Words the recognizer read with a median confidence under this are not a table: a figure, a screenshot or a chart's
 * labels read as noise falls into rows and columns as readily as a table does, and a grid made of that is worse than
 * the lines it came from. A page of real print reads at a median of 85 and over; the tables measured on scans of
 * lab manuals that were real stood at 64 and over, the ones that were pictures at 56 and under.
 */
const MIN_TABLE_CONFIDENCE = 60;

/** A cell: words of one row that sit together. */
interface Cell {
  items: Item[];
  x0: number;
  x1: number;
  text: string;
}

/** Words that share a height on the page, with the cells they split into. */
interface Row {
  items: Item[];
  y0: number;
  y1: number;
  cells: Cell[];
}

type Column = (Cell | null)[];

const isRule = (text: string) => RULE_TOKEN.test(text);
const middleOf = (w: ScanWord) => (w.y0 + w.y1) / 2;

function makeCell(items: Item[]): Cell {
  const sorted = [...items].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.word.x0 - b.word.x0);
  return {
    items: sorted,
    x0: Math.min(...sorted.map((i) => i.word.x0)),
    x1: Math.max(...sorted.map((i) => i.word.x1)),
    // A pipe stuck to a word is the table's ruling, not part of the cell.
    text: sorted.map((i) => i.word.text.trim().replace(/^[|¦]+|[|¦]+$/g, '')).join(' '),
  };
}

/** Rows of words that overlap vertically, top to bottom, each split into cells where the gap is wide. */
function buildRows(items: Item[], gap: number): Row[] {
  const sorted = [...items].sort((a, b) => middleOf(a.word) - middleOf(b.word));
  const groups: Row[] = [];
  for (const item of sorted) {
    const w = item.word;
    const last = groups[groups.length - 1];
    if (last) {
      const overlap = Math.min(last.y1, w.y1) - Math.max(last.y0, w.y0);
      const shorter = Math.min(last.y1 - last.y0, w.y1 - w.y0);
      if (overlap > 0 && overlap >= shorter * 0.5) {
        const n = last.items.length;
        last.y0 = (last.y0 * n + w.y0) / (n + 1);
        last.y1 = (last.y1 * n + w.y1) / (n + 1);
        last.items.push(item);
        continue;
      }
    }
    groups.push({ items: [item], y0: w.y0, y1: w.y1, cells: [] });
  }
  groups.forEach((row, seq) => row.items.forEach((i) => (i.seq = seq)));
  for (const row of groups) {
    const byX = [...row.items].sort((a, b) => a.word.x0 - b.word.x0);
    let current: Item[] = [];
    for (const item of byX) {
      const prev = current[current.length - 1];
      if (prev && item.word.x0 - Math.max(...current.map((i) => i.word.x1)) > gap) {
        row.cells.push(makeCell(current));
        current = [];
      }
      current.push(item);
    }
    if (current.length > 0) row.cells.push(makeCell(current));
  }
  return groups;
}

/** A row of the table once its words are in columns: the words of each column, and where the row sits. */
interface Placed {
  cols: Item[][];
  /** The top of the row's first line and the bottom of its last. */
  y0: number;
  y1: number;
  /** How many cells the line had before it was cut into columns; a line with one is a candidate for the row above. */
  cells: number;
}

/** The part of a word that decides which column it is in: its box less a little at each end. */
function core(w: ScanWord, cw: number): [number, number] {
  const trim = Math.min(CORE_TRIM * cw, (w.x1 - w.x0) / 2);
  return [w.x0 + trim, w.x1 - trim];
}

/**
 * The gutters of a run of rows: strips of the page, between words, that the middle of at most `tolerance`
 * rows' words cross, and that fall inside a gap some row was cut into cells at. That is what tells a number
 * set tight against the text beside it from the next column, by the wider space between the headings above
 * them, and a space inside a cell, the same in every row, from a space between columns.
 */
function guttersOf(rows: Row[], cw: number, tolerance: number): [number, number][] {
  // The first and last rows may not cross a gutter: a heading or a last row is where a table is surest to show its columns.
  const spans = rows.map((r) => r.items.map((i) => core(i.word, cw)));
  const marks = [...new Set(spans.flatMap((s) => s.flat()))].sort((a, b) => a - b);
  const clear: [number, number][] = [];
  for (let k = 0; k + 1 < marks.length; k++) {
    const mid = (marks[k] + marks[k + 1]) / 2;
    const crosses = spans.map((s) => s.some(([from, to]) => from < mid && mid < to));
    const ends = crosses[0] || crosses[crosses.length - 1];
    if (ends || crosses.filter(Boolean).length > tolerance) continue;
    const last = clear[clear.length - 1];
    if (last && last[1] === marks[k]) last[1] = marks[k + 1];
    else clear.push([marks[k], marks[k + 1]]);
  }
  const gaps = rows.flatMap((r) => r.cells.slice(1).map((c, k) => [r.cells[k].x1, c.x0] as const));
  const slack = CORE_TRIM * cw + 1e-9;
  return clear.filter(([from, to]) => {
    const wide = to - from - 2 * slack >= GUTTER_WIDTH * cw;
    return gaps.some(
      ([g0, g1]) => g0 - slack <= from && to <= g1 + slack && (wide || Math.abs(to - g1) <= GUTTER_EDGE * cw),
    );
  });
}

/**
 * The gutters of a run, and the rows they are found in: the run itself, or with up to two rows off either end when
 * that finds more (a caption or a footnote set under the table crosses the gutters and hides them). A tenth of the rows
 * may cross a gutter, for a heading over two columns.
 */
function bestGutters(rows: Row[], cw: number): { gutters: [number, number][]; rows: Row[] } {
  let best = { gutters: [] as [number, number][], rows };
  for (let top = 0; top <= 2; top++)
    for (let bottom = 0; bottom <= 2; bottom++) {
      const kept = rows.slice(top, rows.length - bottom);
      if (kept.length < MIN_ROWS) continue;
      const gutters = guttersOf(kept, cw, Math.floor(kept.length / 10));
      if (gutters.length > best.gutters.length) best = { gutters, rows: kept };
    }
  return best;
}

const columnOf = (gutters: [number, number][], w: ScanWord) => {
  const middle = (w.x0 + w.x1) / 2;
  return gutters.filter(([from, to]) => (from + to) / 2 < middle).length;
};

/** The words of each row put in the column they sit in; the rows' lines with one cell are joined to the row above where they belong to it. */
function placeRows(rows: Row[], gutters: [number, number][], bh: number): Placed[] {
  const out: Placed[] = [];
  for (const row of rows) {
    const cols: Item[][] = Array.from({ length: gutters.length + 1 }, () => []);
    for (const item of row.items) cols[columnOf(gutters, item.word)].push(item);
    const used = cols.map((c, k) => (c.length > 0 ? k : -1)).filter((k) => k >= 0);
    const prev = out[out.length - 1];
    // Over the heading, before the first row more than half full, a line of at most half the columns may be a line of the heading;
    // anywhere in the table a line of one cell may be a second line of a cell.
    const heading = out.every((p, k) => k === 0 || p.cols.filter((c) => c.length > 0).length * 2 <= cols.length);
    const sparse = row.cells.length < 2 ? used.length === 1 : heading && used.length * 2 <= cols.length;
    // A line under the last, close to it, that sits where the row above has cells: a second line of those cells.
    const goesWithPrev =
      prev !== undefined &&
      sparse &&
      row.y0 - prev.y1 <= CONTINUATION_GAP * bh &&
      used.every((k) => prev.cols[k].length > 0) &&
      (used.some((k) => k > 0) || out.length === 1);
    if (goesWithPrev) {
      used.forEach((k) => prev.cols[k].push(...cols[k]));
      prev.y1 = Math.max(prev.y1, row.y1);
    } else out.push({ cols, y0: row.y0, y1: row.y1, cells: row.cells.length });
  }
  return out;
}

/** The cell of every row in each column of a run of placed rows. */
function columnsFrom(placed: Placed[]): Column[] {
  const count = Math.max(...placed.map((p) => p.cols.length));
  const columns: Column[] = Array.from({ length: count }, () => placed.map(() => null));
  placed.forEach((p, r) =>
    p.cols.forEach((items, k) => {
      if (items.length > 0) columns[k][r] = makeCell(items);
    }),
  );
  // A column with nothing in it is no column.
  return columns.filter((c) => c.some((x) => x !== null));
}

/**
 * Rows above a gap in the table's spacing, set closer to each other than the rows below are, are a heading
 * written over several lines ("Item BU", "(buccal swab)", a name): they are joined into one row, column
 * by column.
 */
function joinHeading(placed: Placed[]): Placed[] {
  if (placed.length < 5) return placed;
  const pitch = placed.slice(1).map((p, k) => p.y0 - placed[k].y0);
  for (let lines = 2; lines <= MAX_HEADING_LINES && lines < placed.length - 2; lines++) {
    const usual = median(pitch.slice(lines));
    if (usual <= 0 || pitch[lines - 1] < HEADING_GAP * usual) continue;
    if (!pitch.slice(0, lines - 1).every((p) => p <= 1.3 * usual)) return placed;
    const head = placed.slice(0, lines);
    const joined: Placed = {
      cols: head[0].cols.map((_, k) => head.flatMap((p) => p.cols[k] ?? [])),
      y0: head[0].y0,
      y1: head[lines - 1].y1,
      cells: Math.max(...head.map((p) => p.cells)),
    };
    return [joined, ...placed.slice(lines)];
  }
  return placed;
}

/** The most values that fit within `tolerance` of each other. */
function biggestCluster(values: number[], tolerance: number): number {
  const s = [...values].sort((a, b) => a - b);
  let best = 0,
    lo = 0;
  for (let hi = 0; hi < s.length; hi++) {
    while (s[hi] - s[lo] > tolerance) lo++;
    best = Math.max(best, hi - lo + 1);
  }
  return best;
}

const cellsOf = (column: Column): Cell[] => column.filter((c): c is Cell => c !== null);

/** A column has lined up when enough of its cells share a left edge, a right edge or a center. */
function linedUp(column: Column, tolerance: number): boolean {
  const cells = cellsOf(column);
  if (cells.length < MIN_ALIGNED_CELLS) return false;
  const support = Math.max(
    biggestCluster(
      cells.map((c) => c.x0),
      tolerance,
    ),
    biggestCluster(
      cells.map((c) => c.x1),
      tolerance,
    ),
    biggestCluster(
      cells.map((c) => (c.x0 + c.x1) / 2),
      tolerance,
    ),
  );
  return support >= cells.length * ALIGNED_SHARE;
}

/** Whether a set of columns, with the rows lined up, is a table and not a layout that merely has columns. */
function isTable(columns: Column[]): boolean {
  const filled = columns.reduce((n, c) => n + cellsOf(c).length, 0);
  if (filled < columns.length * columns[0].length * MIN_FILL) return false;
  // A few lines cut into many columns are running text whose gaps happen to fall together.
  if (columns.length > columns[0].length * MAX_COLUMNS_PER_ROW) return false;
  // A column of ")" down the middle is the divider of a pleading's caption.
  for (const col of columns) {
    const cells = cellsOf(col);
    const brackets = cells.filter((c) => BRACKET_CELL.test(c.text)).length;
    if (brackets >= MIN_ALIGNED_CELLS && brackets >= cells.length * ALIGNED_SHARE) return false;
  }
  // A column of "Label: value" cells: the blocks of a letterhead or a form, set beside their addresses.
  for (const col of columns) {
    const cells = cellsOf(col);
    const labels = cells.filter((c) => LABEL_CELL.test(c.text)).length;
    if (labels >= MIN_ALIGNED_CELLS && labels >= cells.length * ALIGNED_SHARE) return false;
  }
  const typical = (col: Column, measure: (c: Cell) => number) => median(cellsOf(col).map(measure));
  const words = (c: Cell) => c.items.length;
  const chars = (c: Cell) => c.text.length;
  if (columns.length === 2) {
    // Two columns are a table only when both are short, and not a counter beside text.
    if (columns.some((col) => typical(col, chars) > SHORT_CELL_CHARS)) return false;
    const counters = columns.map((col) => cellsOf(col).every((c) => MARKER_CELL.test(c.text)));
    if (counters[0] !== counters[1]) return false;
    return true;
  }
  const prose = columns.filter((col) => typical(col, words) >= PROSE_CELL_WORDS).length;
  return prose * 2 <= columns.length;
}

/**
 * A column with only one cell in it is not a column: it is the heading of the one beside it, set at the other
 * end of a wider column than its numbers (a heading flush left over numbers flush right). The gutter between
 * it and the nearer column is taken out. Not done in a table of fewer than four rows.
 */
function columnsMerged(rows: Row[], gutters: [number, number][], cw: number, bh: number): [number, number][] {
  let g = gutters;
  while (rows.length >= 4 && g.length > 0) {
    const placed = placeRows(rows, g, bh);
    const count = g.length + 1;
    const cells = Array.from({ length: count }, (_, k) => placed.filter((p) => p.cols[k]?.length > 0).length);
    const lone = cells.findIndex((n) => n <= 1);
    if (lone < 0) break;
    const edges = (k: number) => {
      const items = placed.flatMap((p) => p.cols[k] ?? []);
      return [Math.min(...items.map((i) => i.word.x0)), Math.max(...items.map((i) => i.word.x1))];
    };
    const [x0, x1] = edges(lone);
    const toLeft = lone > 0 ? x0 - edges(lone - 1)[1] : Infinity;
    const toRight = lone < count - 1 ? edges(lone + 1)[0] - x1 : Infinity;
    const gone = toLeft <= toRight ? lone - 1 : lone;
    if (gone < 0 || gone >= g.length) break;
    g = g.filter((_, k) => k !== gone);
  }
  return g;
}

/**
 * The rows of a run that make a table, and their columns. The gutters come from the whole run; rows at
 * either end that cross a gutter (a caption, a footnote) or fill fewer than two columns are left out, and
 * the gutters are found again from what is left.
 */
function fitTable(run: Row[], cw: number, bh: number): { placed: Placed[]; columns: Column[] } | null {
  const tolerance = ALIGN_TOLERANCE * cw;
  let rows = run;
  for (let round = 0; round < run.length + 2; round++) {
    if (rows.length < MIN_ROWS) return null;
    const found = bestGutters(rows, cw);
    rows = found.rows;
    const gutters = columnsMerged(rows, found.gutters, cw, bh);
    if (gutters.length === 0) return null;
    const columnsUsed = (row: Row) => new Set(row.items.map((i) => columnOf(gutters, i.word))).size;
    // A line of one cell crosses when it is over two columns; a row of cells when a word's middle reaches into a gutter.
    const crossing = (row: Row) =>
      row.cells.length < 2
        ? columnsUsed(row) > 1
        : row.items.some((i) => {
            const [from, to] = core(i.word, cw);
            return gutters.some(([g0, g1]) => from < g1 && to > g0);
          });
    // The pitch of the rows, top of one to top of the next, to tell a caption set apart from the rows by its space.
    const pitches = rows.slice(1).map((r, k) => r.y0 - rows[k].y0);
    const usual = median(pitches);
    const apart = (k: number, next: number) => rows.length >= 6 && usual > 0 && next >= APART_PITCH * usual && k >= 0;
    // A line of one cell close under the row above is a second line of one of its cells, not a row to cut off.
    const secondLine = (k: number) =>
      k > 0 &&
      rows[k].cells.length < 2 &&
      rows[k].y0 - rows[k - 1].y1 <= CONTINUATION_GAP * bh &&
      columnsUsed(rows[k]) === 1;
    // Rows that cannot be the first or last of the table.
    const out = (k: number) =>
      crossing(rows[k]) ||
      (rows[k].cells.length < 2 && columnsUsed(rows[k]) < 2 && !secondLine(k)) ||
      (k === rows.length - 1 && apart(k, rows[k].y0 - rows[k - 1].y0)) ||
      (k === 0 && apart(k, rows[1].y0 - rows[0].y0));
    let from = 0,
      to = rows.length;
    while (from < to && out(from)) from++;
    while (to > from && out(to - 1)) to--;
    if (from > 0 || to < rows.length) {
      rows = rows.slice(from, to);
      continue;
    }
    const placed = joinHeading(placeRows(rows, gutters, bh));
    const columns = columnsFrom(placed);
    const aligned = columns.map((c) => linedUp(c, tolerance));
    if (aligned.filter(Boolean).length < MIN_ALIGNED_COLUMNS) return null;
    const fits = placed.map((_, r) => columns.filter((c, b) => aligned[b] && c[r] !== null).length >= 2);
    if (fits.every(Boolean) && placed.length >= MIN_ROWS) return isTable(columns) ? { placed, columns } : null;
    // A row at an end that does not fit is left out and the rest tried again.
    const first = fits.indexOf(true);
    const last = fits.lastIndexOf(true);
    if (first < 0) return null;
    const keptItems = new Set(placed.slice(first, last + 1).flatMap((p) => p.cols.flat()));
    const next = rows.filter((r) => r.items.some((i) => keptItems.has(i)));
    if (next.length === rows.length) {
      // Only rows in the middle do not fit; they stay as rows with empty cells.
      return placed.length >= MIN_ROWS && isTable(columns) ? { placed, columns } : null;
    }
    rows = next;
  }
  return null;
}

/**
 * The tables on a page. The recognizer's own lines are not trusted: every word is pooled, rows are
 * rebuilt from words that overlap vertically, and a row is cut into cells where the gap is wider
 * than 2.5 characters. Three or more consecutive rows, each with two or more cells, whose cells
 * line up in two or more columns are a table. A column's cells line up when most share a left
 * edge, a right edge or a center, so numbers set flush right are found as well as text flush left;
 * a cell goes to the column its span overlaps, so a row with nothing there has an empty cell.
 * Three or more columns are a table. Two are a table only when the middle cell of each is short
 * (at most 24 characters) and they are not a counter beside text: that leaves out transcript line
 * numbers, numbered lists and running text in two columns. A column of ")" is a pleading's divider.
 * Words made only of rule characters ("|", "—", "_", "[") are dropped. Lines whose words went into
 * the table, and rule lines at its border, are listed in `lines`.
 */
export function findTables(lines: ScanWord[][]): FoundTable[] {
  const cw = charWidth(lines);
  const items: Item[] = [];
  lines.forEach((l, line) => {
    for (const word of l) {
      const text = word.text.trim();
      if (text === '' || isRule(text)) continue;
      // A speck of the ruling read as a dot, a colon or a dash is told from a real dash by being half a character wide at most.
      if (DEBRIS_TOKEN.test(text) && word.x1 - word.x0 < 0.5 * cw * text.length) continue;
      items.push({ word, line });
    }
  });
  if (items.length < MIN_ROWS * 2) return [];
  const bh = bodyHeight(lines) || median(items.map((i) => i.word.y1 - i.word.y0));
  const rows = buildRows(items, CELL_GAP * cw);

  const tables: FoundTable[] = [];
  const ruleLines = lines
    .map((l, line) => ({ l, line }))
    .filter(({ l }) => l.length > 0 && l.every((w) => isRule(w.text.trim())))
    .map(({ l, line }) => ({
      line,
      middle: (Math.min(...l.map((w) => w.y0)) + Math.max(...l.map((w) => w.y1))) / 2,
    }));

  const keep = (run: Row[]) => {
    const found = fitTable(run, cw, bh);
    if (!found) return;
    const used = found.placed.flatMap((p) => p.cols.flat());
    // Where the recognizer says how sure it was of each word, a table of words it was mostly unsure of is a picture.
    const sure = used.flatMap((i) => (i.word.confidence === undefined ? [] : [i.word.confidence]));
    if (sure.length >= MIN_ALIGNED_CELLS && median(sure) < MIN_TABLE_CONFIDENCE) return;
    const y0 = Math.min(...used.map((i) => i.word.y0));
    const y1 = Math.max(...used.map((i) => i.word.y1));
    const taken = new Set(used.map((i) => i.line));
    for (const r of ruleLines)
      if (r.middle >= y0 - BORDER_REACH * bh && r.middle <= y1 + BORDER_REACH * bh) taken.add(r.line);
    tables.push({
      rows: found.placed.map((_, r) => found.columns.map((col) => col[r]?.text ?? '')),
      x0: Math.min(...used.map((i) => i.word.x0)),
      y0,
      x1: Math.max(...used.map((i) => i.word.x1)),
      y1,
      lines: [...taken].sort((a, b) => a - b),
    });
  };

  let run: Row[] = [];
  let sparse = 0;
  for (const row of rows) {
    const last = run[run.length - 1];
    if (last && row.y0 - last.y1 > MAX_ROW_GAP * bh) {
      keep(run);
      run = [];
      sparse = 0;
    }
    if (row.cells.length >= 2) {
      run.push(row);
      sparse = 0;
    } else if (run.length > 0 && (sparse += 1) <= MAX_SPARSE_RUN) run.push(row);
    else {
      // Running text, or a line with nothing to go with: the run so far ends before the lines with one cell.
      keep(run.slice(0, run.length - Math.max(0, sparse - 1)));
      run = [];
      sparse = 0;
    }
  }
  keep(run);
  return tables;
}

/** A table as GitHub-style Markdown: the first row is the header; a pipe in a cell is written \| and the cell is otherwise as read. */
export function tableMarkdown(table: Pick<FoundTable, 'rows'>): string {
  if (table.rows.length === 0) return '';
  const row = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, '\\|')).join(' | ')} |`;
  const header = table.rows[0];
  return [row(header), `| ${header.map(() => '---').join(' | ')} |`, ...table.rows.slice(1).map(row)].join('\n');
}

/** A table's place on the page: fractions of the page's width and height. */
export interface TableBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * How much of two boxes is shared, as the area they have in common over the area either covers. Two readings of the
 * same words find the same table, give or take an edge; a table beside or below another shares nothing with it.
 */
function overlapOf(a: TableBox, b: TableBox): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  const shared = w * h;
  const area = (t: TableBox) => Math.max(0, t.x1 - t.x0) * Math.max(0, t.y1 - t.y0);
  const either = area(a) + area(b) - shared;
  return either > 0 ? shared / either : 0;
}

/** A table found again is the one a person dismissed when at least this much of the two boxes is the same. */
export const SAME_TABLE = 0.6;

/**
 * Which of the `found` tables each of the `marked` boxes is, by index into `found`: the best overlap first, each table
 * answering to one box and each box to one table, and none when the overlap is under `SAME_TABLE`. A box that
 * matches nothing (the table is not found this time) is left out.
 */
export function matchTables(found: TableBox[], marked: TableBox[]): Map<number, number> {
  const pairs = found.flatMap((f, i) => marked.map((m, k) => ({ i, k, share: overlapOf(f, m) })));
  const taken = new Map<number, number>();
  const used = new Set<number>();
  for (const { i, k } of pairs.filter((p) => p.share >= SAME_TABLE).sort((a, b) => b.share - a.share)) {
    if (taken.has(i) || used.has(k)) continue;
    taken.set(i, k);
    used.add(k);
  }
  return taken;
}

/**
 * The page's text with each table written in place of the lines it was read from: the lines
 * before it, a blank line, its Markdown, a blank line, the lines after. The table goes where the
 * first of its lines was. With no table this is the lines, each through `lineText`, joined by newlines.
 * A table at a place in `dismissed` (see `matchTables`) is not one: its lines are written as lines, like any others.
 */
export function pageTextWithTables(
  lines: ScanWord[][],
  lineText: (line: ScanWord[]) => string,
  dismissed: TableBox[] = [],
): { text: string; tables: FoundTable[] } {
  const all = findTables(lines);
  const not = dismissed.length > 0 ? matchTables(all, dismissed) : null;
  const tables = not ? all.filter((_, i) => !not.has(i)) : all;
  if (tables.length === 0) return { text: lines.map(lineText).join('\n'), tables };
  const consumed = new Set(tables.flatMap((t) => t.lines));
  const startsAt = new Map<number, FoundTable>();
  for (const t of tables) startsAt.set(Math.min(...t.lines), t);
  const blocks: string[] = [];
  let text: string[] = [];
  const flush = () => {
    if (text.length > 0) blocks.push(text.join('\n'));
    text = [];
  };
  lines.forEach((l, i) => {
    const table = startsAt.get(i);
    if (table) {
      flush();
      blocks.push(tableMarkdown(table));
    } else if (!consumed.has(i)) text.push(lineText(l));
  });
  flush();
  return { text: blocks.join('\n\n'), tables };
}
