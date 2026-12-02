import type { FileNote } from '../../shared/types';

// Which files the list shows for the filters that are set. No drawing here, so it is tested on its own.

export type Either = 'any' | 'yes' | 'no';
export interface Filters {
  tags: string[];
  /** Whether a file must carry every chosen tag, rather than any one of them. */
  everyTag: boolean;
  categories: string[];
  /** YYYY-MM-DD, or empty. */
  from: string;
  to: string;
  dated: Either;
  labeled: Either;
  tagged: Either;
}
export const NO_FILTERS: Filters = {
  tags: [],
  everyTag: false,
  categories: [],
  from: '',
  to: '',
  dated: 'any',
  labeled: 'any',
  tagged: 'any',
};

/** How many of the panel's filters are set; the tags have their own control. */
export const activeAdvanced = (m: Filters) =>
  (m.categories.length > 0 ? 1 : 0) +
  (m.from || m.to ? 1 : 0) +
  (m.dated !== 'any' ? 1 : 0) +
  (m.labeled !== 'any' ? 1 : 0) +
  (m.tagged !== 'any' ? 1 : 0);

export const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Each value with how often it occurs, most used first. */
export function tally(values: string[]): [string, number][] {
  const n = new Map<string, number>();
  for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** The first and last day a partial date ("2024", "2024-03", "2024-03-14") can stand for. */
export function firstDay(date: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(date.trim());
  return m ? `${m[1]}-${m[2] ?? '01'}-${m[3] ?? '01'}` : '';
}
export function lastDay(date: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(date.trim());
  if (!m) return '';
  if (m[3]) return `${m[1]}-${m[2]}-${m[3]}`;
  if (m[2]) return `${m[1]}-${m[2]}-${String(new Date(Number(m[1]), Number(m[2]), 0).getDate()).padStart(2, '0')}`;
  return `${m[1]}-12-31`;
}

export function passes(f: FileNote, m: Filters): boolean {
  if (m.tags.length && !(m.everyTag ? m.tags.every((t) => f.tags.includes(t)) : m.tags.some((t) => f.tags.includes(t))))
    return false;
  if (m.categories.length && !(f.category && m.categories.includes(f.category))) return false;
  if (m.labeled !== 'any' && (m.labeled === 'yes') !== Boolean(f.updatedAt)) return false;
  if (m.tagged !== 'any' && (m.tagged === 'yes') !== f.tags.length > 0) return false;
  const first = f.authoredAt ? firstDay(f.authoredAt) : '';
  if (m.dated !== 'any' && (m.dated === 'yes') !== Boolean(first)) return false;
  if (m.from || m.to) {
    // A file dated only "2024" is within a range that touches any day of 2024.
    if (!first || !f.authoredAt) return false;
    if (m.from && lastDay(f.authoredAt) < m.from) return false;
    if (m.to && first > m.to) return false;
  }
  return true;
}
