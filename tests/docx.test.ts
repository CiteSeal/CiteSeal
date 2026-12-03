import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { readDocx } from '../src/main/docx';
import { extractPages, quoteAppears } from '../src/main/extract';
import { compoundFile } from './helpers';

const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const run = (text: string, props = '') =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (...runs: string[]) =>
  `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${runs.join('')}</w:p>`;

/** A .docx package: the parts given, and the relationships that tie the document to them. */
async function docx(body: string, parts: Record<string, { type: string; xml: string }> = {}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file('word/document.xml', `<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`);
  zip.file(
    'word/_rels/document.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Object.entries(parts)
      .map(
        ([target, p], i) =>
          `<Relationship Id="rId${i + 10}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${p.type}" Target="${target}"/>`,
      )
      .join(
        '',
      )}<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>`,
  );
  for (const [target, p] of Object.entries(parts)) zip.file(`word/${target}`, p.xml);
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** An ordinary document: headings, tabs, a table, fields, a link, a content control and a text box. */
const ORDINARY = [
  para(run('Lease agreement')),
  para(run('The tenant shall pay €1,200'), '<w:r><w:tab/></w:r>', run('on the first day of each month.')),
  `<w:tbl><w:tr><w:tc>${para(run('Rent'))}</w:tc><w:tc>${para(run('1200'))}</w:tc></w:tr><w:tr><w:tc>${para(run('Deposit'))}${para(run('held'))}</w:tc><w:tc>${para(run('2400'))}</w:tc></w:tr></w:tbl>`,
  para(
    run('Signed on '),
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> DATE \\@ "d MMMM yyyy" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>',
    run('3 March 2022'),
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
    run(' in Zürich — see '),
    '<w:hyperlink r:id="rId99" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:r><w:t>the registry</w:t></w:r></w:hyperlink>',
    run('.'),
  ),
  `<w:sdt><w:sdtContent>${para(run('Tenant: J. Smith'))}</w:sdtContent></w:sdt>`,
  para(),
].join('');

describe('Word documents (.docx)', () => {
  it('reads an ordinary document exactly as before, so its sections keep their numbers', async () => {
    const bytes = await docx(ORDINARY);
    const mammoth = await import('mammoth');
    const { value } = await mammoth.extractRawText({ buffer: bytes });
    expect(await readDocx(bytes)).toBe(value);
    expect(value).toContain('Signed on 3 March 2022 in Zürich — see the registry.');
  });

  it('reads a simple field’s result, which the earlier reading left out', async () => {
    const text = await readDocx(
      await docx(
        para(
          run('Signed in '),
          '<w:fldSimple w:instr=" DOCPROPERTY City "><w:r><w:t>Zürich</w:t></w:r></w:fldSimple>',
          run('.'),
        ),
      ),
    );
    expect(text).toBe('Signed in Zürich.\n\n');
  });

  it('shows tracked changes, moved and hidden text, notes, headers and comments, each marked', async () => {
    const body = [
      para(
        run('The price is '),
        '<w:del w:id="1" w:author="J. Smith" w:date="2023-03-01T09:00:00Z"><w:r><w:delText>4,500</w:delText></w:r></w:del>',
        '<w:ins w:id="2" w:author="J. Smith" w:date="2023-03-01T09:00:00Z"><w:r><w:t>5,000</w:t></w:r></w:ins>',
        run(' dollars.'),
        '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="1"/></w:r>',
      ),
      para(
        '<w:commentRangeStart w:id="0"/>',
        run('Either party may terminate'),
        '<w:commentRangeEnd w:id="0"/>',
        '<w:r><w:commentReference w:id="0"/></w:r>',
        run(' on notice.'),
        run(' Side payment to the director.', '<w:vanish/>'),
        run(' Not hidden.', '<w:vanish w:val="0"/>'),
      ),
      `<w:moveFrom w:id="3" w:author="A. Auditor">${'<w:r><w:t>Moved clause.</w:t></w:r>'}</w:moveFrom>`,
      para(run('Last paragraph.')),
      para(`<w:moveTo w:id="4" w:author="A. Auditor"><w:r><w:t>Moved clause.</w:t></w:r></w:moveTo>`),
    ].join('');
    const notes = (kind: 'footnote' | 'endnote') =>
      `<w:${kind}s ${W}><w:${kind} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:${kind}><w:${kind} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:t>---</w:t></w:r></w:p></w:${kind}><w:${kind} w:id="1">${para(run(`Signed in Lisbon (${kind}).`))}</w:${kind}></w:${kind}s>`;
    const text = await readDocx(
      await docx(body, {
        'footnotes.xml': { type: 'footnotes', xml: notes('footnote') },
        'endnotes.xml': { type: 'endnotes', xml: notes('endnote') },
        'header1.xml': { type: 'header', xml: `<w:hdr ${W}>${para(run('CONFIDENTIAL DRAFT'))}</w:hdr>` },
        'footer1.xml': { type: 'footer', xml: `<w:ftr ${W}>${para(run('Page 1'))}</w:ftr>` },
        'comments.xml': {
          type: 'comments',
          xml: `<w:comments ${W}><w:comment w:id="0" w:author="J. Smith" w:date="2023-04-02T10:15:00Z" w:initials="JS">${para(run('Not in the signed copy'))}</w:comment></w:comments>`,
        },
      }),
    );
    expect(text.split('\n')).toEqual([
      'This document has tracked changes and hidden text. ⟦deleted: …⟧, ⟦moved from here: …⟧, ⟦inserted: …⟧, ⟦moved here: …⟧, ⟦hidden: …⟧ mark text the file keeps that Word does not show as ordinary text.',
      '',
      'The price is ⟦deleted: 4,500⟧⟦inserted: 5,000⟧ dollars.',
      '',
      'Either party may terminate on notice.⟦hidden:  Side payment to the director.⟧ Not hidden.',
      '',
      '⟦moved from here: Moved clause.⟧Last paragraph.',
      '',
      '⟦moved here: Moved clause.⟧',
      '',
      '--- Footnotes ---',
      'Signed in Lisbon (footnote).',
      '',
      '--- Endnotes ---',
      'Signed in Lisbon (endnote).',
      '',
      '--- Headers and footers ---',
      'CONFIDENTIAL DRAFT',
      '',
      'Page 1',
      '',
      '--- Comments ---',
      'J. Smith, 2023-04-02 10:15, on “Either party may terminate”: Not in the signed copy',
      '',
    ]);
  });

  it('is read by the text extractor as sections that can be quoted, and says why when it cannot be', async () => {
    const text = await extractPages(await docx(ORDINARY), 'Lease.DOCX');
    expect(text.unit).toBe('section');
    expect(quoteAppears(text.pages[0], 'Signed on 3 March 2022 in Zürich')).toBe(true);
    // Protected with a password: a compound file holding the encrypted package, not a zip.
    const locked = compoundFile({ EncryptionInfo: Buffer.alloc(16), EncryptedPackage: Buffer.alloc(64) });
    await expect(extractPages(locked, 'locked.docx')).rejects.toThrow(/protected with a password/);
    await expect(extractPages(Buffer.from('not a zip'), 'broken.docx')).rejects.toThrow(/not a valid \.docx/);
  });
});
