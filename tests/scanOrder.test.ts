import { describe, expect, it } from 'vitest';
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
