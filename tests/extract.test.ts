import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import {
  extractPages,
  onWhite,
  type PageRead,
  pdfPageScan,
  quoteAppears,
  splitSections,
  UnsupportedDocument,
} from '../src/main/extract';
import { imageSize } from '../src/main/forensics/imagesize';
import { readingRule, type PageFacts } from '../src/main/forensics/pagekind';
import type { ScanWord } from '../src/shared/types';
import { pageSpans } from '../src/shared/text';
import { maskScanPdf, scanPdf } from './helpers';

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

describe('quotes across a hyphen at the end of a line', () => {
  const page = 'The order was court-\nmandated and the parties\ncomplied.';
  it('are found whether they join the word, keep the hyphen or space it', () => {
    for (const quote of ['court mandated', 'court-mandated', 'courtmandated', 'The order was court-mandated'])
      expect(quoteAppears(page, quote)).toBe(true);
    expect(quoteAppears(page, 'court mandate')).toBe(true); // a prefix of the joined word, as any quote may be
    expect(quoteAppears(page, 'courtroom mandated')).toBe(false);
  });
  it('are found on a transcript page, with its line numbers, and past the lines written after the body', () => {
    const lines = Array.from({ length: 9 }, (_, i) => `${String(i + 1).padStart(2)}  words on line ${i + 1}`);
    lines[2] = ' 3  a court-';
    lines[3] = ' 4  mandated search of';
    expect(quoteAppears(lines.join('\n'), 'a court mandated search')).toBe(true);
    const tagged = `${lines.join('\n')}\n[footer] Page 4 of 9\n[stamp: "STATE'S EXHIBIT 302"]`;
    expect(quoteAppears(tagged, 'a court-mandated search of words on line 5')).toBe(true);
    // Across into the footer is found as well: the footer is laid over the page after the body.
    expect(quoteAppears(tagged, 'words on line 9 Page 4 of 9')).toBe(true);
  });
  it('leave a hyphen inside a line alone', () => {
    expect(quoteAppears('a well-known fact', 'well known')).toBe(false);
    expect(quoteAppears('a well-known fact', 'well-known fact')).toBe(true);
  });
});

describe('quotes across a header, the body and a footer', () => {
  // The body first, and the tagged lines after it, as a scanned page's text is written; the words are laid over the
  // page the other way (header, body, footer), so a selection that crosses one is these parts in that order.
  const page = [
    'Dear Sir, the contract is void.',
    'Second line of the body.',
    '[header] SMITH V. JONES',
    '[footer] Page 4',
    '[stamp: "EXHIBIT 5"]',
  ].join('\n');

  it('are found from a header into the body, and from the body into a footer', () => {
    expect(quoteAppears(page, 'SMITH V. JONES Dear Sir, the contract')).toBe(true);
    expect(quoteAppears(page, 'V. JONES Dear Sir,')).toBe(true);
    expect(quoteAppears(page, 'JONES Dear')).toBe(true);
    expect(quoteAppears(page, 'line of the body. Page 4')).toBe(true);
    expect(quoteAppears(page, 'the body. Page')).toBe(true);
    // Across the whole body, header to footer, and with the lines between its own.
    expect(quoteAppears(page, 'SMITH V. JONES Dear Sir, the contract is void. Second line of the body. Page 4')).toBe(
      true,
    );
  });

  it('are found with a stamp before the body or after it', () => {
    expect(quoteAppears(page, 'EXHIBIT 5 Dear Sir,')).toBe(true);
    expect(quoteAppears(page, 'of the body. EXHIBIT 5')).toBe(true);
    expect(quoteAppears(page, 'SMITH V. JONES EXHIBIT 5 Dear Sir,')).toBe(true);
  });

  it('are refused when the words are on the page but not in the order they are laid down in', () => {
    expect(quoteAppears(page, 'Dear Sir, SMITH V. JONES')).toBe(false);
    expect(quoteAppears(page, 'Page 4 Dear Sir,')).toBe(false);
    expect(quoteAppears(page, 'Page 4 SMITH V. JONES')).toBe(false);
    expect(quoteAppears(page, 'the body. SMITH V. JONES')).toBe(false);
  });

  it('are refused when a part is not where a selection running on from it would be', () => {
    // Not the end of the header, so the selection could not have run on into the body.
    expect(quoteAppears(page, 'SMITH Dear Sir,')).toBe(false);
    // Not the start of the body.
    expect(quoteAppears(page, 'SMITH V. JONES the contract is void.')).toBe(false);
    expect(quoteAppears(page, 'JONES contract')).toBe(false);
    // A line skipped between two parts.
    expect(quoteAppears(page, 'SMITH V. JONES Page 4')).toBe(false);
    // Words that are not on the page at all.
    expect(quoteAppears(page, 'SMITH V. JONES Dear Madam,')).toBe(false);
  });

  it('are not found on a page with nothing tagged', () => {
    expect(quoteAppears('Dear Sir.\nSecond line.', 'Sir. Second')).toBe(true);
    expect(quoteAppears('Dear Sir.\nSecond line.', 'Second Dear')).toBe(false);
  });
});

