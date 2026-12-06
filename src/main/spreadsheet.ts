import path from 'node:path';
import JSZip from 'jszip';
import { columnName } from './util';
import { normalizeForMatch } from './extract';
import { compoundStreams, isCompoundFile, type OfficeFile } from './cfb';
import { PasswordProtected } from './offcrypto';
import { decodeEntities, rawAttr, resolveTarget } from './ooxml';
import { SHEET_HEADER, sheetRef } from '../shared/sheet';

/**
 * Workbooks read as text the assistant can quote: Excel (.xlsx, .xlsm, and the older binary .xls) and OpenDocument
 * (.ods). Each worksheet is a "sheet" of its own (a long one split into parts of whole rows), each row a line that
 * starts with its row number, cells in column order separated by tabs, under a line naming the columns. Values are as
 * the file stores them: numbers without their display format, dates written out (YYYY-MM-DD), text as typed.
 * Formulas and comments on cells are listed under the rows, and hidden sheets, rows and columns are named, so nothing
 * the workbook keeps out of view is lost. A reader that finds more (an .xls's hyperlinks, data validation, text boxes,
 * defined names) lists it after them, each under a heading of its own (`ReadSheet.sections`).
 *
 * A quotation is checked against this text like any other; `sheetCells` then finds which cells the quoted words
 * are in, so a citation can name them ("'Bank 2023'!C14:D14", or "Ledger!B3 (comment)").
 */

export const SHEET_EXT = new Set(['.xlsx', '.xlsm', '.xls', '.ods']);

/** A part holds whole rows up to about this many characters, so a long sheet is read and cited in pieces. */
const PART_CHARS = 20_000;
/** At most this many columns are read in a row: past XFD a sheet is malformed. */
export const MAX_COLUMNS = 16_384;
/** At most this many rows: past Excel's own limit a sheet is malformed. */
export const MAX_ROWS = 1_048_576;

export const unescapeXml = (s: string) =>
  decodeEntities(s.replace(/_x([0-9A-Fa-f]{4})_/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16))));

export const attr = (tag: string, name: string): string | undefined => {
  const value = rawAttr(tag, name);
  return value === undefined ? undefined : unescapeXml(value);
};

/** The words of a string item (shared or inline, or a comment): its text runs, phonetic guides left out. */
const runText = (xml: string) =>
  [...xml.replace(/<rPh\b[^]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([^]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)]
    .map((m) => unescapeXml(m[1] ?? ''))
    .join('');

/** "C14" as its column (0 for A) and row (1-based). */
export function parseCellRef(ref: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) };
}

/** Built-in number formats that show a date, a time or both. */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const TIME_ONLY_IDS = new Set([18, 19, 20, 21, 45, 46, 47]);

/** Whether a format code shows a date or a time: d, m, y, h or s outside quoted text, escapes and [colors]. */
function isDateCode(code: string): boolean {
  const bare = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[(?!h\]|m\]|s\])[^\]]*\]/gi, '');
  return /[dmyhs]/i.test(bare) && !/^[#0.,%\s]*$/.test(bare);
}

/**
 * What an Excel number format shows a number as: "date", "time", or null for a plain number; or, for a format that
 * counts time past a day ("[h]:mm", "[mm]:ss", "[ss]"), the unit it counts in: "hours", "minutes" or "seconds".
 */
export type NumberKind = 'date' | 'time' | 'hours' | 'minutes' | 'seconds' | null;

