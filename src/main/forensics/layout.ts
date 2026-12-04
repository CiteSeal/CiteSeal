import type { ScanWord } from '../../shared/types';
import { median, MIN_NUMBERED } from './transcript';

/**
 * Where things sit on a scanned page. Text recognition returns every line, so a sticker such as
 * "STATE'S EXHIBIT 302" in a corner lands in the middle of the text it was stuck on, and running
 * headers and page footers run in with the body. This sorts them out so they can be written after
 * the body, marked as what they are. Boxes are fractions of the page's width and height.
 */

export { median };

/** The height of the page's usual text line: the middle of the lines' own middle word heights. */
export function bodyHeight(lines: ScanWord[][]): number {
  return median(lines.map((l) => median(l.map((w) => w.y1 - w.y0))).filter((h) => h > 0));
}

/** The width of one character, from the words themselves, to turn gaps into spaces. */
export function charWidth(lines: ScanWord[][]): number {
  let chars = 0,
    width = 0;
  for (const l of lines)
    for (const w of l) {
      chars += w.text.length;
      width += w.x1 - w.x0;
    }
  return chars > 0 ? width / chars : 0.01;
}

/** The space between one line and the next that the page usually leaves, never less than a third of a line. */
export function usualLineGap(lines: ScanWord[][]): number {
  const tops = lines.map((l) => Math.min(...l.map((w) => w.y0)));
  const bottoms = lines.map((l) => Math.max(...l.map((w) => w.y1)));
  const gaps = tops.slice(1).map((t, i) => t - bottoms[i]);
  return Math.max(median(gaps.filter((g) => g > 0)), bodyHeight(lines) * 0.3);
}

/** A line of a page that is not body text, and what kind of thing it is. */
interface TaggedLine {
  kind: 'header' | 'footer' | 'stamp';
  text: string;
  words: ScanWord[];
}

/** One page sorted: its body lines in their original order, and the lines taken out of it. */
export interface PageLayout {
  body: ScanWord[][];
  tagged: TaggedLine[];
}

/** The top and bottom of a page, as a fraction of its height, where running headers and footers sit. */
const HEADER_BAND = 0.08;
const FOOTER_BAND = 0.92;
/** The top, bottom and sides of a page where a sticker or number in a corner sits. */
const MARGIN_TOP = 0.1;
const MARGIN_BOTTOM = 0.9;
const MARGIN_SIDE = 0.08;
/** A corner is the quarter of the page, each way, nearest a corner. */
const CORNER_FROM = 0.75;
/** Headers and footers need a document of at least this many pages, and to repeat on more than half of them. */
const MIN_PAGES_FOR_RUNNING = 3;
/** How far, as a fraction of the page's width, the numbers of a margin column may stray from one edge. */
const MARGIN_NUMBER_TOLERANCE = 0.02;
/** A stamp is at most this many words and characters on one line; one piece of a split sticker is smaller still. */
const STAMP_WORDS = 6;
const STAMP_CHARS = 48;
const PIECE_WORDS = 3;
const PIECE_CHARS = 24;
/** Digital text on a scan is a stamp only if it is shorter than this, in at most three lines. */
const DIGITAL_STAMP_CHARS = 120;
const DIGITAL_STAMP_LINES = 3;

const APOSTROPHE = "['\u2019\u2018`]";
const PARTY_WORDS = [
  'state',
  'people',
  'defendant',
  'defense',
  'plaintiff',
  'government',
  'govt',
  'commonwealth',
  'petitioner',
  'respondent',
  'prosecution',
  'joint',
  'city',
  'county',
  'united states',
  'us',
  'usa',
];

/** A letter in either capitalization, for a pattern that has to stay case sensitive elsewhere. */
function anyCase(word: string): string {
  return word
    .split('')
    .map((c) => (c === ' ' ? '\\s+' : /[a-z]/i.test(c) ? `[${c.toUpperCase()}${c.toLowerCase()}]` : c))
    .join('');
}

/** The party an exhibit belongs to, as an optional lead-in: "STATE'S ", "People ", "The Government ". */
function party(caseless: boolean, required = false): string {
  const word = (w: string) => (caseless ? w.replace(' ', '\\s+') : anyCase(w));
  const s = caseless ? 's' : '[sS]';
  const the = caseless ? 'the' : anyCase('the');
  return `(?:(?:${the}\\s+)?(?:${PARTY_WORDS.map(word).join('|')})(?:${APOSTROPHE}?${s})?\\s+)${required ? '' : '?'}`;
}

/** Bates-style page numbers: a few letters, then four or more digits. They only count in a corner. */
const BATES_PATTERN = /^[A-Z]{2,10}[-_ ]?\d{4,10}(?:[-_.]\d+)?$/;

