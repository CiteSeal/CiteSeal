export interface TextLayerScore {
  /** 0 (clean) to 1 (unusable). */
  score: number;
  /** True when the page should be read again by the recognizer. */
  suspect: boolean;
  /** Plain-English reasons, each a short phrase a reviewer can read. Empty when not suspect. */
  reasons: string[];
}

/** The score at which a page is read again. */
const SUSPECT_AT = 0.5;
/** A share of odd words this high puts the score at 1; the share at SUSPECT_AT is half of it. */
const ODD_SHARE_FOR_ONE = 0.04;
/** Fewer odd words than this never make a page suspect on their own, however short the page. */
const MIN_ODD_WORDS = 3;
/** Pages shorter than this many words are judged as if they were this long, so one odd word does not condemn them. */
const MIN_WORDS_JUDGED = 50;
const LONG_WORD = 25;

/** Characters that are never real text: noncharacters, private use, and control codes other than tab and line breaks. */
function countNonText(text: string): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (
      (cp < 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d) ||
      (cp >= 0x7f && cp <= 0x9f) ||
      (cp >= 0xe000 && cp <= 0xf8ff) ||
      (cp >= 0xfdd0 && cp <= 0xfdef) ||
      cp === 0xfffd ||
      (cp & 0xfffe) === 0xfffe ||
      cp >= 0xf0000
    ) {
      n += 1;
    }
  }
  return n;
}

/** What an old recognizer commonly makes of "the", "and", and a few neighbors. */
const TELLTALE_WORDS = new Set([
  'ttie',
  'tlie',
  'tbe',
  'thc',
  'tbat',
  'tliat',
  'ancl',
  'witli',
  'wilh',
  'whicb',
  'wbich',
  'rnay',
  'oflhe',
  'ofthe',
  'inthe',
  'tothe',
]);

/** "requestecl" for "requested": almost no English word ends in "ecl". */
const TELLTALE_ENDING = /^[a-z]{3,}ecl$/;
/** "oflnsanity": no English word starts with "ofl". */
const TELLTALE_START = /^ofl[a-z]/;

/** Allele and marker names from DNA reports: the D#S### family, plus upper-case names such as TH01, which need no special case. */
const MARKER_SHAPE = /^D\d{1,2}S\d{2,5}$/i;

const ORDINAL_OR_UNIT = /^\d+(\.\d+)?(st|nd|rd|th|am|pm|mg|kg|ml|mm|cm|km|lb|lbs|oz|ft|hz|gb|mb|kb|x|k|m)$/i;
const HEX = /^(0x[0-9a-f]+|[0-9a-f]{6,})$/i;
/** What a recognizer makes of a lone digit or letter I, l, O: the confusable characters only. */
const CONFUSABLE_ONLY = /^[IlO01]{3,4}$/;
const URLISH = /@|:\/\/|^www\.|\.(com|org|net|gov|edu|us|io)(\/|$)|\//i;
const CONTRACTION_ENDINGS = new Set(['s', 't', 'd', 'm', 'll', 're', 've']);
const APOSTROPHE_WORDS = new Set(["ma'am", "y'all", "o'clock", "ne'er", "e'er", "ol'"]);

/** A digit run, a lone I, l or O, then another digit run: "20 I 7" for "2017". */
const SPLIT_YEAR = /(?<![A-Za-z0-9])\d{1,4} [IlO] \d{1,4}(?![A-Za-z0-9])/g;

type Kind = 'scan' | 'mixed' | 'long' | 'vowel' | 'punct';

const isAllCaps = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();

function mixesLettersAndDigits(core: string): boolean {
  if (!/[A-Za-z]/.test(core) || !/\d/.test(core)) return false;
  if (CONFUSABLE_ONLY.test(core)) return true;
  // Inner punctuation marks an id, date, time, money, section number or version, not a garbled word.
  if (/[^A-Za-z0-9]/.test(core)) return false;
  if (core.length <= 3 || ORDINAL_OR_UNIT.test(core) || HEX.test(core) || MARKER_SHAPE.test(core)) return false;
  // Bates numbers, case numbers, and marker names are upper case; a word with lower-case letters and digits is not.
  return /[a-z]/.test(core);
}

