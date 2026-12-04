import type { ImageRef } from '../../shared/types';
import type { ModelTurn } from '../models/types';
import { imageKey } from '../forensics/images';

/**
 * Pictures are the largest thing a conversation carries, so only the latest ones travel with each model call: as
 * many as fit in a share of the model's window, however large the window is.
 *
 * Costs are counted the way the major providers count a picture, about width x height / 750 tokens. A page at the
 * full size (1568 px on the long side, about 1568 x 1212) is about 2,500; a small one (768 px, about 768 x 594) is
 * about 600, a quarter of that. A provider that resizes a large picture down charges less, so these err high.
 */
export const PAGE_PICTURE_TOKENS = 2_500;
export const SMALL_PICTURE_TOKENS = 600;
/**
 * The share of the window the attached pictures may take. A quarter leaves room for the text of the session, which
 * is summarized at 70%, and for the summary request itself, which carries the whole conversation again.
 */
export const PICTURE_SHARE = 0.25;
/** Never fewer than this many, whatever the window: a model has to be able to compare a few pages. */
export const MIN_PICTURES = 4;
/** Never more than this many: providers cap the pictures in one request, and a hundred pages is a skim, not a look. */
export const MAX_PICTURES = 40;

export const pictureTokens = (ref: ImageRef): number =>
  ref.size === 'small' ? SMALL_PICTURE_TOKENS : PAGE_PICTURE_TOKENS;

/**
 * Which of the pictures shown so far stay attached, oldest first in the answer. The newest are kept while their
 * tokens fit in the share of the window, and the oldest go first. A picture shown twice is kept once.
 */
export function keepPictures(refs: ImageRef[], window: number): ImageRef[] {
  const budget = Math.floor(window * PICTURE_SHARE);
  const kept: ImageRef[] = [];
  const seen = new Set<string>();
  let used = 0;
  for (let i = refs.length - 1; i >= 0 && kept.length < MAX_PICTURES; i--) {
    const key = imageKey(refs[i]);
    if (seen.has(key)) continue;
    const cost = pictureTokens(refs[i]);
    if (kept.length >= MIN_PICTURES && used + cost > budget) break;
    seen.add(key);
    kept.push(refs[i]);
    used += cost;
  }
  return kept.reverse();
}

/** Every picture the tool results in a conversation refer to, in the order they were shown. */
export const shownPictures = (turns: ModelTurn[]): ImageRef[] =>
  turns.flatMap((t) => (t.role === 'tool' ? t.results.flatMap((r) => r.images ?? []) : []));
