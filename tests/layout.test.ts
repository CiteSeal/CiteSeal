import { describe, expect, it } from 'vitest';
import { layoutText } from '../src/main/forensics/format';
import {
  bodyHeight,
  charWidth,
  median,
  STAMP_PATTERNS,
  stampOf,
  tagPages,
  tagText,
  usualLineGap,
} from '../src/main/forensics/layout';
import type { ScanWord } from '../src/shared/types';

/** A string laid out as words of equal height, each character one unit wide, starting at x and y. */
function line(text: string, x: number, y: number, height = 0.02): ScanWord[] {
  const out: ScanWord[] = [];
  let at = x;
  for (const t of text.split(' ')) {
    const w = t.length * 0.01;
    out.push({ text: t, x0: at, y0: y, x1: at + w, y1: y + height });
    at += w + 0.01;
  }
  return out;
}

/** A page of body paragraphs, ten lines down from 0.2 in steps of 0.03. */
function bodyPage(n: number, first = 0.2): ScanWord[][] {
  return Array.from({ length: n }, (_, i) =>
    line(`Body text of line ${i} runs across the page`, 0.1, first + i * 0.03),
  );
}

const texts = (lines: ScanWord[][]) => lines.map((l) => l.map((w) => w.text).join(' '));

describe('tagPages', () => {
  it('tags a footer whose page number changes, on every page', () => {
    const pages = [1, 2, 3, 4].map((n) => [...bodyPage(8), line(`Page ${n} of 12`, 0.4, 0.95)]);
    const out = tagPages(pages);
    expect(out).toHaveLength(4);
    out.forEach((p, i) => {
      expect(p.tagged.map((t) => [t.kind, t.text])).toEqual([['footer', `Page ${i + 1} of 12`]]);
      expect(p.body).toHaveLength(8);
    });
  });

  it('tags a lone page number in the bottom band as a footer, and a repeated header', () => {
    const pages = [1, 2, 3].map((n) => [line('SMITH V. JONES', 0.1, 0.03), ...bodyPage(6), line(String(n), 0.5, 0.95)]);
    for (const p of tagPages(pages)) expect(p.tagged.map((t) => t.kind)).toEqual(['header', 'footer']);
  });

  it('does not tag the same words appearing once in the middle of a page', () => {
    const pages = [
      [...bodyPage(4), line('Page 1 of 12', 0.4, 0.5), ...bodyPage(3, 0.6)],
      bodyPage(8),
      [...bodyPage(8), line('Page 3 of 12', 0.4, 0.95)],
    ];
    const out = tagPages(pages);
    expect(out[0].tagged).toEqual([]);
    expect(out[0].body).toHaveLength(8);
    expect(out[2].tagged).toEqual([]);
  });

  it('never tags the margin line numbers of a court transcript, and still tags its page number', () => {
    // Numbers 1 to 25 down the left margin, from the very top of the page to the bottom band, testimony beside them.
    const transcriptPage = (n: number): ScanWord[][] => [
      ...Array.from({ length: 25 }, (_, i) => [
        ...line(String(i + 1), 0.06, 0.04 + i * 0.0375),
        ...line(`Answer ${'abcdefghij'[(n + i) % 10]}${'klmnopqrst'[i % 10]} ${i + 1}`, 0.12, 0.04 + i * 0.0375),
      ]),
      line(String(n + 100), 0.5, 0.975),
    ];
    const out = tagPages([1, 2, 3, 4].map(transcriptPage));
    out.forEach((p, i) => {
      expect(p.tagged.map((t) => [t.kind, t.text])).toEqual([['footer', String(i + 101)]]);
      expect(p.body).toHaveLength(25);
      expect(p.body[0][0].text).toBe('1');
      expect(p.body[24][0].text).toBe('25');
    });
    // The numbers alone in their own lines, as the recognizer sometimes reads a margin column.
    const alone = (n: number): ScanWord[][] => [
      ...Array.from({ length: 25 }, (_, i) => line(String(i + 1), 0.06, 0.04 + i * 0.0375)),
      ...Array.from({ length: 25 }, (_, i) =>
        line(`Answer ${'abcdefghij'[(n + i) % 10]}${'klmnopqrst'[i % 10]} ${i + 1}`, 0.12, 0.04 + i * 0.0375),
      ),
      line(String(n), 0.5, 0.975),
    ];
    for (const p of tagPages([1, 2, 3, 4].map(alone))) {
      expect(p.tagged.map((t) => t.kind)).toEqual(['footer']);
      expect(p.body).toHaveLength(50);
    }
  });

  it('tags no header or footer in a document of two pages', () => {
    const pages = [1, 2].map((n) => [...bodyPage(8), line(`Page ${n} of 2`, 0.4, 0.95)]);
    for (const p of tagPages(pages)) {
      expect(p.tagged).toEqual([]);
      expect(p.body).toHaveLength(9);
    }
  });

  it('gives an empty page nothing', () => {
    expect(tagPages([[], bodyPage(2)])[0]).toEqual({ body: [], tagged: [] });
  });

  it('makes one stamp of a corner sticker read as three lines', () => {
    const sticker = [line("STATE'S", 0.78, 0.9), line('EXHIBIT', 0.78, 0.925), line('302', 0.8, 0.95)];
    const [page] = tagPages([[...bodyPage(10), ...sticker]]);
    expect(page.tagged).toHaveLength(1);
    expect(page.tagged[0]).toMatchObject({ kind: 'stamp', text: "STATE'S EXHIBIT 302" });
    expect(page.tagged[0].words).toHaveLength(3);
    expect(page.body).toHaveLength(10);
  });

  it('tags a corner sticker whose handwritten number was not read, and not a bare heading', () => {
    for (const text of ["STATE'S EXHIBIT", 'STATES EXHIBIT']) {
      const [page] = tagPages([[...bodyPage(10), line(text, 0.7, 0.93)]]);
      expect(page.tagged.map((t) => [t.kind, t.text])).toEqual([['stamp', text]]);
      expect(page.body).toHaveLength(10);
    }
    const [heading] = tagPages([[...bodyPage(4), line('EXHIBIT', 0.1, 0.32), ...bodyPage(4, 0.35)]]);
    expect(heading.tagged).toEqual([]);
  });

  it('knows a sticker through the stray marks read before it, and in a corner without room around it', () => {
    // Read as it was on a real exhibit: a quote before the first piece, a smudge and a letter before the others.
    const sticker = [line('"STATE\'S', 0.815, 0.036), line('EXHIBIT', 0.818, 0.047), line('202', 0.837, 0.065)];
    const [top] = tagPages([[...sticker, ...bodyPage(10, 0.1)]]);
    expect(top.tagged.map((t) => t.text)).toEqual(["STATE'S EXHIBIT 202"]);
    const smudged = [
      line("\u00a9\u00bb STATE'S", 0.86, 0.83),
      line('y EXHIBIT', 0.862, 0.845),
      line('207', 0.86, 0.86),
    ];
    const [corner] = tagPages([[...bodyPage(10, 0.2), ...smudged]]);
    expect(corner.tagged.map((t) => t.text)).toEqual(["STATE'S EXHIBIT 207"]);
    // The same words low on the left of a page with text beside them are text.
    const [text] = tagPages([[...bodyPage(8, 0.5), line("STATE'S EXHIBIT", 0.3, 0.74), ...bodyPage(2, 0.78)]]);
    expect(text.tagged).toEqual([]);
  });

  it('finds a sticker even when the recognizer read it between body lines', () => {
    const body = bodyPage(10);
    const sticker = [line("DEFENDANT'S EXHIBIT A", 0.6, 0.9)];
    const [page] = tagPages([[...body.slice(0, 5), ...sticker, ...body.slice(5)]]);
    expect(page.tagged.map((t) => t.text)).toEqual(["DEFENDANT'S EXHIBIT A"]);
    expect(texts(page.body)).toEqual(texts(body));
  });

  it('keeps a body sentence that mentions an exhibit', () => {
    const mention = line('See Exhibit 302 for the lease', 0.1, 0.35);
    const short = line('Exhibit 302', 0.1, 0.5);
    const lines = [...bodyPage(4), mention, ...bodyPage(3, 0.38), short, ...bodyPage(3, 0.53)];
    // The short line sits among body lines at their usual spacing, so it is not set apart.
    const [page] = tagPages([lines]);
    expect(page.tagged).toEqual([]);
    expect(page.body).toHaveLength(lines.length);
  });

  it('keeps body lines in their original order', () => {
    const lines = [...bodyPage(5), line('CONFIDENTIAL', 0.7, 0.02, 0.03), ...bodyPage(5, 0.4)];
    const [page] = tagPages([lines]);
    expect(page.tagged.map((t) => t.text)).toEqual(['CONFIDENTIAL']);
    expect(texts(page.body)).toEqual(texts([...bodyPage(5), ...bodyPage(5, 0.4)]));
  });

  it('tags a Bates number in a corner but not in the middle of the text', () => {
    const corner = tagPages([[...bodyPage(8), line('ABC00123', 0.8, 0.95)]])[0];
    expect(corner.tagged.map((t) => t.text)).toEqual(['ABC00123']);
    const middle = tagPages([[...bodyPage(4), line('ABC00123', 0.1, 0.32), ...bodyPage(4, 0.35)]])[0];
    expect(middle.tagged).toEqual([]);
  });

  it('tags a larger stamp and a filed stamp with a date', () => {
    const [page] = tagPages([[line('FILED 03/04/2021', 0.1, 0.12, 0.04), ...bodyPage(8, 0.2)]]);
    expect(page.tagged.map((t) => [t.kind, t.text])).toEqual([['stamp', 'FILED 03/04/2021']]);
  });
});

