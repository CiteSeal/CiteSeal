import { columnName } from './util';
import {
  cellNumber,
  formatKind,
  type Hidden,
  type NumberKind,
  type ReadSheet,
  SheetBuilder,
  sheetLine,
} from './spreadsheet';
import { damagedFile } from './cfb';
import { filePassAt, openProtected, PasswordProtected } from './offcrypto';
import { ERRORS, type FormulaBook, type FormulaPlace, formulaText, type SupBook } from './xlsformula';

/**
 * Excel 97–2003 workbooks (.xls): a compound file (the OLE container Office used before zip packages) holding a
 * "Workbook" stream of BIFF8 records; and Excel 5.0/95 workbooks, whose "Book" stream is of BIFF5 records, with text in
 * the single bytes of a code page the workbook names. Read into the same sheets as an .xlsx: values as stored, dates
 * written out, formulas as Excel writes them (`xlsformula.ts`), comments (notes) with their author, hidden sheets,
 * rows and columns. And what else a sheet holds that carries words: hyperlinks, data validation rules and their
 * messages, the text of text boxes and shapes, page headers and footers, what a chart plots; and of the workbook, its
 * defined names, the other files its formulas link to, and whether it holds macros.
 *
 * A workbook saved with a password to open has its stream encrypted after the FILEPASSWORD record: it is read once
 * that has been opened (`openProtected`), and until then the reader says it is protected. One that Excel encrypted
 * with its own password for a workbook only protected against changes ("VelvetSweatshop") is opened here.
 *
 * Written from Microsoft's published specifications ([MS-CFB], [MS-XLS], [MS-OSHARED] for hyperlinks, [MS-OVBA] for
 * the PROJECT stream). Every length and offset in the file is checked before it is used: a malformed or hostile file
 * stops with an error, or leaves out the one thing that is malformed and says so, never a read past its end.
 */

/** The error for a file that is not the workbook its name says, or not a whole one. */
export const malformed = damagedFile('.xls', 'an Excel workbook');

/** The password Excel encrypts a workbook with when it is protected only against changes ([MS-XLS] 2.4.117). */
const WRITE_PROTECT_PASSWORD = 'VelvetSweatshop';

/** What a formula that could not be read is listed as, beside its value. */
export const FORMULA_NOT_READ = '(a formula whose text could not be read)';

// ---------- BIFF records ----------

interface BiffRecord {
  type: number;
  data: Buffer;
  /** Where the record starts in the stream. */
  at: number;
  /** 1 for the substream's own records; 2 for those of a chart embedded in it (BOF … EOF of its own). */
  depth: number;
}

/**
 * The records of the substream that starts at `from`, up to its own EOF. `cut` when the stream ends before that EOF,
 * or partway through a record, which is then left out: what comes before it is read, and the reader says the rest is
 * missing.
 */
function records(stream: Buffer, from: number): { recs: BiffRecord[]; cut: boolean } {
  const recs: BiffRecord[] = [];
  let at = from;
  let depth = 0;
  while (at + 4 <= stream.length) {
    const type = stream.readUInt16LE(at);
    const len = stream.readUInt16LE(at + 2);
    if (at + 4 + len > stream.length) return { recs, cut: true };
    if (type === 0x0809) depth += 1;
    recs.push({ type, data: stream.subarray(at + 4, at + 4 + len), at, depth });
    at += 4 + len;
    if (type === 0x000a && --depth <= 0) return { recs, cut: false };
  }
  return { recs, cut: true };
}

/** The CONTINUE records right after record `i`, which carry on its bytes. */
function continued(recs: BiffRecord[], i: number): Buffer[] {
  const segs = [recs[i].data];
  for (let j = i + 1; recs[j]?.type === 0x003c; j++) segs.push(recs[j].data);
  return segs;
}

/**
 * Reads through a record and the CONTINUE records after it as one run of bytes. Strings that cross into a
 * CONTINUE record start again there with their own byte saying whether characters are one byte or two.
 */
class Continued {
  private seg = 0;
  private pos = 0;
  constructor(private readonly segs: Buffer[]) {}
  private next(): void {
    if (this.pos >= this.segs[this.seg].length && this.seg + 1 < this.segs.length) {
      this.seg += 1;
      this.pos = 0;
    }
  }
  get done(): boolean {
    return this.seg >= this.segs.length - 1 && this.pos >= this.segs[this.seg].length;
  }
  u8(): number {
    this.next();
    if (this.pos >= this.segs[this.seg].length) throw malformed('a string past the end');
    return this.segs[this.seg][this.pos++];
  }
  u16(): number {
    return this.u8() | (this.u8() << 8);
  }
  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(n: number): void {
    for (let i = 0; i < n; i++) this.u8();
  }
  /** An XLUnicodeString's characters: count, flags, then (rich text and East Asian extras skipped) the characters. */
  string(cch: number): string {
    let flags = this.u8();
    const runs = flags & 0x08 ? this.u16() : 0;
    const ext = flags & 0x04 ? this.u32() : 0;
    let out = '';
    for (let i = 0; i < cch; i++) {
      if (this.pos >= this.segs[this.seg].length && this.seg + 1 < this.segs.length) {
        this.seg += 1;
        this.pos = 0;
        flags = (flags & ~1) | (this.u8() & 1);
      }
      out += String.fromCharCode(flags & 1 ? this.u16() : this.u8());
    }
    this.skip(runs * 4 + ext);
    return out;
  }
}

/** An XLUnicodeString wholly inside one record, at `at`: its text. */
function unicodeString(data: Buffer, at: number, cch: number): string {
  if (at >= data.length) return '';
  const flags = data[at];
  const start = at + 1 + (flags & 0x08 ? 2 : 0) + (flags & 0x04 ? 4 : 0);
  const end = Math.min(data.length, start + cch * (flags & 1 ? 2 : 1));
  return flags & 1 ? data.toString('utf16le', start, end) : data.toString('latin1', start, end);
}

