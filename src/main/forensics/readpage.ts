import { pairedRows } from '../../shared/pageRegions';
import type { PageTable, ScanWord } from '../../shared/types';
import { pageTextWithTables } from './tables';
import { stampOf, tagText, type PageLayout } from './layout';
import { layoutNumberedLines } from './transcript';

/** What a page's text is made of once the recognizer has read it. */
export interface ReadPageInput {
  /** What the recognizer returned for the page, as it wrote it (with a transcript's line numbers put back in place). */
  reading: string;
  /** The page's lines after headers, footers and stamps were taken out; null when the reading came without words. */
  layout: PageLayout | null;
  /** The picture's size in pixels, which a transcript's line numbers are worked out in; unknown for some callers. */
  size?: { width: number; height: number } | null;
  /**
   * The file's own text for the page, when it is kept beside the reading: a short stamp or number on a scan. A page
   * whose own text is set aside is given an empty string here.
   */
  keptOwn: string;
}

/** A line of words as one line of text: the words joined by single spaces. */
const lineText = (line: ScanWord[]) => line.map((w) => w.text).join(' ');

/** Spacing collapsed, so a line is compared by its words. */
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * A page's text with the lines it sets across from each other written row by row, as a person reads a caption
 * ("STATE OF INDIANA )" then "IN THE CARROLL CIRCUIT COURT"), or null when the page has no such lines or its text
 * cannot be matched line for line to the words (then it is written as it was). `reading` is the recognizer's own
 * text, tried against the words so that the paragraph breaks it wrote are kept; when it is not given (the page's
 * body is written from its lines) the rows are written between the other lines.
 */
function withPairedRows(lines: ScanWord[][], aspect: number, reading: string | null): string | null {
  const paired = pairedRows(lines, lineText, aspect);
  if (!paired) return null;
  const texts = lines.map(lineText);
  const write = (at: number, text: string): string[] =>
    paired.instead.get(at) ?? (paired.dropped.has(at) ? [] : [text]);
  if (reading === null)
    return texts
      .flatMap((t, i) => write(i, t))
      .join('\n')
      .trim();
  const rows = reading.split('\n');
  const written = rows.map((r, at) => ({ r, at })).filter(({ r }) => r.trim() !== '');
  // The reading's lines are the words' lines, in the same order; if they are not, it is left as the recognizer wrote it.
  if (written.length !== lines.length || written.some(({ r }, k) => squash(r) !== squash(texts[k]))) return null;
  const at = new Map(written.map(({ at: row }, k) => [row, k]));
  const out = rows.flatMap((r, row) => (at.has(row) ? write(at.get(row)!, r) : [r]));
  // Where a line that stood alone in its paragraph was moved into a row, the blank lines around it are one.
  return out
    .filter((r, k) => r.trim() !== '' || (k > 0 && out[k - 1].trim() !== ''))
    .join('\n')
    .trim();
}

/** Letters and digits only, lower case: enough to tell that two stamps say the same. */
const sameStamp = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** What a page read by the recognizer comes to: its text, and the tables written into it, as the grids kept beside it. */
export interface ReadPage {
  text: string;
  tables: PageTable[];
}

/**
 * The text of a page that was read by the recognizer, and the tables found in it. Where nothing on the page is a
 * header, footer or stamp, and no table is found, it is the reading as the recognizer wrote it. Where something is,
 * the body lines come first and the tagged lines follow them, each marked as what it is, so a sticker in a corner no
 * longer runs into the sentence it was stuck over. A short stamp the file carries as text (a Bates number) is written
 * the same way, after the body, rather than before it. A table in the body is written in place of the lines it was
 * read from, as a Markdown table, in the recognizer's words; a court transcript page, whose line numbers would pass
 * for a column, is not searched for tables.
 */
export function readPage(input: ReadPageInput): ReadPage {
  const { reading, layout, size, keptOwn } = input;
  const tagged = layout?.tagged ?? [];
  let body = reading;
  let tables: PageTable[] = [];
  if (layout && layout.body.length > 0) {
    // Transcript line numbers are worked out in pixels; fractions of a page would put every number in one column.
    const [w, h] = [size?.width ?? 1000, size?.height ?? 1000];
    const placed = layout.body.map((l) => ({
      words: l.map((x) => ({ text: x.text, x0: x.x0 * w, y0: x.y0 * h, x1: x.x1 * w, y1: x.y1 * h })),
    }));
    const numbered = layoutNumberedLines(placed);
    const found = numbered === null ? pageTextWithTables(layout.body, lineText) : null;
    if (found && found.tables.length > 0) {
      body = found.text.trim();
      tables = found.tables.map(({ rows, x0, y0, x1, y1 }) => ({ rows, x0, y0, x1, y1 }));
    } else if (tagged.length > 0) body = (numbered ?? layout.body.map(lineText).join('\n')).trim();
    // A page of lines set across from each other (a caption) is written row by row, where nothing else rewrote it.
    if (numbered === null && tables.length === 0) {
      const aspect = size && size.width > 0 ? size.height / size.width : undefined;
      body = withPairedRows(layout.body, aspect ?? 11 / 8.5, tagged.length > 0 ? null : reading) ?? body;
    }
  }
  const ownStamp = keptOwn ? stampOf(keptOwn) : null;
  // The file's own stamp is exact; the same words read from the picture are not written twice.
  const dropped = ownStamp ? sameStamp(ownStamp.replace(/^\[stamp: "|"\]$/g, '')) : null;
  const lines = tagged.filter((t) => !(t.kind === 'stamp' && dropped !== null && sameStamp(t.text) === dropped));
  const after = lines.length > 0 ? tagText(lines) : '';
  const own = keptOwn.trim();
  const parts = ownStamp ? [body, ownStamp, after] : own ? [own, body, after] : [body, after];
  return { text: parts.filter((p) => p !== '').join('\n'), tables };
}

/** The text of a page read by the recognizer (see `readPage`). */
export function readPageText(input: ReadPageInput): string {
  return readPage(input).text;
}