/** What an Excel number format shows a number as (see `NumberKind`). */
export function formatKind(id: number, code: string | undefined): NumberKind {
  if (code !== undefined) {
    const unquoted = code.replace(/"[^"]*"/g, '').replace(/\\./g, '');
    const elapsed = /\[(h+|m+|s+)\]/i.exec(unquoted)?.[1][0].toLowerCase();
    if (elapsed) return elapsed === 'h' ? 'hours' : elapsed === 'm' ? 'minutes' : 'seconds';
    if (!isDateCode(code)) return null;
    return /[dy]/i.test(code.replace(/"[^"]*"/g, '')) ? 'date' : 'time';
  }
  // Built-in format 46 is "[h]:mm:ss".
  if (id === 46) return 'hours';
  return DATE_FORMAT_IDS.has(id) ? (TIME_ONLY_IDS.has(id) ? 'time' : 'date') : null;
}

/**
 * Time past a day as a format such as "[h]:mm" shows it: 1.25 days as "30:00" in hours, "1800:00" in minutes,
 * "108000" in seconds; with the seconds after the minutes where there are any.
 */
function elapsedText(days: number, unit: 'hours' | 'minutes' | 'seconds'): string {
  const secs = Math.round(days * 86_400);
  const two = (n: number) => String(n).padStart(2, '0');
  if (unit === 'seconds') return String(secs);
  if (unit === 'minutes') return `${Math.floor(secs / 60)}:${two(secs % 60)}`;
  return `${Math.floor(secs / 3600)}:${two(Math.floor(secs / 60) % 60)}${secs % 60 ? `:${two(secs % 60)}` : ''}`;
}

/** A serial date as Excel counts it, written out: "2023-03-14", "2023-03-14 09:30", or "09:30" for a time alone. */
export function serialDate(serial: number, date1904: boolean, timeOnly = false): string {
  // Day 0 is 1899-12-30 (Excel's 1900 calendar counts a 29 February 1900 that never was), or 1904-01-01.
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(base + Math.round(serial * 86_400_000));
  const iso = d.toISOString();
  const day = iso.slice(0, 10);
  const secs = d.getUTCSeconds();
  const time = `${iso.slice(11, 16)}${secs ? `:${String(secs).padStart(2, '0')}` : ''}`;
  if (timeOnly || (serial < 1 && serial >= 0 && !Number.isInteger(serial))) return time;
  return Number.isInteger(serial) ? day : `${day} ${time}`;
}

/** A number in a cell formatted as a date or time, written out; a plain number as Excel shows its value. */
export function cellNumber(n: number, kind: NumberKind, date1904: boolean): string {
  if (!kind || !Number.isFinite(n) || n < 0 || n >= 2_958_466) return numberText(n);
  if (kind === 'date' || kind === 'time') return serialDate(n, date1904, kind === 'time');
  return elapsedText(n, kind);
}

/** A stored number as Excel shows its value: at most 15 significant digits, so 0.1+0.2 reads 0.3. */
export const numberText = (v: string | number) => {
  const n = Number(v);
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : String(v);
};

export type Hidden = 'visible' | 'hidden' | 'veryHidden';

/** A sheet as read from any kind of workbook, before it is written out as text. */
export interface ReadSheet {
  name: string;
  hidden: Hidden;
  /** Rows with something in them, in order: their number and cells (index 0 is column A). */
  rows: { n: number; cells: string[] }[];
  formulas: { ref: string; formula: string }[];
  comments: { ref: string; author?: string; date?: string; text: string }[];
  hiddenRows: number[];
  hiddenCols: number[];
  columns: number;
  chart: boolean;
  /** More to say in the line at the top of the sheet: what kind of sheet it is, formulas not read. */
  notes: string[];
  /** What a sheet without cells is, in place of "This sheet is empty." */
  about?: string;
  /**
   * More of what the sheet holds, each under a heading of its own after the formulas and comments (hyperlinks, data
   * validation, text boxes): a line for each, with the cell or cells it belongs to where it belongs to some.
   */
  sections: { heading: string; lines: { ref?: string; text: string }[] }[];
}

/** A line under `heading` on a sheet (see `ReadSheet.sections`), for the cell or cells `ref` ("B3", "B3:D4") or none. */
export function sheetLine(sheet: ReadSheet, heading: string, text: string, ref?: string): void {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return;
  let section = sheet.sections.find((s) => s.heading === heading);
  if (!section) sheet.sections.push((section = { heading, lines: [] }));
  section.lines.push(ref ? { ref, text: t } : { text: t });
}

/** Collects one sheet's cells in any order, and gives them back as ReadSheet rows. */
export class SheetBuilder {
  readonly sheet: ReadSheet;
  private cells = new Map<number, string[]>();
  constructor(name: string, hidden: Hidden) {
    this.sheet = {
      name,
      hidden,
      rows: [],
      formulas: [],
      comments: [],
      hiddenRows: [],
      hiddenCols: [],
      columns: 0,
      chart: false,
      notes: [],
      sections: [],
    };
  }
  /** A cell's text (row from 1, column from 0); an empty one is left out. */
  set(row: number, col: number, value: string): void {
    if (col < 0 || col >= MAX_COLUMNS || row < 1 || row > MAX_ROWS) return;
    // A cell's own line breaks and tabs would read as other rows and cells.
    const text = value.replace(/\s+/g, ' ').trim();
    if (!text) return;
    let row_ = this.cells.get(row);
    if (!row_) this.cells.set(row, (row_ = []));
    row_[col] = text;
  }
  formula(row: number, col: number, formula: string): void {
    // A line break typed in a formula would read as another line of the list.
    const text = formula.replace(/[\r\n\t]+/g, ' ');
    if (text) this.sheet.formulas.push({ ref: `${columnName(col)}${row}`, formula: text });
  }
  /** A line under `heading` (see `ReadSheet.sections`), for the cell or cells `ref` ("B3", "B3:D4") or none. */
  line(heading: string, text: string, ref?: string): void {
    sheetLine(this.sheet, heading, text, ref);
  }
  comment(row: number, col: number, text: string, author?: string, date?: string): void {
    let t = text.replace(/\s+/g, ' ').trim();
    // Excel starts a note with its author's name and a colon; it is said once, as the author.
    const who = author?.replace(/\s+/g, ' ').trim();
    if (who && t.startsWith(`${who}:`)) t = t.slice(who.length + 1).trim();
    if (!t) return;
    this.sheet.comments.push({
      ref: `${columnName(col)}${row}`,
      text: t,
      ...(author?.trim() ? { author: author.replace(/\s+/g, ' ').trim() } : {}),
      ...(date ? { date } : {}),
    });
  }
  done(): ReadSheet {
    // Each reference is read once, not at every comparison of the sort.
    const byPlace = <T extends { ref: string }>(list: T[]): T[] =>
      list
        .map((item) => ({ item, at: parseCellRef(item.ref)! }))
        .sort((a, b) => a.at.row - b.at.row || a.at.col - b.at.col)
        .map((x) => x.item);
    for (const n of [...this.cells.keys()].sort((a, b) => a - b)) {
      const cells = this.cells.get(n)!;
      this.sheet.columns = Math.max(this.sheet.columns, cells.length);
      this.sheet.rows.push({ n, cells: Array.from(cells, (x) => x ?? '') });
    }
    this.sheet.formulas = byPlace(this.sheet.formulas);
    this.sheet.comments = byPlace(this.sheet.comments);
    this.sheet.hiddenRows = [...new Set(this.sheet.hiddenRows)].sort((a, b) => a - b);
    this.sheet.hiddenCols = [...new Set(this.sheet.hiddenCols)].sort((a, b) => a - b);
    return this.sheet;
  }
}

// ---------- Excel 2007 and later (.xlsx, .xlsm) ----------

interface SheetInfo {
  name: string;
  hidden: Hidden;
  path: string | null;
}

async function relationships(zip: JSZip, part: string): Promise<{ type: string; target: string; id: string }[]> {
  const rels = await zip
    .file(path.posix.join(path.posix.dirname(part), '_rels', `${path.posix.basename(part)}.rels`))
    ?.async('string');
  return [...(rels ?? '').matchAll(/<Relationship\b[^>]*>/g)].flatMap((m) => {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    const mode = attr(m[0], 'TargetMode');
    return id && target && mode !== 'External'
      ? [{ id, type: attr(m[0], 'Type') ?? '', target: resolveTarget(part, target) }]
      : [];
  });
}

/** Shared strings, styles, people who comment, and the date setting the cells are read with. */
async function workbookParts(zip: JSZip) {
  const workbook = await zip.file('xl/workbook.xml')?.async('string');
  if (!workbook) throw new Error('This file is not an Excel workbook: it has no xl/workbook.xml.');
  const targets = new Map((await relationships(zip, 'xl/workbook.xml')).map((r) => [r.id, r.target]));
  const sheets: SheetInfo[] = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const rid = attr(m[0], 'r:id') ?? attr(m[0], 'id');
    const state = attr(m[0], 'state');
    return {
      name: attr(m[0], 'name') ?? 'Sheet',
      hidden: state === 'hidden' || state === 'veryHidden' ? state : 'visible',
      path: rid ? (targets.get(rid) ?? null) : null,
    };
  });
  const pr = /<workbookPr\b[^>]*>/.exec(workbook)?.[0] ?? '';
  const d1904 = attr(pr, 'date1904');
  const date1904 = d1904 === '1' || d1904 === 'true';

  const sstXml = (await zip.file('xl/sharedStrings.xml')?.async('string')) ?? '';
  const shared = [...sstXml.matchAll(/<si>([^]*?)<\/si>|<si\/>/g)].map((m) => runText(m[1] ?? ''));

  const styles = (await zip.file('xl/styles.xml')?.async('string')) ?? '';
  const codes = new Map<number, string>();
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attr(m[0], 'numFmtId'));
    const code = attr(m[0], 'formatCode');
    if (Number.isFinite(id) && code !== undefined) codes.set(id, code);
  }
  const xfs = /<cellXfs\b[^>]*>([^]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  const styleKind = [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    return formatKind(id, codes.get(id));
  });

  // The people threaded comments name, by their id.
  const persons = new Map<string, string>();
  for (const f of Object.keys(zip.files).filter((f) => /^xl\/persons\/[^/]+\.xml$/i.test(f)))
    for (const m of ((await zip.file(f)?.async('string')) ?? '').matchAll(/<person\b[^>]*>/g)) {
      const id = attr(m[0], 'id');
      if (id) persons.set(id, attr(m[0], 'displayName') ?? '');
    }
  return { sheets, date1904, shared, styleKind, persons };
}

