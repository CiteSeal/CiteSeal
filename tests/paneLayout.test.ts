import { describe, expect, it } from 'vitest';
import {
  anchorAt,
  clampSplit,
  DIVIDER,
  linkedScroll,
  MIN_PANE,
  nudgeSplit,
  type PaneLayout,
  pageInView,
  pagesAgree,
  scrollAtAnchor,
  splitAtPointer,
  storedSplit,
} from '../src/renderer/src/paneLayout';

/** A pane of pages of the given heights, the first at `start` and each `gap` below the last. */
const pane = (heights: number[], clientHeight = 400, start = 22, gap = 18): PaneLayout => {
  let top = start;
  const boxes = heights.map((height) => {
    const box = { top, height };
    top += height + gap;
    return box;
  });
  return { boxes, scrollHeight: top - gap + 60, clientHeight };
};

describe('the divider', () => {
  it('keeps both panes at least as wide as the minimum', () => {
    const area = 1000;
    const room = area - DIVIDER;
    expect(clampSplit(0, area) * room).toBeCloseTo(MIN_PANE);
    expect(clampSplit(1, area) * room).toBeCloseTo(room - MIN_PANE);
    expect(clampSplit(0.4, area)).toBe(0.4);
  });

  it('is half and half where there is no room for two panes, and for anything that is not a share', () => {
    expect(clampSplit(0.2, 500)).toBe(0.5);
    expect(clampSplit(0.2, 0)).toBe(0.5);
    expect(clampSplit(Number.NaN, 1000)).toBe(0.5);
  });

  it('follows the pointer, from the middle of the divider', () => {
    // A row that starts at 100 and is 1008 wide: 1000 of room, the divider in the middle of the pointer at x = 604.
    expect(splitAtPointer(604, 100, 1008)).toBeCloseTo(0.5);
    expect(splitAtPointer(100, 100, 1008) * 1000).toBeCloseTo(MIN_PANE);
    expect(splitAtPointer(5000, 100, 1008) * 1000).toBeCloseTo(1000 - MIN_PANE);
  });

  it('moves a step at a time by the arrow keys, a larger one with shift, and stops at the minimum', () => {
    expect(nudgeSplit(0.5, 1, 1008)).toBeCloseTo(0.52);
    expect(nudgeSplit(0.5, -1, 1008)).toBeCloseTo(0.48);
    expect(nudgeSplit(0.5, 1, 1008, true)).toBeCloseTo(0.6);
    expect(nudgeSplit(0.31, -1, 1008, true) * 1000).toBeCloseTo(MIN_PANE);
  });

  it('reads back what was remembered, and is half and half for anything else', () => {
    expect(storedSplit('0.35')).toBe(0.35);
    expect(storedSplit(null)).toBe(0.5);
    expect(storedSplit('wide')).toBe(0.5);
    expect(storedSplit('0.99')).toBe(0.5);
    expect(storedSplit('0')).toBe(0.5);
  });
});

describe('scrolling one pane with the other', () => {
  // Three pages of a picture, each 800 tall, against the same three pages as text, each 400 tall.
  const picture = pane([800, 800, 800]);
  const text = pane([400, 400, 400]);

  it('puts the other pane at the same page and the same fraction of the way through it', () => {
    // A quarter of the way down page 2 of the picture: its top is at 840, its stretch 818.
    const y = 840 + 0.25 * 818;
    // Page 2 of the text begins at 440 and stretches 418.
    expect(linkedScroll(picture, text, y)).toBeCloseTo(440 + 0.25 * 418);
    // And back again.
    expect(linkedScroll(text, picture, 440 + 0.25 * 418)).toBeCloseTo(y);
  });

  it('puts the tops of the pages level', () => {
    expect(linkedScroll(picture, text, 22)).toBeCloseTo(22);
    expect(linkedScroll(picture, text, 840)).toBeCloseTo(440);
    expect(linkedScroll(picture, text, 1658)).toBeCloseTo(858);
  });

  it('keeps the room above the first page as it is', () => {
    expect(linkedScroll(picture, text, 0)).toBe(0);
    expect(linkedScroll(picture, text, 10)).toBe(10);
  });

  it('does not go past where the other pane can scroll', () => {
    const far = linkedScroll(picture, text, 99999);
    expect(far).toBeLessThanOrEqual(text.scrollHeight - text.clientHeight);
    expect(far).toBeGreaterThan(0);
  });

  it('uses the pages as they are laid out, so a page not yet drawn counts by the room it holds', () => {
    // Page 1 of the picture is held open at 300 tall until it is drawn; page 2 begins at 340.
    const held = pane([300, 800, 800]);
    expect(linkedScroll(held, text, 340 + 0.5 * 818)).toBeCloseTo(440 + 0.5 * 418);
  });

  it('matches the share of the whole when the panes are not divided the same way', () => {
    const four = pane([300, 300, 300, 300]);
    expect(pagesAgree(picture, four)).toBe(false);
    expect(pagesAgree(picture, text)).toBe(true);
    const half = (picture.scrollHeight - picture.clientHeight) / 2;
    expect(linkedScroll(picture, four, half)).toBeCloseTo((four.scrollHeight - four.clientHeight) / 2);
    expect(linkedScroll(picture, four, 0)).toBe(0);
  });

  it('matches the share of the whole while a pane has no pages yet', () => {
    const empty: PaneLayout = { boxes: [], scrollHeight: 400, clientHeight: 400 };
    expect(pagesAgree(empty, empty)).toBe(false);
    expect(linkedScroll(empty, text, 0)).toBe(0);
    expect(linkedScroll(picture, empty, 500)).toBe(0);
  });

  it('is steady: one pane taken to where the other puts it is not moved by it again', () => {
    for (const y of [0, 22, 300, 840, 1000, 1700, 2400]) {
      const there = linkedScroll(picture, text, y);
      const back = linkedScroll(text, picture, there);
      expect(linkedScroll(picture, text, back)).toBeCloseTo(there, 5);
    }
  });
});

describe('where the reader is', () => {
  const l = pane([800, 800, 800]);
  it('counts the page a third of the way down the pane, as the page navigator does', () => {
    expect(pageInView(l, 0)).toBe(1);
    expect(pageInView(l, 840 - 400 / 3)).toBe(2);
    expect(pageInView(l, 840 - 400 / 3 - 1)).toBe(1);
  });

  it('is kept through the pages changing size', () => {
    const at = anchorAt(l, 840 + 409)!;
    expect(at.page).toBe(1);
    expect(at.fraction).toBeCloseTo(0.5, 1);
    const smaller = pane([400, 400, 400]);
    expect(scrollAtAnchor(smaller, at)).toBeCloseTo(440 + 0.5 * 418, 0);
    expect(anchorAt({ boxes: [], scrollHeight: 0, clientHeight: 0 }, 5)).toBeNull();
  });
});
