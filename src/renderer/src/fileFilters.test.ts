import { describe, expect, it } from 'vitest';
import type { FileNote } from '../../shared/types';
import { activeAdvanced, type Filters, NO_FILTERS, passes, tally, toggle } from './fileFilters';

const file = (over: Partial<FileNote> = {}): FileNote =>
  ({ projectId: 'proj_1', key: 'k', tags: [], ...over }) as FileNote;
const only = (over: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...over });

describe('which files the list shows', () => {
  it('shows everything when no filter is set', () => {
    expect(passes(file(), NO_FILTERS)).toBe(true);
    expect(activeAdvanced(NO_FILTERS)).toBe(0);
  });

  it('matches any of the chosen tags, or all of them when asked', () => {
    const f = file({ tags: ['invoice', 'signed'] });
    expect(passes(f, only({ tags: ['invoice', 'draft'] }))).toBe(true);
    expect(passes(f, only({ tags: ['invoice', 'draft'], everyTag: true }))).toBe(false);
    expect(passes(f, only({ tags: ['invoice', 'signed'], everyTag: true }))).toBe(true);
    expect(passes(file(), only({ tags: ['invoice'] }))).toBe(false);
  });

  it('matches a category, and whether a file has been labeled, tagged or dated at all', () => {
    expect(passes(file({ category: 'Contract' }), only({ categories: ['Contract', 'Letter'] }))).toBe(true);
    expect(passes(file(), only({ categories: ['Contract'] }))).toBe(false);
    expect([
      passes(file({ updatedAt: 't' }), only({ labeled: 'yes' })),
      passes(file(), only({ labeled: 'yes' })),
      passes(file(), only({ labeled: 'no' })),
    ]).toEqual([true, false, true]);
    expect([passes(file({ tags: ['a'] }), only({ tagged: 'no' })), passes(file(), only({ tagged: 'no' }))]).toEqual([
      false,
      true,
    ]);
    expect([
      passes(file({ authoredAt: '2024' }), only({ dated: 'yes' })),
      passes(file({ authoredAt: 'last spring' }), only({ dated: 'yes' })),
      passes(file(), only({ dated: 'no' })),
    ]).toEqual([true, false, true]);
  });

  it('takes a date known only to the year or the month as every day it could be', () => {
    const range = only({ from: '2024-03-10', to: '2024-03-20' });
    expect(passes(file({ authoredAt: '2024-03-14' }), range)).toBe(true);
    expect(passes(file({ authoredAt: '2024-03' }), range)).toBe(true);
    expect(passes(file({ authoredAt: '2024' }), range)).toBe(true);
    expect(passes(file({ authoredAt: '2024-04' }), range)).toBe(false);
    expect(passes(file({ authoredAt: '2023' }), range)).toBe(false);
    // The end of February in a leap year, and a file with no date at all.
    expect(passes(file({ authoredAt: '2024-02' }), only({ from: '2024-02-29' }))).toBe(true);
    expect(passes(file({ authoredAt: '2023-02' }), only({ from: '2023-02-29' }))).toBe(false);
    expect(passes(file(), range)).toBe(false);
  });

  it("counts how many of the panel's filters are set, and which values are used most", () => {
    expect(
      activeAdvanced(
        only({ categories: ['x'], from: '2024-01-01', to: '2024-02-01', dated: 'yes', tags: ['not counted here'] }),
      ),
    ).toBe(3);
    expect(tally(['b', 'a', 'b', 'c', 'a', 'b'])).toEqual([
      ['b', 3],
      ['a', 2],
      ['c', 1],
    ]);
    expect([toggle(['a'], 'b'), toggle(['a', 'b'], 'a')]).toEqual([['a', 'b'], ['b']]);
  });
});