/** An RK number: a 30-bit integer or the top of a double, perhaps divided by 100. */
function rkNumber(rk: number): number {
  let n: number;
  if (rk & 2) n = rk >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    n = b.readDoubleLE(0);
  }
  return rk & 1 ? n / 100 : n;
}

// ---------- Code pages (BIFF5) ----------

/** The code pages a BIFF5 workbook can name ([MS-XLS] 2.4.52 CodePage), by the label the text decoder knows. */
const CODE_PAGES: Record<number, string> = {
  367: 'windows-1252', // US-ASCII, of which Windows-1252 is a superset
  866: 'ibm866',
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1200: 'utf-16le',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1252: 'windows-1252',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
  10000: 'macintosh',
  10007: 'x-mac-cyrillic',
  20866: 'koi8-r',
  21866: 'koi8-u',
  28591: 'windows-1252',
  28592: 'iso-8859-2',
  28605: 'iso-8859-15',
  32768: 'macintosh',
  32769: 'windows-1252',
  65001: 'utf-8',
};

/**
 * How a BIFF5 workbook's strings of single bytes read, in its code page. For one the app has no decoder for, the
 * letters of plain ASCII are read and every other byte is written as "�", and `unknown` says so.
 */
function codePage(cp: number): { decode: (b: Buffer) => string; unknown?: number } {
  const label = CODE_PAGES[cp];
  if (label) {
    try {
      const decoder = new TextDecoder(label);
      return { decode: (b) => decoder.decode(b) };
    } catch {
      // No decoder for it in this build: read as an unknown code page.
    }
  }
  return { decode: (b) => b.toString('latin1').replace(/[\u0080-ÿ]/g, '�'), unknown: cp };
}

// ---------- What else a sheet holds ----------

/** The kinds of drawing object ([MS-XLS] 2.5.143 Ftcmo ot) a text is listed under, by their code. */
const OBJECT_KINDS: Record<number, string> = {
  0x02: 'Rectangle',
  0x03: 'Oval',
  0x06: 'Text box',
  0x07: 'Button',
  0x0b: 'Check box',
  0x0c: 'Option button',
  0x0e: 'Label',
  0x13: 'Group box',
  0x14: 'Drop-down list',
  0x1e: 'Shape',
};

/** The built-in names Excel stores as a single character ([MS-XLS] 2.4.150 Lbl). */
const BUILT_IN_NAMES = [
  'Consolidate_Area',
  'Auto_Open',
  'Auto_Close',
  'Extract',
  'Database',
  'Criteria',
  'Print_Area',
  'Print_Titles',
  'Recorder',
  'Data_Form',
  'Auto_Activate',
  'Auto_Deactivate',
  'Sheet_Title',
  '_FilterDatabase',
];

/** A cell or a range of them, rows and columns from 0: "B3", or "B3:D4". */
const rangeText = (r1: number, r2: number, c1: number, c2: number) =>
  r1 === r2 && c1 === c2 ? `${columnName(c1)}${r1 + 1}` : `${columnName(c1)}${r1 + 1}:${columnName(c2)}${r2 + 1}`;

/**
 * A path as BIFF8 encodes one ([MS-XLS] 2.5.277 VirtualPath): a volume, folders and the file, with control characters
 * between them: 1 and a drive letter (or "@" for a network share), 2 for the root of the same drive, 3 between
 * folders, 4 for the folder above, 5 and a count before a URL, 6, 7 and 8 for Excel's own folders. Null when it holds
 * a control character this reader does not know.
 */
function virtualPath(p: string): string | null {
  let out = '';
  for (let i = 0; i < p.length; i++) {
    const c = p.charCodeAt(i);
    if (c === 0x01) {
      const v = p[++i];
      if (v === undefined) return null;
      out += v === '@' ? '\\\\' : `${v}:`;
    } else if (c === 0x02 || c === 0x03) out += '\\';
    else if (c === 0x04) out += '..\\';
    else if (c === 0x05)
      i += 1; // the URL's length, which the rest of the string is
    else if (c === 0x06) out += '(Excel startup folder)\\';
    else if (c === 0x07) out += '(Excel alternate startup folder)\\';
    else if (c === 0x08) out += '(Excel library folder)\\';
    else if (c < 0x20) return null;
    else out += p[i];
  }
  return out || null;
}

/**
 * A hyperlink ([MS-XLS] 2.4.140 HLink, with [MS-OSHARED] 2.3.7.1 Hyperlink Object): the cells it is on, and where it
 * goes, a web address or file and a place in it, or a place in this workbook. Null when it cannot be read.
 */
