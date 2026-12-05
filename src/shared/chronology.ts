import type { Fact } from './types';

/**
 * Dates in the chronology. A fact's date is as precise as the documents give it, written one way:
 * "2019", "2019-03", "2019-03-04" or "2019-03-04T14:30". Written so, the dates sort as text: a year
 * comes before the months in it, and a month before its days.
 */

export const FACT_DATE_HINT =
  'A year (2019), a month (2019-03) or a day (2019-03-04). Add a time as 2019-03-04 14:30 when the documents give one.';

/** The forms a date is written in, for a field's hint and its correction. */
export const FACT_DATE_FORMS = '2019, 2019-03 or 2019-03-04';

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const daysIn = (year: number, month: number) =>
  month === 2
    ? year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      ? 29
      : 28
    : [4, 6, 9, 11].includes(month)
      ? 30
      : 31;

const two = (n: number) => String(n).padStart(2, '0');

/** A date as it is kept, from what a person or the assistant wrote; null when it is not a date in one of the forms. */
export function normalFactDate(text: string): string | null {
  const m = text.trim().match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const year = Number(y);
  if (year < 1) return null;
  if (mo === undefined) return y;
  const month = Number(mo);
  if (month < 1 || month > 12) return null;
  if (d === undefined) return `${y}-${two(month)}`;
  const day = Number(d);
  if (day < 1 || day > daysIn(year, month)) return null;
  if (h === undefined) return `${y}-${two(month)}-${two(day)}`;
  const hour = Number(h);
  const minute = Number(mi);
  if (hour > 23 || minute > 59) return null;
  return `${y}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}`;
}

/** "2019", "March 2019", "March 4, 2019", "March 4, 2019 at 14:30". */
export function factDateLabel(date: string): string {
  const [ymd, time] = date.split('T');
  const [y, m, d] = ymd.split('-');
  if (!m) return y;
  const month = MONTHS[Number(m) - 1] ?? m;
  if (!d) return `${month} ${y}`;
  return `${month} ${Number(d)}, ${y}${time ? ` at ${time}` : ''}`;
}

/** When a fact happened, in words: its date, the end of its period, and "About" when the documents hedge. */
export function factWhen(f: Pick<Fact, 'date' | 'until' | 'approximate'>): string {
  const span = f.until ? `${factDateLabel(f.date)} to ${factDateLabel(f.until)}` : factDateLabel(f.date);
  return f.approximate ? `About ${span}` : span;
}

/**
 * The day a fact happened on, when it is one exact day ("2005-11-05", with or without a time); null for a year, a
 * month, a period or a date the documents hedge, which are always said in full.
 */
export function factDay(f: Pick<Fact, 'date' | 'until' | 'approximate'>): string | null {
  return !f.until && !f.approximate && /^\d{4}-\d{2}-\d{2}/.test(f.date) ? f.date.slice(0, 10) : null;
}

/**
 * When a fact happened, said against the fact before it: on the same day, only its time ("08:00"), or nothing when it
 * has none; otherwise in full, as `factWhen` says it.
 */
export function factWhenAfter(
  f: Pick<Fact, 'date' | 'until' | 'approximate'>,
  before: Pick<Fact, 'date' | 'until' | 'approximate'> | undefined,
): { text: string; sameDay: boolean } {
  const day = factDay(f);
  // The fact before named the day even when it hedged ("About November 5, 2005"); a period names no single day.
  const dayBefore = before && !before.until && /^\d{4}-\d{2}-\d{2}/.test(before.date) ? before.date.slice(0, 10) : null;
  if (day && dayBefore === day) return { text: f.date.split('T')[1] ?? '', sameDay: true };
  return { text: factWhen(f), sameDay: false };
}

/** Earliest first; a fact with the same date and a longer period after a shorter one, then in the order recorded. */
export function compareFacts(a: Fact, b: Fact): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.until ?? a.date).localeCompare(b.until ?? b.date) ||
    a.createdAt.localeCompare(b.createdAt)
  );
}

const DAY = 86_400_000;

/** Milliseconds at a moment in UTC, for any year (Date.UTC reads 0 to 99 as 1900 to 1999). */
function utc(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const t = new Date(0);
  t.setUTCFullYear(year, month - 1, day);
  t.setUTCHours(hour, minute, 0, 0);
  return t.getTime();
}

/** The first and the last moment a date can mean: all of 2019 for "2019", all of March for "2019-03". */
export function factDateBounds(date: string): [number, number] {
  const [ymd, time] = date.split('T');
  const [y, m, d] = ymd.split('-').map(Number);
  if (!m) return [utc(y, 1, 1), utc(y + 1, 1, 1) - 1];
  if (!d) return [utc(y, m, 1), utc(y, m + 1, 1) - 1];
  if (!time) return [utc(y, m, d), utc(y, m, d + 1) - 1];
  const [h, mi] = time.split(':').map(Number);
  const at = utc(y, m, d, h, mi);
  return [at, at];
}

export interface ChronologyGap {
  /** The fact the gap comes after, and the one it ends at. */
  afterId: string;
  beforeId: string;
  /** The dates on either side, as kept: the latest end so far, and the next fact's date. */
  from: string;
  to: string;
  days: number;
}

/**
 * Stretches of time with nothing on record: longer than a month, and at least three times the usual space
 * between one fact and the next in this chronology. It says something about the record, not the world:
 * nothing may have happened, or nothing was found or added. Give the facts in date order.
 */
