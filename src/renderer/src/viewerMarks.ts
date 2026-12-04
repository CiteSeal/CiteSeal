import type { ViewedDocument } from '../../shared/types';
import type { Mark } from './ViewerPages';

/**
 * What is marked on a document: the passages findings cite, and the highlights and comments made
 * on it. Highlights made on a copy of the document (its text version, its frozen PDF) are listed
 * with it but drawn on the copy, where their words are.
 */
export function marksOf(doc: ViewedDocument | null) {
  // A mark made on a part of this file is a mark on the page of the file the part came from, drawn and listed with the
  // file's own; `markedOn` says where it was made.
  const here = doc ? doc.annotations.filter((a) => a.evidenceId === doc.record.id || a.markedOn) : [];
  /** Made on a copy of this document: shown here because a mark on the copy is a mark on this. */
  const fromCopies = doc ? doc.annotations.filter((a) => a.evidenceId !== doc.record.id && !a.markedOn) : [];
  const marks: Mark[] = doc
    ? [
        ...doc.citations.map((c, i) => ({
          id: `cite-${i}`,
          page: c.page,
          quote: c.quote,
          cells: c.cells,
          kind: 'cited' as const,
        })),
        ...here.map((a) => ({
          id: a.id,
          page: a.page,
          quote: a.quote,
          region: a.region,
          point: a.point,
          kind: a.color,
        })),
      ]
    : [];
  return { here, fromCopies, marks, marksByPage: byPage(marks) };
}

/** Marks grouped by the page they are drawn on. */
export function byPage(marks: Mark[]): Map<number, Mark[]> {
  const out = new Map<number, Mark[]>();
  for (const m of marks) out.set(m.page, [...(out.get(m.page) ?? []), m]);
  return out;
}