function hyperlink(d: Buffer): { ref: string; text: string } | null {
  if (d.length < 32) return null;
  const ref = rangeText(d.readUInt16LE(0), d.readUInt16LE(2), d.readUInt16LE(4), d.readUInt16LE(6));
  if (d.readUInt32LE(24) !== 2) return null;
  const flags = d.readUInt32LE(28);
  let at = 32;
  const need = (n: number) => {
    if (at + n > d.length) throw malformed('a hyperlink past the end');
  };
  /** A HyperlinkString: a count of characters, the terminating null among them, then UTF-16. */
  const hstr = () => {
    need(4);
    const n = d.readUInt32LE(at);
    at += 4;
    need(n * 2);
    at += n * 2;
    return d.toString('utf16le', at - n * 2, at).replace(/\0.*$/s, '');
  };
  try {
    if (flags & 0x10) hstr(); // the text shown, which is the cell's
    if (flags & 0x80) hstr(); // a target frame
    let target: string | null = null;
    if (flags & 0x01) {
      if (flags & 0x100) target = hstr();
      else {
        need(16);
        const clsid = d.subarray(at, at + 16).toString('hex');
        at += 16;
        if (clsid === 'e0c9ea79f9bace118c8200aa004ba90b') {
          // A URL moniker: its length in bytes, then the address in UTF-16.
          need(4);
          const n = d.readUInt32LE(at);
          at += 4;
          need(n);
          target = d.toString('utf16le', at, at + n - (n % 2)).replace(/\0.*$/s, '');
          at += n;
        } else if (clsid === '0303000000000000c000000000000046') {
          // A file moniker: how many folders up, an ANSI path, then perhaps the same path in UTF-16.
          need(6);
          const up = d.readUInt16LE(at);
          const ansiLength = d.readUInt32LE(at + 2);
          at += 6;
          need(ansiLength);
          const ansi = d.toString('latin1', at, at + ansiLength).replace(/\0.*$/s, '');
          at += ansiLength;
          need(24 + 4);
          at += 24;
          const unicodeSize = d.readUInt32LE(at);
          at += 4;
          let unicode = '';
          if (unicodeSize > 0) {
            need(6);
            const bytes = d.readUInt32LE(at);
            at += 6;
            need(bytes);
            unicode = d.toString('utf16le', at, at + bytes - (bytes % 2));
            at += bytes;
          }
          target = '..\\'.repeat(up) + (unicode || ansi);
        } else return { ref, text: '(a link of a kind the app does not read)' };
      }
    }
    const location = flags & 0x08 ? hstr() : '';
    if (target && location) return { ref, text: `${target}#${location}` };
    if (target) return { ref, text: target };
    if (location) return { ref, text: `${location} (in this workbook)` };
    return null;
  } catch {
    return { ref, text: '(a link that could not be read)' };
  }
}

/** A page header or footer as Excel shows it, its codes (&P for the page number, &L for the left part) written out. */
function headerText(s: string): string {
  const parts: Record<'L' | 'C' | 'R', string> = { L: '', C: '', R: '' };
  let part: 'L' | 'C' | 'R' = 'C';
  const fields: Record<string, string> = {
    P: '[page]',
    N: '[pages]',
    D: '[date]',
    T: '[time]',
    F: '[file name]',
    A: '[sheet name]',
    Z: '[file path]',
    G: '[picture]',
  };
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '&') {
      parts[part] += s[i];
      continue;
    }
    const code = s[++i] ?? '';
    if (code === '&') parts[part] += '&';
    else if (code === 'L' || code === 'C' || code === 'R') part = code;
    else if (fields[code]) parts[part] += fields[code];
    else if (code === '"') {
      // A font: its name and style, up to the closing quote.
      const end = s.indexOf('"', i + 1);
      i = end < 0 ? s.length : end;
    } else if (/\d/.test(code)) while (/\d/.test(s[i + 1] ?? '')) i++;
    else if (code === 'K') i += 6; // a color
    // Anything else is bold, italic, underline and the like: no words.
  }
  const said = (['L', 'C', 'R'] as const).filter((k) => parts[k].trim());
  if (said.length === 1 && said[0] === 'C') return parts.C.trim();
  const where = { L: 'left', C: 'center', R: 'right' };
  return said.map((k) => `${where[k]}: ${parts[k].trim()}`).join('; ');
}

/** The modules of a VBA project, from its PROJECT stream ([MS-OVBA] 2.3.1): "Module1", "ThisWorkbook (document)". */
function vbaModules(project: Buffer | undefined): string[] {
  if (!project) return [];
  const kinds: Record<string, string> = {
    Module: '',
    Document: ' (document)',
    Class: ' (class)',
    BaseClass: ' (form)',
  };
  const out: string[] = [];
  for (const line of project.toString('latin1').split(/\r?\n/)) {
    const m = /^(Module|Document|Class|BaseClass)=([^/]*)/.exec(line);
    if (m) out.push(`${m[2]}${kinds[m[1]]}`);
  }
  return out;
}

// ---------- The workbook ----------

interface SheetInfo {
  name: string;
  hidden: Hidden;
  at: number;
  /** 0 a worksheet (or dialog sheet), 1 an Excel 4.0 macro sheet, 2 a chart, 6 a Visual Basic module (BIFF5). */
  kind: number;
}

