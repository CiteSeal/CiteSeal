/**
 * A single PDF often holds many documents: a court's exhibit volume with a cover page, a separator, and then each
 * exhibit in turn. This proposes where each inner document (a "part") starts and ends, so a person can confirm or
 * correct it before the file is split. It only proposes; it reads the pages' text, stamps, kind and size, and the
 * PDF's bookmarks, and it always gives the same answer for the same pages.
 */

import { pageRange } from '../../shared/text';

export interface PartPage {
  /** The page's text as read. */
  text: string;
  /** The stamps found on the page, as their words: "STATE'S EXHIBIT 302". */
  stamps: string[];
  /** True when the page is a picture (a scan) rather than digital text. */
  picture: boolean;
  /** Page size in points, when known. */
  width?: number;
  height?: number;
}

/** A PDF bookmark: its title, and the page it points to, numbered from 1. */
export interface OutlineEntry {
  title: string;
  page: number;
}

export interface ProposedPart {
  /** First page, from 1. */
  from: number;
  /** Last page, inclusive. */
  to: number;
  /** "State's Exhibit 302", "Cover", "Excluded from Public Access", a bookmark's title, or "Pages 6–160". */
  title: string;
  /** Plain sentences a reviewer reads: 'Page 3 carries the stamp "STATE'S EXHIBIT 302".' */
  reasons: string[];
  /** 0 to 1: how sure the evidence makes it. */
  confidence: number;
  /**
   * True for pages that carry nothing but the file's running line ("Excluded from Public Access ..."): a stretch of
   * placeholders, not a document. Proposed as a part so that its pages are accounted for.
   */
  placeholder?: true;
}

