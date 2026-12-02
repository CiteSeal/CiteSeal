import { compareFacts } from './chronology';
import type { Fact, Person } from './types';

/**
 * Who's who: the people and organizations in a project's documents, and how the names the chronology's facts use
 * are matched to them. A name matches an entry when it is the entry's name or one of its other names, whatever
 * the capitals or spacing. Rejected entries match nothing.
 */

/** A name as it is compared: spacing collapsed, capitals ignored. */
export const nameKey = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Every name of an entry: its own first, then its other names. */
export const namesOf = (p: Pick<Person, 'name' | 'aliases'>) => [p.name, ...p.aliases];

/** Each name of every entry still standing, leading to that entry. */
export function nameIndex(people: Person[]): Map<string, Person> {
  const index = new Map<string, Person>();
  for (const p of people) {
    if (p.status === 'rejected') continue;
    for (const n of namesOf(p)) if (!index.has(nameKey(n))) index.set(nameKey(n), p);
  }
  return index;
}

export interface Appearance {
  /** The facts that name the entry by any of its names, earliest first. Rejected facts are left out. */
  facts: Fact[];
  /** The earliest date and the latest end among them, as kept. */
  first?: string;
  last?: string;
  issues: string[];
  /** The documents those facts quote, by evidence id, with the name each had. */
  documents: { evidenceId: string; name: string }[];
}

/** Where each entry appears in the chronology, by entry id. */
export function appearances(people: Person[], facts: Fact[]): Map<string, Appearance> {
  const index = nameIndex(people);
  const out = new Map<string, Appearance>();
  for (const f of [...facts].filter((x) => x.status !== 'rejected').sort(compareFacts)) {
    const named = new Set(f.people.map((n) => index.get(nameKey(n))).filter((p): p is Person => Boolean(p)));
    for (const p of named) {
      const a = out.get(p.id) ?? { facts: [], issues: [], documents: [] };
      a.facts.push(f);
      a.first ??= f.date;
      const end = f.until ?? f.date;
      if (!a.last || end > a.last) a.last = end;
      for (const i of f.issues) if (!a.issues.includes(i)) a.issues.push(i);
      for (const c of f.citations)
        if (!a.documents.some((d) => d.evidenceId === c.evidenceId))
          a.documents.push({ evidenceId: c.evidenceId, name: c.fileName });
      out.set(p.id, a);
    }
  }
  return out;
}

/** Names the chronology uses that no entry has yet, each with how many facts use it, most used first. */
export function unlistedNames(people: Person[], facts: Fact[]): { name: string; facts: number }[] {
  const index = nameIndex(people);
  const seen = new Map<string, { name: string; facts: number }>();
  for (const f of facts) {
    if (f.status === 'rejected') continue;
    for (const n of new Set(f.people.map(nameKey))) {
      if (!n || index.has(n)) continue;
      const shown = f.people.find((x) => nameKey(x) === n)!;
      const row = seen.get(n) ?? { name: shown.replace(/\s+/g, ' ').trim(), facts: 0 };
      row.facts += 1;
      seen.set(n, row);
    }
  }
  return [...seen.values()].sort((a, b) => b.facts - a.facts || a.name.localeCompare(b.name));
}