export function chronologyGaps(facts: Fact[]): ChronologyGap[] {
  if (facts.length < 3) return [];
  const spaces: { i: number; days: number; from: string }[] = [];
  let end = factDateBounds(facts[0].until ?? facts[0].date)[1];
  let endDate = facts[0].until ?? facts[0].date;
  for (let i = 1; i < facts.length; i++) {
    const [start] = factDateBounds(facts[i].date);
    spaces.push({ i, days: Math.max(0, (start - end) / DAY), from: endDate });
    const [, thisEnd] = factDateBounds(facts[i].until ?? facts[i].date);
    if (thisEnd > end) {
      end = thisEnd;
      endDate = facts[i].until ?? facts[i].date;
    }
  }
  const sorted = spaces.map((s) => s.days).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const threshold = Math.max(31, 3 * median);
  return spaces
    .filter((s) => s.days > threshold)
    .map((s) => ({
      afterId: facts[s.i - 1].id,
      beforeId: facts[s.i].id,
      from: s.from,
      to: facts[s.i].date,
      days: Math.round(s.days),
    }));
}

export interface ChronologyConflict {
  /** The two facts, the earlier first. */
  a: string;
  b: string;
  /** "date": they read as one event, dated apart. "figure": as one event at one time, with different amounts. */
  kind: 'date' | 'figure';
  /** For "figure": the amounts each gives that the other does not. */
  figures?: [string[], string[]];
}

const STOP = new Set(
  'the and for with that this from was were has have had are not but its his her their them they into onto upon about after before than then which who whom whose when where what will would shall should could been being also only same such each any all its our your there here over under between'.split(
    ' ',
  ),
);
const MONTH_WORDS =
  /^(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)$/;

/** The words a statement is about: not small words, months, or numbers. */
function topic(statement: string): Set<string> {
  return new Set(
    (statement.toLowerCase().match(/\p{L}[\p{L}'-]+/gu) ?? []).filter(
      (w) => w.length >= 3 && !STOP.has(w) && !MONTH_WORDS.test(w),
    ),
  );
}

/** The amounts a statement gives: "4,500", "€1.2m", "30 days" stay as written, without their grouping. */
function figures(statement: string): string[] {
  return [
    ...new Set(
      (statement.match(/(?:[$€£]\s?)?\d[\d,.]*(?:\s?(?:k|m|bn|million|thousand|%))?/gi) ?? [])
        .map((f) => f.replace(/[,\s]/g, '').toLowerCase())
        .filter((f) => !/^(19|20)\d{2}$/.test(f)),
    ),
  ];
}

/**
 * Facts that may contradict each other: two whose statements share most of what they are about (at least four
 * words, and most of each) but are dated apart, or dated alike but give different amounts. A lead for a person to
 * read, not a finding: two such facts may be two events, or the documents may disagree. Rejected facts are left out.
 */
export function chronologyConflicts(facts: Fact[]): ChronologyConflict[] {
  const live = facts.filter((f) => f.status !== 'rejected').slice(0, 3000);
  const read = live.map((f) => ({
    f,
    topic: topic(f.statement),
    figures: figures(f.statement),
    bounds: [factDateBounds(f.date)[0], factDateBounds(f.until ?? f.date)[1]] as [number, number],
  }));
  // Only two facts that share at least four words can be about one event, so each fact is compared only with those it
  // shares a word with, counted through a list of the facts each word is in, rather than with every other fact: a
  // chronology of 600 facts is 180,000 pairs, which held the window for a tenth of a second.
  const withWord = new Map<string, number[]>();
  read.forEach((x, i) => {
    for (const w of x.topic) (withWord.get(w) ?? withWord.set(w, []).get(w)!).push(i);
  });
  const sharedWith = new Int32Array(read.length);
  const out: ChronologyConflict[] = [];
  for (let i = 0; i < read.length; i++) {
    const x = read[i];
    const met: number[] = [];
    for (const w of x.topic)
      for (const j of withWord.get(w)!) {
        if (j <= i) continue;
        if (sharedWith[j]++ === 0) met.push(j);
      }
    // In the order of the facts, as comparing every pair gave them.
    met.sort((a, b) => a - b);
    for (const j of met) {
      const shared = sharedWith[j];
      sharedWith[j] = 0;
      const y = read[j];
      const union = x.topic.size + y.topic.size - shared;
      if (shared < 4 || shared / union < 0.6) continue;
      const [first, second] = compareFacts(x.f, y.f) <= 0 ? [x, y] : [y, x];
      const apart = x.bounds[1] < y.bounds[0] || y.bounds[1] < x.bounds[0];
      if (apart) {
        out.push({ a: first.f.id, b: second.f.id, kind: 'date' });
        continue;
      }
      const onlyA = first.figures.filter((n) => !second.figures.includes(n));
      const onlyB = second.figures.filter((n) => !first.figures.includes(n));
      if (onlyA.length && onlyB.length)
        out.push({ a: first.f.id, b: second.f.id, kind: 'figure', figures: [onlyA, onlyB] });
    }
  }
  return out;
}

/** "45 days", "about 7 months", "about 3 years". */
export function gapLength(days: number): string {
  if (days < 60) return `${days} days`;
  if (days < 730) return `about ${Math.round(days / 30.44)} months`;
  return `about ${Math.round(days / 365.25)} years`;
}

/** Names or labels from a list someone typed: split at commas, trimmed, empties and repeats dropped. */
export function splitList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const item = part.replace(/\s+/g, ' ').trim();
    if (item && !seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase());
      out.push(item);
    }
  }
  return out;
}