async function readXlsxSheet(
  zip: JSZip,
  info: SheetInfo,
  parts: Awaited<ReturnType<typeof workbookParts>>,
): Promise<ReadSheet> {
  const b = new SheetBuilder(info.name, info.hidden);
  const xml = info.path ? await zip.file(info.path)?.async('string') : undefined;
  if (!xml || !/<sheetData\b/.test(xml)) {
    b.sheet.chart = true;
    return b.done();
  }
  for (const m of xml.matchAll(/<col\b[^>]*>/g)) {
    if (attr(m[0], 'hidden') !== '1' && attr(m[0], 'hidden') !== 'true') continue;
    const min = Number(attr(m[0], 'min'));
    const max = Math.min(Number(attr(m[0], 'max')), min + 200);
    for (let c = min; c <= max; c++) b.sheet.hiddenCols.push(c - 1);
  }
  let rowN = 0;
  for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([^]*?)<\/row>)/g)) {
    const tag = `<row${r[1]}>`;
    rowN = Number(attr(tag, 'r') ?? rowN + 1);
    const hidden = attr(tag, 'hidden');
    if (hidden === '1' || hidden === 'true') b.sheet.hiddenRows.push(rowN);
    let col = -1;
    for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([^]*?)<\/c>)/g)) {
      const ctag = `<c${c[1]}>`;
      const ref = attr(ctag, 'r');
      col = ref ? (parseCellRef(ref)?.col ?? col + 1) : col + 1;
      if (col >= MAX_COLUMNS) break;
      const body = c[2] ?? '';
      const type = attr(ctag, 't') ?? 'n';
      const v = /<v(?:\s[^>]*)?>([^]*?)<\/v>/.exec(body)?.[1];
      const f = /<f(?:\s[^>]*)?>([^]*?)<\/f>/.exec(body)?.[1];
      if (f) b.formula(rowN, col, `=${unescapeXml(f)}`);
      let text = '';
      if (type === 's') text = v === undefined ? '' : (parts.shared[Number(v)] ?? '');
      else if (type === 'inlineStr') text = runText(/<is>([^]*?)<\/is>/.exec(body)?.[1] ?? '');
      else if (type === 'b') text = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
      else if (type === 'str' || type === 'e' || type === 'd') text = v === undefined ? '' : unescapeXml(v);
      else if (v !== undefined)
        text = cellNumber(Number(unescapeXml(v)), parts.styleKind[Number(attr(ctag, 's') ?? 0)], parts.date1904);
      b.set(rowN, col, text);
    }
  }

  // Comments: threaded ones (Excel 365) with their author and time, and notes. A threaded comment is also kept as a
  // note for older versions of Excel, so a cell with a threaded comment is not read twice.
  const rels = await relationships(zip, info.path!);
  const threaded = new Set<string>();
  for (const rel of rels.filter((r) => /\/threadedComment$/i.test(r.type))) {
    const tc = (await zip.file(rel.target)?.async('string')) ?? '';
    for (const m of tc.matchAll(/<threadedComment\b([^>]*)>([^]*?)<\/threadedComment>/g)) {
      const tag = `<x${m[1]}>`;
      const place = parseCellRef(attr(tag, 'ref') ?? '');
      if (!place) continue;
      const text = unescapeXml(/<text>([^]*?)<\/text>/.exec(m[2])?.[1] ?? '');
      const date = attr(tag, 'dT');
      b.comment(
        place.row,
        place.col,
        text,
        parts.persons.get(attr(tag, 'personId') ?? ''),
        date?.slice(0, 16).replace('T', ' '),
      );
      threaded.add(attr(tag, 'ref')!.toUpperCase());
    }
  }
  for (const rel of rels.filter((r) => /\/comments$/i.test(r.type))) {
    const cx = (await zip.file(rel.target)?.async('string')) ?? '';
    const authors = [...(/<authors>([^]*?)<\/authors>/.exec(cx)?.[1] ?? '').matchAll(/<author>([^]*?)<\/author>/g)].map(
      (m) => unescapeXml(m[1]),
    );
    for (const m of cx.matchAll(/<comment\b([^>]*)>([^]*?)<\/comment>/g)) {
      const tag = `<x${m[1]}>`;
      const ref = attr(tag, 'ref') ?? '';
      const place = parseCellRef(ref);
      if (!place || threaded.has(ref.toUpperCase())) continue;
      b.comment(place.row, place.col, runText(m[2]), authors[Number(attr(tag, 'authorId') ?? -1)]);
    }
  }
  return b.done();
}