/** The streams of a compound file, as `cfb.ts` reads them. */
export function readXls(streams: ReadonlyMap<string, Buffer>): ReadSheet[] {
  const stream = streams.get('Workbook') ?? streams.get('Book');
  if (!stream) throw malformed('no Workbook stream');
  let book: Buffer = stream;
  if (book.length < 8 || book.readUInt16LE(0) !== 0x0809) throw malformed('no BOF record');
  const version = book.readUInt16LE(4);
  if (version !== 0x0600 && version !== 0x0500)
    throw new Error(
      'This .xls is not in the Excel 97–2003 or Excel 5.0/95 format the app reads. Save it as .xlsx to read it.',
    );
  const biff8 = version === 0x0600;
  // A FILEPASSWORD record says the rest of the stream is encrypted. Excel encrypts a workbook that is only protected
  // against changes with a password of its own, which opens it here.
  if (filePassAt(book) !== null) {
    if (!biff8)
      throw new Error(
        'This Excel 5.0/95 workbook is protected with a password to open, which the app does not open. Save it without the password, or as .xlsx, to read it.',
      );
    const opened = openProtected(new Map([['Workbook', book]]), [WRITE_PROTECT_PASSWORD]);
    const decrypted = opened instanceof Map ? opened.get('Workbook') : undefined;
    if (!decrypted || decrypted === book) throw new PasswordProtected('.xls workbook');
    book = decrypted;
  }
  const { recs: globalRecs, cut: globalsCut } = records(book, 0);
  if (globalsCut) throw malformed('the workbook ends before its sheets are listed');
  const globals = globalRecs.filter((r) => r.depth === 1);

  // The code page, before any string is read.
  const cp = globals.find((r) => r.type === 0x0042 && r.data.length >= 2)?.data.readUInt16LE(0) ?? 1252;
  const page = biff8 ? null : codePage(cp);
  const bytes = (b: Buffer) => (page ? page.decode(b) : b.toString('latin1'));
  /** A string of `cch` characters at `at`: BIFF8's with its flags byte, BIFF5's of single bytes. */
  const text = (d: Buffer, at: number, cch: number) =>
    biff8 ? unicodeString(d, at, cch) : bytes(d.subarray(Math.min(at, d.length), Math.min(at + cch, d.length)));

  let date1904 = false;
  const formats = new Map<number, string>();
  const xfFormat: number[] = [];
  const sheetsInfo: SheetInfo[] = [];
  let sst: string[] = [];
  const rawNames: { name: string; sheet: number; flags: number; rgce: Buffer; extra: Buffer; whole: boolean }[] = [];
  const formulaBook: FormulaBook = { biff: biff8 ? 8 : 5, sheets: [], xti: [], books: [], names: [], bytes };
  for (const [i, r] of globals.entries()) {
    const d = r.data;
    switch (r.type) {
      case 0x0022: // DATE1904
        if (d.length >= 2) date1904 = d.readUInt16LE(0) === 1;
        break;
      case 0x041e: // FORMAT
        if (d.length >= 3)
          formats.set(
            d.readUInt16LE(0),
            biff8 ? (d.length >= 4 ? unicodeString(d, 4, d.readUInt16LE(2)) : '') : text(d, 3, d[2]),
          );
        break;
      case 0x00e0: // XF
        if (d.length >= 4) xfFormat.push(d.readUInt16LE(2));
        break;
      case 0x0085: {
        // BOUNDSHEET
        if (d.length < 7) break;
        const state = d[4] & 3;
        sheetsInfo.push({
          at: d.readUInt32LE(0),
          hidden: state === 1 ? 'hidden' : state === 2 ? 'veryHidden' : 'visible',
          kind: d[5],
          name: text(d, 7, d[6]),
        });
        break;
      }
      case 0x00fc: {
        // SST, the shared strings, through the CONTINUE records after it.
        const reader = new Continued(continued(globals, i));
        try {
          reader.u32();
          const unique = reader.u32();
          sst = [];
          for (let k = 0; k < unique && !reader.done; k++) sst.push(reader.string(reader.u16()));
        } catch {
          // A table cut short: the strings read before the break are kept, and cells past them read as empty.
        }
        break;
      }
      case 0x0018: {
        // NAME (Lbl): a defined name, and what it refers to.
        if (d.length < 14) break;
        const flags = d.readUInt16LE(0);
        const cch = d[3];
        const cce = d.readUInt16LE(4);
        const itab = d.readUInt16LE(8);
        const wide = biff8 && d[14] & 1;
        const nameStart = biff8 ? 15 : 14;
        const nameEnd = nameStart + cch * (wide ? 2 : 1);
        const raw = biff8 ? unicodeString(d, 14, cch) : text(d, 14, cch);
        const builtIn = flags & 0x20 && raw.length === 1;
        const name = builtIn ? (BUILT_IN_NAMES[raw.charCodeAt(0)] ?? `(built-in name ${raw.charCodeAt(0)})`) : raw;
        // A name that runs on into a CONTINUE record is read for its words, not for what it refers to.
        const whole = nameEnd + cce <= d.length && globals[i + 1]?.type !== 0x003c;
        rawNames.push({
          name,
          sheet: itab > 0 ? itab - 1 : -1,
          flags,
          rgce: whole ? d.subarray(nameEnd, nameEnd + cce) : Buffer.alloc(0),
          extra: whole ? d.subarray(nameEnd + cce) : Buffer.alloc(0),
          whole,
        });
        break;
      }
      case 0x01ae: {
        // SUPBOOK: this workbook, add-ins, or another workbook its formulas refer to.
        if (!biff8 || d.length < 4) break;
        const sheets = d.readUInt16LE(0);
        const cch = d.readUInt16LE(2);
        if (cch === 0x0401) formulaBook.books.push({ kind: 'self', sheets: [], names: [] });
        else if (cch === 0x3a01) formulaBook.books.push({ kind: 'addin', sheets: [], names: [] });
        else {
          const entry: SupBook = { kind: 'external', sheets: [], names: [] };
          try {
            const reader = new Continued(continued(globals, i));
            reader.u16();
            reader.u16();
            const virt = reader.string(cch);
            for (let k = 0; k < sheets; k++) entry.sheets.push(reader.string(reader.u16()));
            if (sheets === 0 && virt.charCodeAt(0) > 0x08 && virt.includes('\u0003')) {
              // A DDE or OLE link: the program, then the topic.
              entry.kind = 'dde';
              entry.path = virt.replace('\u0003', '|');
            } else {
              const path = virtualPath(virt);
              if (path) {
                entry.path = path;
                entry.file = path.split(/[\\/]/).pop() || undefined;
              }
            }
          } catch {
            // A link that cannot be read: formulas that refer to it are not read either.
          }
          formulaBook.books.push(entry);
        }
        break;
      }
      case 0x0023: {
        // EXTERNNAME: a name in the workbook or add-in just before it.
        const last = formulaBook.books[formulaBook.books.length - 1];
        if (biff8 && last && d.length >= 8) last.names.push(unicodeString(d, 7, d[6]));
        break;
      }
      case 0x0017: {
        // EXTERNSHEET: what a 3-D reference's index means.
        if (!biff8) break;
        try {
          const reader = new Continued(continued(globals, i));
          const count = reader.u16();
          for (let k = 0; k < count; k++)
            formulaBook.xti.push({ book: reader.u16(), first: reader.u16(), last: reader.u16() });
        } catch {
          // Cut short: references past those read are not read.
        }
        break;
      }
    }
  }
  formulaBook.sheets = sheetsInfo.map((s) => s.name);
  formulaBook.names = rawNames.map((n) => ({ name: n.name, sheet: n.sheet }));

  // What each cell format shows a number as, worked out once per format, not once per cell.
  const kinds = new Map<number, NumberKind>();
  const kindOf = (ixfe: number) => {
    let kind = kinds.get(ixfe);
    if (kind === undefined) {
      const ifmt = xfFormat[ixfe] ?? 0;
      kinds.set(ixfe, (kind = formatKind(ifmt, formats.get(ifmt))));
    }
    return kind;
  };

  const sheets = sheetsInfo.map((info, index) =>
    readSheet(book, info, index, { biff8, text, sst, kindOf, date1904, formulaBook }),
  );

  // What the workbook as a whole holds goes with its first sheet.
  const first = sheets[0];
  if (first) {
    const b = { line: (heading: string, t: string) => sheetLine(first, heading, t) };
    for (const n of rawNames) {
      const formula = n.whole
        ? formulaText(n.rgce, n.extra, { kind: 'name', row: 0, col: 0, sheet: n.sheet }, formulaBook)
        : null;
      const about = [
        n.sheet >= 0 ? `sheet ${sheetsInfo[n.sheet]?.name ?? n.sheet + 1} only` : '',
        n.flags & 0x01 ? 'hidden' : '',
        n.flags & 0x02 ? 'a macro' : '',
      ].filter(Boolean);
      const refers =
        n.rgce.length === 0 && n.whole
          ? '(refers to nothing)'
          : formula === null
            ? '(what it refers to could not be read)'
            : `=${formula}`;
      b.line('Defined names', `${n.name}${about.length ? ` (${about.join('; ')})` : ''}: ${refers}`);
    }
    for (const sb of formulaBook.books) {
      if (sb.kind === 'external')
        b.line(
          'Links to other files',
          `${sb.path ?? '(a workbook whose path could not be read)'}${sb.sheets.length ? ` (sheets ${sb.sheets.join(', ')})` : ''}`,
        );
      else if (sb.kind === 'dde') b.line('Links to other files', `DDE link to ${sb.path ?? '(a program)'}`);
    }
    if (streams.has('_VBA_PROJECT') || streams.has('_VBA_PROJECT_CUR')) {
      const modules = vbaModules(streams.get('PROJECT'));
      b.line(
        'Macros',
        `This workbook holds Visual Basic (VBA) macros${modules.length ? `, in modules ${modules.join(', ')}` : ''}. Their code is not read or run.`,
      );
    }
    const macroSheets = sheetsInfo.filter((s) => s.kind === 1).map((s) => s.name);
    if (macroSheets.length)
      b.line(
        'Macros',
        `Excel 4.0 macro sheet${macroSheets.length > 1 ? 's' : ''}: ${macroSheets.join(', ')}. Their formulas are listed with their sheets; nothing is run.`,
      );
    if (page?.unknown !== undefined)
      b.line(
        'About this file',
        `Its text is in code page ${page.unknown}, which the app does not read: letters outside plain ASCII are written as �.`,
      );
  }
  return sheets;
}

