import type { DocumentLink, EvidenceRecord, FileLink, FileNote } from '../shared/types';
import type { EvidenceStore } from './evidence';
import { fileKey } from './fileindex';
import { findTextCopies, stemOf, type TextCopy, type TextPrint, textPrint } from './forensics/textCopies';
import type { Store } from './store';

export type { TextCopy };

type Db = Store['db'];

/** The relation a text copy's link reads with, from the copy to its original. */
export const TEXT_COPY_RELATION = 'is a text copy of';

type Reader = Pick<EvidenceStore, 'textIfRead' | 'keptTextStamp'>;

/**
 * The text the search index keeps of a file's pages. A document's own kept text goes once it has been read, unless
 * sealed copies are kept; the index keeps every page, so a pair can still be compared. Set where the index is made.
 */
let indexedPages: ((projectId: string, fileKey: string) => { indexedAt: string; pages: string[] } | null) | null = null;
export function useIndexedPages(fn: typeof indexedPages): void {
  indexedPages = fn;
}

/** What each document's text gave to compare, by fingerprint, with the stamp of the text it came from. */
const prints = new Map<string, { stamp: string; print: TextPrint }>();
const PRINTS_KEPT = 4000;

/** A document's words to compare, worked out again only when its kept text has been written again (read again). */
function printOf(evidence: Reader, rec: EvidenceRecord, key: string): TextPrint | null {
  const stamp = evidence.keptTextStamp(rec);
  if (stamp === null) return indexedPrintOf(rec, key);
  const had = prints.get(rec.sha256);
  if (had?.stamp === stamp) return had.print;
  const text = evidence.textIfRead(rec);
  if (!text?.pages.length) return null;
  const print = textPrint(text.pages);
  prints.delete(rec.sha256);
  if (prints.size >= PRINTS_KEPT) prints.delete(prints.keys().next().value!);
  prints.set(rec.sha256, { stamp, print });
  return print;
}

/** A document's words to compare from the search index, when its own kept text is gone. */
function indexedPrintOf(rec: EvidenceRecord, key: string): TextPrint | null {
  const kept = indexedPages?.(rec.projectId, key);
  if (!kept) return null;
  const stamp = `index:${kept.indexedAt}`;
  const had = prints.get(rec.sha256);
  if (had?.stamp === stamp) return had.print;
  const print = textPrint(kept.pages);
  prints.delete(rec.sha256);
  if (prints.size >= PRINTS_KEPT) prints.delete(prints.keys().next().value!);
  prints.set(rec.sha256, { stamp, print });
  return print;
}

/** A text copy found among a project's files, with when the later of the two was acquired. */
export interface FoundCopy extends TextCopy {
  at: string;
}

/**
 * The text files of a project that are copies of another of its files (see `findTextCopies`), worked out each time
 * from the files already read and never stored: a copy whose text has not been read yet is not paired, and a pair
 * goes when either file changes so that their words no longer agree. Only originals are looked at, each in its latest
 * acquired copy, never what the app made from them. With `about`, a file's key, only the files of its name are
 * compared, which is all a single file's copy or original can be.
 */
export function textCopiesIn(db: Db, evidence: Reader, projectId: string, about?: string): FoundCopy[] {
  const latest = new Map<string, EvidenceRecord>();
  for (const r of db.evidence) {
    if (r.projectId !== projectId || r.derivedFrom) continue;
    const key = fileKey(r.sourceId, r.fileRef);
    const known = latest.get(key);
    if (!known || r.acquiredAt > known.acquiredAt) latest.set(key, r);
  }
  const pathOf = (r: EvidenceRecord) => r.path || `/${r.name}`;
  const named = about && latest.get(about) ? stemOf(pathOf(latest.get(about)!)) : undefined;
  if (about && named === undefined) return [];
  const files = [...latest]
    .filter(([, r]) => named === undefined || stemOf(pathOf(r)) === named)
    .map(([key, r]) => ({ key, sourceId: r.sourceId, path: pathOf(r) }));
  const found = findTextCopies(files, (key) => {
    const rec = latest.get(key);
    if (!rec) return null;
    try {
      return printOf(evidence, rec, key);
    } catch {
      return null;
    }
  });
  return found.map((c) => {
    const [a, b] = [latest.get(c.copy)!.acquiredAt, latest.get(c.of)!.acquiredAt];
    return { ...c, at: a > b ? a : b };
  });
}

/** The grounds a text copy's link gives, in the words the Files tab and the assistant both use. */
export const textCopyGrounds = (c: TextCopy) => `Same name; its text matches (${Math.round(c.alike * 100)}% alike).`;

/** A text copy as a link from the copy to its original. Worked out, never stored: it has no remove button. */
export function textCopyLink(projectId: string, c: FoundCopy): FileLink {
  return {
    id: `copy:${c.copy}`,
    projectId,
    from: c.copy,
    to: c.of,
    relation: TEXT_COPY_RELATION,
    note: textCopyGrounds(c),
    by: 'app',
    at: c.at,
    textCopy: { alike: c.alike },
  };
}

/** The text-copy links that join one file to another, read from that file's side, as the review screen shows links. */
export function textCopyLinksOf(
  copies: readonly FoundCopy[],
  projectId: string,
  key: string,
  noteOf: (key: string) => FileNote | null,
): DocumentLink[] {
  return copies
    .filter((c) => c.copy === key || c.of === key)
    .map((c) => {
      const outgoing = c.copy === key;
      return { link: textCopyLink(projectId, c), outgoing, other: noteOf(outgoing ? c.of : c.copy) };
    });
}

/** A note for the assistant on a file that is a plain-text copy of another, or has one. */
export interface CopyMark {
  /** On a copy: the file it is a copy of. */
  text_copy_of?: { path: string; alike: string };
  /** On an original: its plain-text copy. */
  has_text_copy?: string;
}

/**
 * What the assistant is told of each file that is a text copy or has one, by file key, so a listing or a search can
 * say it: a copy is someone else's reading of the original's pages, so the original is the one to quote.
 */
export function copyMarks(db: Db, evidence: Reader, projectId: string): Map<string, CopyMark> {
  const marks = new Map<string, CopyMark>();
  const found = textCopiesIn(db, evidence, projectId);
  if (found.length === 0) return marks;
  const pathOf = new Map<string, string>();
  for (const r of db.evidence)
    if (r.projectId === projectId && !r.derivedFrom) pathOf.set(fileKey(r.sourceId, r.fileRef), r.path || `/${r.name}`);
  for (const c of found) {
    marks.set(c.copy, {
      ...marks.get(c.copy),
      text_copy_of: { path: pathOf.get(c.of) ?? c.of, alike: `${Math.round(c.alike * 100)}%` },
    });
    marks.set(c.of, { ...marks.get(c.of), has_text_copy: pathOf.get(c.copy) ?? c.copy });
  }
  return marks;
}

/** What the assistant is told once, beside a listing or a search that has a text copy in it. */
export const TEXT_COPY_NOTE =
  "A file marked text_copy_of is a plain-text copy of another file in the project: it has the same name with .txt, and its words agree with that file's. " +
  "It is someone else's reading of the original, often by text recognition, and can differ from it. Quote and cite the original, " +
  'and read the copy only to compare.';
