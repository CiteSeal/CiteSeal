import JSZip from 'jszip';
import { columnName } from './xlsx';
import { normalizeForMatch } from './extract';

/**
 * Excel workbooks (.xlsx, .xlsm) read as text the assistant can quote: each worksheet a "sheet" of its own (a long
 * one split into parts of whole rows), each row a line that starts with its row number, cells in column order
 * separated by tabs, under a line naming the columns. Values are as the file stores them: numbers without their
 * display format, dates written out (YYYY-MM-DD), text as typed. Formulas are listed under the rows, hidden sheets,
 * rows and columns are named, so nothing the workbook keeps out of view is lost.
 *
 * A quotation is checked against this text like any other; `sheetCells` then finds which cells the quoted words
 * are in, so a citation can name them ("'Bank 2023'!C14:D14").
 */

export const SHEET_EXT = new Set(['.xlsx', '.xlsm']);

/** A part holds whole rows up to about this many characters, so a long sheet is read and cited in pieces. */
const PART_CHARS = 20_000;
/** At most this many columns are read in a row: past XFD a sheet is malformed. */
const MAX_COLUMNS = 16_384;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) =>
  s
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&(#x[0-9A-Fa-f]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) =>
      e.startsWith('#x')
        ? String.fromCodePoint(parseInt(e.slice(2), 16))
        : e.startsWith('#')
          ? String.fromCodePoint(Number(e.slice(1)))
          : ENTITIES[e],
    );

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unescape(m[2] ?? m[3]) : undefined;
};

/** The words of a string item (shared or inline): its text runs, phonetic guides left out. */
const runText = (xml: string) =>
  [...xml.replace(/<rPh\b[^]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([^]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)]
    .map((m) => unescape(m[1] ?? ''))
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

/** A stored number as Excel shows its value: at most 15 significant digits, so 0.1+0.2 reads 0.3. */
const numberText = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : v;
};

interface SheetInfo {
  name: string;
  hidden: 'visible' | 'hidden' | 'veryHidden';
  path: string | null;
}

interface ReadSheet {
  name: string;
  hidden: SheetInfo['hidden'];
  /** Rows with something in them, in order: their number and cells (index 0 is column A). */
  rows: { n: number; cells: string[] }[];
  formulas: { ref: string; formula: string }[];
  hiddenRows: number[];
  hiddenCols: number[];
  columns: number;
  chart: boolean;
}

const resolveTarget = (target: string) =>
  target.startsWith('/') ? target.slice(1) : `xl/${target}`.replace(/\/[^/]+\/\.\.\//g, '/').replace(/^xl\/\.\.\//, '');

/** Shared, styles, and the date setting the cells are read with. */
async function workbookParts(zip: JSZip) {
  const workbook = await zip.file('xl/workbook.xml')?.async('string');
  if (!workbook) throw new Error('This file is not an Excel workbook: it has no xl/workbook.xml.');
  const rels = (await zip.file('xl/_rels/workbook.xml.rels')?.async('string')) ?? '';
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    if (id && target) targets.set(id, resolveTarget(target));
  }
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
  /** For each cell style: "date", "time" or null. */
  const styleKind = [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    const code = codes.get(id);
    if (code !== undefined) {
      if (!isDateCode(code)) return null;
      return /[dy]/i.test(code.replace(/"[^"]*"/g, '')) ? 'date' : 'time';
    }
    return DATE_FORMAT_IDS.has(id) ? (TIME_ONLY_IDS.has(id) ? 'time' : 'date') : null;
  });
  return { sheets, date1904, shared, styleKind };
}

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

async function readSheet(
  zip: JSZip,
  info: SheetInfo,
  parts: Awaited<ReturnType<typeof workbookParts>>,
): Promise<ReadSheet> {
  const sheet: ReadSheet = {
    name: info.name,
    hidden: info.hidden,
    rows: [],
    formulas: [],
    hiddenRows: [],
    hiddenCols: [],
    columns: 0,
    chart: false,
  };
  const xml = info.path ? await zip.file(info.path)?.async('string') : undefined;
  if (!xml || !/<sheetData\b/.test(xml)) {
    sheet.chart = true;
    return sheet;
  }
  for (const m of xml.matchAll(/<col\b[^>]*>/g)) {
    if (attr(m[0], 'hidden') !== '1' && attr(m[0], 'hidden') !== 'true') continue;
    const min = Number(attr(m[0], 'min'));
    const max = Math.min(Number(attr(m[0], 'max')), min + 200);
    for (let c = min; c <= max; c++) sheet.hiddenCols.push(c - 1);
  }
  let rowN = 0;
  for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([^]*?)<\/row>)/g)) {
    const tag = `<row${r[1]}>`;
    rowN = Number(attr(tag, 'r') ?? rowN + 1);
    const hidden = attr(tag, 'hidden');
    if (hidden === '1' || hidden === 'true') sheet.hiddenRows.push(rowN);
    const cells: string[] = [];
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
      if (f !== undefined && f !== '') {
        sheet.formulas.push({ ref: `${columnName(col)}${rowN}`, formula: `=${unescape(f)}` });
      }
      let text = '';
      if (type === 's') text = v === undefined ? '' : (parts.shared[Number(v)] ?? '');
      else if (type === 'inlineStr') text = runText(/<is>([^]*?)<\/is>/.exec(body)?.[1] ?? '');
      else if (type === 'b') text = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
      else if (type === 'str' || type === 'e' || type === 'd') text = v === undefined ? '' : unescape(v);
      else if (v !== undefined) {
        const kind = parts.styleKind[Number(attr(ctag, 's') ?? 0)];
        const n = Number(v);
        text =
          kind && Number.isFinite(n) && n >= 0 && n < 2_958_466
            ? serialDate(n, parts.date1904, kind === 'time')
            : numberText(unescape(v));
      }
      // A cell's own line breaks and tabs would read as other rows and cells.
      text = text.replace(/\s+/g, ' ').trim();
      if (text === '') continue;
      cells[col] = text;
    }
    if (cells.length === 0) continue;
    sheet.columns = Math.max(sheet.columns, cells.length);
    sheet.rows.push({ n: rowN, cells: Array.from(cells, (x) => x ?? '') });
  }
  return sheet;
}

