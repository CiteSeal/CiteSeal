import { describe, expect, it } from 'vitest';
import { quoteAppears } from '../src/main/extract';
import { readPageText } from '../src/main/forensics/readpage';
import { readingOrder } from '../src/shared/scanOrder';
import type { ScanWord } from '../src/shared/types';

// A word 0.1 wide and 0.02 tall at (x, y), in fractions of the page.
const word = (text: string, x: number, y: number, w = 0.1): ScanWord => ({
  text,
  x0: x,
  y0: y,
  x1: x + w,
  y1: y + 0.02,
});
const read = (lines: ScanWord[][]) => readingOrder(lines).map((l) => l.map((w) => w.text).join(' '));

describe('the order words are laid over a scan', () => {
  it('goes top to bottom whatever order the recognizer gave the blocks in', () => {
    // The paragraph came before the list's numbers, and the header after the body.
    const lines = [
      [word('That', 0.2, 0.3), word('pursuant', 0.3, 0.3)],
      [word('1.', 0.1, 0.3, 0.05)],
      [word('Second', 0.2, 0.4)],
      [word('Excluded', 0.1, 0.05), word('from', 0.2, 0.05)],
    ];
    expect(read(lines)).toEqual(['Excluded from', '1. That pursuant', 'Second']);
  });

  it('joins pieces of a row that sit close together, and keeps columns apart, left to right', () => {
    const lines = [
      [word('IN', 0.6, 0.2), word('COURT', 0.7, 0.2)],
      [word('STATE', 0.1, 0.2), word('OF', 0.2, 0.2)],
      [word('COUNTY', 0.1, 0.25)],
      [word('CAUSE', 0.6, 0.25)],
    ];
    expect(read(lines)).toEqual(['STATE OF', 'IN COURT', 'COUNTY', 'CAUSE']);
  });

  it('puts the words of a row left to right and does not change what it is given', () => {
    const row = [word('b', 0.3, 0.2), word('a', 0.2, 0.2)];
    const given = [row];
    expect(read(given)).toEqual(['a b']);
    expect(row.map((w) => w.text)).toEqual(['b', 'a']);
    expect(readingOrder([[], []])).toEqual([]);
  });

  it('keeps a slightly skewed line whole', () => {
    const lines = [[word('left', 0.1, 0.2), word('side', 0.2, 0.2)], [word('tilted', 0.3, 0.205)]];
    expect(read(lines)).toEqual(['left side tilted']);
  });
});

describe('a selection that runs from a header into the body', () => {
  it('is a quote the page text accepts, though the text writes the header after the body', () => {
    const header = [word('SMITH', 0.1, 0.03), word('V.', 0.2, 0.03), word('JONES', 0.3, 0.03)];
    const body = [
      [word('Dear', 0.1, 0.2), word('Sir', 0.2, 0.2), word('the', 0.3, 0.2)],
      [word('contract', 0.1, 0.25), word('is', 0.2, 0.25), word('void', 0.3, 0.25)],
    ];
    // The recognizer returned the body first; the header is tagged, so the text puts it last.
    const text = readPageText({
      reading: '',
      layout: { body, tagged: [{ kind: 'header', text: 'SMITH V. JONES', words: header }] },
      size: { width: 1000, height: 1300 },
      keptOwn: '',
    });
    expect(text).toBe('Dear Sir the\ncontract is void\n[header] SMITH V. JONES');
    // Laid over the page, the header comes first: a drag from "JONES" down to "Sir" selects this.
    const words = readingOrder([...body, header]).flat();
    const from = words.findIndex((w) => w.text === 'JONES');
    const quote = words
      .slice(from, words.findIndex((w) => w.text === 'Sir') + 1)
      .map((w) => w.text)
      .join(' ');
    expect(quote).toBe('JONES Dear Sir');
    expect(text.includes(quote)).toBe(false);
    expect(quoteAppears(text, quote)).toBe(true);
    // The same words the other way round are not on the page in that order.
    expect(quoteAppears(text, 'Sir Dear JONES')).toBe(false);
    expect(quoteAppears(text, 'Sir JONES')).toBe(false);
  });
});
