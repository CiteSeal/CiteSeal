import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFDocument,
  PDFRawStream,
  decodePDFRawStream,
  degrees,
  type PDFPage,
} from 'pdf-lib';
import { docReviewHtml, withOriginal } from '../src/main/forensics/docReport';
import type { Annotation, EvidenceRecord } from '../src/shared/types';

const record = {
  id: 'ev_1',
  name: 'Memo.pdf',
  path: '/Memo.pdf',
  sha256: 'ab'.repeat(32),
  projectId: 'p',
} as unknown as EvidenceRecord;
const mark = (over: Partial<Annotation>): Annotation => ({
  id: 'ann_1',
  projectId: 'p',
  evidenceId: 'ev_1',
  sha256: record.sha256,
  page: 2,
  quote: 'the personal rating',
  color: 'yellow',
  comment: '',
  by: 'mem_1',
  at: '2026-11-29T23:00:00.000Z',
  ...over,
});

describe('docReviewHtml', () => {
  it('lists highlights in page order with their comments, and areas with their pictures', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const html = docReviewHtml({
      record,
      note: null,
      findings: [],
      exportedAt: '2026-11-30T00:00:00.000Z',
      exportedBy: 'Rey',
      annotations: [
        mark({ id: 'a2', page: 3, comment: 'Check <this>' }),
        mark({
          id: 'a1',
          page: 1,
          quote: '',
          region: { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.3 },
          comment: 'Signature block',
          color: 'pink',
        }),
        mark({ id: 'a3', page: 4, quote: '', region: { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.3 } }),
      ],
      pictures: { a1: png, a3: 'data:text/html,<script>' },
      memberName: () => 'Test Reviewer',
    });
    expect(html.indexOf('Page 1')).toBeLessThan(html.indexOf('Page 3'));
    expect(html).toContain(`<img src="${png}"`);
    // Only PNG pictures are printed; anything else leaves the area described in words.
    expect(html).not.toContain('data:text/html');
    expect(html).toContain('An area of the page');
    expect(html).toContain('Check &lt;this&gt;');
    expect(html).toContain('Highlights and comments (3)');
    expect(html).toContain('No finding quotes this document.');
  });
});

describe('docReviewHtml for a part of a file', () => {
  const part = { ...record, id: 'ev_p', name: 'Exhibit 302.pdf', path: '/Vol.pdf.pages-3-5.pdf' } as EvidenceRecord;
  const base = {
    note: null,
    findings: [],
    pictures: {},
    exportedAt: '2026-11-30T00:00:00.000Z',
    exportedBy: 'Rey',
    memberName: () => 'Test Reviewer',
  };

  it('says which pages of which file it came from, and that its page numbers are its own', () => {
    const html = docReviewHtml({
      ...base,
      record: part,
      annotations: [mark({ evidenceId: 'ev_p', page: 2 })],
      partOf: { name: 'Exhibits Volume 13.pdf', from: 3, to: 5 },
    });
    expect(html).toContain('<td>Part of</td><td>Exhibits Volume 13.pdf, pages 3 to 5</td>');
    expect(html).toContain(
      'This document is pages 3 to 5 of “Exhibits Volume 13.pdf”: its page 1 is page 3 there, and the page numbers below are this document’s own.',
    );
    const one = docReviewHtml({ ...base, record: part, annotations: [], partOf: { name: 'Vol.pdf', from: 7, to: 7 } });
    expect(one).toContain('<td>Part of</td><td>Vol.pdf, page 7</td>');
    expect(one).toContain('This document is page 7 of “Vol.pdf”');
    // A document that is not a part says nothing of the kind.
    expect(docReviewHtml({ ...base, record, annotations: [] })).not.toContain('Part of');
  });

  it('lists a mark made on a part on the file’s page, and says where it was made', () => {
    const html = docReviewHtml({
      ...base,
      record,
      annotations: [
        mark({
          id: 'a1',
          evidenceId: 'ev_p',
          page: 4,
          markedOn: { evidenceId: 'ev_p', name: 'Exhibit <302>.pdf', page: 2 },
          origin: { evidenceId: 'ev_1', name: 'Memo.pdf', unit: 'page', page: 4 },
        }),
      ],
    });
    expect(html).toContain('Page 4');
    expect(html).toContain('Marked on “Exhibit &lt;302&gt;.pdf”, a part of this document, on its page 2.');
  });
});

