import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { extractPages } from '../src/main/extract';
import { readWorkbook, sheetCells } from '../src/main/spreadsheet';

// ---------- A small .xls, written record by record as [MS-XLS] and [MS-CFB] lay it out ----------

const rec = (type: number, data: Buffer) => {
  const h = Buffer.alloc(4);
  h.writeUInt16LE(type, 0);
  h.writeUInt16LE(data.length, 2);
  return Buffer.concat([h, data]);
};
const u16 = (...n: number[]) => Buffer.concat(n.map((v) => Buffer.from([v & 0xff, (v >> 8) & 0xff])));
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const f64 = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeDoubleLE(n);
  return b;
};
/** An XLUnicodeString: count, flags, then one byte a character. */
const xlString = (s: string) => Buffer.concat([u16(s.length), Buffer.from([0]), Buffer.from(s, 'latin1')]);
const bof = (dt: number) => rec(0x0809, Buffer.concat([u16(0x0600, dt), Buffer.alloc(12)]));
const EOF = rec(0x000a, Buffer.alloc(0));
const cell = (row: number, col: number, xf: number) => u16(row - 1, col, xf);

function xlsBook(): Buffer {
  // Shared strings; the last one runs from the SST record into a CONTINUE record, where it goes on in two-byte
  // characters (the continuation starts with its own flags byte).
  const strings = ['Date', 'Payee', 'Amount', 'Acme Holdings & Co', 'Consulting fee', 'Total'];
  const head = Buffer.concat([
    u32(7),
    u32(7),
    ...strings.map(xlString),
    u16('Café Zürich'.length),
    Buffer.from([0]),
    Buffer.from('Café', 'latin1'),
  ]);
  const cont = Buffer.concat([Buffer.from([1]), Buffer.from(' Zürich', 'utf16le')]);

  const sheet1 = Buffer.concat([
    bof(0x0010),
    rec(0x0208, u16(2, 0, 3, 255, 0, 0, 0x20, 0)), // row 3 hidden
    rec(0x007d, u16(3, 3, 0, 0, 1, 0)), // column D hidden
    rec(0x00fd, Buffer.concat([cell(1, 0, 0), u32(0)])),
    rec(0x00fd, Buffer.concat([cell(1, 1, 0), u32(1)])),
    rec(0x00fd, Buffer.concat([cell(1, 2, 0), u32(2)])),
    rec(0x0203, Buffer.concat([cell(2, 0, 1), f64(44999)])), // a date
    rec(0x00fd, Buffer.concat([cell(2, 1, 0), u32(3)])),
    rec(0x0203, Buffer.concat([cell(2, 2, 0), f64(4500.1)])),
    // MULRK over A3:C3: a date (45000, an integer RK), nothing in B3 yet, then 0.3 written as 30/100.
    rec(
      0x00bd,
      Buffer.concat([u16(2, 0), u16(1), u32((45000 << 2) | 2), u16(0), u32(0), u16(0), u32((30 << 2) | 3), u16(2)]),
    ),
    rec(0x00fd, Buffer.concat([cell(3, 1, 0), u32(4)])),
    rec(0x0205, Buffer.concat([cell(3, 3, 0), Buffer.from([1, 0])])),
    rec(0x00fd, Buffer.concat([cell(5, 1, 0), u32(5)])),
    rec(0x0006, Buffer.concat([cell(5, 2, 0), f64(4500.4), u16(0), u32(0), u16(0)])),
    // A formula whose result is text, which follows in a STRING record.
    rec(0x0006, Buffer.concat([cell(6, 1, 0), Buffer.from([0, 0, 0, 0, 0, 0, 0xff, 0xff]), u16(0), u32(0), u16(0)])),
    rec(0x0207, xlString('Checked')),
    rec(0x00fd, Buffer.concat([cell(6, 2, 0), u32(6)])),
    // A chart embedded in the sheet: its own BOF … EOF, whose records are not the sheet's cells.
    bof(0x0020),
    rec(0x0203, Buffer.concat([cell(9, 0, 0), f64(123456)])),
    EOF,
    // A note on B2: OBJ (a comment, id 1), TXO with the length of its text, the text in a CONTINUE, then NOTE.
    rec(0x005d, Buffer.concat([u16(0x15, 18, 0x19, 1), Buffer.alloc(14)])),
    rec(0x01b6, Buffer.concat([u16(0x12, 0), Buffer.alloc(6), u16('J. Smith:\nPaid twice'.length), u16(16), u32(0)])),
    rec(0x003c, Buffer.concat([Buffer.from([0]), Buffer.from('J. Smith:\nPaid twice', 'latin1')])),
    rec(0x001c, Buffer.concat([u16(1, 1, 0, 1), xlString('J. Smith'), Buffer.from([0])])),
    EOF,
  ]);
  const sheet2 = Buffer.concat([
    bof(0x0010),
    rec(0x0204, Buffer.concat([cell(1, 0, 0), xlString('Do not send to auditors')])),
    EOF,
  ]);

  const xf = (ifmt: number) => rec(0x00e0, Buffer.concat([u16(0, ifmt), Buffer.alloc(16)]));
  const boundsheet = (at: number, state: number, name: string) =>
    rec(0x0085, Buffer.concat([u32(at), Buffer.from([state, 0, name.length, 0]), Buffer.from(name, 'latin1')]));
  const before = Buffer.concat([bof(0x0005), rec(0x0022, u16(0)), xf(0), xf(14)]);
  const after = Buffer.concat([rec(0x00fc, head), rec(0x003c, cont), EOF]);
  const at1 = before.length + boundsheet(0, 0, 'Bank 2023').length + boundsheet(0, 1, 'Notes').length + after.length;
  const globals = Buffer.concat([
    before,
    boundsheet(at1, 0, 'Bank 2023'),
    boundsheet(at1 + sheet1.length, 1, 'Notes'),
    after,
  ]);
  return compoundFile('Workbook', Buffer.concat([globals, sheet1, sheet2]));
}