// ---------- A sheet ----------

interface SheetContext {
  biff8: boolean;
  text: (d: Buffer, at: number, cch: number) => string;
  sst: string[];
  kindOf: (ixfe: number) => NumberKind;
  date1904: boolean;
  formulaBook: FormulaBook;
}

/** A formula shared by several cells, an array formula, or a data table, as the record after its first cell keeps it. */
interface Host {
  kind: 'shared' | 'array' | 'table';
  r1: number;
  r2: number;
  c1: number;
  c2: number;
  data: Buffer;
}

function readSheet(book: Buffer, info: SheetInfo, index: number, ctx: SheetContext): ReadSheet {
  const { biff8, text, sst, kindOf, date1904, formulaBook } = ctx;
  const b = new SheetBuilder(info.name, info.hidden);
  if (info.kind === 6) {
    b.sheet.about = 'A Visual Basic module: its code is not read.';
    return b.done();
  }
  if (info.at + 8 > book.length || book.readUInt16LE(info.at) !== 0x0809) {
    b.sheet.about = 'Where this sheet is said to start is not a sheet in the file, so it could not be read.';
    return b.done();
  }
  const { recs, cut } = records(book, info.at);
  if (cut) b.sheet.notes.push('the file ends partway through this sheet, so what came after is missing');
  if (info.kind === 2) {
    b.sheet.chart = true;
    for (const line of chartLines(recs, 1, ctx)) b.line('Chart', line);
    return b.done();
  }
  if (info.kind === 1) b.sheet.notes.push('Excel 4.0 macro sheet');

  // First, the shared formulas, array formulas and data tables, each kept by the cell whose formula it follows.
  const hosts = new Map<string, Host[]>();
  for (const [i, r] of recs.entries()) {
    const kind = r.type === 0x04bc ? 'shared' : r.type === 0x0221 ? 'array' : r.type === 0x0236 ? 'table' : null;
    if (!kind || r.depth !== 1 || r.data.length < 6) continue;
    const d = r.data;
    const host: Host = { kind, r1: d.readUInt16LE(0), r2: d.readUInt16LE(2), c1: d[4], c2: d[5], data: d };
    const before = [recs[i - 1], recs[i - 2]].find((p) => p?.type === 0x0006 && p.data.length >= 4);
    const keys = new Set([`${host.r1}:${host.c1}`]);
    if (before) keys.add(`${before.data.readUInt16LE(0)}:${before.data.readUInt16LE(2)}`);
    for (const k of keys) hosts.set(k, [...(hosts.get(k) ?? []), host]);
  }
  let unread = 0;
  /** A cell's formula, from its FORMULA record's expression, or null when it cannot be read. */
  const formulaOf = (d: Buffer, row: number, col: number): string | null => {
    if (d.length < 22) return null;
    const cce = d.readUInt16LE(20);
    if (22 + cce > d.length) return null;
    const rgce = d.subarray(22, 22 + cce);
    // PtgExp or PtgTbl: the formula is a shared one, an array formula or a data table, kept with another cell.
    if (cce === 5 && (rgce[0] === 0x01 || rgce[0] === 0x02)) {
      const host = (hosts.get(`${rgce.readUInt16LE(1)}:${rgce.readUInt16LE(3)}`) ?? []).find(
        (h) => row >= h.r1 && row <= h.r2 && col >= h.c1 && col <= h.c2,
      );
      if (!host) return null;
      return hostFormula(host, row, col);
    }
    const f = formulaText(rgce, d.subarray(22 + cce), { kind: 'cell', row, col, sheet: index }, formulaBook);
    return f === null ? null : `=${f}`;
  };
  const hostFormula = (h: Host, row: number, col: number): string | null => {
    const d = h.data;
    if (h.kind === 'table') {
      // A data table: TABLE(row input, column input), as Excel shows it in braces over the table's cells.
      if (d.length < 16) return null;
      const flags = d[6];
      const input = (r: number, c: number, gone: boolean) =>
        gone ? '#REF!' : r <= 0xffff && c <= 0xff ? `${columnName(c)}${r + 1}` : null;
      const first = input(d.readUInt16LE(8), d.readUInt16LE(10), (flags & 0x10) !== 0);
      const second = input(d.readUInt16LE(12), d.readUInt16LE(14), (flags & 0x20) !== 0);
      if (first === null || second === null) return null;
      const args = flags & 0x08 ? `${first},${second}` : flags & 0x04 ? `${first},` : `,${first}`;
      return `{=TABLE(${args})}`;
    }
    const at = h.kind === 'shared' ? 8 : 12;
    if (d.length < at + 2) return null;
    const cce = d.readUInt16LE(at);
    if (at + 2 + cce > d.length) return null;
    const place: FormulaPlace =
      h.kind === 'shared'
        ? { kind: 'shared', row, col, sheet: index }
        : { kind: 'array', row: h.r1, col: h.c1, sheet: index };
    const f = formulaText(d.subarray(at + 2, at + 2 + cce), d.subarray(at + 2 + cce), place, formulaBook);
    return f === null ? null : h.kind === 'array' ? `{=${f}}` : `=${f}`;
  };

  const objText = new Map<number, string>();
  let obj: { kind: number; id: number } | null = null;
  const notes: { row: number; col: number; obj: number; author: string }[] = [];
  let lastNote: { row: number; col: number; text: string } | null = null;
  const biff5Notes: { row: number; col: number; text: string }[] = [];
  let pendingString: { row: number; col: number } | null = null;
  let lastLink: number | null = null;
  for (const [i, r] of recs.entries()) {
    if (r.depth !== 1) continue;
    const d = r.data;
    const rc = () => ({ row: d.readUInt16LE(0) + 1, col: d.readUInt16LE(2) });
    if (d.length < 4 && ![0x000a, 0x0809, 0x0014, 0x0015, 0x0081].includes(r.type)) continue;
    switch (r.type) {
      case 0x0208: // ROW
        if (d.length >= 14 && d.readUInt16LE(12) & 0x20) b.sheet.hiddenRows.push(d.readUInt16LE(0) + 1);
        break;
      case 0x007d: // COLINFO
        if (d.length >= 10 && d.readUInt16LE(8) & 1)
          for (let c = d.readUInt16LE(0); c <= Math.min(d.readUInt16LE(2), d.readUInt16LE(0) + 200); c++)
            b.sheet.hiddenCols.push(c);
        break;
      case 0x0081: // WSBOOL: a sheet that is a dialog box (Excel 5.0's dialog sheets).
        if (d[0] & 0x10 && !b.sheet.notes.includes('Excel 5.0 dialog sheet'))
          b.sheet.notes.push('Excel 5.0 dialog sheet');
        break;
      case 0x00fd: {
        // LABELSST
        if (d.length < 10) break;
        const { row, col } = rc();
        b.set(row, col, sst[d.readUInt32LE(6)] ?? '');
        break;
      }
      case 0x0204: // LABEL
      case 0x00d6: {
        // RSTRING: text with formatting runs, which are left out.
        if (d.length < 8) break;
        const { row, col } = rc();
        b.set(row, col, text(d, 8, d.readUInt16LE(6)));
        break;
      }
      case 0x0203: {
        // NUMBER
        if (d.length < 14) break;
        const { row, col } = rc();
        b.set(row, col, cellNumber(d.readDoubleLE(6), kindOf(d.readUInt16LE(4)), date1904));
        break;
      }
      case 0x027e: {
        // RK
        if (d.length < 10) break;
        const { row, col } = rc();
        b.set(row, col, cellNumber(rkNumber(d.readUInt32LE(6)), kindOf(d.readUInt16LE(4)), date1904));
        break;
      }
      case 0x00bd: {
        // MULRK: several RK cells in a row.
        const { row, col } = rc();
        for (let k = 0, at = 4; at + 6 <= d.length - 2; k++, at += 6)
          b.set(row, col + k, cellNumber(rkNumber(d.readUInt32LE(at + 2)), kindOf(d.readUInt16LE(at)), date1904));
        break;
      }
      case 0x0205: {
        // BOOLERR
        if (d.length < 8) break;
        const { row, col } = rc();
        b.set(row, col, d[7] ? (ERRORS[d[6]] ?? '#ERROR') : d[6] ? 'TRUE' : 'FALSE');
        break;
      }
      case 0x0006: {
        // FORMULA: its text, and the value the file last saved for it.
        const { row, col } = rc();
        const formula = formulaOf(d, row - 1, col);
        if (formula === null) unread += 1;
        b.formula(row, col, formula ?? FORMULA_NOT_READ);
        if (d.length < 14) break;
        if (d.readUInt16LE(12) === 0xffff) {
          const t = d[6];
          if (t === 0) pendingString = { row, col };
          else if (t === 1) b.set(row, col, d[8] ? 'TRUE' : 'FALSE');
          else if (t === 2) b.set(row, col, ERRORS[d[8]] ?? '#ERROR');
        } else b.set(row, col, cellNumber(d.readDoubleLE(6), kindOf(d.readUInt16LE(4)), date1904));
        break;
      }
      case 0x0207: // STRING: a text result of the formula just before it, through any CONTINUE records.
        if (pendingString && d.length >= 3) {
          const cch = d.readUInt16LE(0);
          let value: string;
          if (biff8)
            try {
              const reader = new Continued(continued(recs, i));
              reader.u16();
              value = reader.string(cch);
            } catch {
              value = unicodeString(d, 2, cch);
            }
          else value = text(d, 2, cch);
          b.set(pendingString.row, pendingString.col, value);
        }
        pendingString = null;
        break;
      case 0x005d: {
        // OBJ: the first part (ftCmo) says what kind of object and its id; its text follows in a TXO.
        if (biff8 && d.length >= 8 && d.readUInt16LE(0) === 0x15)
          obj = { kind: d.readUInt16LE(4), id: d.readUInt16LE(6) };
        break;
      }
      case 0x01b6: {
        // TXO: the text of the object just before it, in the CONTINUE records that follow.
        const cch = d.length >= 12 ? d.readUInt16LE(10) : 0;
        if (biff8 && obj && cch > 0 && recs[i + 1]?.type === 0x003c) {
          try {
            const words = new Continued(continued(recs, i + 1)).string(cch).replace(/\r\n?/g, '\n');
            if (obj.kind === 0x19) objText.set(obj.id, words);
            else b.line('Text boxes and shapes', `${OBJECT_KINDS[obj.kind] ?? 'Shape'}: ${words}`);
          } catch {
            // Text that cannot be read is left out.
          }
        }
        obj = null;
        break;
      }
      case 0x001c: {
        // NOTE: which cell a note is on and who wrote it (BIFF8), or the note itself in pieces (BIFF5).
        if (!biff8) {
          if (d.length < 6) break;
          const cch = d.readUInt16LE(4);
          const words = text(d, 6, cch);
          if (d.readUInt16LE(0) === 0xffff && lastNote) lastNote.text += words;
          else {
            lastNote = { ...rc(), text: words };
            biff5Notes.push(lastNote);
          }
          break;
        }
        if (d.length < 10) break;
        const { row, col } = rc();
        notes.push({ row, col, obj: d.readUInt16LE(6), author: unicodeString(d, 10, d.readUInt16LE(8)) });
        break;
      }
      case 0x01b8: {
        // HLINK
        const link = biff8 ? hyperlink(d) : null;
        if (link) {
          b.line('Hyperlinks', link.text, link.ref);
          lastLink = b.sheet.sections.find((s) => s.heading === 'Hyperlinks')!.lines.length - 1;
        } else lastLink = null;
        break;
      }
      case 0x0800: {
        // HLINKTOOLTIP: the words shown over the hyperlink just before it.
        const links = b.sheet.sections.find((s) => s.heading === 'Hyperlinks');
        if (lastLink !== null && links && d.length > 10) {
          const tip = d
            .toString('utf16le', 10, d.length - ((d.length - 10) % 2))
            .replace(/\0.*$/s, '')
            .trim();
          if (tip) links.lines[lastLink].text += ` (tooltip: "${tip.replace(/\s+/g, ' ')}")`;
        }
        lastLink = null;
        break;
      }
      case 0x01be: {
        // DV: a data validation rule.
        const rule = biff8 ? validation(d, index, formulaBook) : null;
        if (rule) b.line('Data validation', rule.text, rule.ref);
        break;
      }
      case 0x0014: // HEADER
      case 0x0015: {
        // FOOTER
        if (d.length === 0) break;
        const words = biff8 ? (d.length >= 3 ? unicodeString(d, 2, d.readUInt16LE(0)) : '') : text(d, 1, d[0]);
        const said = headerText(words);
        if (said) b.line('Page header and footer', `${r.type === 0x0014 ? 'Header' : 'Footer'}: ${said}`);
        break;
      }
    }
  }
  for (const n of notes) {
    const words = objText.get(n.obj);
    if (words) b.comment(n.row, n.col, words, n.author);
  }
  for (const n of biff5Notes) b.comment(n.row, n.col, n.text);
  // Charts drawn on the sheet: what each plots.
  for (const line of chartLines(recs, 2, ctx)) b.line('Charts', line);
  if (unread > 0) b.sheet.notes.push(`${unread} formula${unread === 1 ? '' : 's'} could not be read`);
  return b.done();
}

