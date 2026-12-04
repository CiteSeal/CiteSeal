import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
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
  });
});
