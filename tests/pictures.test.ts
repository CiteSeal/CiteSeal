import { describe, expect, it } from 'vitest';
import { contextSize } from '../src/main/agent/compact';
import {
  keepPictures,
  MAX_PICTURES,
  MIN_PICTURES,
  PAGE_PICTURE_TOKENS,
  SMALL_PICTURE_TOKENS,
} from '../src/main/agent/pictures';
import { imageKey } from '../src/main/forensics/images';
import type { ModelTurn } from '../src/main/models/types';
import type { ImageRef } from '../src/shared/types';

const page = (n: number): ImageRef => ({ evidenceId: 'ev_a', page: n });
const small = (n: number): ImageRef => ({ evidenceId: 'ev_a', page: n, size: 'small' });
const pages = (n: number) => Array.from({ length: n }, (_, i) => page(i + 1));

describe('keepPictures', () => {
  it('keeps the latest four in a small or unknown window', () => {
    expect(keepPictures(pages(10), 8_000).map((r) => r.page)).toEqual([7, 8, 9, 10]);
    expect(keepPictures(pages(30), 128_000).length).toBe(12);
    expect(MIN_PICTURES).toBe(4);
  });

  it('keeps many in a large window, up to the ceiling', () => {
    expect(keepPictures(pages(100), 1_000_000)).toHaveLength(MAX_PICTURES);
    expect(keepPictures(pages(20), 1_000_000)).toHaveLength(20);
  });

  it('drops the oldest first and keeps order', () => {
    const kept = keepPictures(pages(30), 128_000);
    expect(kept.map((r) => r.page)).toEqual(Array.from({ length: kept.length }, (_, i) => 30 - kept.length + 1 + i));
  });

  it('fits more small pictures than page pictures in the same window', () => {
    const smalls = keepPictures(
      Array.from({ length: 60 }, (_, i) => small(i + 1)),
      128_000,
    );
    expect(smalls.length).toBe(MAX_PICTURES);
    expect(smalls.length).toBeGreaterThan(keepPictures(pages(60), 128_000).length);
  });

  it('counts a mix of sizes by their own cost, and keeps a picture shown twice once', () => {
    const refs = [page(1), small(2), page(3), small(4), page(3)];
    const kept = keepPictures(refs, 20_000);
    // Budget 5,000 tokens: but the floor of four applies, and the repeat of page 3 takes no slot.
    expect(kept.map(imageKey)).toEqual([page(1), small(2), small(4), page(3)].map(imageKey));
    const tight = keepPictures([page(1), page(2), page(3), page(4), page(5), small(6)], 4 * PAGE_PICTURE_TOKENS * 4);
    expect(tight.at(-1)).toEqual(small(6));
    expect(tight).toHaveLength(MIN_PICTURES);
  });
});

describe('contextSize with pictures', () => {
  const tool = (images: ImageRef[]): ModelTurn => ({
    role: 'tool',
    results: [{ id: 't', name: 'view_image', content: '', isError: false, images }],
  });

  it('adds each picture that will be sent at its cost by size', () => {
    expect(contextSize(0, [tool([page(1), small(2)])], 1_000_000)).toBe(PAGE_PICTURE_TOKENS + SMALL_PICTURE_TOKENS);
  });

  it('does not count a picture that the window no longer carries', () => {
    const turns = [tool(pages(10))];
    expect(contextSize(0, turns, 8_000)).toBe(4 * PAGE_PICTURE_TOKENS);
  });
});
