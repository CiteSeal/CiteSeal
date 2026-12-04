import { describe, expect, it } from 'vitest';
import {
  anchorAt,
  clampSplit,
  DIVIDER,
  linkedScroll,
  MIN_PANE,
  nudgeSplit,
  originalPageMark,
  type PaneLayout,
  pageInView,
  pagesAgree,
  pagesByMarks,
  pagesByNumber,
  ABOUT_PAGE,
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

describe('a transcript that says which page of the original each of its pages is', () => {
  it('reads the mark a page carries, in any case', () => {
    expect(originalPageMark('PAGE 4 OF THE ORIGINAL [header] CONFIDENTIAL REPORT')).toBe(4);
    expect(originalPageMark('Transcript of a.pdf. A model wrote this.  page 12 of the original  Text')).toBe(12);
  });

  it('reads no mark from a page without one, or with several', () => {
    expect(originalPageMark('Genetic marker Item BU')).toBeNull();
    expect(originalPageMark('page 3 of the original, then page 4 of the original')).toBeNull();
    expect(originalPageMark('see the original, page 3')).toBeNull();
  });

  // A cover and the first page share the first transcript page; page 4 of the original ran over onto a fifth page.
  const boxes = pane([800, 800, 800, 800, 800, 800, 800, 800, 800]).boxes;
  const marks = [1, 2, 3, 4, null, 5, 6, 7, 8];

  it('regroups the transcript to one box a page of the original, a page that ran over taking both', () => {
    const grouped = pagesByMarks(boxes, marks, 8)!;
    expect(grouped).toHaveLength(8);
    expect(grouped[0].top).toBe(boxes[0].top);
    expect(grouped[3].top).toBe(boxes[3].top);
    expect(grouped[3].height).toBe(boxes[4].top + boxes[4].height - boxes[3].top);
    expect(grouped[4].top).toBe(boxes[5].top);
    expect(grouped[7].top + grouped[7].height).toBe(boxes[8].top + boxes[8].height);
  });

  it('keeps the two panes on the same page of the original, where counting pages would drift', () => {
    const original = pane(Array(8).fill(700));
    const transcript = pane(Array(9).fill(800));
    const grouped = { ...transcript, boxes: pagesByMarks(transcript.boxes, marks, 8)! };
    // The top of the original's page 4 is level with the top of transcript page 4, and page 5 with transcript page 6.
    expect(linkedScroll(original, grouped, original.boxes[3].top)).toBeCloseTo(transcript.boxes[3].top);
    expect(linkedScroll(original, grouped, original.boxes[4].top)).toBeCloseTo(transcript.boxes[5].top);
    // The same share of the way down page 4 is the same share of the way down both transcript pages that carry it.
    const share = 350 / (original.boxes[4].top - original.boxes[3].top);
    const half = linkedScroll(original, grouped, original.boxes[3].top + 350);
    expect(half).toBeCloseTo(transcript.boxes[3].top + share * (transcript.boxes[5].top - transcript.boxes[3].top));
    expect(linkedScroll(grouped, original, half)).toBeCloseTo(original.boxes[3].top + 350);
  });

  it('puts a cover before the first mark above the first page of the original', () => {
    const b = pane([800, 800, 800]).boxes;
    const grouped = pagesByMarks(b, [null, 1, 2], 2)!;
    expect(grouped[0].top).toBe(b[1].top);
  });

  it("is not used when the marks skip, repeat, run out of order or do not reach the original's last page", () => {
    expect(pagesByMarks(boxes, [1, 2, 4, 5, null, 6, 7, 8, 9], 8)).toBeNull();
    expect(pagesByMarks(boxes, [1, 2, 2, 3, null, 4, 5, 6, 7], 8)).toBeNull();
    expect(pagesByMarks(boxes, [2, 1, 3, 4, null, 5, 6, 7, 8], 8)).toBeNull();
    expect(pagesByMarks(boxes, [1, 2, 3, 4, null, 5, 6, 7, 8], 9)).toBeNull();
    expect(pagesByMarks(boxes, [null, null, null, null, null, null, null, null, null], 8)).toBeNull();
  });

  it('is not used with no pages, or marks that are not one to a page', () => {
    expect(pagesByMarks([], [], 8)).toBeNull();
    expect(pagesByMarks(boxes, [1, 2], 8)).toBeNull();
    expect(pagesByMarks(boxes, marks, 0)).toBeNull();
  });
});

describe('a transcript made now: one page for each page of the original, then a last page about the transcript', () => {
  const eight = Array.from({ length: 8 }, (_, i) => i + 1);

  it('reads the last page by what it begins with, and no page of the original by it', () => {
    expect(originalPageMark('About this transcript Transcript of a.pdf Made from the file')).toBe(ABOUT_PAGE);
    expect(originalPageMark('PAGE 8 OF THE ORIGINAL Totals')).toBe(8);
    expect(originalPageMark('Totals, then About this transcript')).toBeNull();
  });

  it('lays the transcript out page for page, the last page having no page of the original to match', () => {
    const boxes = pane(Array(9).fill(800)).boxes;
    const matched = pagesByNumber(boxes, [...eight, ABOUT_PAGE], 8)!;
    expect(matched).toHaveLength(8);
    expect(matched[7]).toEqual(boxes[7]);
    // Scrolling into the last page leaves the original at its end.
    const original = pane(Array(8).fill(700));
    const transcript = { ...pane(Array(9).fill(800)), boxes: matched };
    const into = boxes[8].top + 300;
    expect(linkedScroll(transcript, original, into)).toBe(original.scrollHeight - original.clientHeight);
  });

  it('is not used for an older transcript, or one that does not say its pages', () => {
    const boxes = pane(Array(9).fill(800)).boxes;
    expect(pagesByNumber(boxes, [1, 2, 3, 4, null, 5, 6, 7, 8], 8)).toBeNull();
    expect(pagesByNumber(boxes, [...eight, null], 8)).toBeNull();
    expect(pagesByNumber(boxes, [...eight, 9], 8)).toBeNull();
    expect(pagesByNumber(boxes.slice(0, 8), eight, 8)).toBeNull();
    expect(pagesByNumber(boxes, [...eight, ABOUT_PAGE], 7)).toBeNull();
  });
});
