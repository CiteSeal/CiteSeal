/** A line read from a scan: its words in order, each with its box in pixels. */
export interface PlacedLine {
  words: { text: string; x0: number; y0: number; x1: number; y1: number }[];
}

const LINE_NUMBER = /^\d{1,2}$/;
/** The fewest numbered lines that make a page a numbered transcript page. */
export const MIN_NUMBERED = 8;

/** The middle value of a list (the upper of the two middles for an even count), or 0 for an empty one. */
export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Court transcripts number every line down the left margin (1 to 25 or 28). Read on its own, the
 * recognizer takes that column as a block of its own, so the numbers come out in a heap before or
 * after the testimony they belong to. This finds such a column and puts each number back at the
 * start of the line level with it. Returns null when the page is not numbered that way.
 */
export function layoutNumberedLines(lines: PlacedLine[]): string | null {
  type Row = { y: number; n?: number; text: string[] };
  const numbers: { n: number; y: number; x1: number; rest: PlacedLine['words'] }[] = [];
  const body: PlacedLine[] = [];
  for (const line of lines) {
    const first = line.words[0];
    if (first && LINE_NUMBER.test(first.text) && Number(first.text) >= 1 && Number(first.text) <= 34) {
      numbers.push({ n: Number(first.text), y: (first.y0 + first.y1) / 2, x1: first.x1, rest: line.words.slice(1) });
    } else if (line.words.length > 0) body.push(line);
  }
  if (numbers.length < MIN_NUMBERED) return null;

  // The numbers sit in one narrow column, left of where the testimony starts.
  const height = median(lines.flatMap((l) => l.words.map((w) => w.y1 - w.y0)));
  const colX = median(numbers.map((m) => m.x1));
  const column = numbers.filter((m) => Math.abs(m.x1 - colX) <= Math.max(height * 2, 1)).sort((a, b) => a.y - b.y);
  if (column.length < MIN_NUMBERED) return null;
  const starts = [...body.map((l) => l.words[0].x0), ...column.flatMap((m) => (m.rest[0] ? [m.rest[0].x0] : []))];
  if (starts.length === 0 || colX >= median(starts)) return null;

  // And they count up the page.
  let steps = 0;
  for (let i = 1; i < column.length; i++) if (column[i].n === column[i - 1].n + 1) steps += 1;
  if (steps < (column.length - 1) * 0.7) return null;

  const gaps = column.slice(1).map((m, i) => m.y - column[i].y);
  const spacing = median(gaps.filter((g) => g > 0)) || height * 2;
  const rows: Row[] = column.map((m) => ({ y: m.y, n: m.n, text: m.rest.map((w) => w.text) }));
  for (const line of body) {
    const y = (Math.min(...line.words.map((w) => w.y0)) + Math.max(...line.words.map((w) => w.y1))) / 2;
    let best: Row | null = null;
    for (const r of rows) {
      if (r.n === undefined || Math.abs(r.y - y) >= spacing * 0.5) continue;
      if (!best || Math.abs(r.y - y) < Math.abs(best.y - y)) best = r;
    }
    const words = line.words.map((w) => w.text);
    if (best) best.text.push(...words);
    else rows.push({ y, text: words });
  }
  rows.sort((a, b) => a.y - b.y);
  return rows
    .map((r) => (r.n === undefined ? r.text.join(' ') : `${String(r.n).padStart(2)}  ${r.text.join(' ')}`.trimEnd()))
    .join('\n');
}

const NUMBERED_LINE = /^[ \t]*(\d{1,2})(?:[ \t]+|$)/;

/**
 * The text with transcript line numbers taken off the start of each line, when most of its lines
 * start with one counting up; otherwise null. A quote that runs across two numbered lines is then
 * found without the number between them.
 */
export function withoutLineNumbers(text: string): string | null {
  const lines = text.split('\n');
  let numbered = 0;
  let steps = 0;
  let last = -1;
  for (const line of lines) {
    const m = NUMBERED_LINE.exec(line);
    if (!m) continue;
    const n = Number(m[1]);
    numbered += 1;
    if (n === last + 1) steps += 1;
    last = n;
  }
  if (numbered < MIN_NUMBERED || steps < numbered * 0.7) return null;
  return lines.map((l) => l.replace(NUMBERED_LINE, '')).join('\n');
}