/**
 * What stamps and stickers say, matched against a whole line. Exhibit stickers with or without a
 * party, and a party's sticker whose handwritten number was not read ("STATE'S EXHIBIT"); filed, received and entered stamps with or without a date; confidentiality marks; Bates
 * numbers. A letter as the exhibit's name ("EXHIBIT A") must be a capital, so "see exhibit a" is not one.
 */
export const STAMP_PATTERNS: RegExp[] = [
  new RegExp(
    `^${party(true)}(?:exhibit|exh\\.?|ex\\.?)\\s*(?:no\\.?\\s*|number\\s*)?#?\\d{1,5}[A-Za-z]?(?:-\\d{1,3})?$`,
    'i',
  ),
  new RegExp(
    `^${party(false)}(?:EXHIBIT|Exhibit|EXH\\.?|Exh\\.?|EX\\.?|Ex\\.?)\\s*(?:no\\.?\\s*|No\\.?\\s*)?[A-Z]{1,2}$`,
  ),
  // A sticker whose number was written by hand, which the recognizer does not read: the party and the word, alone.
  new RegExp(`^${party(true, true)}(?:exhibit|exh\\.?)$`, 'i'),
  new RegExp(
    '^(?:filed|received|entered)(?:\\s+(?:and\\s+(?:filed|entered|received)|in\\s+open\\s+court|on|at))?' +
      '(?:[\\s:,./-]*(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|' +
      '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+\\d{1,2},?\\s+\\d{4}|' +
      '\\d{1,2}\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+\\d{4}|' +
      '\\d{1,2}:\\d{2}(?::\\d{2})?\\s*(?:[ap]\\.?m\\.?)?))*\\s*$',
    'i',
  ),
  /^(?:(?:highly\s+)?confidential|copy|sealed|(?:filed\s+)?under\s+seal|excluded\s+from\s+public\s+access)\.?$/i,
  BATES_PATTERN,
];

/** A line of words as one line of text: the words joined by single spaces. */
export const lineText = (words: ScanWord[]): string => words.map((w) => w.text).join(' ');
const stampLine = (text: string) => `[stamp: "${text.replace(/"/g, "'")}"]`;

/** The stamps text recognition found on a page, as the words in each `[stamp: "…"]` line (see `stampLine`). */
export function stampsOf(pageText: string): string[] {
  return [...pageText.matchAll(/^\[stamp: "(.*)"\]$/gm)].map((m) => m[1]);
}

/**
 * What a stamp says, from the lines it was read as, or null when it is not one. A recognizer reads the edge of a
 * sticker and a smudge beside it as stray marks before a line's first word (a quote, "©»", "VE:"). When the lines
 * together are not a stamp, each is tried without the marks at its start: pieces of at most two letters or digits.
 */
function stampText(lines: string[]): string | null {
  const alnum = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, '').length;
  const unmarked = (line: string) => {
    const tokens = line.split(/\s+/).filter(Boolean);
    while (tokens.length > 1 && alnum(tokens[0]) <= 2) tokens.shift();
    return tokens.join(' ');
  };
  for (const attempt of [lines.join(' '), lines.map(unmarked).join(' ')]) {
    const t = attempt
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[^\p{L}\p{N}]+/u, '');
    if (t.length > 0 && STAMP_PATTERNS.some((p) => p.test(t))) return t;
  }
  return null;
}

/** True when the text, set on one line, is what a stamp says. */
function looksLikeStamp(text: string): boolean {
  return stampText([text]) !== null;
}

/** One OCR line with where it sits. */
interface Placed {
  words: ScanWord[];
  top: number;
  bottom: number;
  x0: number;
  x1: number;
  height: number;
  text: string;
}

function place(words: ScanWord[]): Placed {
  return {
    words,
    top: Math.min(...words.map((w) => w.y0)),
    bottom: Math.max(...words.map((w) => w.y1)),
    x0: Math.min(...words.map((w) => w.x0)),
    x1: Math.max(...words.map((w) => w.x1)),
    height: median(words.map((w) => w.y1 - w.y0)),
    text: lineText(words),
  };
}

/** The words of a line with digits set aside, so "Page 3 of 12" and "Page 4 of 12" read the same. A lone number reads as "#". */
function runningKey(line: Placed): string {
  const kept = line.words
    .map((w) =>
      w.text
        .toLowerCase()
        .replace(/[\d\s]+/g, '')
        .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''),
    )
    .filter((t) => t.length > 0);
  if (kept.length > 0) return kept.join(' ');
  return /\d/.test(line.text) ? '#' : '';
}

