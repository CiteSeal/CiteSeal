// What a person can do in the review of a file that holds several documents, without the dialog around it.
import { describe, expect, it } from 'vitest';
import type { DocumentPartProposal } from '../src/shared/types';
import {
  addReadings,
  attachedText,
  canMerge,
  canSplitAt,
  changed,
  firstPages,
  mergeWithNext,
  pagesOf,
  pagesText,
  problem,
  proposedBy,
  rename,
  sameLabel,
  setIncluded,
  splitAt,
  splitWithLabel,
  startReview,
  stickerSplits,
  suggestionFor,
  tally,
  toSend,
  unread,
  unsure,
  usable,
  takeAllLabels,
  takeLabel,
} from '../src/renderer/src/reviewParts';

const proposal = (from: number, to: number, title: string, over: Partial<DocumentPartProposal> = {}) => ({
  from,
  to,
  title,
  reasons: [`Stamped ${title}.`],
  confidence: 0.8,
  firstWords: `${title} first words`,
  ...over,
});

const volume = () =>
  startReview({
    name: 'Volume.pdf',
    pages: 10,
    parts: [
      proposal(1, 2, 'Cover'),
      proposal(3, 5, "State's Exhibit 202"),
      proposal(6, 8, 'Pages 6–8', { placeholder: true, confidence: 0.4 }),
      proposal(9, 10, "State's Exhibit 303", { splitAs: { evidenceId: 'ev_9', name: 'ex303.pdf' } }),
    ],
  });

const key = (parts: ReturnType<typeof volume>, n: number) => parts[n].key;

describe('pages in words', () => {
  it('uses an en dash for a run and says "Page" for one page', () => {
    expect(pagesText(3, 5)).toBe('Pages 3–5');
    expect(pagesText(161, 161)).toBe('Page 161');
  });
});

describe('opening the review', () => {
  it('lists the proposals in page order, with placeholders and parts already split left out', () => {
    const parts = volume();
    expect(parts.map((p) => [p.from, p.to, p.included])).toEqual([
      [1, 2, true],
      [3, 5, true],
      [6, 8, false],
      [9, 10, false],
    ]);
    expect(parts[2].placeholder).toBe(true);
    expect(parts[3].done).toEqual({ evidenceId: 'ev_9', name: 'ex303.pdf' });
    expect(tally(parts)).toEqual({ in: 2, out: 1, done: 1 });
  });

  it('marks only a low confidence as unsure', () => {
    const parts = volume();
    expect(parts.map(unsure)).toEqual([false, false, true, false]);
  });

  it('offers the whole file as one part when nothing was found, so a person can split it by hand', () => {
    const [only, ...rest] = startReview({ name: 'Volume.pdf', pages: 12, parts: [] });
    expect(rest).toEqual([]);
    expect([only.from, only.to, only.title, only.included]).toEqual([1, 12, 'Volume', true]);
    expect(proposedBy(only)).toBe('person');
    expect(startReview({ name: 'x.pdf', pages: 0, parts: [] })).toEqual([]);
  });
});

describe('what is sent', () => {
  it('is the parts that are in, with "detector" for one taken as proposed and "person" for one changed', () => {
    let parts = volume();
    expect(toSend(parts)).toEqual([
      { from: 1, to: 2, title: 'Cover', proposedBy: 'detector' },
      { from: 3, to: 5, title: "State's Exhibit 202", proposedBy: 'detector' },
    ]);
    parts = rename(parts, key(parts, 1), " State's Exhibit 302 ");
    expect(toSend(parts)[1]).toEqual({ from: 3, to: 5, title: "State's Exhibit 302", proposedBy: 'person' });
    expect(changed(parts[1])).toBe(true);
    expect(changed(parts[0])).toBe(false);
  });

  it('never sends a part already split, even when asked to put it in', () => {
    let parts = volume();
    parts = setIncluded(parts, key(parts, 3), true);
    expect(parts[3].included).toBe(false);
    expect(toSend(parts).map((p) => p.from)).toEqual([1, 3]);
    expect(rename(parts, key(parts, 3), 'Other')[3].title).toBe("State's Exhibit 303");
  });

  it('puts a placeholder run in and leaves a part out', () => {
    let parts = volume();
    parts = setIncluded(parts, key(parts, 2), true);
    parts = setIncluded(parts, key(parts, 0), false);
    expect(toSend(parts).map((p) => [p.from, p.to, p.title])).toEqual([
      [3, 5, "State's Exhibit 202"],
      [6, 8, 'Pages 6–8'],
    ]);
    expect(tally(parts)).toEqual({ in: 2, out: 1, done: 1 });
  });

  it('cannot be sent with an empty title on a part that is in, or with nothing in', () => {
    let parts = volume();
    expect(problem(parts)).toBeNull();
    parts = rename(parts, key(parts, 0), '   ');
    expect(problem(parts)).toBe('Every part that is in needs a title.');
    parts = setIncluded(parts, key(parts, 0), false);
    expect(problem(parts)).toBeNull();
    parts = setIncluded(parts, key(parts, 1), false);
    expect(problem(parts)).toBe('Put at least one part in to split the file.');
  });

  it('allows two parts to share a title', () => {
    let parts = volume();
    parts = rename(parts, key(parts, 0), "State's Exhibit 202");
    expect(problem(parts)).toBeNull();
  });
});

