import { describe, expect, it } from 'vitest';
import { quoteAppears } from '../src/main/extract';
import { layoutNumberedLines, type PlacedLine, withoutLineNumbers } from '../src/main/forensics/transcript';

const word = (text: string, x: number, y: number) => ({ text, x0: x, y0: y, x1: x + text.length * 10, y1: y + 20 });
const line = (x: number, y: number, text: string): PlacedLine => {
  let at = x;
  return {
    words: text.split(' ').map((t) => {
      const w = word(t, at, y);
      at = w.x1 + 8;
      return w;
    }),
  };
};

describe('court transcript line numbers', () => {
  // How the recognizer hands back a transcript page: the margin numbers as one block, the testimony as another.
  const testimony = Array.from({ length: 12 }, (_, i) => `testimony line ${i + 1}`);
  const page: PlacedLine[] = [
    line(300, 10, 'Page 14'),
    ...testimony.map((_, i) => line(40, 100 + i * 50, String(i + 1))),
    ...testimony.map((t, i) => line(120, 102 + i * 50, t)),
  ];

  it('puts each number back beside its line', () => {
    const text = layoutNumberedLines(page)!;
    expect(text.split('\n')).toEqual(['Page 14', ...testimony.map((t, i) => `${String(i + 1).padStart(2)}  ${t}`)]);
  });

  it('keeps a line with no text beside its number', () => {
    const gap = page.filter((l) => l.words.map((w) => w.text).join(' ') !== 'testimony line 3');
    expect(layoutNumberedLines(gap)!.split('\n')[3]).toBe(' 3');
  });

  it('leaves a page without a numbered margin alone', () => {
    expect(layoutNumberedLines(testimony.map((t, i) => line(40, 100 + i * 50, t)))).toBeNull();
    // Figures down the left that do not count up the page are not line numbers.
    expect(layoutNumberedLines(testimony.map((t, i) => line(40, 100 + i * 50, `${(i * 7) % 30} ${t}`)))).toBeNull();
  });

  it('finds a quote that runs across numbered lines', () => {
    const text = layoutNumberedLines(page)!;
    expect(withoutLineNumbers(text)).not.toBeNull();
    expect(quoteAppears(text, 'testimony line 4 testimony line 5')).toBe(true);
    expect(quoteAppears('1 item\n2 more', 'item more')).toBe(false);
  });
});
