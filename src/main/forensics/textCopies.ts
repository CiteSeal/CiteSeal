import { minhash, similarity, VERSION_SIMILARITY, words } from './triage';

/**
 * Plain-text copies of other files in the same project. A folder of scans often comes with a `.txt` beside each one,
 * or in a mirror folder (`text/court/complaint.txt` for `court/complaint.pdf`), holding someone else's reading of the
 * same pages. Such a file is a copy of the other only when both hold: it has the other's name with `.txt` for the
 * extension, in the same folder or in a folder whose path ends with the other's folder; and its words agree with the
 * other's (see `textAgrees`). Nothing is paired on the name alone, and nothing is hidden: a copy stays a file of the
 * project, listed and searched like any other, and is only marked as the copy it is.
 */

/** A file as the pairing sees it: its key in the Files tab, its source and its path in that source. */
export interface CopyCandidate {
  key: string;
  sourceId: string;
  path: string;
}

/** What is compared of a file's words: worked out once from its text. */
export interface TextPrint {
  /** How many words it has. */
  words: number;
  /** Its runs of five words, as the automated checks fingerprint them (absent with too few words). */
  minhash?: number[];
  /** The distinct words of three characters or more that have a letter in them. */
  vocabulary: Set<string>;
}

/** A text file found to be a copy of another file. */
export interface TextCopy {
  /** The `.txt` file's key. */
  copy: string;
  /** The key of the file it is a copy of. */
  of: string;
  /** How alike their words are, from 0 to 1: the larger of the two measures `textAgrees` takes. */
  alike: number;
}

/**
 * Below this share of the shorter file's distinct words found in the other, two readings are not taken for the same
 * pages. Two recognizers reading one scan disagree on runs of words (a line number, a misread letter breaks a run),
 * so the runs-of-words measure the versions check uses can be low for the very same pages; their vocabularies agree.
 */
export const COPY_VOCABULARY = 0.7;
/** Nor when one holds less than this share of the other's words: a page of a long file is not a copy of it. */
export const COPY_LENGTH = 0.5;

/** A file's words as `textAgrees` compares them. */
export function textPrint(pages: readonly string[]): TextPrint {
  const list = words(pages.join('\n'));
  const vocabulary = new Set<string>();
  for (const w of list) if (w.length >= 3 && /\p{L}/u.test(w)) vocabulary.add(w);
  const sig = minhash(list);
  return { words: list.length, ...(sig ? { minhash: sig } : {}), vocabulary };
}

/**
 * How alike two files' words are, or null when they do not agree well enough to be one document's two readings: of
 * comparable length, and either sharing most runs of words as the automated checks' versions do, or nearly all of the
 * shorter one's vocabulary.
 */
export function textAgrees(a: TextPrint, b: TextPrint): number | null {
  if (a.words === 0 || b.words === 0) return null;
  if (Math.min(a.words, b.words) / Math.max(a.words, b.words) < COPY_LENGTH) return null;
  const runs = a.minhash && b.minhash ? similarity(a.minhash, b.minhash) : 0;
  const [small, large] = a.vocabulary.size <= b.vocabulary.size ? [a, b] : [b, a];
  let shared = 0;
  for (const w of small.vocabulary) if (large.vocabulary.has(w)) shared++;
  const vocabulary = small.vocabulary.size > 0 ? shared / small.vocabulary.size : 0;
  if (runs < VERSION_SIMILARITY && vocabulary < COPY_VOCABULARY) return null;
  return Math.max(runs, vocabulary);
}

const extOf = (p: string) => /\.[^./]*$/.exec(p)?.[0].toLowerCase() ?? '';
/** A file's name without its extension, as names are compared: case and Unicode forms aside. */
export const stemOf = (p: string) => {
  const base = p.slice(p.lastIndexOf('/') + 1);
  const ext = extOf(base);
  return (ext ? base.slice(0, -ext.length) : base).normalize('NFC').toLowerCase();
};
const foldersOf = (p: string) => p.normalize('NFC').toLowerCase().split('/').filter(Boolean).slice(0, -1);

/**
 * How closely a text file's folder follows another file's: the number of the other's folders it keeps, or -1 when it
 * does not keep all of them. The same folder qualifies, and so does a mirror of it, the same folders with others put
 * in at one place (`/text/court/` for `/court/`, `/Case/text/court/` for `/Case/court/`).
 */
function folderMatch(copy: string, of: string): number {
  const c = foldersOf(copy);
  const o = foldersOf(of);
  if (o.length > c.length) return -1;
  for (let k = 0; k <= o.length; k++) {
    const before = o.slice(0, k).every((f, i) => c[i] === f);
    const after = o.slice(k).every((f, i) => c[c.length - (o.length - k) + i] === f);
    if (before && after) return o.length;
  }
  return -1;
}

/** Whether a file is a plain-text file that could be a copy of another. */
export const isTextFile = (p: string) => extOf(p) === '.txt';

/**
 * The text files among `files` that are copies of another of them. `printOf` gives a file's words, or null when its
 * text has not been read: such a file is not paired yet. Each text file is paired with at most one other file, the
 * one whose folder it follows most closely among those whose words agree; when two are equally close it is left
 * unpaired. A file is never the copy of a text file, nor of itself.
 */
export function findTextCopies(
  files: readonly CopyCandidate[],
  printOf: (key: string) => TextPrint | null,
): TextCopy[] {
  const byStem = new Map<string, CopyCandidate[]>();
  for (const f of files) {
    if (isTextFile(f.path)) continue;
    const k = `${f.sourceId}\n${stemOf(f.path)}`;
    byStem.set(k, [...(byStem.get(k) ?? []), f]);
  }
  const out: TextCopy[] = [];
  for (const copy of files) {
    if (!isTextFile(copy.path)) continue;
    const named = (byStem.get(`${copy.sourceId}\n${stemOf(copy.path)}`) ?? [])
      .map((f) => ({ f, depth: folderMatch(copy.path, f.path) }))
      .filter((m) => m.depth >= 0 && m.f.key !== copy.key)
      .sort((a, b) => b.depth - a.depth);
    if (named.length === 0) continue;
    const mine = printOf(copy.key);
    if (!mine) continue;
    const agreeing = named.flatMap((m) => {
      const theirs = printOf(m.f.key);
      const alike = theirs ? textAgrees(mine, theirs) : null;
      return alike === null ? [] : [{ ...m, alike }];
    });
    if (agreeing.length === 0) continue;
    if (agreeing.length > 1 && agreeing[0].depth === agreeing[1].depth) continue;
    out.push({ copy: copy.key, of: agreeing[0].f.key, alike: Math.round(agreeing[0].alike * 100) / 100 });
  }
  return out;
}