describe('which pages of a PDF are read by the recognizer', () => {
  const facts = (over: Partial<PageFacts>): PageFacts => ({
    chars: 1200,
    hasPicture: true,
    coverage: 1,
    hiddenText: false,
    score: { suspect: false, reasons: [] },
    ...over,
  });
  it('reads a page with little text of its own that has a picture', () => {
    expect(readingRule(facts({ chars: 40 }))).toEqual({ rule: 'short', reasons: [] });
    expect(readingRule(facts({ chars: 0, coverage: 0.1 }))?.rule).toBe('short');
    expect(readingRule(facts({ chars: 40, hasPicture: false }))).toBeNull();
  });
  it('reads a full-page scan that carries a hidden text layer, and says why', () => {
    expect(readingRule(facts({ hiddenText: true }))).toEqual({
      rule: 'hidden',
      reasons: ['the page is a scan with a hidden text layer'],
    });
    expect(readingRule(facts({ hiddenText: true, coverage: 0.79 }))).toBeNull();
    expect(readingRule(facts({ hiddenText: true, coverage: 0.8 }))?.rule).toBe('hidden');
  });
  it('keeps a digital page with visible text over a picture', () => {
    expect(readingRule(facts({ hiddenText: false }))).toBeNull();
    expect(readingRule(facts({ hiddenText: true, hasPicture: false }))).toBeNull();
  });
  it('reads a page whose own text shows the marks of a poor reading, with the scorer’s reasons', () => {
    const score = { suspect: true, reasons: ['9% of words look like common scanning mistakes'] };
    expect(readingRule(facts({ score, coverage: 0.3 }))).toEqual({ rule: 'suspect', reasons: score.reasons });
    expect(readingRule(facts({ score, hiddenText: true }))).toEqual({
      rule: 'hidden',
      reasons: ['the page is a scan with a hidden text layer', ...score.reasons],
    });
    expect(readingRule(facts({ score: null }))).toBeNull();
  });
});

