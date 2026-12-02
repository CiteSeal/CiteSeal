import { FACT_DATE_FORMS, factDateBounds, normalFactDate } from '../shared/chronology';
import { clip } from '../shared/text';
import type { Fact, FactInput } from '../shared/types';

/** What a fact says, checked and tidied the same way whoever writes it: a person, or the assistant. */

export const MAX_STATEMENT = 1000;
const MAX_NAMES = 30;
const MAX_NAME = 120;

type Fields = Pick<FactInput, 'date' | 'until' | 'approximate' | 'statement' | 'people' | 'issues'>;

/** Names or labels: trimmed, without empties or repeats (whatever the capitals), each of a sensible length. */
function names(list: string[] | undefined, what: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list ?? []) {
    const item = raw.replace(/\s+/g, ' ').trim();
    if (!item || seen.has(item.toLowerCase())) continue;
    if (item.length > MAX_NAME)
      throw new Error(`"${clip(item, 40)}" is too long for ${what}: keep each under ${MAX_NAME} characters.`);
    seen.add(item.toLowerCase());
    out.push(item);
  }
  if (out.length > MAX_NAMES) throw new Error(`A fact takes up to ${MAX_NAMES} ${what}.`);
  return out;
}

/** A date that could not be read, and how to write it. */
const unread = (text: string) =>
  `"${clip(text, 40)}" is not a date the chronology can read. Write it as ${FACT_DATE_FORMS}, with a time as 2019-03-04 14:30 if the documents give one.`;

/** The fields of a fact as they are kept, or an error saying in plain words what is wrong with them. */
export function factFields(
  input: Fields,
): Pick<Fact, 'date' | 'until' | 'approximate' | 'statement' | 'people' | 'issues'> {
  const date = normalFactDate(input.date ?? '');
  if (!date) throw new Error(unread(input.date ?? ''));
  let until: string | undefined;
  if (input.until?.trim()) {
    const end = normalFactDate(input.until);
    if (!end) throw new Error(unread(input.until));
    if (factDateBounds(end)[1] < factDateBounds(date)[0]) throw new Error('The end of the period is before its start.');
    if (end !== date) until = end;
  }
  const statement = input.statement.replace(/[ \t]+/g, ' ').trim();
  if (!statement) throw new Error('Say what happened.');
  if (statement.length > MAX_STATEMENT)
    throw new Error(`Say what happened in under ${MAX_STATEMENT} characters; it has ${statement.length}.`);
  return {
    date,
    ...(until ? { until } : {}),
    ...(input.approximate ? { approximate: true } : {}),
    statement,
    people: names(input.people, 'people'),
    issues: names(input.issues, 'issues'),
  };
}

/** What the audit log keeps of a fact when it is recorded: enough to read it without the project's records. */
export function factDetail(f: Fact): Record<string, unknown> {
  return {
    factId: f.id,
    date: f.date,
    ...(f.until ? { until: f.until } : {}),
    ...(f.approximate ? { approximate: true } : {}),
    statement: clip(f.statement, 300),
    ...(f.people.length ? { people: f.people } : {}),
    ...(f.issues.length ? { issues: f.issues } : {}),
    citations: f.citations.map((c) => ({ evidenceId: c.evidenceId, sha256: c.sha256, page: c.page })),
  };
}

/** The same event already in the chronology: the same date and one of the same quotations. */
export function sameFact(a: Pick<Fact, 'date' | 'citations'>, b: Pick<Fact, 'date' | 'citations'>): boolean {
  if (a.date !== b.date) return false;
  const quoted = new Set(
    a.citations.map((c) => `${c.evidenceId}\u0000${c.page}\u0000${c.quote.replace(/\s+/g, ' ').trim()}`),
  );
  return b.citations.some((c) =>
    quoted.has(`${c.evidenceId}\u0000${c.page}\u0000${c.quote.replace(/\s+/g, ' ').trim()}`),
  );
}