async function readXlsx(zip: JSZip): Promise<ReadSheet[]> {
  const parts = await workbookParts(zip);
  const sheets: ReadSheet[] = [];
  for (const info of parts.sheets) sheets.push(await readXlsxSheet(zip, info, parts));
  return sheets;
}

// ---------- Writing a workbook out as pages of text ----------

function ranges(numbers: number[]): string {
  const out: string[] = [];
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    out.push(i === j ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`);
    i = j;
  }
  return out.join(', ');
}

const commentLine = (c: ReadSheet['comments'][number]) =>
  `${c.ref}\t${c.author ? `${c.author}${c.date ? `, ${c.date}` : ''}: ` : c.date ? `${c.date}: ` : ''}${c.text}`;

/** Sheets as pages of text, one sheet (or one part of a long sheet) each. */
export function sheetPages(sheets: ReadSheet[]): string[] {
  const pages: string[] = [];
  for (const [i, sheet] of sheets.entries()) {
    const name = `Sheet "${sheet.name.replace(/"/g, '""')}"`;
    const notes = [
      sheet.hidden !== 'visible' ? (sheet.hidden === 'veryHidden' ? 'very hidden sheet' : 'hidden sheet') : '',
      sheet.hiddenRows.length ? `hidden rows ${ranges(sheet.hiddenRows)}` : '',
      sheet.hiddenCols.length ? `hidden columns ${sheet.hiddenCols.map(columnName).join(', ')}` : '',
      ...sheet.notes,
    ].filter(Boolean);
    const sheetNo = `sheet ${i + 1} of ${sheets.length}`;
    // The row a section's line belongs to, or 0 for a line of the sheet as a whole, which goes with its first part.
    const sectionRows = sheet.sections.map((s) =>
      s.lines.map((l) => (l.ref ? parseCellRef(l.ref.split(':')[0])!.row : 0)),
    );
    const sectionLines = (keep: (row: number) => boolean) =>
      sheet.sections.flatMap((s, n) => {
        const lines = s.lines.filter((_l, m) => keep(sectionRows[n][m]));
        return lines.length ? ['', `${s.heading}:`, ...lines.map((l) => (l.ref ? `${l.ref}\t${l.text}` : l.text))] : [];
      });
    if (sheet.chart || (sheet.rows.length === 0 && sheet.comments.length === 0 && sheet.formulas.length === 0)) {
      pages.push(
        [
          `${name} (${sheetNo}${notes.length ? `; ${notes.join('; ')}` : ''})`,
          sheet.about ?? (sheet.chart ? 'A chart sheet: it has no cells.' : 'This sheet is empty.'),
          ...sectionLines(() => true),
        ].join('\n'),
      );
      continue;
    }
    const columns = `row\t${Array.from({ length: Math.max(1, sheet.columns) }, (_, c) => columnName(c)).join('\t')}`;
    const lines = sheet.rows.map((r) => `${r.n}\t${r.cells.join('\t')}`.replace(/\t+$/, ''));
    // Rows into parts of about PART_CHARS; formulas and comments follow the rows they belong to.
    const chunks: { from: number; to: number; lines: string[] }[] = [];
    let current: string[] = [];
    let size = 0;
    let first = 0;
    for (const [j, line] of lines.entries()) {
      if (current.length > 0 && size + line.length > PART_CHARS) {
        chunks.push({ from: sheet.rows[first].n, to: sheet.rows[j - 1].n, lines: current });
        current = [];
        size = 0;
        first = j;
      }
      current.push(line);
      size += line.length + 1;
    }
    if (current.length)
      chunks.push({ from: sheet.rows[first].n, to: sheet.rows[sheet.rows.length - 1].n, lines: current });
    // Comments on cells past the last row with a value go with the last part.
    // Each reference's row is read once, not again for every part.
    const formulaRows = sheet.formulas.map((f) => parseCellRef(f.ref)!.row);
    const commentRows = sheet.comments.map((c) => parseCellRef(c.ref)!.row);
    const lastRow = [...commentRows, ...sectionRows.flat()].reduce((a, b) => Math.max(a, b), 0);
    // A sheet whose formulas all came out empty has no rows of its own; its part spans the formulas.
    if (chunks.length === 0)
      chunks.push({ from: 1, to: formulaRows.reduce((a, b) => Math.max(a, b), lastRow), lines: [] });
    else chunks[chunks.length - 1].to = Math.max(chunks[chunks.length - 1].to, lastRow);
    const inRows = (row: number, from: number, to: number, k: number) =>
      (k === 0 || row >= from) && (k === chunks.length - 1 || row <= to);
    for (const [k, chunk] of chunks.entries()) {
      const rowsNote =
        chunks.length > 1
          ? `rows ${chunk.from}–${chunk.to}, part ${k + 1} of ${chunks.length}`
          : `rows ${chunk.from}–${chunk.to}`;
      const formulas = sheet.formulas.filter((_f, n) => inRows(formulaRows[n], chunk.from, chunk.to, k));
      const comments = sheet.comments.filter((_c, n) => inRows(commentRows[n], chunk.from, chunk.to, k));
      pages.push(
        [
          `${name} (${sheetNo}; ${rowsNote}${notes.length ? `; ${notes.join('; ')}` : ''})`,
          columns,
          ...chunk.lines,
          ...(formulas.length ? ['', 'Formulas:', ...formulas.map((f) => `${f.ref}\t${f.formula}`)] : []),
          ...(comments.length ? ['', 'Comments:', ...comments.map(commentLine)] : []),
          ...sectionLines((row) => (row === 0 ? k === 0 : inRows(row, chunk.from, chunk.to, k))),
        ].join('\n'),
      );
    }
  }
  if (pages.length === 0) pages.push('This workbook has no sheets.');
  return pages;
}