/** The first line of a sheet's part: which sheet, which rows, and what it keeps out of view. */
const HEADER = /^Sheet "((?:[^"]|"")*)"/;

/** A workbook as pages of text, one sheet (or one part of a long sheet) each. */
export async function readWorkbook(bytes: Buffer): Promise<string[]> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('This file could not be opened as an Excel workbook (it is not a valid .xlsx).');
  }
  const parts = await workbookParts(zip);
  const pages: string[] = [];
  for (const [i, info] of parts.sheets.entries()) {
    const sheet = await readSheet(zip, info, parts);
    const name = `Sheet "${sheet.name.replace(/"/g, '""')}"`;
    const notes = [
      sheet.hidden !== 'visible' ? (sheet.hidden === 'veryHidden' ? 'very hidden sheet' : 'hidden sheet') : '',
      sheet.hiddenRows.length ? `hidden rows ${ranges(sheet.hiddenRows)}` : '',
      sheet.hiddenCols.length ? `hidden columns ${sheet.hiddenCols.map(columnName).join(', ')}` : '',
    ].filter(Boolean);
    const sheetNo = `sheet ${i + 1} of ${parts.sheets.length}`;
    if (sheet.chart || sheet.rows.length === 0) {
      pages.push(
        `${name} (${sheetNo}${notes.length ? `; ${notes.join('; ')}` : ''})\n${sheet.chart ? 'A chart sheet: it has no cells.' : 'This sheet is empty.'}`,
      );
      continue;
    }
    const columns = `row\t${Array.from({ length: sheet.columns }, (_, c) => columnName(c)).join('\t')}`;
    const lines = sheet.rows.map((r) => `${r.n}\t${r.cells.join('\t')}`.replace(/\t+$/, ''));
    // Rows into parts of about PART_CHARS; the formulas follow the rows they belong to.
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
    chunks.push({ from: sheet.rows[first].n, to: sheet.rows[sheet.rows.length - 1].n, lines: current });
    for (const [k, chunk] of chunks.entries()) {
      const rowsNote =
        chunks.length > 1
          ? `rows ${chunk.from}–${chunk.to}, part ${k + 1} of ${chunks.length}`
          : `rows ${chunk.from}–${chunk.to}`;
      const formulas = sheet.formulas.filter((f) => {
        const row = parseCellRef(f.ref)!.row;
        return row >= chunk.from && row <= chunk.to;
      });
      pages.push(
        [
          `${name} (${sheetNo}; ${rowsNote}${notes.length ? `; ${notes.join('; ')}` : ''})`,
          columns,
          ...chunk.lines,
          ...(formulas.length ? ['', 'Formulas:', ...formulas.map((f) => `${f.ref}\t${f.formula}`)] : []),
        ].join('\n'),
      );
    }
  }
  if (pages.length === 0) pages.push('This workbook has no sheets.');
  return pages;
}

/** A sheet name as a cell reference writes it: quoted when it is not a plain word. */
const sheetRef = (name: string) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/**
 * The cells a quotation was taken from on a page of a workbook, as a reference: "Ledger!C14", "'Bank 2023'!B3:D3",
 * or across rows "Ledger!B3:D5". Null when the page is not a sheet's or the quote is not found within its cells
 * (it was quoted from the sheet's heading or its formulas).
 */
export function sheetCells(pageText: string, quote: string): string | null {
  const lines = pageText.split('\n');
  const head = HEADER.exec(lines[0] ?? '');
  if (!head || !(lines[1] ?? '').startsWith('row\t')) return null;
  const q = normalizeForMatch(quote);
  if (!q) return null;
  // The cells' words joined as the checker reads them, with where each cell starts and ends.
  let joined = '';
  const spans: { start: number; end: number; col: number; row: number }[] = [];
  for (const line of lines.slice(2)) {
    if (line === '' || line === 'Formulas:') break;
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
  if (at < 0) return null;
  const hit = spans.filter((s) => s.end > at && s.start < at + q.length);
  if (hit.length === 0) return null;
  const cols = hit.map((s) => s.col);
  const rows = hit.map((s) => s.row);
  const from = `${columnName(Math.min(...cols))}${Math.min(...rows)}`;
  const to = `${columnName(Math.max(...cols))}${Math.max(...rows)}`;
  return `${sheetRef(head[1].replace(/""/g, '"'))}!${from === to ? from : `${from}:${to}`}`;
}
