import { describe, expect, it } from 'vitest';
import { extractPages, quoteAppears, splitSections, UnsupportedDocument } from '../src/main/extract';

/** Two-page PDF built by hand; offsets are computed so the xref table is valid. */
function tinyPdf(pageTexts: string[]): Buffer {
  const objs: string[] = [];
  const kids = pageTexts.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageTexts.length} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pageTexts.forEach((text, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
    );
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

describe('text extraction', () => {
  it('extracts PDF text page by page', async () => {
    const { unit, pages } = await extractPages(
      tinyPdf(['First page about indemnity', 'Second page about renewal']),
      'Doc.PDF',
    );
    expect(unit).toBe('page');
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain('indemnity');
    expect(pages[1]).toContain('renewal');
  });

  it('splits plain text into sections on line boundaries', async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `line ${i} of the ledger export`);
    const { unit, pages } = await extractPages(Buffer.from(lines.join('\n')), 'ledger.csv');
    expect(unit).toBe('section');
    expect(pages.length).toBeGreaterThan(2);
    expect(pages.join('\n')).toBe(lines.join('\n')); // nothing lost or reordered
    expect(Math.max(...pages.map((p) => p.length))).toBeLessThanOrEqual(3000);
    expect(splitSections('')).toEqual(['']);
  });

  it('refuses formats it cannot read rather than guessing', async () => {
    await expect(extractPages(Buffer.from([0, 1, 2]), 'scan.tiff')).rejects.toBeInstanceOf(UnsupportedDocument);
  });

  it('matches quotes across whitespace differences only', () => {
    const page = 'The Supplier shall\n  indemnify the  Customer against all losses.';
    expect(quoteAppears(page, 'shall indemnify the Customer')).toBe(true);
    expect(quoteAppears(page, 'shall not indemnify the Customer')).toBe(false);
    expect(quoteAppears(page, 'supplier shall indemnify')).toBe(false); // case matters
    expect(quoteAppears(page, '   ')).toBe(false);
  });
});

describe('quotes from a Markdown file', () => {
  const md =
    '## 2012\n- 14 Feb 2012: date printed on **P9**, wrong by a year (Day 1, p.91).\n- See [the exhibit](http://x/p9).\n\n| a | b |\n|---|---|\n| one | two |';
  it('are found in the words as they read once formatted', () => {
    expect(quoteAppears(md, 'date printed on P9, wrong by a year', true)).toBe(true);
    expect(quoteAppears(md, '2012 14 Feb 2012: date', true)).toBe(true);
    expect(quoteAppears(md, 'See the exhibit.', true)).toBe(true);
    expect(quoteAppears(md, 'one two', true)).toBe(true);
    expect(quoteAppears(md, 'date printed on P9, wrong by a year', false)).toBe(false);
    expect(quoteAppears(md, 'wrong by two years', true)).toBe(false);
  });
});
