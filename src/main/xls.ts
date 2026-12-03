import { cellNumber, formatKind, type Hidden, type ReadSheet, SheetBuilder } from './spreadsheet';

/**
 * Excel 97–2003 workbooks (.xls): a compound file (the OLE container Office used before zip packages) holding a
 * "Workbook" stream of BIFF8 records. Read into the same sheets as an .xlsx: values as stored, dates written out,
 * comments (notes) with their author, hidden sheets, rows and columns. A formula's value is read as the file last
 * saved it; its text is kept in a compiled form this reader does not turn back into words, so only where formulas
 * are is listed.
 *
 * Written from Microsoft's published specifications ([MS-CFB], [MS-XLS]). Every length and offset in the file is
 * checked before it is used: a malformed or hostile file stops with an error, never a read past its end.
 */

class Malformed extends Error {
  constructor(what: string) {
    super(`This .xls file is damaged or not an Excel workbook (${what}).`);
  }
}

// ---------- The compound file ----------

const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;

/** The streams of a compound file, by name. */
function compoundStreams(buf: Buffer): Map<string, Buffer> {
  if (buf.length < 512) throw new Malformed('too short');
  const sectorSize = 1 << buf.readUInt16LE(0x1e);
  const miniSize = 1 << buf.readUInt16LE(0x20);
  if (sectorSize !== 512 && sectorSize !== 4096) throw new Malformed('sector size');
  if (miniSize !== 64) throw new Malformed('mini sector size');
  const sectors = Math.floor((buf.length - sectorSize) / sectorSize) + 1;
  const sector = (id: number) => {
    if (id >= sectors) throw new Malformed('a sector past the end');
    const at = (id + 1) * sectorSize;
    return buf.subarray(at, Math.min(at + sectorSize, buf.length));
  };

  // The sectors that hold the allocation table: 109 in the header, the rest in a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const id = buf.readUInt32LE(0x4c + i * 4);
    if (id !== FREE && id !== END_OF_CHAIN) fatSectors.push(id);
  }
  let difat = buf.readUInt32LE(0x44);
  for (let n = 0; difat !== END_OF_CHAIN && difat !== FREE; n++) {
    if (n > sectors) throw new Malformed('a loop in the DIFAT');
    const s = sector(difat);
    for (let i = 0; i < sectorSize / 4 - 1; i++) {
      const id = s.readUInt32LE(i * 4);
      if (id !== FREE && id !== END_OF_CHAIN) fatSectors.push(id);
    }
    difat = s.readUInt32LE(sectorSize - 4);
  }
  const fat: number[] = [];
  for (const id of fatSectors) {
    const s = sector(id);
    for (let i = 0; i + 4 <= s.length; i += 4) fat.push(s.readUInt32LE(i));
  }
  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    for (let id = start; id !== END_OF_CHAIN; id = table[id]) {
      if (id === FREE || id >= table.length || out.length > table.length) throw new Malformed('a broken chain');
      out.push(id);
    }
    return out;
  };
  const read = (start: number) => Buffer.concat(chain(start, fat).map(sector));

  // The directory: each entry's name, kind, first sector and size.
  const dir = read(buf.readUInt32LE(0x30));
  const entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    const len = Math.min(dir.readUInt16LE(at + 0x40), 64);
    entries.push({
      name: dir.toString('utf16le', at, at + Math.max(0, len - 2)),
      type: dir[at + 0x42],
      start: dir.readUInt32LE(at + 0x74),
      size: dir.readUInt32LE(at + 0x78),
    });
  }
  const root = entries.find((e) => e.type === 5);
  if (!root) throw new Malformed('no root entry');
  const cutoff = buf.readUInt32LE(0x38);
  const miniFat: number[] = [];
  const miniStart = buf.readUInt32LE(0x3c);
  if (miniStart !== END_OF_CHAIN && miniStart !== FREE) {
    const m = read(miniStart);
    for (let i = 0; i + 4 <= m.length; i += 4) miniFat.push(m.readUInt32LE(i));
  }
  const miniStream = root.start === END_OF_CHAIN ? Buffer.alloc(0) : read(root.start);

  const streams = new Map<string, Buffer>();
  for (const e of entries) {
    if (e.type !== 2) continue;
    let data: Buffer;
    if (e.size < cutoff) {
      data = Buffer.concat(
        chain(e.start, miniFat).map((id) => {
          if ((id + 1) * miniSize > miniStream.length) throw new Malformed('a mini sector past the end');
          return miniStream.subarray(id * miniSize, (id + 1) * miniSize);
        }),
      );
    } else data = read(e.start);
    if (data.length < e.size) throw new Malformed(`the "${e.name}" stream is cut short`);
    streams.set(e.name, data.subarray(0, e.size));
  }
  return streams;
}