function badApostrophe(part: string): boolean {
  const m = /^([A-Za-z]+)['’`]([A-Za-z]+)$/.exec(part);
  if (!m) return false;
  const [, before, after] = m;
  if (APOSTROPHE_WORDS.has(part.toLowerCase().replace('’', "'"))) return false;
  if (CONTRACTION_ENDINGS.has(after.toLowerCase())) return false;
  if (before.length === 1) return false;
  if (/^[A-Z]/.test(after)) return false;
  return true;
}

/** The first way a word looks wrongly read, or null when it looks fine. */
function oddness(token: string): Kind | null {
  const core = token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  if (!/[A-Za-z0-9]/.test(core)) return null;
  if (mixesLettersAndDigits(core)) return 'mixed';
  const urlish = URLISH.test(core);
  for (const part of core.split(/[^A-Za-z'’`]+/)) {
    const lower = part.toLowerCase();
    if (TELLTALE_WORDS.has(lower) || TELLTALE_ENDING.test(lower) || TELLTALE_START.test(lower)) return 'scan';
    if (urlish) continue;
    if (part.length >= LONG_WORD && !part.includes("'")) return 'long';
    if (badApostrophe(part)) return 'punct';
    if (
      part.length >= 4 &&
      /^[A-Za-z]+$/.test(part) &&
      !isAllCaps(part) &&
      !/[a-z][A-Z]/.test(part) &&
      !/[aeiouy]/i.test(part)
    ) {
      return 'vowel';
    }
  }
  // A mark in the middle of lowercase letters, such as the "|" in "t|e".
  if (!urlish && /[a-z][|!*^~\\;][a-z]/.test(core)) return 'punct';
  return null;
}

const share = (count: number, total: number) => {
  const pct = (100 * count) / total;
  return pct < 1 ? 'under 1%' : `${Math.round(pct)}%`;
};

/**
 * Decides whether a PDF page's own text layer is too unreliable to trust. Old scans often carry a layer
 * from a poor recognizer: "ttie" for "the", "June2017", an apostrophe in the middle of a word, or a symbol
 * that is not text where a word was split at a line end. Any character that is not text is a strong sign on
 * its own. Otherwise the share of odd words decides, and a few odd words in a long clean page, or one in a
 * short one, are left alone. Real forms of letters mixed with digits (ordinals, case numbers, Bates numbers,
 * DNA marker names, emails, web addresses, money, dates) and real contractions are not counted.
 */
export function suspectTextLayer(text: string): TextLayerScore {
  const nonText = countNonText(text);
  const counts: Record<Kind, number> = { scan: 0, mixed: 0, long: 0, vowel: 0, punct: 0 };
  const tokens = text.split(/\s+/).filter((t) => /[A-Za-z0-9]/.test(t));
  for (const t of tokens) {
    const kind = oddness(t);
    if (kind) counts[kind] += 1;
  }
  counts.mixed += (text.match(SPLIT_YEAR) ?? []).length;
  const odd = counts.scan + counts.mixed + counts.long + counts.vowel + counts.punct;

  const judged = Math.max(tokens.length, MIN_WORDS_JUDGED);
  let oddScore = Math.min(1, odd / judged / ODD_SHARE_FOR_ONE);
  if (odd < MIN_ODD_WORDS) oddScore = Math.min(oddScore, SUSPECT_AT - 0.1);
  const nonTextScore = nonText === 0 ? 0 : Math.min(1, SUSPECT_AT + 0.1 * (nonText - 1));
  const score = Math.round(Math.max(oddScore, nonTextScore) * 100) / 100;
  const suspect = score >= SUSPECT_AT;
  if (!suspect) return { score, suspect, reasons: [] };

  const total = Math.max(tokens.length, 1);
  const reasons: string[] = [];
  if (nonText > 0)
    reasons.push(nonText === 1 ? '1 character that is not text' : `${nonText} characters that are not text`);
  if (counts.scan > 0) reasons.push(`${share(counts.scan, total)} of words look like common scanning mistakes`);
  if (counts.mixed > 0) reasons.push(`${share(counts.mixed, total)} of words mix letters and digits`);
  if (counts.long > 0) reasons.push(`${share(counts.long, total)} of words are run together`);
  if (counts.vowel > 0) reasons.push(`${share(counts.vowel, total)} of words have no vowels`);
  if (counts.punct > 0) reasons.push(`${share(counts.punct, total)} of words have stray punctuation inside them`);
  return { score, suspect, reasons };
}
