import { describe, expect, it } from 'vitest';
import { readDoc } from '../src/main/doc';
import { extractPages, quoteAppears } from '../src/main/extract';
import { compoundFile } from './helpers';

/**
 * A small Word 97–2003 document, laid out as [MS-DOC] describes: the FIB, text in two kinds of piece (one byte a
 * character and two), a field, a table row, a footnote, a header, a comment with its author, and a tracked deletion
 * followed by a tracked insertion.
 */
function wordDoc(opts: { nFib?: number; encrypted?: boolean } = {}): Buffer {
  const main1 =
    'Agreement between Acme Holdings and the Buyer.\x05\r' +
    'The price is 4,500 dollars, payable on \x13 DATE \\@ "d MMMM yyyy" \x14' +
    '14 March 2023\x15.\x02\r' +
    'Price\x07Paid\x07\x07';
  const main2 = 'Zürich Lisbon office. Side payment.\r';
  const footnote = '\x02 Signed in Lisbon.\r';
  const header = 'CONFIDENTIAL DRAFT\r';
  const comment = '\x05Paid twice, see March statement\r';
  const rest = footnote + header + comment;

  const word = Buffer.alloc(4096, 0);
  // Where each piece's characters are in the stream.
  const fc1 = 1024;
  const fc2 = fc1 + main1.length;
  const fc3 = fc2 + main2.length * 2;
  word.write(main1, fc1, 'latin1');
  word.write(main2, fc2, 'utf16le');
  word.write(rest, fc3, 'latin1');

  // The FIB.
  word.writeUInt16LE(0xa5ec, 0);
  word.writeUInt16LE(opts.nFib ?? 0x00c1, 2);
  word.writeUInt16LE(0x0200 | 0x0004 | (opts.encrypted ? 0x0100 : 0), 0x0a);
  word.writeUInt16LE(14, 32); // csw
  const lw = 32 + 2 + 28 + 2;
  word.writeUInt16LE(22, lw - 2); // cslw
  const count = (i: number, n: number) => word.writeUInt32LE(n, lw + i * 4);
  count(3, main1.length + main2.length);
  count(4, footnote.length);
  count(5, header.length);
  count(7, comment.length);
  const blob = lw + 22 * 4 + 2;
  word.writeUInt16LE(93, blob - 2);
  const table: Buffer[] = [];
  let tableLen = 0;
  const put = (i: number, data: Buffer) => {
    word.writeUInt32LE(tableLen, blob + i * 8);
    word.writeUInt32LE(data.length, blob + i * 8 + 4);
    table.push(data);
    tableLen += data.length;
  };
  const u32s = (...n: number[]) => Buffer.concat(n.map((v) => Buffer.from(Uint32Array.of(v).buffer)));

  // Clx: the piece table.
  const cps = [0, main1.length, main1.length + main2.length, main1.length + main2.length + rest.length];
  const pcd = (fc: number, compressed: boolean) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(compressed ? ((fc * 2) | 0x40000000) >>> 0 : fc, 2);
    return b;
  };
  const plcPcd = Buffer.concat([u32s(...cps), pcd(fc1, true), pcd(fc2, false), pcd(fc3, true)]);
  put(33, Buffer.concat([Buffer.from([0x02]), u32s(plcPcd.length), plcPcd]));

  // The comment: attached after "the Buyer." in the main text, by author 0; its text in the comments part.
  const atrd = Buffer.alloc(30);
  atrd.writeUInt16LE(2, 0);
  atrd.write('JS', 2, 'utf16le');
  atrd.writeUInt16LE(0, 20);
  put(4, Buffer.concat([u32s(main1.indexOf('\x05'), main1.length + main2.length), atrd]));
  put(5, u32s(0, comment.length));
  put(36, Buffer.concat([Buffer.from([8, 0]), Buffer.from('J. Smith', 'utf16le')]));

  // Character formatting: "Zürich " deleted, then "Lisbon " inserted, with changes tracked; " Side payment." hidden.
  const page = 4;
  const fkp = word.subarray(page * 512, page * 512 + 512);
  const delStart = fc2;
  const insStart = fc2 + 'Zürich '.length * 2;
  const insEnd = insStart + 'Lisbon '.length * 2;
  const hidStart = insEnd + 'office.'.length * 2;
  const hidEnd = hidStart + ' Side payment.'.length * 2;
  u32s(delStart, insStart, insEnd, hidStart, hidEnd).copy(fkp, 0);
  Buffer.from([200, 205, 0, 210]).copy(fkp, 20); // the third run, "office.", has no formatting of its own
  Buffer.from([3, 0x00, 0x08, 0x01]).copy(fkp, 400);
  Buffer.from([3, 0x01, 0x08, 0x01]).copy(fkp, 410);
  Buffer.from([3, 0x3c, 0x08, 0x01]).copy(fkp, 420);
  fkp[511] = 4;
  put(12, Buffer.concat([u32s(delStart, hidEnd), u32s(page)]));

  return compoundFile({ WordDocument: word, '1Table': Buffer.concat(table) });
}