describe('merging with the next', () => {
  it('makes one part over both, with the first title, both sets of reasons, and the person as its author', () => {
    const parts = volume();
    const merged = mergeWithNext(parts, key(parts, 0));
    expect(merged.map((p) => [p.from, p.to, p.title])).toEqual([
      [1, 5, 'Cover'],
      [6, 8, 'Pages 6–8'],
      [9, 10, "State's Exhibit 303"],
    ]);
    expect(merged[0].reasons).toEqual(['Stamped Cover.', "Stamped State's Exhibit 202."]);
    expect(proposedBy(merged[0])).toBe('person');
  });

  it('keeps the title of the real document when a run of pages with no document is merged into it, or before it', () => {
    const parts = volume();
    const after = mergeWithNext(parts, key(parts, 1));
    expect(after.map((p) => [p.from, p.to, p.title, p.placeholder, p.included])).toEqual([
      [1, 2, 'Cover', false, true],
      [3, 8, "State's Exhibit 202", false, true],
      [9, 10, "State's Exhibit 303", false, false],
    ]);
    const starts = startReview({
      name: 'v.pdf',
      pages: 6,
      parts: [proposal(1, 3, 'Pages 1–3', { placeholder: true }), proposal(4, 6, 'Exhibit 4')],
    });
    const [before] = mergeWithNext(starts, starts[0].key);
    expect([before.from, before.to, before.title, before.placeholder, before.included]).toEqual([
      1,
      6,
      'Exhibit 4',
      false,
      true,
    ]);
  });

  it('renames a title that only names pages, so it follows them', () => {
    const parts = startReview({
      name: 'v.pdf',
      pages: 6,
      parts: [proposal(1, 3, 'Pages 1–3', { placeholder: true }), proposal(4, 6, 'Pages 4–6', { placeholder: true })],
    });
    const [merged] = mergeWithNext(parts, parts[0].key);
    expect([merged.from, merged.to, merged.title, merged.placeholder, merged.included]).toEqual([
      1,
      6,
      'Pages 1–6',
      true,
      false,
    ]);
  });

  it('is not offered on the last part or beside one already split', () => {
    const parts = volume();
    expect(canMerge(parts, key(parts, 3))).toBe(false);
    expect(canMerge(parts, key(parts, 2))).toBe(false);
    expect(canMerge(parts, key(parts, 1))).toBe(true);
    expect(mergeWithNext(parts, key(parts, 2))).toBe(parts);
  });
});