// ---------- BIFF8 records ----------

interface BiffRecord {
  type: number;
  data: Buffer;
  /** Where the record starts in the stream. */
  at: number;
}

/**
 * The records of the substream that starts at `from`, up to its own EOF. A chart embedded in a sheet is a substream
 * of its own inside it (BOF … EOF); its records are left out.
 */
function records(stream: Buffer, from: number): BiffRecord[] {
  const out: BiffRecord[] = [];
  let at = from;
  let depth = 0;
  while (at + 4 <= stream.length) {
    const type = stream.readUInt16LE(at);
    const len = stream.readUInt16LE(at + 2);
    if (at + 4 + len > stream.length) throw new Malformed('a record past the end');
    if (type === 0x0809) depth += 1;
    if (depth <= 1) out.push({ type, data: stream.subarray(at + 4, at + 4 + len), at });
    at += 4 + len;
    if (type === 0x000a && --depth <= 0) break; // EOF
  }
  return out;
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
    if (this.pos >= this.segs[this.seg].length) throw new Malformed('a string past the end');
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

/** An XLUnicodeString wholly inside one record, at `at`: its text and where it ends. */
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

const ERRORS: Record<number, string> = {
  0x00: '#NULL!',
  0x07: '#DIV/0!',
  0x0f: '#VALUE!',
  0x17: '#REF!',
  0x1d: '#NAME?',
  0x24: '#NUM!',
  0x2a: '#N/A',
};

export function readXls(bytes: Buffer): ReadSheet[] {
  const streams = compoundStreams(bytes);
  const book = streams.get('Workbook');
  if (!book) {
    if (streams.has('Book'))
      throw new Error(
        'This is an Excel 5.0/95 workbook, an older format than the app reads. Save it as .xlsx to read it.',
      );
    throw new Malformed('no Workbook stream');
  }
  const globals = records(book, 0);
  if (globals[0]?.type !== 0x0809 || globals[0].data.readUInt16LE(0) !== 0x0600)
    throw new Error('This .xls is not in the Excel 97–2003 format (BIFF8) the app reads. Save it as .xlsx to read it.');

  let date1904 = false;
  const formats = new Map<number, string>();
  const xfFormat: number[] = [];
  const sheetsInfo: { name: string; hidden: Hidden; at: number; kind: number }[] = [];
  let sst: string[] = [];
  for (const [i, r] of globals.entries()) {
    switch (r.type) {
      case 0x002f:
        throw new Error('This .xls workbook is protected with a password, so its cells cannot be read.');
      case 0x0022:
        date1904 = r.data.readUInt16LE(0) === 1;
        break;
      case 0x041e: {
        const id = r.data.readUInt16LE(0);
        formats.set(id, unicodeString(r.data, 4, r.data.readUInt16LE(2)));
        break;
      }
      case 0x00e0:
        xfFormat.push(r.data.readUInt16LE(2));
        break;
      case 0x0085: {
        const state = r.data[4] & 3;
        sheetsInfo.push({
          at: r.data.readUInt32LE(0),
          hidden: state === 1 ? 'hidden' : state === 2 ? 'veryHidden' : 'visible',
          kind: r.data[5],
          name: unicodeString(r.data, 7, r.data[6]),
        });
        break;
      }
      case 0x00fc: {
        const segs = [r.data];
        for (let j = i + 1; globals[j]?.type === 0x003c; j++) segs.push(globals[j].data);
        const reader = new Continued(segs);
        reader.u32();
        const unique = reader.u32();
        sst = [];
        for (let k = 0; k < unique && !reader.done; k++) sst.push(reader.string(reader.u16()));
        break;
      }
    }
  }
  const kindOf = (ixfe: number) => {
    const ifmt = xfFormat[ixfe] ?? 0;
    return formatKind(ifmt, formats.get(ifmt));
  };

  return sheetsInfo.map((info) => {
    const b = new SheetBuilder(info.name, info.hidden);
    if (info.kind !== 0) {
      // A chart sheet, or a macro or dialog sheet: no cells to read.
      b.sheet.chart = true;
      return b.done();
    }
    if (info.at >= book.length) throw new Malformed(`sheet "${info.name}" past the end`);
    const recs = records(book, info.at);
    const objText = new Map<number, string>();
    let noteObj: number | null = null;
    const notes: { row: number; col: number; obj: number; author: string }[] = [];
    let pendingString: { row: number; col: number } | null = null;
    for (const [i, r] of recs.entries()) {
      const d = r.data;
      const rc = () => ({ row: d.readUInt16LE(0) + 1, col: d.readUInt16LE(2) });
      if (d.length < 4 && ![0x000a, 0x0809].includes(r.type)) continue;
      switch (r.type) {
        case 0x0208: // ROW
          if (d.length >= 14 && d.readUInt16LE(12) & 0x20) b.sheet.hiddenRows.push(d.readUInt16LE(0) + 1);
          break;
        case 0x007d: // COLINFO
          if (d.length >= 10 && d.readUInt16LE(8) & 1)
            for (let c = d.readUInt16LE(0); c <= Math.min(d.readUInt16LE(2), d.readUInt16LE(0) + 200); c++)
              b.sheet.hiddenCols.push(c);
          break;
        case 0x00fd: {
          // LABELSST
          const { row, col } = rc();
          b.set(row, col, sst[d.readUInt32LE(6)] ?? '');
          break;
        }
        case 0x0204: {
          // LABEL
          const { row, col } = rc();
          b.set(row, col, unicodeString(d, 8, d.readUInt16LE(6)));
          break;
        }
        case 0x0203: {
          // NUMBER
          const { row, col } = rc();
          b.set(row, col, cellNumber(d.readDoubleLE(6), kindOf(d.readUInt16LE(4)), date1904));
          break;
        }
        case 0x027e: {
          // RK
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
          const { row, col } = rc();
          b.set(row, col, d[7] ? (ERRORS[d[6]] ?? '#ERROR') : d[6] ? 'TRUE' : 'FALSE');
          break;
        }
        case 0x0006: {
          // FORMULA: the value the file last saved for it.
          const { row, col } = rc();
          b.formula(row, col, '(a formula: its text is not read from .xls files)');
          if (d.length < 14) break;
          if (d.readUInt16LE(12) === 0xffff) {
            const t = d[6];
            if (t === 0) pendingString = { row, col };
            else if (t === 1) b.set(row, col, d[8] ? 'TRUE' : 'FALSE');
            else if (t === 2) b.set(row, col, ERRORS[d[8]] ?? '#ERROR');
          } else b.set(row, col, cellNumber(d.readDoubleLE(6), kindOf(d.readUInt16LE(4)), date1904));
          break;
        }
        case 0x0207: // STRING: a text result of the formula just before it.
          if (pendingString && d.length >= 3)
            b.set(pendingString.row, pendingString.col, unicodeString(d, 2, d.readUInt16LE(0)));
          pendingString = null;
          break;
        case 0x005d: {
          // OBJ: the first part (ftCmo) says what kind of object and its id; a note's text follows in a TXO.
          if (d.length >= 8 && d.readUInt16LE(0) === 0x15)
            noteObj = d.readUInt16LE(4) === 0x19 ? d.readUInt16LE(6) : null;
          break;
        }
        case 0x01b6: {
          // TXO: the text of the object just before it, in the CONTINUE records that follow.
          const cch = d.length >= 12 ? d.readUInt16LE(10) : 0;
          if (noteObj !== null && cch > 0 && recs[i + 1]?.type === 0x003c) {
            try {
              objText.set(noteObj, new Continued([recs[i + 1].data]).string(cch).replace(/\r\n?/g, '\n'));
            } catch {
              // A note whose text cannot be read is left out.
            }
          }
          noteObj = null;
          break;
        }
        case 0x001c: {
          // NOTE: which cell a note is on, and who wrote it.
          if (d.length < 10) break;
          const { row, col } = rc();
          notes.push({ row, col, obj: d.readUInt16LE(6), author: unicodeString(d, 10, d.readUInt16LE(8)) });
          break;
        }
      }
    }
    for (const n of notes) {
      const text = objText.get(n.obj);
      if (text) b.comment(n.row, n.col, text, n.author);
    }
    return b.done();
  });
}
