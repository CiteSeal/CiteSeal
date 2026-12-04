// What a person does in the review of a file that holds several documents: leave a proposed part out, rename it,
// merge it with the next, split it at a page. Pure, so the dialog only draws it. Pages never overlap or leave the
// file by construction: parts are kept in page order and each edit keeps them side by side.
import { pageRange } from '../../shared/text';
import type { DocumentPartProposal, DocumentPartsFound, PageLabel, PartToSplit } from '../../shared/types';

/** One row of the review. */
export interface ReviewPart {
  /** Stable while the dialog is open, so an edited row keeps its place on screen. */
  key: string;
  from: number;
  to: number;
  title: string;
  /** The detector's sentences; none for a part a person drew. */
  reasons: string[];
  /** 0 to 1, as proposed; a part a person drew has none. */
  confidence?: number;
  /** The first words of the part's first page, as proposed; empty for a part a person drew. */
  firstWords: string;
  /** Pages with no document on them (withheld or filler pages). Left out unless a person puts them in. */
  placeholder: boolean;
  /** Whether it is made into a document when the person presses Split into documents. */
  included: boolean;
  /** Set when exactly these pages were split before: shown as done and never sent again. */
  done?: { evidenceId: string; name: string };
  /** The pages and title as the detector proposed them; absent for a part a person drew. */
  proposed?: { from: number; to: number; title: string };
  /** The title was typed or edited by a person: Use all never writes over it. */
  typed?: boolean;
  /** The title is what a model read off the first page and a person accepted: the model, as "Profile · model". */
  titleReadBy?: string;
}

/** "Pages 3–5", or "Page 161" for one page: the same words main gives a part's default title. */
export const pagesText = pageRange;

/** Confidence in words. Only what is little more than a guess is marked. */
export const unsure = (p: Pick<ReviewPart, 'confidence'>): boolean => p.confidence !== undefined && p.confidence < 0.5;

let counter = 0;
const nextKey = () => `part-${++counter}`;

/** The review as it opens: the detector's parts, placeholders and parts already split left out. */
export function startReview(found: Pick<DocumentPartsFound, 'name' | 'pages' | 'parts'>): ReviewPart[] {
  if (found.parts.length === 0) {
    if (found.pages < 1) return [];
    // Nothing in the text marks a boundary: the whole file stands as one part, to be split where the person knows.
    return [
      {
        key: nextKey(),
        from: 1,
        to: found.pages,
        title: found.name.replace(/\.pdf$/i, ''),
        reasons: [],
        firstWords: '',
        placeholder: false,
        included: true,
      },
    ];
  }
  return [...found.parts]
    .sort((a, b) => a.from - b.from)
    .map((p: DocumentPartProposal) => ({
      key: nextKey(),
      from: p.from,
      to: p.to,
      title: p.title,
      reasons: p.reasons,
      confidence: p.confidence,
      firstWords: p.firstWords,
      placeholder: Boolean(p.placeholder),
      included: !p.placeholder && !p.splitAs,
      ...(p.splitAs ? { done: p.splitAs } : {}),
      proposed: { from: p.from, to: p.to, title: p.title },
    }));
}

/** A title that only names the pages ("Pages 6–160") follows the pages when they change. */
const retitled = (title: string, was: { from: number; to: number }, now: { from: number; to: number }): string =>
  title === pagesText(was.from, was.to) ? pagesText(now.from, now.to) : title;

const replaceAt = (parts: ReviewPart[], index: number, ...with_: ReviewPart[]): ReviewPart[] => [
  ...parts.slice(0, index),
  ...with_,
  ...parts.slice(index + 1),
];

/** A title typed by hand is the person's, and no longer a model's reading. */
export const rename = (parts: ReviewPart[], key: string, title: string): ReviewPart[] =>
  parts.map((p) => {
    if (p.key !== key || p.done) return p;
    const { titleReadBy: _by, ...rest } = p;
    return { ...rest, title, typed: true };
  });

export const setIncluded = (parts: ReviewPart[], key: string, included: boolean): ReviewPart[] =>
  parts.map((p) => (p.key === key && !p.done ? { ...p, included } : p));

/** A part can be merged with the one after it when neither has been split already. */
export function canMerge(parts: ReviewPart[], key: string): boolean {
  const i = parts.findIndex((p) => p.key === key);
  return i >= 0 && i < parts.length - 1 && !parts[i].done && !parts[i + 1].done;
}

/**
 * Joins a part with the next: one part over both runs of pages. It takes the title and reasons of the first that is a
 * real document; it is in when either was in. Its boundaries are the person's now, so it is no longer the proposal.
 */
