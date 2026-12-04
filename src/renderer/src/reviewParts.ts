// What a person does in the review of a file that holds several documents: leave a proposed part out, rename it,
// merge it with the next, split it at a page. Pure, so the dialog only draws it. Pages never overlap or leave the
// file by construction: parts are kept in page order and each edit keeps them side by side.
import type { DocumentPartProposal, DocumentPartsFound, PartToSplit } from '../../shared/types';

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
}

/** "Pages 3–5", or "Page 161" for one page. */
export const pagesText = (from: number, to: number): string => (from === to ? `Page ${from}` : `Pages ${from}–${to}`);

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

export const rename = (parts: ReviewPart[], key: string, title: string): ReviewPart[] =>
  parts.map((p) => (p.key === key && !p.done ? { ...p, title } : p));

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
  return chosen(parts).map((p) => ({ from: p.from, to: p.to, title: p.title.trim(), proposedBy: proposedBy(p) }));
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