/** A version 3 compound file holding one stream, in ordinary 512-byte sectors (padded past the mini stream cutoff). */
function compoundFile(name: string, stream: Buffer): Buffer {
  const data = Buffer.concat([stream, Buffer.alloc(Math.max(0, 4096 - stream.length))]);
  const padded = Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
  const dataSectors = padded.length / 512;
  const header = Buffer.alloc(512, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x3e, 0x18);
  header.writeUInt16LE(3, 0x1a);
  header.writeUInt16LE(0xfffe, 0x1c);
  header.writeUInt16LE(9, 0x1e);
  header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(1, 0x2c);
  header.writeUInt32LE(1, 0x30);
  header.writeUInt32LE(4096, 0x38);
  header.writeUInt32LE(0xfffffffe, 0x3c);
  header.writeUInt32LE(0xfffffffe, 0x44);
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i === 0 ? 0 : 0xffffffff, 0x4c + i * 4);
  const fat = Buffer.alloc(512, 0xff);
  fat.writeUInt32LE(0xfffffffd, 0);
  fat.writeUInt32LE(0xfffffffe, 4);
  for (let i = 0; i < dataSectors; i++) fat.writeUInt32LE(i === dataSectors - 1 ? 0xfffffffe : 3 + i, (2 + i) * 4);
  const dir = Buffer.alloc(512, 0);
  const entry = (i: number, n: string, type: number, start: number, size: number) => {
    const at = i * 128;
    dir.write(n, at, 'utf16le');
    dir.writeUInt16LE((n.length + 1) * 2, at + 0x40);
    dir[at + 0x42] = type;
    dir.writeUInt32LE(start, at + 0x74);
    dir.writeUInt32LE(size, at + 0x78);
  };
  entry(0, 'Root Entry', 5, 0xfffffffe, 0);
  entry(1, name, 2, 2, data.length);
  return Buffer.concat([header, fat, dir, padded]);
}

// ---------- A small .ods, as LibreOffice writes one ----------