export function mergeWithNext(parts: ReviewPart[], key: string): ReviewPart[] {
  if (!canMerge(parts, key)) return parts;
  const i = parts.findIndex((p) => p.key === key);
  const [a, b] = [parts[i], parts[i + 1]];
  const lead = a.placeholder && !b.placeholder ? b : a;
  const was = lead === a ? a : b;
  const merged: ReviewPart = {
    key: a.key,
    from: a.from,
    to: b.to,
    title: retitled(lead.title, was, { from: a.from, to: b.to }),
    reasons: [...new Set([...a.reasons, ...b.reasons])],
    ...(lead.confidence !== undefined ? { confidence: lead.confidence } : {}),
    firstWords: a.firstWords || b.firstWords,
    placeholder: a.placeholder && b.placeholder,
    included: a.included || b.included,
    ...(lead.typed ? { typed: true } : {}),
    ...(lead.titleReadBy ? { titleReadBy: lead.titleReadBy } : {}),
  };
  return replaceAt(parts, i, merged).filter((_, at) => at !== i + 1);
}

/** The pages a part can be split at: any page after its first, up to its last. */
export function canSplitAt(parts: ReviewPart[], key: string, page: number): boolean {
  const p = parts.find((x) => x.key === key);
  return Boolean(p && !p.done && Number.isInteger(page) && page > p.from && page <= p.to);
}

/**
 * Splits a part so a new part starts at `page`. The first half keeps the title and the reasons; the second has a
 * neutral title naming its pages until it is renamed. A second half cut from a run of pages with no document is a
 * document the person means to make, so it is in.
 */
export function splitAt(parts: ReviewPart[], key: string, page: number): ReviewPart[] {
  if (!canSplitAt(parts, key, page)) return parts;
  const i = parts.findIndex((p) => p.key === key);
  const p = parts[i];
  const first: ReviewPart = {
    ...p,
    to: page - 1,
    title: retitled(p.title, p, { from: p.from, to: page - 1 }),
  };
  const second: ReviewPart = {
    key: nextKey(),
    from: page,
    to: p.to,
    title: pagesText(page, p.to),
    reasons: [],
    firstWords: '',
    placeholder: false,
    included: p.placeholder ? true : p.included,
  };
  return replaceAt(parts, i, first, second);
}

/** Who drew a part's boundaries: the detector when it stands exactly as proposed, otherwise the person. */
export function proposedBy(p: ReviewPart): 'detector' | 'person' {
  return p.proposed && p.proposed.from === p.from && p.proposed.to === p.to && p.proposed.title === p.title
    ? 'detector'
    : 'person';
}

/** Whether a part differs from what the detector proposed (shown so a person sees what they changed). */
export const changed = (p: ReviewPart): boolean => !p.done && proposedBy(p) === 'person';

/** The parts that will be made: in, not made before, in page order. */
export const chosen = (parts: ReviewPart[]): ReviewPart[] => parts.filter((p) => p.included && !p.done);

/** What is wrong with the choice, in a sentence, or nothing when it can be sent. */
export function problem(parts: ReviewPart[]): string | null {
  const picked = chosen(parts);
  if (picked.length === 0) return 'Put at least one part in to split the file.';
  if (picked.some((p) => p.title.trim() === '')) return 'Every part that is in needs a title.';
  return null;
}

/** What is sent to make the parts. */
export function toSend(parts: ReviewPart[]): PartToSplit[] {
  return chosen(parts).map((p) => ({
    from: p.from,
    to: p.to,
    title: p.title.trim(),
    proposedBy: proposedBy(p),
    ...(p.titleReadBy ? { titleReadBy: p.titleReadBy } : {}),
  }));
}

/** Counts for the line above the list. */
export function tally(parts: ReviewPart[]): { in: number; out: number; done: number } {
  return {
    in: chosen(parts).length,
    out: parts.filter((p) => !p.included && !p.done).length,
    done: parts.filter((p) => p.done).length,
  };
}

/**
 * What to tell a reviewer about the files attached inside the PDF, or an empty string when there are none: they are
 * named (the first five, then how many more) and said not to be split out, since only the pages are.
 */
export function attachedText(attachments: { name: string }[]): string {
  if (attachments.length === 0) return '';
  const shown = attachments.slice(0, 5).map((a) => a.name);
  const more = attachments.length - shown.length;
  const names = more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
  return attachments.length === 1
    ? `1 file is attached inside this PDF: ${names}. It is not split out here.`
    : `${attachments.length} files are attached inside this PDF: ${names}. They are not split out here.`;
}