/**
 * A workbook as pages of text, one sheet (or one part of a long sheet) each. Which kind of workbook it is is told
 * from what it holds, not its name: a zip package is Excel or OpenDocument, a compound file is an Excel 97–2003
 * .xls, or an Excel 2007 package saved with a password to open, which is read once it has been opened
 * (`openProtected`).
 */
export async function readWorkbook(file: OfficeFile): Promise<string[]> {
  const biff = Buffer.isBuffer(file) && file.length >= 8 ? file.readUInt16LE(0) : null;
  if (!Buffer.isBuffer(file) || isCompoundFile(file) || biff === 0x0809) {
    const { readXls, malformed } = await import('./xls');
    // A workbook's stream saved on its own, outside a compound file, as some programs write one.
    const streams = !Buffer.isBuffer(file)
      ? file
      : biff === 0x0809
        ? new Map([[file.readUInt16LE(4) === 0x0500 ? 'Book' : 'Workbook', file]])
        : compoundStreams(file, malformed);
    if (streams.has('EncryptedPackage')) throw new PasswordProtected('workbook');
    try {
      return sheetPages(readXls(streams));
    } catch (err) {
      // A length or offset that runs past the end of a record, which the reader did not foresee.
      if (err instanceof RangeError)
        throw new Error('This .xls file is damaged or not an Excel workbook.', { cause: err });
      throw err;
    }
  }
  // Excel 2.x, 3.0 and 4.0 saved a workbook as a bare stream of records starting with one of these.
  if (biff === 0x0009 || biff === 0x0209 || biff === 0x0409)
    throw new Error(
      'This is an Excel 2.x–4.0 workbook (1987–1992), older than the formats the app reads. Save it as .xlsx in Excel or LibreOffice to read it.',
    );
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error('This file could not be opened as a workbook: it is not a valid Excel or OpenDocument file.');
  }
  if (zip.file('content.xml') && !zip.file('xl/workbook.xml')) {
    const { readOds } = await import('./ods');
    return sheetPages(await readOds(zip));
  }
  return sheetPages(await readXlsx(zip));
}

