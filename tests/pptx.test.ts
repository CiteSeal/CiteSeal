import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { extractPages, quoteAppears } from '../src/main/extract';
import { readPpt } from '../src/main/ppt';
import { compoundFile } from './helpers';

const P =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (items: [string, string, string][]) =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`;
const shape = (text: string[], ph?: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="s"/><p:cNvSpPr/><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ''}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${text
    .map((t) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`)
    .join('')}</p:txBody></p:sp>`;

/** A presentation of three slides, the files numbered out of the slide show's order, with notes, a table and comments. */
async function presentation(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]));
  zip.file(
    'ppt/presentation.xml',
    `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst></p:presentation>`,
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    rels([
      ['rId2', 'slide', 'slides/slide1.xml'],
      ['rId3', 'slide', 'slides/slide2.xml'],
      ['rId4', 'slide', 'slides/slide3.xml'],
    ]),
  );
  // The first slide shown is the file numbered 2.
  zip.file(
    'ppt/slides/slide2.xml',
    `<p:sld ${P}><p:cSld><p:spTree>${shape(['Q3 results &amp; outlook'], 'title')}${shape(['Revenue up 12%', 'Margin flat'], 'body').replace('<a:t>Margin', '<a:t xml:space="preserve">Margin')}${shape(['7'], 'sldNum')}<p:pic><p:nvPicPr><p:cNvPr id="5" name="Picture 4" descr="Chart of quarterly revenue"/></p:nvPicPr></p:pic></p:spTree></p:cSld></p:sld>`,
  );
  zip.file(
    'ppt/slides/_rels/slide2.xml.rels',
    rels([
      ['rId1', 'notesSlide', '../notesSlides/notesSlide1.xml'],
      ['rId2', 'comments', '../comments/comment1.xml'],
    ]),
  );
  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<p:notes ${P}><p:cSld><p:spTree>${shape(['slide image'], 'sldImg')}${shape(['Do not mention the Lisbon deal yet.'], 'body')}${shape(['7'], 'sldNum')}</p:spTree></p:cSld></p:notes>`,
  );
  zip.file(
    'ppt/commentAuthors.xml',
    `<p:cmAuthorLst ${P}><p:cmAuthor id="0" name="Dana Reyes" initials="DR" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`,
  );
  zip.file(
    'ppt/comments/comment1.xml',
    `<p:cmLst ${P}><p:cm authorId="0" dt="2023-03-14T09:30:00.000" idx="1"><p:pos x="10" y="10"/><p:text>Check the 12% against the ledger</p:text></p:cm></p:cmLst>`,
  );
  // The second slide shown: a table, and hidden from the slide show.
  zip.file(
    'ppt/slides/slide1.xml',
    `<p:sld ${P} show="0"><p:cSld><p:spTree>${shape(['Payments'], 'title')}<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Vendor</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Amount</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Harbor Supplies</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>12,500</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`,
  );
  zip.file('ppt/slides/slide3.xml', `<p:sld ${P}><p:cSld><p:spTree/></p:cSld></p:sld>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** A record: its header ([MS-PPT] RecordHeader) and its body. */
const rec = (type: number, body: Buffer, instance = 0, container = false) => {
  const head = Buffer.alloc(8);
  head.writeUInt16LE((instance << 4) | (container ? 0x0f : 0), 0);
  head.writeUInt16LE(type, 2);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};
const u32 = (...n: number[]) => {
  const b = Buffer.alloc(n.length * 4);
  n.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4));
  return b;
};
const chars = (s: string) => rec(0x0fa0, Buffer.from(s, 'utf16le'));
const bytes = (s: string) => rec(0x0fa8, Buffer.from(s, 'latin1'));
const textHeader = (t: number) => rec(0x0f9f, u32(t));
const slidePersist = (id: number) => rec(0x03f3, u32(id, 0, 0, 0, 0));
const textbox = (atom: Buffer) => rec(0xf00d, atom, 0, true);

/**
 * A PowerPoint 97 presentation of two slides, laid out as [MS-PPT] describes: the document's list of slide text, the
 * slides' own drawings with a text box, a notes page, and the persist directory that says where each is, in two edits.
 */
function powerPoint(opts: { encrypted?: boolean } = {}): Buffer {
  const parts: Buffer[] = [];
  let at = 0;
  const put = (b: Buffer) => {
    const where = at;
    parts.push(b);
    at += b.length;
    return where;
  };
  // An older version of slide 1, replaced by a later edit: its words must not be read.
  const oldSlide1 = put(
    rec(0x03ee, Buffer.concat([rec(0x03ef, u32(0, 0, 0, 0, 0, 0)), textbox(chars('Old draft'))]), 0, true),
  );
  const slideAtom = (notesId: number) => rec(0x03ef, Buffer.concat([u32(0, 0, 0, 0, notesId), Buffer.alloc(4)]));
  const slide1 = put(
    rec(0x03ee, Buffer.concat([slideAtom(5), textbox(chars('Wire 12,500 to Harbor Supplies'))]), 0, true),
  );
  const slide2 = put(rec(0x03ee, Buffer.concat([slideAtom(0)]), 0, true));
  const notes1 = put(
    rec(0x03f0, Buffer.concat([textbox(bytes('Not in the board pack.')), textbox(bytes('*'))]), 0, true),
  );
  const slidesList = rec(
    0x0ff0,
    Buffer.concat([
      slidePersist(3),
      textHeader(0),
      chars('Payments in March'),
      textHeader(1),
      bytes('Three wires\rOne to Lisbon'),
      slidePersist(4),
      textHeader(0),
      chars('Questions'),
    ]),
    0,
    true,
  );
  const notesList = rec(
    0x0ff0,
    Buffer.concat([slidePersist(5), textHeader(NOTES), chars('Ask about the Lisbon wire.')]),
    2,
    true,
  );
  const docBody = Buffer.concat([
    slidesList,
    notesList,
    ...(opts.encrypted ? [rec(0x2f14, Buffer.alloc(0), 0, true)] : []),
  ]);
  const doc = put(rec(0x03e8, docBody, 0, true));
  // The first edit's directory: the document, and the old slide 1.
  const dir1 = put(rec(0x1772, u32((1 << 20) | 1, doc, (1 << 20) | 3, oldSlide1)));
  const edit1 = put(rec(0x0ff5, u32(0, 0, 0, dir1, 1, 0, 0)));
  // The second edit's: the slides as they are now, and the notes page.
  const dir2 = put(rec(0x1772, u32((3 << 20) | 3, slide1, slide2, notes1)));
  const edit2 = put(rec(0x0ff5, u32(0, 0, edit1, dir2, 1, 0, 0)));
  const current = Buffer.concat([
    Buffer.alloc(8),
    u32(20, opts.encrypted ? 0xf3d1c4df : 0xe391c05f, edit2),
    Buffer.alloc(16),
  ]);
  return compoundFile({ 'PowerPoint Document': Buffer.concat(parts), 'Current User': current });
}
const NOTES = 2;

describe('PowerPoint presentations', () => {
  it('reads a .pptx a slide to a unit, in the order of the slide show, with notes, a table and comments', async () => {
    const read = await extractPages(await presentation(), 'Board deck.pptx');
    expect(read.unit).toBe('slide');
    expect(read.pages).toHaveLength(3);
    const [first, second, third] = read.pages;
    expect(first).toBe(
      'Q3 results & outlook\n\nRevenue up 12%\nMargin flat\n\n[Picture: Chart of quarterly revenue]\n\n' +
        '--- Speaker notes ---\nDo not mention the Lisbon deal yet.\n\n' +
        '--- Comments ---\nDana Reyes, 2023-03-14 09:30: Check the 12% against the ledger',
    );
    // The slide number placeholder is not part of what the slide says.
    expect(first).not.toMatch(/^7$/m);
    expect(second).toBe(
      'This slide is hidden in the slide show.\n\nPayments\n\nVendor\tAmount\nHarbor Supplies\t12,500',
    );
    expect(third).toBe('');
    // A quote from a slide is checked against it like any other.
    expect(quoteAppears(second, 'Harbor Supplies 12,500', false)).toBe(true);
  });

  it('says a .pptx is not one when it is not, and asks for the password of one saved with a password', async () => {
    await expect(extractPages(Buffer.from('not a zip'), 'deck.pptx')).rejects.toThrow(/not a valid \.pptx/);
    const locked = compoundFile({ EncryptionInfo: Buffer.alloc(16), EncryptedPackage: Buffer.alloc(64) });
    await expect(extractPages(locked, 'deck.pptx')).rejects.toThrow(
      /This presentation is protected with a password, so its text cannot be read\. Enter its password/,
    );
  });

  it('reads a .ppt from its current edit: placeholder text, text boxes and speaker notes, not an older version', async () => {
    const read = await extractPages(powerPoint(), 'Board deck.ppt');
    expect(read.unit).toBe('slide');
    expect(read.pages).toEqual([
      'Payments in March\n\nThree wires\nOne to Lisbon\n\nWire 12,500 to Harbor Supplies\n\n' +
        '--- Speaker notes ---\nAsk about the Lisbon wire.\n\nNot in the board pack.',
      'Questions',
    ]);
    expect(read.pages.join('\n')).not.toContain('Old draft');
  });

  it('says a .ppt saved with a password is protected, and a damaged one is damaged', () => {
    expect(() => readPpt(powerPoint({ encrypted: true }))).toThrow(/protected with a password.*Save it as \.pptx/);
    const broken = powerPoint();
    expect(() =>
      readPpt(compoundFile({ 'PowerPoint Document': Buffer.alloc(40), 'Current User': broken.subarray(0, 0) })),
    ).toThrow(/damaged or not a PowerPoint presentation/);
    expect(() => readPpt(compoundFile({ WordDocument: Buffer.alloc(10) }))).toThrow(/PowerPoint 95/);
  });
});
