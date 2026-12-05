import { describe, expect, it } from 'vitest';
import { pictureToShown, wordsAsShown } from '../src/main/forensics/scanplace';
import type { ScanWord } from '../src/shared/types';

const word = (x0: number, y0: number, x1: number, y1: number): ScanWord => ({
  text: 'w',
  x0,
  y0,
  x1,
  y1,
  confidence: 91,
});

describe('where a word read in a page’s picture is on the page as shown', () => {
  it('hands the lines back untouched when the picture fills the page', () => {
    const lines = [[word(0.1, 0.2, 0.3, 0.22)]];
    expect(wordsAsShown(lines, { placement: [612, 0, 0, 792, 0, 0], view: [0, 0, 612, 792], rotate: 0 })).toBe(lines);
  });

  it('carries a word through a picture larger than the page’s crop box', () => {
    // Page 169 of the sample exhibits volume: the picture is the whole sheet, the page shown sits inside it.
    const picture = { placement: [630.36, 0, 0, 806.76, 0, 0] as const, view: [9, 7.56, 621, 799.56], rotate: 0 };
    const [[w]] = wordsAsShown([[word(0.1, 0.2, 0.3, 0.22)]], { ...picture, placement: [...picture.placement] });
    expect(w.x0).toBeCloseTo((63.036 - 9) / 612, 3);
    expect(w.x1).toBeCloseTo((189.108 - 9) / 612, 3);
    // 0.2 down the picture is 0.8 up it: 645.408 points, 7.2 below the top of the box that is shown.
    expect(w.y0).toBeCloseTo((799.56 - 645.408) / 792, 3);
    expect(w.y1).toBeGreaterThan(w.y0);
    // What else the word carries stays with it.
    expect(w).toMatchObject({ text: 'w', confidence: 91 });
  });

  it('follows a picture on part of the page, and a page that is turned', () => {
    const half = pictureToShown({ placement: [300, 0, 0, 400, 150, 200], view: [0, 0, 600, 800], rotate: 0 });
    expect(half(0, 0)).toEqual({ x: 0.25, y: 0.25 });
    expect(half(1, 1)).toEqual({ x: 0.75, y: 0.75 });
    // A page shown a quarter turn clockwise: the picture's top left is at the top right of what is shown.
    const turned = pictureToShown({ placement: [600, 0, 0, 800, 0, 0], view: [0, 0, 600, 800], rotate: 90 });
    expect(turned(0, 0)).toEqual({ x: 1, y: 0 });
    expect(turned(1, 1)).toEqual({ x: 0, y: 1 });
    const [[w]] = wordsAsShown([[word(0.1, 0.2, 0.3, 0.22)]], {
      placement: [600, 0, 0, 800, 0, 0],
      view: [0, 0, 600, 800],
      rotate: 90,
    });
    expect([w.x0, w.y0, w.x1, w.y1]).toEqual([0.78, 0.1, 0.8, 0.3]);
  });
});