// ---------- Which cells a quotation is in ----------

/**
 * The cells a quotation was taken from on a page of a workbook, as a reference: "Ledger!C14", "'Bank 2023'!B3:D3",
 * or across rows "Ledger!B3:D5"; or the cell whose comment, hyperlink or data validation rule it quotes,
 * "Ledger!B3 (comment)". Null when the page is not a sheet's or the quote is not found within its cells or those lists
 * (it was quoted from the heading, the formulas, or what the sheet holds that is not in a cell).
 */
export function sheetCells(pageText: string, quote: string): string | null {
  const lines = pageText.split('\n');
  const head = SHEET_HEADER.exec(lines[0] ?? '');
  if (!head || !(lines[1] ?? '').startsWith('row\t')) return null;
  const q = normalizeForMatch(quote);
  if (!q) return null;
  const sheet = sheetRef(head[1].replace(/""/g, '"'));
  // The cells' words joined as the checker reads them, with where each cell starts and ends.
  let joined = '';
  const spans: { start: number; end: number; col: number; row: number }[] = [];
  let i = 2;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line === '') break;
    const fields = line.split('\t');
    const row = Number(fields[0]);
    if (!Number.isInteger(row)) break;
    for (let c = 1; c < fields.length; c++) {
      const words = normalizeForMatch(fields[c]);
      if (!words) continue;
      if (joined) joined += ' ';
      spans.push({ start: joined.length, end: joined.length + words.length, col: c - 1, row });
      joined += words;
    }
  }
  const at = joined.indexOf(q);
  if (at >= 0) {
    const hit = spans.filter((s) => s.end > at && s.start < at + q.length);
    if (hit.length > 0) {
      const cols = hit.map((s) => s.col);
      const rows = hit.map((s) => s.row);
      const from = `${columnName(Math.min(...cols))}${Math.min(...rows)}`;
      const to = `${columnName(Math.max(...cols))}${Math.max(...rows)}`;
      return `${sheet}!${from === to ? from : `${from}:${to}`}`;
    }
  }
  // A comment, a hyperlink or a data validation rule: the quotation is within one line of its list, which names its
  // cells. A list ends at the blank line before the next.
  for (const [heading, what] of CITED_LISTS) {
    const start = lines.indexOf(heading, i);
    if (start < 0) continue;
    for (const line of lines.slice(start + 1)) {
      const tab = line.indexOf('\t');
      if (tab <= 0) break;
      if (normalizeForMatch(line.slice(tab + 1)).includes(q)) return `${sheet}!${line.slice(0, tab)} (${what})`;
    }
  }
  return null;
}

/** The lists under a sheet's rows whose lines each name their cells, and what a quotation from one is cited as. */
const CITED_LISTS: [heading: string, what: string][] = [
  ['Comments:', 'comment'],
  ['Hyperlinks:', 'hyperlink'],
  ['Data validation:', 'data validation'],
];
