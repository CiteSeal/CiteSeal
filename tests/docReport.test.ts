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
