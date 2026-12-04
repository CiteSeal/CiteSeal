import { findRegions, pageRows } from './pageRegions';
import type { ScanWord } from './types';

/**
 * The lines OCR found on a page, in the order a person reads them: top to bottom, and along a row left to right.
 * The recognizer returns blocks in its own order (a list's numbers as one block, the paragraphs as another, a
 * header after the body), and the browser selects between two points in the order the words were laid down, so
 * laid down as returned a drag over two lines could take in everything the recognizer put between them.
 *
 * Pieces of one row that sit close together (a list number and its text) are joined into one line; pieces far
 * apart (columns, the cells of a table) stay separate lines, left to right. Where the page sets running text in two
 * columns (see `findRegions`), the left column is laid down whole and then the right one, so a drag down a column
 * does not take in the words of the other beside it. This is for laying words over the page only: the words kept, and
 * the page's text, stay in the order they were read. `aspect` is the page's height over its width, to compare a gap
 * across with a height down, which are fractions of different lengths.
 */
export function readingOrder(lines: ScanWord[][], aspect = 11 / 8.5): ScanWord[][] {
  const rows = pageRows(lines, aspect);
  const columns = new Map(
    findRegions(rows)
      .filter((r) => r.kind === 'columns' && r.prose)
      .map((r) => [r.from, r]),
  );
  const out: ScanWord[][] = [];
  for (let i = 0; i < rows.length; i++) {
    const region = columns.get(i);
    if (region) {
      for (const side of ['left', 'right'] as const)
        for (const s of region.sides) if (s[side]) out.push(s[side]!.words);
      i = region.to;
    } else for (const piece of rows[i].pieces) out.push(piece.words);
  }
  return out;
}