const PARTIES = /^(state|defendant|people|plaintiff|government|petitioner|respondent)['’‘`´]?s?$/i;
/**
 * An exhibit stamp: an optional party ("State's", "People's", with or without the apostrophe, which text recognition
 * often drops), "Exhibit" or "Ex.", then a number or one or two capital letters.
 */
const EXHIBIT =
  /(?<![\p{L}\p{N}])(?:([\p{L}]{4,12}['’‘`´]?s?)\s+)?(?:exhibit|ex\.?)(?:\s+|(?=\d))(?:no\.?\s*)?(\d{1,4}[A-Za-z]?|[A-Za-z]{1,2})(?![\p{L}\p{N}])/giu;

/**
 * A sticker that says "Exhibit" with no number after it: the recognizer often loses a handwritten number. The word
 * has to stand as a whole word ("EXHIBITS" is a heading, not a sticker).
 */
const EXHIBIT_BARE = /(?<![\p{L}\p{N}])(?:([\p{L}]{4,12}['’‘`´]?s?)\s+)?exhibit(?![\p{L}\p{N}])/iu;

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

/** The party before "Exhibit" as a possessive ("State's"), or nothing when it is not one of the usual parties. */
const owner = (word: string | undefined) =>
  word && PARTIES.test(word) ? `${capital(word.replace(/['’‘`´]?s?$/i, ''))}'s ` : '';

/**
 * What a stamp says about an exhibit: its label, and whether the label carries a number or letter. A sticker with no
 * number ("STATE'S EXHIBIT") is still an exhibit sticker; it is labeled without one, for a person to complete.
 */
function exhibitOf(stamp: string): { label: string; numbered: boolean } | null {
  for (const m of stamp.matchAll(EXHIBIT)) {
    const id = m[2];
    // A letter naming an exhibit is written in capitals; "ex is" in a sentence is not a label.
    if (/^[A-Za-z]+$/.test(id) && id !== id.toUpperCase()) continue;
    // A word before "Exhibit" that is not a party ("Defense Exhibit") is left out rather than guessed at.
    return { label: `${owner(m[1])}Exhibit ${id.toUpperCase()}`, numbered: true };
  }
  const bare = EXHIBIT_BARE.exec(stamp);
  return bare ? { label: `${owner(bare[1])}Exhibit`, numbered: false } : null;
}

/**
 * "STATE'S EXHIBIT 302" as "State's Exhibit 302"; "PEOPLE'S EX. 12" as "People's Exhibit 12"; "STATE'S EXHIBIT" with
 * no number as "State's Exhibit"; "FILED" as null.
 */
export function exhibitLabel(stamp: string): string | null {
  return exhibitOf(stamp)?.label ?? null;
}

/** Fewer characters than this, once whitespace is collapsed and digits set aside, makes a page's text "short". */
const SHORT = 200;

// How sure a part's start is, by the evidence that begins it (see the weighing described above `findParts`).
/** A stamp or a bookmark: the file says outright where a part begins. */
const CONF_STRONG = 0.9;
/** Several pages with the same short text: likely, but a repeated line can be a running header. */
const CONF_SHORT_REPEAT = 0.75;
/** Added when more than one kind of strong evidence agrees on a page, up to the cap. */
const CONF_AGREE_BONUS = 0.07;
const CONF_AGREE_CAP = 0.98;
/** A cover page found by its title alone. */
const CONF_COVER = 0.6;
/** Weak signs only (a change of scan or page size, a signature block): one, two, or three or more together. */
const CONF_WEAK_ONE = 0.4;
const CONF_WEAK_TWO = 0.5;
const CONF_WEAK_THREE = 0.55;
/** Pages no evidence reaches, named by their page range. */
const CONF_RANGE_ONLY = 0.3;
const EXPORT_MARK = /Comments and findings exported by/i;

/** Whether a page's text is the page CiteSeal appends to an export, which belongs to no document. */
export const isExportPage = (text: string): boolean => EXPORT_MARK.test(text);
const TAG_LINE = /^\s*\[(?:header|footer|stamp)\b.*$/gim;
const SIGNATURE = /(?:\bDated:|\/s\/|\bRespectfully submitted)/i;
const SIGNATURE_TAIL = 240;

type Strong = 'stamp' | 'outline' | 'short';
type Weak = 'kind' | 'size' | 'signature';

interface Boundary {
  title?: string;
  /** Where the title came from, strongest first: a bookmark, a stamp, the repeated text. */
  titleFrom?: Strong;
  strong: Set<Strong>;
  weak: Set<Weak>;
  reasons: string[];
  /** Notes that explain a split but are not evidence of a document. */
  notes: string[];
  /** Set when the part's pages are placeholders. */
  placeholder?: true;
}

const TITLE_ORDER: Strong[] = ['outline', 'stamp', 'short'];

interface Facts {
  export: boolean;
  /** The page's body text with the tagged header, footer and stamp lines taken off. */
  body: string;
  /** The body's lines, trimmed, without the tagged lines and the blank ones. */
  lines: string[];
  /** What the page has of its own: the body without the file's running lines, the page's numbers and its tagged lines. */
  own: string;
  /** `own` with digits dropped and in lower case, for comparing pages. */
  key: string;
  /** The raw text of the running line the page carries, when it carries one and nothing else of its own. */
  placeholder: string | null;
  label: { label: string; stamp: string; numbered: boolean; line: boolean } | null;
}

/**
 * A line that is nothing but an exhibit sticker. Text recognition sometimes leaves the sticker's words in the body
 * instead of tagging them as a stamp; a whole line of them is taken as the sticker, a sentence mentioning an exhibit
 * is not.
 */
const STICKER_LINE =
  /^\s*(?:[\p{L}]{4,12}['’‘`´]?s?\s+)?(?:exhibit|ex\.?)(?:\s*(?:no\.?\s*)?(?:\d{1,4}[A-Za-z]?|[A-Za-z]{1,2}))?\s*$/iu;
/**
 * A line that is only a party's possessive ("STATE'S"): the first word of a sticker whose second word was lost. On a
 * page read by text recognition it is taken as a sticker that lost its number.
 */
const PARTY_LINE = /^\s*([\p{L}]{4,12})['’‘`´]s\s*[.,:;]?\s*$/iu;

function labelOf(page: PartPage): Facts['label'] {
  let label: Facts['label'] = null;
  // Stamps first; a numbered one is preferred to one that lost its number.
  const stamps = [...page.stamps];
  if (stamps.length === 0) {
    // A sticker's words come as a line each ("STATE'S", "EXHIBIT", "302"): up to three short lines in a row are read as one.
    const lines = page.text.split('\n').map((l) => l.trim());
    for (let j = 0; j < lines.length; j++) {
      for (let len = 1; len <= 3 && j + len <= lines.length; len++) {
        const run = lines.slice(j, j + len);
        if (run.some((l) => l === '' || l.startsWith('[') || l.length > 20)) break;
        const joined = run.join(' ');
        if (STICKER_LINE.test(joined)) stamps.push(joined);
      }
    }
  }
  for (const stamp of stamps) {
    const found = exhibitOf(stamp);
    if (found && (!label || (found.numbered && !label.numbered)))
      label = { label: found.label, stamp: stamp.trim(), numbered: found.numbered, line: page.stamps.length === 0 };
  }
  if (!label && page.picture)
    for (const line of page.text.split('\n')) {
      const m = PARTY_LINE.exec(line);
      if (m && PARTIES.test(m[1])) {
        label = { label: `${owner(m[1])}Exhibit`, stamp: line.trim(), numbered: false, line: true };
        break;
      }
    }
  return label;
}

/** Letters and single spaces only, lower case: what two readings of the same line have in common. */
const lettersOf = (line: string) =>
  line
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

const bigrams = (s: string) => {
  const out = new Map<string, number>();
  for (let i = 0; i + 1 < s.length; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
  return out;
};

/** How alike two lines are, from 0 to 1, by the letter pairs they share (Dice): a misread letter or two barely moves it. */
function alike(a: string, b: string): number {
  if (a === b) return 1;
  const x = bigrams(a);
  const y = bigrams(b);
  let shared = 0;
  for (const [k, c] of x) shared += Math.min(c, y.get(k) ?? 0);
  return (2 * shared) / Math.max(1, a.length - 1 + (b.length - 1));
}

/** A line with fewer letters than this, or with more characters than the other, is not taken as one of the file's running lines. */
const RUNNING_MIN = 12;
const RUNNING_MAX = 100;
/** A page with fewer letters of its own than this, apart from the running lines and its number, carries nothing of its own. */
const EMPTY_LETTERS = 100;
/** A line that is only a margin number, a page number as the recognizer misread it, or marks. */
const NOT_TEXT = /^(?:[\d\s.,:;|~_'"\-–—·]*|page\s*\S{0,6})$/iu;

/**
 * The lines that run through the file: the same line, to within a misreading, on at least a quarter of its pages and
 * on three or more ("Excluded from Public Access Per Rules on Access to Court Records" on a court's volume). Set aside
 * from every page, so that what a page has of its own is what is left; a page with nothing of its own is a
 * placeholder, not a document.
 */
function runningLines(pages: string[][]): (line: string) => string | null {
  const per = new Map<string, { pages: number; raw: Map<string, number> }>();
  for (const lines of pages) {
    const here = new Set<string>();
    for (const line of lines) {
      const key = lettersOf(line);
      if (line.length > RUNNING_MAX || key.length < RUNNING_MIN) continue;
      const found = per.get(key) ?? { pages: 0, raw: new Map() };
      if (!here.has(key)) found.pages += 1;
      here.add(key);
      const raw = line.replace(/[\s·'`.,:;]+$/, '');
      found.raw.set(raw, (found.raw.get(raw) ?? 0) + 1);
      per.set(key, found);
    }
  }
  const need = Math.max(3, Math.ceil(pages.length / 4));
  // Each frequent line, as it is most often read: a page's own misreading of it does not become a title.
  const frequent = [...per]
    .filter(([, f]) => f.pages >= need)
    .map(([key, f]) => ({ key, raw: [...f.raw].sort((a, b) => b[1] - a[1])[0][0] }));
  const memo = new Map<string, string | null>();
  return (line) => {
    const key = lettersOf(line);
    if (line.length > RUNNING_MAX || key.length < RUNNING_MIN || frequent.length === 0) return null;
    let found = memo.get(key);
    if (found === undefined) memo.set(key, (found = frequent.find((f) => alike(key, f.key) >= 0.8)?.raw ?? null));
    return found;
  };
}

function factsOf(page: PartPage, isRunning: (line: string) => string | null): Facts {
  const lines = page.text
    .replace(TAG_LINE, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const body = lines.join(' ').replace(/\s+/g, ' ');
  const running = lines.map(isRunning).filter((l): l is string => l !== null);
  const own = lines.filter((l) => isRunning(l) === null && !NOT_TEXT.test(l));
  const ownText = own.join(' ').replace(/\s+/g, ' ').trim();
  const label = labelOf(page);
  return {
    export: EXPORT_MARK.test(page.text),
    body,
    lines,
    own: ownText,
    key: ownText.replace(/\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase(),
    placeholder:
      !label && running.length > 0 && lettersOf(ownText).replace(/\s/g, '').length < EMPTY_LETTERS ? running[0] : null,
    label,
  };
}

const sizeDiffers = (a: PartPage, b: PartPage) =>
  a.width != null &&
  a.height != null &&
  b.width != null &&
  b.height != null &&
  (Math.abs(a.width - b.width) > 3 || Math.abs(a.height - b.height) > 3);

/**
 * Proposes the parts of a file, in page order, with none overlapping and no page left out except the page CiteSeal
 * appends to exports, which belongs to no part. A file with nothing to go on comes back as one part, so a caller
 * should treat fewer than two parts as "nothing to propose".
 *
 * How the evidence is weighed. A stamp or a bookmark is strong (0.9, 0.97 when they agree on a page). Several pages
 * with the same short text are medium-high (0.75). A change from a scan to digital text or back, a change of page size
 * or orientation, and a page ending in a signature block are weak (0.4, 0.5 for two together, 0.55 for three). A weak
 * sign counts for a boundary only when another weak sign falls on the same page, or when the file has no stamp,
 * bookmark or repeated text at all; one that fires on more than a quarter of the pages is a feature of the file, not a
 * boundary, and is ignored. Weak signs that land on a strong boundary are mentioned but do not raise its confidence.
 * Pages no evidence reaches become a part named by their page range, at 0.3.
 */
export function findParts(pages: PartPage[], outline: OutlineEntry[] = []): ProposedPart[] {
  const isRunning = runningLines(
    pages
      .filter((p) => !EXPORT_MARK.test(p.text))
      .map((p) =>
        p.text
          .replace(TAG_LINE, '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      ),
  );
  const facts = pages.map((p) => factsOf(p, isRunning));
  const included = pages.map((_, i) => i).filter((i) => !facts[i].export);
  if (included.length === 0) return [];
  const n = pages.length;
  const isIn = (i: number) => i >= 0 && i < n && !facts[i].export;

  const boundaries = new Map<number, Boundary>();
  const at = (i: number) => {
    let b = boundaries.get(i);
    if (!b) boundaries.set(i, (b = { strong: new Set(), weak: new Set(), reasons: [], notes: [] }));
    return b;
  };
  const strong = (i: number, kind: Strong, reason: string, title?: string) => {
    const b = at(i);
    b.strong.add(kind);
    b.reasons.push(reason);
    if (title && (b.titleFrom === undefined || TITLE_ORDER.indexOf(kind) < TITLE_ORDER.indexOf(b.titleFrom))) {
      b.title = title;
      b.titleFrom = kind;
    }
  };

  // Where a new document must begin because the page before it is not part of the file's documents.
  for (const i of included) if (!isIn(i - 1)) at(i);

  // Stamps: a new label starts a part. Only the same numbered label on the next page is the same sticker again: a
  // sticker is one to an exhibit, so two pages whose stickers lost their numbers are two exhibits, not one.
  const startsLabel = new Set<number>();
  for (const i of included) {
    const label = facts[i].label;
    if (!label) continue;
    const before = isIn(i - 1) ? facts[i - 1].label : null;
    if (label.numbered && before?.numbered && before.label === label.label) continue;
    startsLabel.add(i);
    strong(
      i,
      'stamp',
      (label.line
        ? `Page ${i + 1} has the line "${label.stamp}", which reads as the start of an exhibit sticker.`
        : `Page ${i + 1} carries the stamp "${label.stamp}".`) +
        (pages[i].picture ? ' It was read by text recognition: check the number against the page.' : '') +
        (label.numbered ? '' : ' The number was not read; fill it in from the page.'),
      label.label,
    );
  }

  // Bookmarks.
  for (const entry of outline) {
    const i = Math.floor(entry.page) - 1;
    const title = entry.title.replace(/\s+/g, ' ').trim();
    if (!isIn(i) || !title) continue;
    strong(i, 'outline', `The PDF has a bookmark "${title}" at page ${i + 1}.`, title);
  }

  // Pages with nothing of their own but the file's running line ("Excluded from Public Access ..."), side by side:
  // placeholders for documents that are not there. A run of them is one part, however many pages it has.
  const isPlaceholder = (i: number) => facts[i].placeholder !== null && !startsLabel.has(i);
  for (let k = 0; k < included.length;) {
    const i = included[k];
    if (!isPlaceholder(i)) {
      k += 1;
      continue;
    }
    let end = k;
    while (end + 1 < included.length && included[end + 1] === included[end] + 1 && isPlaceholder(included[end + 1]))
      end += 1;
    const last = included[end];
    const line = facts[i].placeholder!;
    at(i).placeholder = true;
    strong(
      i,
      'short',
      `${pageRange(i + 1, last + 1)} ${last === i ? 'carries' : 'carry'} only the line "${line}" and a page number, as many other pages of the file do.`,
      line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line,
    );
    if (isIn(last + 1)) at(last + 1).notes.push(`The placeholder pages before it end on page ${last + 1}.`);
    k = end + 1;
  }

  // The same short text on several pages, side by side: a withheld or blank notice.
  const seen = new Map<string, number>();
  for (const i of included) if (facts[i].key) seen.set(facts[i].key, (seen.get(facts[i].key) ?? 0) + 1);
  for (let k = 0; k < included.length;) {
    const i = included[k];
    const key = facts[i].key;
    if (!key || key.length >= SHORT || (seen.get(key) ?? 0) < 2 || isPlaceholder(i)) {
      k += 1;
      continue;
    }
    let end = k;
    // A page that starts a part of its own (a stamp) ends the run: the pages are not one document.
    while (
      end + 1 < included.length &&
      included[end + 1] === included[end] + 1 &&
      facts[included[end + 1]].key === key &&
      !startsLabel.has(included[end + 1])
    )
      end += 1;
    const last = included[end];
    // A single page that already starts a part by its stamp gains nothing from also being a repeat.
    if (last === i && startsLabel.has(i)) {
      k = end + 1;
      continue;
    }
    const own = facts[i].own;
    strong(
      i,
      'short',
      last === i
        ? `Page ${i + 1} has the same short text as other pages, "${own}".`
        : `${pageRange(i + 1, last + 1)} repeat the same short text, "${own}".`,
      own.length > 80 ? `${own.slice(0, 79).trimEnd()}…` : own,
    );
    if (isIn(last + 1)) at(last + 1).notes.push(`The repeated pages before it end on page ${last + 1}.`);
    k = end + 1;
  }

  // Weak signs, found for each page that follows another.
  const signs = new Map<number, Map<Weak, string>>();
  const sign = (i: number, kind: Weak, reason: string) => {
    if (!signs.has(i)) signs.set(i, new Map());
    signs.get(i)!.set(kind, reason);
  };
  let transitions = 0;
  for (const i of included) {
    if (!isIn(i - 1)) continue;
    transitions += 1;
    const prev = pages[i - 1];
    const page = pages[i];
    if (page.picture !== prev.picture)
      sign(
        i,
        'kind',
        page.picture
          ? `Page ${i + 1} is a scanned picture where page ${i} is digital text.`
          : `Page ${i + 1} is digital text where page ${i} is a scanned picture.`,
      );
    if (sizeDiffers(prev, page)) {
      const turned = prev.width! > prev.height! !== page.width! > page.height!;
      sign(
        i,
        'size',
        turned
          ? `Page ${i + 1} turns ${page.width! > page.height! ? 'to landscape' : 'to portrait'} where page ${i} does not.`
          : `Page ${i + 1} is a different size from page ${i}.`,
      );
    }
    const tail = facts[i - 1].body.slice(-SIGNATURE_TAIL);
    const sig = SIGNATURE.exec(tail);
    if (sig)
      sign(
        i,
        'signature',
        `Page ${i} ends with a signature block ("${sig[0]}"), so a new document may begin on page ${i + 1}.`,
      );
  }
  // A sign that fires on a quarter of the pages describes the file, not where its documents change.
  const counts = new Map<Weak, number>();
  for (const m of signs.values()) for (const k of m.keys()) counts.set(k, (counts.get(k) ?? 0) + 1);
  const noisy = new Set<Weak>([...counts].filter(([, c]) => c >= 3 && c > transitions * 0.25).map(([k]) => k));
  for (const m of signs.values()) for (const k of noisy) m.delete(k);

  const hasStrong = [...boundaries.values()].some((b) => b.strong.size > 0);
  for (const [i, m] of signs) {
    if (m.size === 0) continue;
    const b = boundaries.get(i);
    const onStrong = b !== undefined && b.strong.size > 0;
    if (!onStrong && m.size < 2 && hasStrong) continue;
    const target = at(i);
    for (const [kind, reason] of m) {
      target.weak.add(kind);
      target.reasons.push(reason);
    }
  }

  // A cover: a short first page that differs from what follows, or one the next boundary comes right after.
  const first = included[0];
  const evidence = (i: number) => {
    const b = boundaries.get(i);
    return b !== undefined && (b.strong.size > 0 || b.weak.size > 0);
  };
  if (first === 0 && included.length > 1 && !evidence(0)) {
    const short = facts[0].key.length < SHORT && facts[0].key.length > 0;
    const others = included.some((i) => i > 0 && evidence(i));
    if ((short && others) || evidence(1)) {
      const b = at(0);
      b.title = 'Cover';
      b.titleFrom = undefined;
      b.reasons.push(
        short
          ? 'Page 1 is short and differs from the pages after it, so it looks like a cover.'
          : 'Page 1 stands apart from the pages after it, so it looks like a cover.',
      );
      at(1).notes.push('The cover is one page.');
    }
  }

  const starts = [...boundaries.keys()].filter(isIn).sort((a, b) => a - b);
  const parts: ProposedPart[] = [];
  for (const [k, from] of starts.entries()) {
    let to = k + 1 < starts.length ? starts[k + 1] - 1 : n - 1;
    while (to > from && !isIn(to)) to -= 1;
    const b = boundaries.get(from)!;
    const title = b.title ?? pageRange(from + 1, to + 1);
    const strongCount = b.strong.size;
    let confidence: number;
    if (b.strong.size > 0) {
      const base = Math.max(...[...b.strong].map((s) => (s === 'short' ? CONF_SHORT_REPEAT : CONF_STRONG)));
      confidence = strongCount > 1 ? Math.min(CONF_AGREE_CAP, base + CONF_AGREE_BONUS) : base;
    } else if (b.title === 'Cover') confidence = CONF_COVER;
    else if (b.weak.size > 0)
      confidence = b.weak.size >= 3 ? CONF_WEAK_THREE : b.weak.size === 2 ? CONF_WEAK_TWO : CONF_WEAK_ONE;
    else confidence = CONF_RANGE_ONLY;
    const reasons = [...b.reasons];
    if (reasons.length === 0)
      reasons.push(
        ...b.notes.filter((x) => x !== 'The cover is one page.'),
        'Nothing here marks where a document begins or ends.',
      );
    parts.push({
      from: from + 1,
      to: to + 1,
      title,
      reasons,
      confidence,
      ...(b.placeholder && !b.strong.has('stamp') && !b.strong.has('outline') ? { placeholder: true as const } : {}),
    });
  }
  return parts;
}
