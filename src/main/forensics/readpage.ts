import { pairedRows } from '../../shared/pageRegions';
import type { PageTable, ScanWord } from '../../shared/types';
import { pageTextWithTables, type TableBox } from './tables';
import { lineText, stampOf, stampsOf, tagText, type PageLayout } from './layout';
import { layoutNumberedLines } from './transcript';
import { messageThread, threadText } from './messageThread';

/** What a page's text is made of once the recognizer has read it. */
interface ReadPageInput {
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

/** Spacing collapsed to single spaces, so a line is compared by its words. */
const oneSpaced = (text: string) => text.replace(/\s+/g, ' ').trim();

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
  if (written.length !== lines.length || written.some(({ r }, k) => oneSpaced(r) !== oneSpaced(texts[k]))) return null;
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
interface ReadPage {
  text: string;
  tables: PageTable[];
}

/** The body of a page, written from its lines, and the tables found in it. */
interface Body {
  text: string;
  tables: PageTable[];
}

/**
 * The lines of a page's body written as text: where a table is found it is written in place of its lines (see
 * `readPage`). `dismissed` is the places of tables a person said are not tables; given (even empty), the page is being
 * made again from its kept words, for a page that had tables, so it is not a transcript page of numbered lines and is
 * not searched for them.
 */
function bodyOf(input: {
  reading: string;
  layout: PageLayout;
  size?: ReadPageInput['size'];
  dismissed?: TableBox[];
}): Body {
  const { reading, layout, size, dismissed } = input;
  const tagged = layout.tagged;
  // A screenshot of a message thread is written message by message, each under the side of the screen it is on: it
  // has no tables, numbered lines or captions to look for.
  const thread = !dismissed && size && size.width > 0 ? messageThread(layout.body, size.height / size.width) : null;
  if (thread) return { text: threadText(thread), tables: [] };
  let text = reading;
  let tables: PageTable[] = [];
  // Transcript line numbers are worked out in pixels; fractions of a page would put every number in one column.
  const [w, h] = [size?.width ?? 1000, size?.height ?? 1000];
  const placed = layout.body.map((l) => ({
    words: l.map((x) => ({ text: x.text, x0: x.x0 * w, y0: x.y0 * h, x1: x.x1 * w, y1: x.y1 * h })),
  }));
  const numbered = dismissed ? null : layoutNumberedLines(placed);
  const found = numbered === null ? pageTextWithTables(layout.body, lineText, dismissed) : null;
  if (found && found.tables.length > 0) {
    text = found.text.trim();
    tables = found.tables.map(({ rows, x0, y0, x1, y1 }) => ({ rows, x0, y0, x1, y1 }));
  } else if (tagged.length > 0) text = (numbered ?? layout.body.map(lineText).join('\n')).trim();
  // A page of lines set across from each other (a caption) is written row by row, where nothing else rewrote it.
  if (numbered === null && tables.length === 0) {
    const aspect = size && size.width > 0 ? size.height / size.width : undefined;
    text = withPairedRows(layout.body, aspect ?? 11 / 8.5, tagged.length > 0 ? null : reading) ?? text;
  }
  return { text, tables };
}

/**
 * A page's body as it was written with every table found in it, and as it is written without the ones at the places
 * in `dismissed`: the same lines, laid out as lines where those tables were. Null when no table at such a place is
 * found on the page. The recognizer's own text is not kept, so where a page has nothing else to be written from, its
 * lines stand in for it, which loses only the paragraph breaks the recognizer wrote.
 */
export function bodyWithoutTables(
  layout: PageLayout,
  dismissed: TableBox[],
): { before: string; after: string; remaining: PageTable[] } | null {
  if (layout.body.length === 0 || dismissed.length === 0) return null;
  const before = bodyOf({ reading: '', layout, dismissed: [] });
  if (before.tables.length === 0) return null;
  const after = bodyOf({ reading: layout.body.map(lineText).join('\n'), layout, dismissed });
  if (after.tables.length === before.tables.length) return null;
  return { before: before.text, after: after.text, remaining: after.tables };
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
  const { text: body, tables } =
    layout && layout.body.length > 0 ? bodyOf({ reading, layout, size }) : { text: reading, tables: [] };
  const ownStamp = keptOwn ? stampOf(keptOwn) : null;
  // The file's own stamp is exact; the same words read from the picture are not written twice.
  const dropped = ownStamp ? sameStamp(stampsOf(ownStamp)[0] ?? '') : null;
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