describe('splitting at a page', () => {
  it('starts a new part at the page, with a neutral title, and keeps the first half as it was named', () => {
    const parts = volume();
    const split = splitAt(parts, key(parts, 1), 4);
    expect(split.map((p) => [p.from, p.to, p.title, p.included])).toEqual([
      [1, 2, 'Cover', true],
      [3, 3, "State's Exhibit 202", true],
      [4, 5, 'Pages 4–5', true],
      [6, 8, 'Pages 6–8', false],
      [9, 10, "State's Exhibit 303", false],
    ]);
    expect(split[2].reasons).toEqual([]);
    // Both halves are the person's: the first has other pages than were proposed.
    expect(proposedBy(split[1])).toBe('person');
    expect(proposedBy(split[2])).toBe('person');
  });

  it('keeps the pages side by side, whatever is done', () => {
    let parts = volume();
    parts = splitAt(parts, key(parts, 1), 5);
    parts = mergeWithNext(parts, key(parts, 0));
    parts = splitAt(parts, key(parts, 0), 2);
    for (let i = 1; i < parts.length; i += 1) expect(parts[i].from).toBe(parts[i - 1].to + 1);
    expect(parts[0].from).toBe(1);
    expect(parts[parts.length - 1].to).toBe(10);
  });

  it('can be done inside a run of pages with no document: the new half is a document, the rest stays out', () => {
    const parts = volume();
    const split = splitAt(parts, key(parts, 2), 7);
    expect(split.map((p) => [p.from, p.to, p.title, p.placeholder, p.included])).toEqual([
      [1, 2, 'Cover', false, true],
      [3, 5, "State's Exhibit 202", false, true],
      [6, 6, 'Page 6', true, false],
      [7, 8, 'Pages 7–8', false, true],
      [9, 10, "State's Exhibit 303", false, false],
    ]);
  });

  it('is only possible after the first page up to the last, on a part not already split', () => {
    const parts = volume();
    const k = key(parts, 1);
    expect([2, 3, 4, 5, 6].map((p) => canSplitAt(parts, k, p))).toEqual([false, false, true, true, false]);
    expect(canSplitAt(parts, k, 3.5)).toBe(false);
    expect(canSplitAt(parts, key(parts, 3), 10)).toBe(false);
    expect(canSplitAt(parts, 'nope', 4)).toBe(false);
    expect(splitAt(parts, k, 9)).toBe(parts);
  });
});

describe('files attached inside the PDF', () => {
  it('are named and said not to be split out, with the first five and a count of the rest', () => {
    expect(attachedText([])).toBe('');
    expect(attachedText([{ name: 'a.xlsx' }])).toBe(
      '1 file is attached inside this PDF: a.xlsx. It is not split out here.',
    );
    expect(attachedText([{ name: 'a.xlsx' }, { name: 'b.msg' }])).toBe(
      '2 files are attached inside this PDF: a.xlsx, b.msg. They are not split out here.',
    );
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => ({ name }));
    expect(attachedText(many)).toBe(
      '7 files are attached inside this PDF: a, b, c, d, e and 2 more. They are not split out here.',
    );
  });
});