describe('STAMP_PATTERNS', () => {
  const stamps = [
    "STATE'S EXHIBIT 302",
    "DEFENDANT'S EXHIBIT A",
    "PEOPLE'S EX. 12",
    "PLAINTIFF'S EXHIBIT 4",
    'EXHIBIT 7',
    'Ex. 12',
    'GOVERNMENT EXHIBIT 3',
    "STATE'S EXHIBIT",
    'STATES EXHIBIT',
    'FILED',
    'Received Mar 4, 2021',
    'ENTERED 03/04/2021 10:15 AM',
    'CONFIDENTIAL',
    'COPY',
    'SEALED',
    'Excluded from Public Access',
    'ABC0001234',
  ];
  it.each(stamps)('matches %s', (s) => {
    expect(STAMP_PATTERNS.some((p) => p.test(s))).toBe(true);
  });
  it.each(['See Exhibit 302', 'the exhibit a', 'Filed a motion to dismiss', 'Exhibit'])('does not match %s', (s) => {
    expect(STAMP_PATTERNS.some((p) => p.test(s))).toBe(false);
  });
});

describe('tagText', () => {
  it('writes one marked line each, with double quotes in a stamp made single', () => {
    const w: ScanWord[] = [];
    expect(
      tagText([
        { kind: 'header', text: 'SMITH V. JONES', words: w },
        { kind: 'footer', text: 'Page 3 of 12', words: w },
        { kind: 'stamp', text: `STATE'S EXHIBIT 302`, words: w },
        { kind: 'stamp', text: 'SAID "COPY"', words: w },
      ]),
    ).toBe(`[header] SMITH V. JONES\n[footer] Page 3 of 12\n[stamp: "STATE'S EXHIBIT 302"]\n[stamp: "SAID 'COPY'"]`);
  });
  it('is empty when nothing is tagged', () => {
    expect(tagText([])).toBe('');
  });
});