/**
 * The lines that carry a margin line number: a court transcript numbers every line down the left margin, 1 to 25 or
 * so, and the first and last of them sit in the top and bottom bands where a running number would be taken for a page
 * number. They are the lines that start with a number, level with each other, counting up the page.
 */
function marginNumbers(page: Placed[]): Set<Placed> {
  const numbered = page.filter((l) => /^\d{1,2}$/.test(l.words[0].text) && Number(l.words[0].text) >= 1);
  if (numbered.length < MIN_NUMBERED) return new Set();
  const edge = median(numbered.map((l) => l.words[0].x1));
  const column = numbered
    .filter((l) => Math.abs(l.words[0].x1 - edge) <= MARGIN_NUMBER_TOLERANCE)
    .sort((a, b) => a.top - b.top);
  if (column.length < MIN_NUMBERED) return new Set();
  let steps = 0;
  for (let i = 1; i < column.length; i++)
    if (Number(column[i].words[0].text) === Number(column[i - 1].words[0].text) + 1) steps += 1;
  return steps >= (column.length - 1) * 0.7 ? new Set(column) : new Set();
}

/** The key of a line that could be a running header or footer, and which band it is in. */
function bandOf(line: Placed): 'header' | 'footer' | null {
  const middle = (line.top + line.bottom) / 2;
  if (middle < HEADER_BAND) return 'header';
  if (middle > FOOTER_BAND) return 'footer';
  return null;
}

function inMargin(top: number, bottom: number, x0: number, x1: number): boolean {
  const middle = (top + bottom) / 2;
  return middle < MARGIN_TOP || middle > MARGIN_BOTTOM || x1 < MARGIN_SIDE || x0 > 1 - MARGIN_SIDE;
}

/** Whether a box lies in one of the page's four corners, a quarter of the page each way: where stickers are stuck. */
function inCorner(top: number, bottom: number, x0: number, x1: number): boolean {
  return (x0 >= CORNER_FROM || x1 <= 1 - CORNER_FROM) && (top >= CORNER_FROM || bottom <= 1 - CORNER_FROM);
}