describe('Word 97–2003 documents (.doc)', () => {
  it('reads the text as Word shows it, with notes, headers, comments and tracked changes', () => {
    expect(readDoc(wordDoc()).split('\n')).toEqual([
      'This document has tracked changes and hidden text. ⟦deleted: …⟧, ⟦inserted: …⟧, ⟦hidden: …⟧ mark text the file keeps that Word does not show as ordinary text.',
      '',
      'Agreement between Acme Holdings and the Buyer.',
      'The price is 4,500 dollars, payable on 14 March 2023.',
      'Price\tPaid',
      '⟦deleted: Zürich ⟧⟦inserted: Lisbon ⟧office.⟦hidden:  Side payment.⟧',
      '',
      '--- Footnotes ---',
      'Signed in Lisbon.',
      '',
      '--- Headers and footers ---',
      'CONFIDENTIAL DRAFT',
      '',
      '--- Comments ---',
      'J. Smith, after “…Agreement between Acme Holdings and the Buyer.”: Paid twice, see March statement',
    ]);
  });

  it('is read by the text extractor as sections that can be quoted', async () => {
    const text = await extractPages(wordDoc(), 'Contract.DOC');
    expect(text.unit).toBe('section');
    expect(quoteAppears(text.pages[0], 'payable on 14 March 2023')).toBe(true);
    expect(quoteAppears(text.pages[0], 'Paid twice, see March statement')).toBe(true);
    // A ".doc" that is really HTML, as Word and others sometimes save one, is read as text.
    const html = await extractPages(Buffer.from('<html><body><p>Saved as a web page</p></body></html>'), 'page.doc');
    expect(html.pages[0]).toContain('Saved as a web page');
  });

  it('says why it cannot read a Word 95, a password-protected or a damaged document', () => {
    expect(() => readDoc(wordDoc({ nFib: 0x0065 }))).toThrow(/Word 6\.0\/95/);
    expect(() => readDoc(wordDoc({ encrypted: true }))).toThrow(/protected with a password/);
    expect(() => readDoc(wordDoc().subarray(0, 1500))).toThrow(/damaged or not a Word document/);
  });

  it('either reads a damaged copy or says it is damaged: no hang, no other kind of failure', () => {
    const good = wordDoc();
    let seed = 11;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) >>> 0) % n;
    const started = Date.now();
    for (let i = 0; i < 400; i++) {
      const bad = Buffer.from(good);
      for (let k = 0; k < 1 + rand(8); k++) bad[rand(bad.length)] = rand(256);
      try {
        readDoc(bad);
      } catch (err) {
        expect(String(err)).toMatch(/damaged or not a Word document|Word 6\.0\/95|protected with a password/);
      }
    }
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