/**
 * A data validation rule ([MS-XLS] 2.4.88 DV): the cells it is on, and in words what it allows and the messages it
 * shows. Null when the record cannot be read.
 */
function validation(d: Buffer, sheet: number, book: FormulaBook): { ref: string; text: string } | null {
  let at = 4;
  if (d.length < at) return null;
  const flags = d.readUInt32LE(0);
  const strings: string[] = [];
  for (let k = 0; k < 4; k++) {
    if (at + 3 > d.length) return null;
    const cch = d.readUInt16LE(at);
    const size = 3 + cch * (d[at + 2] & 1 ? 2 : 1);
    if (at + size > d.length) return null;
    // An empty one is kept as a single null character.
    strings.push(unicodeString(d, at + 2, cch).replace(/^\0$/, ''));
    at += size;
  }
  const formulas: Buffer[] = [];
  for (let k = 0; k < 2; k++) {
    if (at + 4 > d.length) return null;
    const cce = d.readUInt16LE(at);
    if (at + 4 + cce > d.length) return null;
    formulas.push(d.subarray(at + 4, at + 4 + cce));
    at += 4 + cce;
  }
  if (at + 2 > d.length) return null;
  const count = d.readUInt16LE(at);
  at += 2;
  const ranges: string[] = [];
  let firstRow = 0;
  let firstCol = 0;
  for (let k = 0; k < count && at + 8 <= d.length; k++, at += 8) {
    const r1 = d.readUInt16LE(at);
    const c1 = d.readUInt16LE(at + 4);
    if (k === 0) {
      firstRow = r1;
      firstCol = c1;
    }
    ranges.push(rangeText(r1, d.readUInt16LE(at + 2), c1, d.readUInt16LE(at + 6)));
  }
  if (ranges.length === 0 || firstCol > 0xff) return null;
  const place: FormulaPlace = { kind: 'rule', row: firstRow, col: firstCol, sheet };
  const formula = (f: Buffer) => {
    const t = formulaText(f, Buffer.alloc(0), place, book);
    return t === null ? '(a value that could not be read)' : t;
  };
  const type = flags & 0x0f;
  const op = (flags >> 20) & 0x0f;
  const ops = [
    'between',
    'not between',
    'equal to',
    'not equal to',
    'greater than',
    'less than',
    'greater than or equal to',
    'less than or equal to',
  ];
  const what = ['any value', 'a whole number', 'a decimal number', '', 'a date', 'a time', 'text of a length', ''];
  let allows: string;
  if (type === 3) {
    // A list: given in the rule itself, its items between null characters, or the cells it is taken from.
    const f = formulas[0];
    if (flags & 0x80 && f[0] === 0x17 && f.length >= 3) {
      const size = f[1] * (f[2] & 1 ? 2 : 1);
      if (3 + size > f.length) return null;
      const items = f.toString(f[2] & 1 ? 'utf16le' : 'latin1', 3, 3 + size).split('\0');
      allows = `a value from the list ${items.join(', ')}`;
    } else allows = `a value from the list =${formula(f)}`;
  } else if (type === 7) allows = `a value for which =${formula(formulas[0])} is true`;
  else if (type === 0) allows = 'any value';
  else if (what[type] && ops[op]) {
    allows = `${what[type]} ${ops[op]} ${formula(formulas[0])}${op < 2 ? ` and ${formula(formulas[1])}` : ''}`;
  } else return null;
  const message = (title: string, words: string) => (title ? `${title}: ${words}` : words);
  const parts = [
    `allows ${allows}`,
    strings[2] || strings[0] ? `input message "${message(strings[0], strings[2])}"` : '',
    strings[3] || strings[1] ? `error message "${message(strings[1], strings[3])}"` : '',
    ranges.length > 1 ? `also on ${ranges.slice(1).join(', ')}` : '',
  ].filter(Boolean);
  return { ref: ranges[0], text: parts.join('; ') };
}