/** Whether two short lines are one above the other, close enough to be one sticker. */
function stacked(a: Placed, b: Placed, body: number): boolean {
  const [upper, lower] = a.top <= b.top ? [a, b] : [b, a];
  const gap = lower.top - upper.bottom;
  const room = Math.max(upper.height, lower.height, body) * 1.5;
  if (gap > room || gap < -Math.min(upper.height, lower.height) * 0.5) return false;
  const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const centers = Math.abs((a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2);
  return overlap > 0 || centers < 0.06;
}

/**
 * Takes the headers, footers and stamps out of every page of one document. A header or footer is a
 * line in the top or bottom eighth of the page whose words, digits aside, repeat on most pages; it
 * needs at least three pages. A stamp is a short line that says what stamps say and is set apart
 * from the body: in a margin, larger than the body text, or alone with space around it. A sticker
 * read as several short lines is put back together. Returns one result per page, in the same order.
 */
export function tagPages(pages: ScanWord[][][]): PageLayout[] {
  const placed = pages.map((p) => p.filter((l) => l.length > 0).map(place));
  const withText = placed.filter((p) => p.length > 0).length;

  // Which lines, digits aside, turn up in the top or bottom band, and on how many pages.
  const seen = new Map<string, number>();
  const numbered = placed.map(marginNumbers);
  const keyOf = (line: Placed, page: number) => {
    if (numbered[page].has(line)) return null;
    const band = bandOf(line);
    const key = runningKey(line);
    return band && key ? `${band}|${key}` : null;
  };
  // Each line's key, worked out once; with too few pages of text nothing repeats, so none is needed.
  const keys = withText >= MIN_PAGES_FOR_RUNNING ? placed.map((page, p) => page.map((line) => keyOf(line, p))) : null;
  for (const onPage of keys ?? []) for (const k of new Set(onPage)) if (k) seen.set(k, (seen.get(k) ?? 0) + 1);
  const repeats = (k: string) => {
    const n = seen.get(k) ?? 0;
    return n >= MIN_PAGES_FOR_RUNNING && n > withText / 2;
  };

  return placed.map((page, p) => {
    const tagged: { top: number; line: TaggedLine }[] = [];
    const removed = new Set<Placed>();
    const rest: Placed[] = [];
    for (const [i, line] of page.entries()) {
      const k = keys?.[p][i];
      if (k && repeats(k)) {
        removed.add(line);
        tagged.push({ top: line.top, line: { kind: bandOf(line)!, text: line.text, words: line.words } });
      } else rest.push(line);
    }
    for (const found of findStamps(rest)) {
      found.lines.forEach((l) => removed.add(l));
      const words = found.lines.flatMap((l) => l.words);
      tagged.push({
        top: found.lines[0].top,
        line: { kind: 'stamp', text: stampText(found.lines.map((l) => l.text)) ?? lineText(words), words },
      });
    }
    return {
      body: page.filter((l) => !removed.has(l)).map((l) => l.words),
      tagged: tagged.sort((x, y) => x.top - y.top).map((t) => t.line),
    };
  });
}

/** A stamp found on a page: the lines it was read as, top to bottom. */
interface FoundStamp {
  lines: Placed[];
}

/**
 * The stamps among a page's lines. Short lines stacked in one small region are tried together,
 * the longest run first, so a sticker read as "STATE'S" over "EXHIBIT" over "302" is one stamp.
 */
function findStamps(lines: Placed[]): FoundStamp[] {
  if (lines.length === 0) return [];
  const all = lines.map((l) => l.words);
  const body = bodyHeight(all);
  const usual = usualLineGap(all);
  const isolation = Math.max(usual * 3, body * 2);
  const taken = new Set<Placed>();
  const found: FoundStamp[] = [];

  // The gap from a run of lines to its nearest neighbor above and below, among the lines not in it.
  const isolated = (run: Placed[]) => {
    const top = Math.min(...run.map((l) => l.top)),
      bottom = Math.max(...run.map((l) => l.bottom));
    const middle = (top + bottom) / 2;
    let above = Infinity,
      below = Infinity;
    for (const o of lines) {
      if (run.includes(o)) continue;
      if ((o.top + o.bottom) / 2 < middle) above = Math.min(above, Math.max(0, top - o.bottom));
      else below = Math.min(below, Math.max(0, o.top - bottom));
    }
    return above >= isolation && below >= isolation;
  };

  const accepts = (run: Placed[]) => {
    const text = stampText(run.map((l) => l.text));
    if (text === null) return false;
    const top = Math.min(...run.map((l) => l.top)),
      bottom = Math.max(...run.map((l) => l.bottom));
    const x0 = Math.min(...run.map((l) => l.x0)),
      x1 = Math.max(...run.map((l) => l.x1));
    if (x1 - x0 > 0.5 || bottom - top > 0.15) return false;
    const margin = inMargin(top, bottom, x0, x1);
    if (BATES_PATTERN.test(text)) return margin;
    const larger = body > 0 && Math.max(...run.map((l) => l.height)) > body * 1.3;
    return margin || larger || inCorner(top, bottom, x0, x1) || isolated(run);
  };

  const small = (l: Placed) => l.words.length <= PIECE_WORDS && l.text.length <= PIECE_CHARS;
  const pieces = lines.filter(small).sort((a, b) => a.top - b.top);
  // Chains of stacked pieces, top to bottom; every stretch of a chain is tried, longest first.
  const chains: Placed[][] = [];
  for (const piece of pieces) {
    const chain = chains.find((c) => stacked(c[c.length - 1], piece, body));
    if (chain) chain.push(piece);
    else chains.push([piece]);
  }
  for (const chain of chains)
    for (let size = Math.min(chain.length, 6); size >= 2; size--)
      for (let at = 0; at + size <= chain.length; at++) {
        const run = chain.slice(at, at + size);
        if (run.some((l) => taken.has(l)) || !accepts(run)) continue;
        run.forEach((l) => taken.add(l));
        found.push({ lines: run });
      }
  for (const line of lines) {
    if (taken.has(line) || line.words.length > STAMP_WORDS || line.text.length > STAMP_CHARS) continue;
    if (accepts([line])) {
      taken.add(line);
      found.push({ lines: [line] });
    }
  }
  return found;
}

/** The lines to write after a page's body text: one line each, marked as header, footer or stamp. Empty when nothing is tagged. */
export function tagText(tagged: TaggedLine[]): string {
  return tagged.map((t) => (t.kind === 'stamp' ? stampLine(t.text) : `[${t.kind}] ${t.text}`)).join('\n');
}

/**
 * For a short piece of digital text sitting on top of a scan, such as a Bates number or an
 * e-filing stamp from the PDF's own text layer: the stamp line for it, or null when it is long or
 * says nothing a stamp says.
 */
export function stampOf(text: string): string | null {
  const t = text.trim();
  if (t.length === 0 || t.length >= DIGITAL_STAMP_CHARS) return null;
  if (t.split(/\r?\n/).length > DIGITAL_STAMP_LINES) return null;
  const oneLine = t.replace(/\s+/g, ' ');
  return looksLikeStamp(oneLine) ? stampLine(oneLine) : null;
}