// ---------- What a model read off the page pictures ----------
// A model's reading of the exhibit label on a page is a suggestion. It is kept by page, apart from the parts, so it
// stays with its page when a part is split or merged, and it changes a title only when a person says so.

/** What the model read on each page, by page number. */
export type Readings = Record<number, PageLabel>;

/** Labels compared as a person reads them: not by capitals, spacing or an apostrophe a model dropped. */
const plain = (label: string): string =>
  label
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Whether two labels say the same thing. */
export const sameLabel = (a: string, b: string): boolean => plain(a) !== '' && plain(a) === plain(b);

/** Puts new readings in. A page that failed this time keeps what an earlier try read of it. */
export function addReadings(had: Readings, labels: PageLabel[]): Readings {
  const next = { ...had };
  for (const l of labels) if (!l.failed || !next[l.page] || next[l.page].failed) next[l.page] = l;
  return next;
}

/** What the model read on a part's first page, as the card shows it. */
type Suggestion =
  /** Nothing asked yet, or the part is not one to read. */
  | { kind: 'none' }
  /** The model looked and saw no exhibit label. */
  | { kind: 'blank' }
  /** The page could not be read. */
  | { kind: 'failed'; why: string }
  /** The model read what the title already says. */
  | { kind: 'same'; label: string }
  /** The model read something else. */
  | { kind: 'offer'; label: string };

export function suggestionFor(readings: Readings, p: ReviewPart): Suggestion {
  const r = readings[p.from];
  if (!r || p.done || !p.included) return { kind: 'none' };
  if (r.failed) return { kind: 'failed', why: r.failed };
  if (r.label === '') return { kind: 'blank' };
  return sameLabel(r.label, p.title) ? { kind: 'same', label: r.label } : { kind: 'offer', label: r.label };
}

/** The title becomes what the model read, and says so: it is the person who accepted it. */
export function takeLabel(parts: ReviewPart[], key: string, label: string, by: string): ReviewPart[] {
  return parts.map((p) => {
    if (p.key !== key || p.done || label.trim() === '') return p;
    const { typed: _typed, ...rest } = p;
    return { ...rest, title: label.trim(), titleReadBy: by };
  });
}

/** The parts Use all would change: in, not made before, with a reading that differs, and no title a person typed. */
export const usable = (parts: ReviewPart[], readings: Readings): ReviewPart[] =>
  parts.filter((p) => !p.typed && suggestionFor(readings, p).kind === 'offer');

/** Takes every reading that differs from its title, except over a title a person typed. */
export function takeAllLabels(parts: ReviewPart[], readings: Readings, by: string): ReviewPart[] {
  const take = new Set(usable(parts, readings).map((p) => p.key));
  return parts.map((p) => (take.has(p.key) ? takeLabel([p], p.key, (readings[p.from] as PageLabel).label, by)[0] : p));
}

/** The first page of each part that is in and not made before: what reading the titles sends. */
export const firstPages = (parts: ReviewPart[]): number[] => chosen(parts).map((p) => p.from);

/** Every page of a part. */
export const pagesOf = (p: Pick<ReviewPart, 'from' | 'to'>): number[] =>
  Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i);

/** The pages that still need a picture sent: not those a model has already read. */
export const unread = (readings: Readings, pages: number[]): number[] =>
  pages.filter((n) => !readings[n] || readings[n].failed);

/** A page where the model read a label that is not the one before it: a document that may start there. */
interface StickerSplit {
  key: string;
  page: number;
  label: string;
}

/**
 * Where the pictures of a part's pages show a label of their own. A label that repeats the title, or the page before,
 * is the same document going on; only a page that reads something new may be the start of another.
 */
export function stickerSplits(parts: ReviewPart[], readings: Readings): StickerSplit[] {
  const found: StickerSplit[] = [];
  for (const p of parts) {
    if (p.done || !p.included || p.to === p.from) continue;
    let before = readings[p.from]?.label || p.title;
    for (let page = p.from + 1; page <= p.to; page++) {
      const r = readings[page];
      if (!r || r.failed || r.label === '') continue;
      if (!sameLabel(r.label, before) && !sameLabel(r.label, p.title)) found.push({ key: p.key, page, label: r.label });
      before = r.label;
    }
  }
  return found;
}

/** Starts a new part at the page, titled with what the model read there. */
export function splitWithLabel(
  parts: ReviewPart[],
  key: string,
  page: number,
  label: string,
  by: string,
): ReviewPart[] {
  const split = splitAt(parts, key, page);
  const made = split.find((p) => p.from === page && p.key !== key);
  return made ? takeLabel(split, made.key, label, by) : parts;
}