describe('reading the pages of a PDF made of pictures', () => {
  const scan = fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png'));
  const LONG =
    'This page carries the words of an earlier recognizer, which a reviewer cannot see on the page but a search can. '.repeat(
      3,
    );

  /** One word on a line, 1% of the page wide per character, a space of one character between words, as text is set. */
  const line = (text: string, x: number, y: number): ScanWord[] => {
    let at = x;
    return text.split(' ').map((t) => {
      const word = { text: t, x0: at, y0: y, x1: at + t.length * 0.01, y1: y + 0.02 };
      at += (t.length + 1) * 0.01;
      return word;
    });
  };
  /** Eight body lines and a footer that repeats from page to page, as the recognizer would return them. */
  const pageLines = (n: number, sticker = false): ScanWord[][] => [
    ...Array.from({ length: 8 }, (_, i) => line(`Body ${n} line ${i} runs across`, 0.1, 0.2 + i * 0.04)),
    line(`Page ${n} of 9`, 0.4, 0.95),
    ...(sticker ? [line("STATE'S EXHIBIT 302", 0.7, 0.9)] : []),
  ];

  /** A recognizer that returns the page's lines as the numbered call it is. */
  const recognizer = (sticker = false) => {
    let calls = 0;
    const seen: { size?: { width: number; height: number } }[] = [];
    const ocr = async (_: Buffer, size?: { width: number; height: number }) => {
      const n = ++calls;
      seen.push({ size });
      const lines = pageLines(n, sticker);
      return {
        text: lines.map((l) => l.map((w) => w.text).join(' ')).join('\n'),
        confidence: 90,
        lines,
      };
    };
    return { ocr, seen, calls: () => calls };
  };

  it('sets the footer and a corner sticker after the body, and gives back every word', async () => {
    const pdf = await scanPdf([{}, {}, {}]);
    const r = recognizer(true);
    const t = await extractPages(pdf, 'exhibits.pdf', { ocr: r.ocr, parallel: 1 });
    expect(r.seen[0].size).toEqual({ width: 1100, height: 520 });
    expect(Object.keys(t.ocr!)).toEqual(['1', '2', '3']);
    t.pages.forEach((page, i) => {
      const n = i + 1;
      expect(page.split('\n')).toEqual([
        ...Array.from({ length: 8 }, (_, k) => `Body ${n} line ${k} runs across`),
        '[stamp: "STATE\'S EXHIBIT 302"]',
        `[footer] Page ${n} of 9`,
      ]);
      // All words, tagged ones too, as fractions of the page, for the viewer.
      expect(t.words![n]).toHaveLength(10);
      expect(t.words![n].flat().some((w) => w.text === "STATE'S")).toBe(true);
    });
  });

  it('leaves a page as the recognizer wrote it where nothing is a header, footer or stamp', async () => {
    const r = recognizer();
    const t = await extractPages(await scanPdf([{}]), 'one.pdf', { ocr: r.ocr });
    expect(t.pages[0]).toBe(
      pageLines(1)
        .map((l) => l.map((w) => w.text).join(' '))
        .join('\n'),
    );
  });

  it('writes a short stamp the file carries after the body, and other short text before it', async () => {
    const t = await extractPages(await scanPdf([{ text: 'ABC00123' }, { text: 'Received by hand' }]), 'two.pdf', {
      ocr: recognizer().ocr,
    });
    const body = (n: number) =>
      pageLines(n)
        .map((l) => l.map((w) => w.text).join(' '))
        .join('\n');
    expect(t.pages[0]).toBe(`${body(1)}\n[stamp: "ABC00123"]`);
    expect(t.pages[1]).toBe(`Received by hand\n${body(2)}`);
    expect(t.own).toBeUndefined();
  });

  it('reads a scan under an invisible or covered text layer, and keeps what the file said', async () => {
    const pdf = await scanPdf([
      { text: LONG, how: 'invisible' },
      { text: LONG, how: 'under' },
      { text: LONG, how: 'over' },
    ]);
    const r = recognizer();
    const t = await extractPages(pdf, 'layers.pdf', { ocr: r.ocr });
    // The first two are scans carrying a hidden layer; the third has visible text drawn over the picture.
    expect(r.calls()).toBe(2);
    expect(Object.keys(t.ocr!)).toEqual(['1', '2']);
    expect(t.pages[0]).toContain('Body 1 line 0');
    expect(t.pages[2]).toContain('This page carries the words');
    expect(t.own![1].text.startsWith('This page carries the words')).toBe(true);
    expect(t.own![1].reasons).toEqual(['the page is a scan with a hidden text layer']);
    expect(t.own![3]).toBeUndefined();
  });

  it('keeps the file’s own text where the reading is too unsure to stand in for it', async () => {
    const pdf = await scanPdf([{ text: LONG, how: 'invisible' }, { text: 'Stamp' }]);
    const ocr = async () => ({ text: 'smudge', confidence: 30, lines: [] });
    const t = await extractPages(pdf, 'poor.pdf', { ocr });
    expect(t.pages[0]).toContain('This page carries the words');
    expect(t.ocr).toEqual({ 2: 30 });
    expect(t.own).toBeUndefined();
  });

  it('reads every page of a long scan, past the 300 earlier versions stopped at, and counts them all', async () => {
    const pages = Array.from({ length: 302 }, () => ({ text: 'ABC00123' }));
    const told: [number, number][] = [];
    const r = recognizer();
    const t = await extractPages(await scanPdf(pages), 'long.pdf', {
      ocr: r.ocr,
      parallel: 2,
      onOcr: (done, total) => told.push([done, total]),
    });
    expect(Object.keys(t.ocr!)).toHaveLength(302);
    expect(t.unread).toBeUndefined();
    expect(t.pages[301]).toContain('Body');
    expect(r.calls()).toBe(302);
    expect(told[0]).toEqual([0, 302]);
    expect(told.at(-1)).toEqual([302, 302]);
  }, 60_000);

  it('names the pages an earlier reading left unread in runs, however many there are', () => {
    expect(pageSpans([301, 302, 303, 1116, 4, 9, 10])).toBe('4, 9–10, 301–303, 1116');
    expect(pageSpans(Array.from({ length: 816 }, (_, i) => 301 + i))).toBe('301–1116');
    expect(pageSpans([])).toBe('');
  });

  it('keeps each page as it is read, and goes on from there when a reading stopped part way', async () => {
    const pdf = await scanPdf([{}, {}, {}, {}, {}]);
    const kept = new Map<number, PageRead>();
    const store = { get: (n: number) => kept.get(n) ?? null, put: (n: number, p: PageRead) => void kept.set(n, p) };
    // The recognizer fails on its fourth page: the reading stops, and the three pages read before are kept.
    const failing = recognizer();
    const ocr = async (image: Buffer, size?: { width: number; height: number }) => {
      if (failing.calls() === 3) throw new Error('the recognizer stopped');
      return failing.ocr(image, size);
    };
    await expect(extractPages(pdf, 'five.pdf', { ocr, kept: store })).rejects.toThrow('the recognizer stopped');
    expect([...kept.keys()].sort()).toEqual([1, 2, 3]);

    // Read again: only the two pages not kept are read, and the first count says three are done already.
    const again = recognizer();
    const told: [number, number][] = [];
    const t = await extractPages(pdf, 'five.pdf', {
      ocr: again.ocr,
      kept: store,
      onOcr: (done, total) => told.push([done, total]),
    });
    expect(again.calls()).toBe(2);
    expect(told[0]).toEqual([3, 5]);
    expect(Object.keys(t.ocr!)).toHaveLength(5);
    expect(t.pages[0]).toContain('Body 1 line 0');
    expect(t.pages[3]).toContain('Body 1 line 0');
    expect([...kept.keys()].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('reads a plain picture as one page, with its words and a sticker set apart', async () => {
    const r = recognizer(true);
    const t = await extractPages(scan, 'photo.png', { ocr: r.ocr });
    expect(r.seen[0].size).toEqual({ width: 1100, height: 520 });
    expect(t.pages[0].split('\n').slice(-1)).toEqual(['[stamp: "STATE\'S EXHIBIT 302"]']);
    expect(t.pages[0]).not.toContain('[footer]');
    expect(t.words![1]).toHaveLength(10);
  });
});

describe('tables on a page read by the recognizer', () => {
  /** A line of words one character wide each, a space of one character between them. */
  const text = (t: string, x: number, y: number): ScanWord[] => {
    let at = x;
    return t.split(' ').map((w) => {
      const word = { text: w, x0: at, y0: y, x1: at + w.length * 0.01, y1: y + 0.02 };
      at += (w.length + 1) * 0.01;
      return word;
    });
  };
  /** A row of cells, one word each, in four columns well apart. */
  const row = (cells: string[], y: number): ScanWord[] =>
    cells.flatMap((c, k) => (c === '' ? [] : text(c, [0.1, 0.3, 0.5, 0.7][k], y)));
  const GRID = [
    ['Year', 'Approved', 'Denied', 'Pending'],
    ['2020', '30', '5', ''],
    ['2021', '31', '4', ''],
    ['2022', '36', '8', ''],
    ['2023', '4', '9', '3'],
  ];
  const tableLines = (): ScanWord[][] => [
    text('The decisions by year are below.', 0.1, 0.2),
    text('They cover the last four years.', 0.1, 0.24),
    ...GRID.map((cells, i) => row(cells, 0.32 + i * 0.035)),
    text('Each count is of persons.', 0.1, 0.56),
    text('The total is stated in paragraph five.', 0.1, 0.6),
  ];
  const plain = (lines: ScanWord[][]) => lines.map((l) => l.map((w) => w.text).join(' ')).join('\n');

  /** A recognizer that finds a table on its second page only. */
  const recognizer = (page2: (n: number) => ScanWord[][] = tableLines) => {
    let calls = 0;
    return async () => {
      const n = ++calls;
      const lines =
        n === 2
          ? page2(n)
          : [text(`Plain page ${n} of the filing.`, 0.1, 0.2), text('It has nothing like a table.', 0.1, 0.24)];
      return { text: plain(lines), confidence: 90, lines };
    };
  };

  it('writes the table in place as a Markdown table, in the recognizer’s words, and keeps its grid', async () => {
    const t = await extractPages(await scanPdf([{}, {}, {}]), 'decisions.pdf', { ocr: recognizer() });
    expect(t.pages[1]).toBe(
      [
        'The decisions by year are below.\nThey cover the last four years.',
        '| Year | Approved | Denied | Pending |\n| --- | --- | --- | --- |\n| 2020 | 30 | 5 |  |\n| 2021 | 31 | 4 |  |\n| 2022 | 36 | 8 |  |\n| 2023 | 4 | 9 | 3 |',
        'Each count is of persons.\nThe total is stated in paragraph five.',
      ].join('\n\n'),
    );
    expect(t.tables).toEqual({ 2: 1 });
    expect(t.grids![2]).toHaveLength(1);
    expect(t.grids![2][0].rows).toEqual(GRID);
    expect(t.grids![2][0].y0).toBeCloseTo(0.32, 2);
    // Each of the words is still on the page's kept words.
    expect(t.words![2]).toHaveLength(tableLines().length);
  });

  it('leaves a page with no table exactly as the recognizer wrote it', async () => {
    const t = await extractPages(await scanPdf([{}, {}, {}]), 'decisions.pdf', { ocr: recognizer() });
    expect(t.pages[0]).toBe('Plain page 1 of the filing.\nIt has nothing like a table.');
    expect(t.pages[2]).toBe('Plain page 3 of the filing.\nIt has nothing like a table.');
    expect(t.grids![1]).toBeUndefined();
  });

  it('finds a table in a single picture', async () => {
    const lines = tableLines();
    const t = await extractPages(fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')), 'decisions.png', {
      ocr: async () => ({ text: plain(lines), confidence: 90, lines }),
    });
    expect(t.pages[0]).toContain('| 2022 | 36 | 8 |  |');
    expect(t.tables).toEqual({ 1: 1 });
  });

  it('does not look for tables on a court transcript page', async () => {
    // Numbered lines down the margin, each with an answer and a gap: set that way, they would pass for a table.
    const numbered = Array.from({ length: 12 }, (_, i) => [
      { text: String(i + 1), x0: 0.05, y0: 0.2 + i * 0.035, x1: 0.065, y1: 0.22 + i * 0.035 },
      ...text(i % 2 ? 'A. Yes' : 'Q. Did you', 0.15, 0.2 + i * 0.035),
      ...text(i % 3 ? 'at home' : 'see it', 0.55, 0.2 + i * 0.035),
    ]);
    const t = await extractPages(await scanPdf([{}, {}, {}]), 'transcript.pdf', { ocr: recognizer(() => numbered) });
    expect(t.pages[1]).not.toContain('|');
    expect(t.tables).toBeUndefined();
    expect(t.pages[1]).toBe(plain(numbered));
  });

  it('is quoted across the cells of a row, and the page still shows its pipes', async () => {
    const t = await extractPages(await scanPdf([{}, {}, {}]), 'decisions.pdf', { ocr: recognizer() });
    const page = t.pages[1];
    expect(page).toContain('| 2021 | 31 | 4 |  |');
    expect(quoteAppears(page, '2021 31 4')).toBe(true);
    expect(quoteAppears(page, 'Year Approved Denied Pending')).toBe(true);
    expect(quoteAppears(page, '2021 99')).toBe(false);
    // Pipes in a page that carries no table are not set aside.
    expect(quoteAppears('a | b', 'a b')).toBe(false);
  });
});

describe('the size of a picture', () => {
  it('is read from the header of a PNG', () => {
    expect(imageSize(fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')))).toEqual({
      width: 1100,
      height: 520,
    });
  });
  it('is read from a JPEG, a GIF and a BMP, and is null for anything else', () => {
    const jpeg = fs.readFileSync(path.join(__dirname, 'fixtures', 'photo.jpg'));
    const size = imageSize(jpeg);
    expect(size && size.width > 0 && size.height > 0).toBe(true);
    const gif = Buffer.from('474946383961', 'hex');
    expect(imageSize(Buffer.concat([gif, Buffer.from([3, 0, 2, 0, 0, 0])]))).toEqual({ width: 3, height: 2 });
    const bmp = Buffer.alloc(30);
    bmp.write('BM');
    bmp.writeInt32LE(7, 18);
    bmp.writeInt32LE(-5, 22);
    expect(imageSize(bmp)).toEqual({ width: 7, height: 5 });
    expect(imageSize(Buffer.from('plain text, not a picture at all'))).toBeNull();
  });
});

/** The pixels of a PNG the app wrote (RGBA, no row filters), as RGBA bytes. */
function pngPixels(png: Buffer): { width: number; rgba: Buffer } {
  const width = png.readUInt32BE(16);
  const chunks: Buffer[] = [];
  for (let i = 8; i < png.length;) {
    const n = png.readUInt32BE(i);
    if (png.toString('latin1', i + 4, i + 8) === 'IDAT') chunks.push(png.subarray(i + 8, i + 8 + n));
    i += 12 + n;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * 4 + 1;
  const rows: Buffer[] = [];
  for (let at = 0; at < raw.length; at += stride) rows.push(raw.subarray(at + 1, at + stride));
  return { width, rgba: Buffer.concat(rows) };
}

describe('a scan whose ink is an image mask (as JBIG2 scans often are)', () => {
  const pixel = (p: { width: number; rgba: Buffer }, x: number, y: number) => [
    ...p.rgba.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4),
  ];

  it('is read by the recognizer, from a picture that is white where nothing is painted', async () => {
    const seen: Buffer[] = [];
    const t = await extractPages(await maskScanPdf(), 'interview.pdf', {
      ocr: async (image) => {
        seen.push(image);
        return { text: 'BRENDAN: Yeah.', confidence: 90, lines: [] };
      },
    });
    expect(seen).toHaveLength(1);
    expect(t.pages[0]).toContain('BRENDAN: Yeah.');
    const p = pngPixels(seen[0]);
    expect(pixel(p, 10, 10)).toEqual([255, 255, 255, 255]); // not painted: white, not see-through black
    expect(pixel(p, 200, 200)).toEqual([0, 0, 0, 255]); // the band of ink
  });

  it('is the same white page when a model is shown it', async () => {
    const scan = await pdfPageScan(await maskScanPdf(), 1);
    expect(scan).toMatchObject({ width: 400, height: 400 });
    expect(pixel(pngPixels(scan!.image), 10, 390)).toEqual([255, 255, 255, 255]);
  });

  it('leaves an opaque picture as it is, and paints a half-clear pixel half white', () => {
    const opaque = new Uint8Array([10, 20, 30, 255]);
    expect(onWhite(opaque)).toBe(opaque);
    expect([...onWhite(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 128]))]).toEqual([255, 255, 255, 255, 127, 127, 127, 255]);
  });
});