describe('stampOf', () => {
  it('returns the stamp line for short digital text that is a stamp', () => {
    expect(stampOf('  ABC0001234 ')).toBe('[stamp: "ABC0001234"]');
    expect(stampOf("STATE'S\nEXHIBIT\n302")).toBe(`[stamp: "STATE'S EXHIBIT 302"]`);
  });
  it('returns null for long text, many lines, or text that is no stamp', () => {
    expect(stampOf('The witness said that Exhibit 302 was the lease.')).toBeNull();
    expect(stampOf('EXHIBIT 7\n\n\n\nmore')).toBeNull();
    expect(stampOf('')).toBeNull();
    expect(stampOf(`FILED ${'x'.repeat(130)}`)).toBeNull();
  });
});

describe('the estimates moved out of layoutText', () => {
  it('gives the page numbers layoutText used to work out', () => {
    const lines = [
      line('MEMORANDUM', 0.1, 0.05, 0.04),
      line('To: Committee', 0.1, 0.15),
      line('indented line', 0.2, 0.18),
    ];
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBe(0);
    expect(bodyHeight(lines)).toBeCloseTo(0.02);
    expect(charWidth(lines)).toBeCloseTo(0.01);
    expect(charWidth([])).toBe(0.01);
    expect(usualLineGap(lines)).toBeGreaterThan(0);
    expect(layoutText(lines).split('\n')[0]).toBe('[large] MEMORANDUM');
  });
});