describe('what a model read off the page pictures', () => {
  const by = 'Vision Co · qwen3-vl';
  const at = (parts: ReturnType<typeof volume>, from: number) => parts.find((p) => p.from === from)!;

  it('compares labels as a person reads them', () => {
    expect(sameLabel("State's Exhibit 302", 'STATE’S EXHIBIT  302')).toBe(true);
    expect(sameLabel("State's Exhibit 302", "State's Exhibit 202")).toBe(false);
    expect(sameLabel("State's Exhibit 310", 'STATES EXHIBIT 310')).toBe(true);
    expect(sameLabel('', '')).toBe(false);
  });

  it('offers a reading that differs, says so quietly when it is the title, and offers nothing for what was not read', () => {
    const parts = volume();
    const readings = addReadings({}, [
      { page: 1, label: 'cover' },
      { page: 3, label: "State's Exhibit 302" },
      { page: 6, label: "State's Exhibit 9" },
    ]);
    expect(suggestionFor(readings, at(parts, 1))).toEqual({ kind: 'same', label: 'cover' });
    expect(suggestionFor(readings, at(parts, 3))).toEqual({ kind: 'offer', label: "State's Exhibit 302" });
    // Left out, or made before: not part of what is being decided.
    expect(suggestionFor(readings, at(parts, 6)).kind).toBe('none');
    expect(suggestionFor(readings, at(parts, 9)).kind).toBe('none');
    expect(suggestionFor({ 3: { page: 3, label: '' } }, at(parts, 3)).kind).toBe('blank');
    expect(suggestionFor({ 3: { page: 3, label: '', failed: 'No picture.' } }, at(parts, 3))).toEqual({
      kind: 'failed',
      why: 'No picture.',
    });
  });

  it('keeps what an earlier try read of a page that fails the next time', () => {
    const had = addReadings({}, [{ page: 3, label: 'Exhibit 1' }]);
    expect(addReadings(had, [{ page: 3, label: '', failed: 'refused' }])[3].label).toBe('Exhibit 1');
    expect(
      addReadings({ 3: { page: 3, label: '', failed: 'refused' } }, [{ page: 3, label: 'Exhibit 1' }])[3].failed,
    ).toBeUndefined();
  });

  it('makes the part the person’s once its title is used, and says a model read it', () => {
    const base = volume();
    const parts = takeLabel(base, at(base, 3).key, " State's Exhibit 302 ", by);
    const used = parts.find((p) => p.title === "State's Exhibit 302")!;
    expect(used.titleReadBy).toBe(by);
    // The title no longer matches the proposal, so it is the person's boundaries.
    expect(proposedBy(used)).toBe('person');
    expect(toSend(parts)).toContainEqual({
      from: 3,
      to: 5,
      title: "State's Exhibit 302",
      proposedBy: 'person',
      titleReadBy: by,
    });
    // Typing over it afterwards is no longer a model's reading.
    const typed = rename(parts, used.key, "State's Exhibit 302A");
    expect(toSend(typed).find((p) => p.from === 3)).not.toHaveProperty('titleReadBy');
    // A blank reading is never used.
    expect(takeLabel(base, used.key, '  ', by)).toEqual(base);
  });

  it('does not write Use all over a title that was typed, nor over a part that is out or made before', () => {
    let parts = volume();
    parts = rename(parts, at(parts, 1).key, 'Volume cover');
    const readings = addReadings({}, [
      { page: 1, label: 'Front cover' },
      { page: 3, label: "State's Exhibit 302" },
      { page: 6, label: 'Something' },
      { page: 9, label: 'Another' },
    ]);
    expect(usable(parts, readings).map((p) => p.from)).toEqual([3]);
    const next = takeAllLabels(parts, readings, by);
    expect(next.map((p) => p.title)).toEqual([
      'Volume cover',
      "State's Exhibit 302",
      'Pages 6–8',
      "State's Exhibit 303",
    ]);
    expect(next.filter((p) => p.titleReadBy).map((p) => p.from)).toEqual([3]);
    // Doing it again changes nothing: the title is now what the model read.
    expect(usable(next, readings)).toEqual([]);
  });

  it('counts the pictures a reading sends: the first page of each part that is in, and no page already read', () => {
    const parts = volume();
    // The placeholder run is out and the part made earlier is done: neither is sent.
    expect(firstPages(parts)).toEqual([1, 3]);
    expect(pagesOf({ from: 3, to: 5 })).toEqual([3, 4, 5]);
    const readings = addReadings({}, [
      { page: 3, label: '' },
      { page: 4, label: '', failed: 'no picture' },
    ]);
    expect(unread(readings, [3, 4, 5])).toEqual([4, 5]);
    // Putting the placeholder run in sends its first page, and only that, unless a person checks its pages.
    expect(firstPages(setIncluded(parts, at(parts, 6).key, true))).toEqual([1, 3, 6]);
  });

  it('finds a page with a sticker of its own, and none where the label only repeats', () => {
    const parts = startReview({ name: 'V.pdf', pages: 6, parts: [proposal(1, 6, "State's Exhibit 308")] });
    const readings = addReadings({}, [
      { page: 1, label: "State's Exhibit 308" },
      { page: 2, label: '' },
      { page: 3, label: "STATE'S EXHIBIT 308" },
      { page: 4, label: "State's Exhibit 309" },
      { page: 5, label: "State's Exhibit 309" },
      { page: 6, label: "State's Exhibit 310" },
    ]);
    expect(stickerSplits(parts, readings).map((s) => [s.page, s.label])).toEqual([
      [4, "State's Exhibit 309"],
      [6, "State's Exhibit 310"],
    ]);
    // Taking one starts a part there, titled with it, made by a person and read by a model; the other still stands.
    const once = splitWithLabel(parts, parts[0].key, 4, "State's Exhibit 309", by);
    expect(once.map((p) => [p.from, p.to, p.title, p.titleReadBy])).toEqual([
      [1, 3, "State's Exhibit 308", undefined],
      [4, 6, "State's Exhibit 309", by],
    ]);
    expect(stickerSplits(once, readings).map((s) => [s.key === once[1].key, s.page])).toEqual([[true, 6]]);
    // Not offered for a part left out.
    expect(stickerSplits(setIncluded(parts, parts[0].key, false), readings)).toEqual([]);
  });
});