async function odsBook(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet');
  zip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
<office:automatic-styles><style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style><style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style></office:automatic-styles>
<office:body><office:spreadsheet>
<table:table table:name="Bank 2023" table:style-name="ta1">
<table:table-column table:number-columns-repeated="3"/><table:table-column table:visibility="collapse"/><table:table-column table:number-columns-repeated="16380"/>
<table:table-row><table:table-cell office:value-type="string"><text:p>Date</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Payee</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Amount</text:p></table:table-cell><table:table-cell table:number-columns-repeated="16381"/></table:table-row>
<table:table-row><table:table-cell office:value-type="date" office:date-value="2023-03-14"><text:p>14/03/23</text:p></table:table-cell><table:table-cell office:value-type="string"><office:annotation><dc:creator>J. Smith</dc:creator><dc:date>2023-04-02T10:15:00</dc:date><text:p>Paid twice</text:p></office:annotation><text:p>Acme Holdings &amp; Co</text:p></table:table-cell><table:table-cell office:value-type="currency" office:currency="USD" office:value="4500.1"><text:p>$4,500.10</text:p></table:table-cell></table:table-row>
<table:table-row-group><table:table-row table:visibility="collapse"><table:table-cell office:value-type="date" office:date-value="2023-03-15T09:30:00"><text:p>15/03/23</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Consulting<text:s/>fee</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="0.30000000000000004"><text:p>0.3</text:p></table:table-cell><table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>TRUE</text:p></table:table-cell></table:table-row></table:table-row-group>
<table:table-row><table:table-cell table:number-columns-repeated="4"/></table:table-row>
<table:table-row><table:covered-table-cell/><table:table-cell office:value-type="string"><text:p>Total</text:p></table:table-cell><table:table-cell table:formula="of:=SUM([.C2:.C3])" office:value-type="float" office:value="4500.4"><text:p>4500.4</text:p></table:table-cell><table:table-cell office:value-type="time" office:time-value="PT09H30M00S"><text:p>09:30</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>
</table:table>
<table:table table:name="Notes" table:style-name="ta2"><table:table-row><table:table-cell office:value-type="string"><text:p>Do not send to auditors</text:p></table:table-cell></table:table-row></table:table>
</office:spreadsheet></office:body></office:document-content>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('older Excel workbooks (.xls)', () => {
  it('reads cells, dates, formula results, notes and what is hidden, and leaves an embedded chart out', async () => {
    const pages = await readWorkbook(xlsBook());
    expect(pages[0].split('\n')).toEqual([
      'Sheet "Bank 2023" (sheet 1 of 2; rows 1–6; hidden rows 3; hidden columns D)',
      'row\tA\tB\tC\tD',
      '1\tDate\tPayee\tAmount',
      '2\t2023-03-14\tAcme Holdings & Co\t4500.1',
      '3\t2023-03-15\tConsulting fee\t0.3\tTRUE',
      '5\t\tTotal\t4500.4',
      '6\t\tChecked\tCafé Zürich',
      '',
      'Formulas:',
      'C5\t(a formula: its text is not read from .xls files)',
      'B6\t(a formula: its text is not read from .xls files)',
      '',
      'Comments:',
      'B2\tJ. Smith: Paid twice',
    ]);
    expect(pages[1]).toContain('Sheet "Notes" (sheet 2 of 2; rows 1–1; hidden sheet)');
    expect(pages[1]).toContain('1\tDo not send to auditors');
    expect(sheetCells(pages[0], 'Paid twice')).toBe("'Bank 2023'!B2 (comment)");
    expect(sheetCells(pages[0], 'Café Zürich')).toBe("'Bank 2023'!C6");
  });

  it('is read by the text extractor as sheets, and a broken or protected one says why', async () => {
    expect((await extractPages(xlsBook(), 'ledger.XLS')).unit).toBe('sheet');
    await expect(readWorkbook(xlsBook().subarray(0, 1500))).rejects.toThrow(/damaged or not an Excel workbook/);
    const book = xlsBook();
    // A FILEPASS record where DATEMODE was: the workbook is encrypted.
    book.writeUInt16LE(0x002f, book.indexOf(Buffer.from([0x22, 0x00, 0x02, 0x00])));
    await expect(readWorkbook(book)).rejects.toThrow(/protected with a password/);
  });
});

describe('damaged .xls files', () => {
  it('either reads one or says it is damaged: no hang, no other kind of failure', async () => {
    const good = xlsBook();
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) >>> 0) % n;
    const started = Date.now();
    for (let i = 0; i < 400; i++) {
      const bad = Buffer.from(good);
      for (let k = 0; k < 1 + rand(8); k++) bad[rand(bad.length)] = rand(256);
      try {
        await readWorkbook(bad);
      } catch (err) {
        expect(String(err)).toMatch(
          /damaged|not a valid Excel|not an Excel|not in the Excel 97|protected with a password|Excel 5\.0\/95/,
        );
      }
    }
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe('OpenDocument spreadsheets (.ods)', () => {
  it('reads values as stored, dates, formulas, comments and what is hidden, without the empty tail', async () => {
    const pages = await readWorkbook(await odsBook());
    expect(pages[0].split('\n')).toEqual([
      'Sheet "Bank 2023" (sheet 1 of 2; rows 1–5; hidden rows 3; hidden columns D)',
      'row\tA\tB\tC\tD',
      '1\tDate\tPayee\tAmount',
      '2\t2023-03-14\tAcme Holdings & Co\t4500.1',
      '3\t2023-03-15 09:30\tConsulting fee\t0.3\tTRUE',
      '5\t\tTotal\t4500.4\t09:30',
      '',
      'Formulas:',
      'C5\t=SUM(C2:C3)',
      '',
      'Comments:',
      'B2\tJ. Smith, 2023-04-02 10:15: Paid twice',
    ]);
    expect(pages[1]).toContain('Sheet "Notes" (sheet 2 of 2; rows 1–1; hidden sheet)');
    expect((await extractPages(await odsBook(), 'ledger.ods')).unit).toBe('sheet');
  });
});