/** What a page's own drawing instructions say, as text. */
const pageContent = (doc: PDFDocument, page: PDFPage): string => {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
  return streams
    .filter((s): s is PDFRawStream => s instanceof PDFRawStream)
    .map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString('latin1'))
    .join('\n');
};

describe('withOriginal', () => {
  it('keeps the original pages first, draws on them, and adds the review pages after', async () => {
    const make = async (pages: number) => {
      const d = await PDFDocument.create();
      for (let i = 0; i < pages; i++) d.addPage([600, 800]);
      return Buffer.from(await d.save());
    };
    const original = await make(2);
    const out = await withOriginal(original, await make(1), [
      { n: 1, page: 1, color: 'yellow', area: false, boxes: [{ x0: 0.1, y0: 0.1, x1: 0.4, y1: 0.12 }] },
      { n: 2, page: 2, color: 'pink', area: true, boxes: [{ x0: 0.2, y0: 0.5, x1: 0.6, y1: 0.7 }] },
      // A mark on a page the document does not have is skipped, not an error.
      { n: 3, page: 9, color: 'blue', area: true, boxes: [{ x0: 0, y0: 0, x1: 1, y1: 1 }] },
    ]);
    const done = await PDFDocument.load(out);
    expect(done.getPageCount()).toBe(3);
    expect(done.getPage(0).getSize()).toEqual({ width: 600, height: 800 });
    expect(out.length).toBeGreaterThan(original.length);
    // Each mark is drawn into its page, in its color: it is there whatever becomes of the annotation over it.
    expect(pageContent(done, done.getPage(0))).toMatch(/1 0\.878 0\.4 rg/);
    expect(pageContent(done, done.getPage(1))).toMatch(/1 0\.702 0\.82 rg/);
  });

  it('marks highlights as annotations a PDF reader can open, with their comments and threads', async () => {
    const make = async (pages: number) => {
      const d = await PDFDocument.create();
      for (let i = 0; i < pages; i++) d.addPage([600, 800]);
      return Buffer.from(await d.save());
    };
    const at = '2026-11-29T23:00:00.000Z';
    const out = await withOriginal(await make(2), await make(1), [
      {
        n: 1,
        page: 1,
        color: 'yellow',
        area: false,
        boxes: [{ x0: 0.1, y0: 0.1, x1: 0.4, y1: 0.12 }],
        id: 'ann_1',
        quote: 'the personal rating',
        comment: 'Check this',
        by: 'Rey',
        at,
        replies: [{ id: 'rep_1', by: 'Ana', at: '2026-11-30T00:00:00.000Z', body: 'Checked' }],
      },
      {
        n: 2,
        page: 2,
        color: 'pink',
        area: true,
        boxes: [{ x0: 0.2, y0: 0.5, x1: 0.6, y1: 0.7 }],
        id: 'ann_2',
        comment: 'Signature block',
        by: 'Rey',
        at,
      },
      {
        n: 3,
        page: 2,
        color: 'blue',
        area: false,
        boxes: [],
        point: { x: 0.5, y: 0.5, n: 3 },
        id: 'ann_3',
        comment: 'Here',
        by: 'Rey',
        at,
      },
    ]);
    const done = await PDFDocument.load(out);
    const dict = (ref: unknown) => done.context.lookupMaybe(ref as never, PDFDict)!;
    const name = (d: PDFDict, key: string) => d.get(PDFName.of(key))?.toString();
    const text = (d: PDFDict, key: string) => (d.get(PDFName.of(key)) as PDFHexString).decodeText();

    // The highlight, and the reply in its thread, on the first page.
    const first = done.getPage(0).node.Annots()!;
    expect(first.size()).toBe(2);
    const h = dict(first.get(0));
    expect(name(h, 'Subtype')).toBe('/Highlight');
    // One quadrilateral per box, in the page's own coordinates: the box (0.1, 0.1)-(0.4, 0.12) of 600 by 800.
    const quads = h.lookup(PDFName.of('QuadPoints'), PDFArray);
    expect(quads.size()).toBe(8);
    expect(quads.get(0).toString()).toBe('60');
    expect(quads.get(1).toString()).toBe('720');
    expect(h.lookup(PDFName.of('Rect'), PDFArray).toString()).toBe('[ 60 704 240 720 ]');
    expect(text(h, 'Contents')).toBe('Check this');
    expect(text(h, 'T')).toBe('Rey');
    expect(name(h, 'M')).toBe("(D:20261129230000+00'00')");
    expect(name(h, 'NM')).toBe('(ann_1)');
    // Its appearance paints nothing, since the mark is drawn in the page: a reader does not paint it a second time.
    const ap = done.context.lookup(h.lookup(PDFName.of('AP'), PDFDict).get(PDFName.of('N'))) as PDFRawStream;
    expect(ap).toBeInstanceOf(PDFRawStream);
    expect(decodePDFRawStream(ap).decode()).toHaveLength(0);
    expect(ap.dict.lookup(PDFName.of('BBox'), PDFArray).toString()).toBe('[ 60 704 240 720 ]');
    expect(h.get(PDFName.of('F'))?.toString()).toBe('4');
    const reply = dict(first.get(1));
    expect(name(reply, 'Subtype')).toBe('/Text');
    expect(text(reply, 'Contents')).toBe('Checked');
    expect(text(reply, 'T')).toBe('Ana');
    expect(reply.get(PDFName.of('IRT'))?.toString()).toBe(first.get(0).toString());

    // An area is a square annotation; a point is a note beside its pin.
    const second = done.getPage(1).node.Annots()!;
    expect(second.size()).toBe(2);
    expect(name(dict(second.get(0)), 'Subtype')).toBe('/Square');
    expect(text(dict(second.get(0)), 'Contents')).toBe('Signature block');
    expect(name(dict(second.get(1)), 'Subtype')).toBe('/Text');
    expect(text(dict(second.get(1)), 'Contents')).toBe('Here');
    // The point's note sits to the right of its pin at (300, 400), level with it.
    expect(dict(second.get(1)).lookup(PDFName.of('Rect'), PDFArray).toString()).toBe('[ 312 391 330 409 ]');
  });

  it('writes a comment as the comment only, and puts notes beside their marks on a turned page', async () => {
    const d = await PDFDocument.create();
    d.addPage([600, 800]).setRotation(degrees(90));
    const tail = await PDFDocument.create();
    tail.addPage([600, 800]);
    const out = await withOriginal(Buffer.from(await d.save()), Buffer.from(await tail.save()), [
      {
        n: 1,
        page: 1,
        color: 'yellow',
        area: false,
        boxes: [{ x0: 0.1, y0: 0.1, x1: 0.4, y1: 0.12 }],
        quote: 'the words',
      },
      { n: 2, page: 1, color: 'blue', area: false, boxes: [], point: { x: 0.5, y: 0.5, n: 2 }, comment: 'Here' },
    ]);
    const done = await PDFDocument.load(out);
    const annots = done.getPage(0).node.Annots()!;
    const dict = (i: number) => done.context.lookupMaybe(annots.get(i) as never, PDFDict)!;
    // A highlight nobody commented on carries no comment: its words are on the page, not something its writer said.
    expect((dict(0).get(PDFName.of('Contents')) as PDFHexString).decodeText()).toBe('');
    // The page is shown a quarter turn clockwise, 800 wide and 600 high, so "to the right of the pin" is up the
    // page's own y axis: the pin is at (300, 400) and its note 12 points to its right as shown.
    expect(dict(1).lookup(PDFName.of('Rect'), PDFArray).toString()).toBe('[ 291 412 309 430 ]');
  });
});
