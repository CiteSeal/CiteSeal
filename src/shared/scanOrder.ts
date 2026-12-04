import type { ScanWord } from './types';

const top = (line: ScanWord[]) => Math.min(...line.map((w) => w.y0));
const bottom = (line: ScanWord[]) => Math.max(...line.map((w) => w.y1));
const left = (line: ScanWord[]) => Math.min(...line.map((w) => w.x0));
const right = (line: ScanWord[]) => Math.max(...line.map((w) => w.x1));

/**
 * The lines OCR found on a page, in the order a person reads them: top to bottom, and along a row left to right.
 * The recognizer returns blocks in its own order (a list's numbers as one block, the paragraphs as another, a
 * header after the body), and the browser selects between two points in the order the words were laid down, so
 * laid down as returned a drag over two lines could take in everything the recognizer put between them.
 *
 * Pieces of one row that sit close together (a list number and its text) are joined into one line; pieces far
 * apart (columns, the cells of a table) stay separate lines, left to right. This is for laying words over the page
 * only: the words kept, and the page's text, stay in the order they were read. `aspect` is the page's height over its
 * width, to compare a gap across with a height down, which are fractions of different lengths.
 */
export function readingOrder(lines: ScanWord[][], aspect = 11 / 8.5): ScanWord[][] {
  const kept = lines.filter((l) => l.length > 0);
  const mid = (l: ScanWord[]) => (top(l) + bottom(l)) / 2;
  const sorted = [...kept].sort((a, b) => mid(a) - mid(b) || left(a) - left(b));
  // A row: lines whose middles fall within the first line's height, so a few pixels of skew do not split it.
  const rows: ScanWord[][][] = [];
  for (const line of sorted) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (row && first && Math.abs(mid(line) - mid(first)) <= (bottom(first) - top(first)) / 2) row.push(line);
    else rows.push([line]);
  }
  const out: ScanWord[][] = [];
  for (const row of rows) {
    const pieces = [...row].sort((a, b) => left(a) - left(b));
    let line: ScanWord[] = [];
    for (const piece of pieces) {
      const height = (bottom(piece) - top(piece)) * aspect;
      // Close enough to run on from the piece before it: a gap under about two line heights.
      if (line.length > 0 && left(piece) - right(line) > height * 2) {
        out.push(line);
        line = [];
      }
      line = line.concat([...piece].sort((a, b) => a.x0 - b.x0));
    }
    if (line.length > 0) out.push(line);
  }
  return out;
}