/**
 * What the charts in a run of records plot, and the words in them: the series' references (BRAI, [MS-XLS] 2.4.29)
 * and the text of titles and labels (SERIESTEXT, 2.4.254). `depth` 1 for a chart sheet's own records, 2 for the
 * charts drawn on a worksheet, each of which is numbered.
 */
function chartLines(recs: BiffRecord[], depth: number, ctx: SheetContext): string[] {
  const out: string[] = [];
  let n = 0;
  const words = new Set<string>();
  const flush = () => {
    if (words.size) out.push(`${depth === 2 ? `Chart ${n}: ` : ''}words ${[...words].map((w) => `"${w}"`).join(', ')}`);
    words.clear();
  };
  const roles = ['series name', 'series values', 'categories', 'bubble sizes'];
  for (const r of recs) {
    if (depth === 2 && r.type === 0x0809 && r.depth === 2) {
      flush();
      n += 1;
      continue;
    }
    if (r.depth !== depth) continue;
    const d = r.data;
    if (r.type === 0x100d && d.length >= 3) {
      const t = ctx.biff8 ? unicodeString(d, 3, d[2]) : ctx.text(d, 3, d[2]);
      if (t.trim()) words.add(t.replace(/\s+/g, ' ').trim());
    } else if (r.type === 0x1051 && d.length >= 8 && d[1] === 2) {
      const cce = d.readUInt16LE(6);
      if (cce === 0 || 8 + cce > d.length) continue;
      const f = formulaText(
        d.subarray(8, 8 + cce),
        d.subarray(8 + cce),
        { kind: 'chart', row: 0, col: 0, sheet: -1 },
        ctx.formulaBook,
      );
      const role = roles[d[0]] ?? 'data';
      out.push(
        `${depth === 2 ? `Chart ${n}, ` : ''}${role}: ${f === null ? '(a reference that could not be read)' : `=${f}`}`,
      );
    }
  }
  flush();
  return out;
}
