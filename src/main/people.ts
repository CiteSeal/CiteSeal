import { nameKey, namesOf } from '../shared/people';
import { clip } from '../shared/text';
import type { Person, PersonInput } from '../shared/types';

/** Who's who entries, checked and tidied the same way whoever writes them: a reviewer, or the assistant. */

const MAX_NAME = 200;
const MAX_NAMES = 30;
const MAX_ROLE = 300;
const MAX_NOTE = 4000;

type Fields = Pick<PersonInput, 'name' | 'kind' | 'role' | 'aliases' | 'note'>;

const tidy = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/** The fields of an entry as they are kept, or an error saying in plain words what is wrong with them. */
export function personFields(input: Fields): Pick<Person, 'name' | 'kind' | 'role' | 'aliases' | 'note'> {
  const name = tidy(input.name);
  if (!name) throw new Error('Give the name the documents use.');
  if (name.length > MAX_NAME) throw new Error(`Keep the name under ${MAX_NAME} characters.`);
  if (input.kind !== 'person' && input.kind !== 'organization')
    throw new Error('Say whether this is a person or an organization.');
  const seen = new Set([nameKey(name)]);
  const aliases: string[] = [];
  for (const raw of input.aliases ?? []) {
    const alias = tidy(raw);
    if (!alias || seen.has(nameKey(alias))) continue;
    if (alias.length > MAX_NAME) throw new Error(`"${clip(alias, 40)}" is too long for a name.`);
    seen.add(nameKey(alias));
    aliases.push(alias);
  }
  if (aliases.length > MAX_NAMES) throw new Error(`An entry takes up to ${MAX_NAMES} other names.`);
  const role = tidy(input.role);
  if (role.length > MAX_ROLE) throw new Error(`Say what they are in under ${MAX_ROLE} characters.`);
  const note = (input.note ?? '').trim();
  if (note.length > MAX_NOTE) throw new Error(`Keep the note under ${MAX_NOTE} characters.`);
  return { name, kind: input.kind, ...(role ? { role } : {}), aliases, ...(note ? { note } : {}) };
}

/**
 * Another entry in the project that already has one of these names, so the chronology could not tell the two
 * apart; null when there is none. Rejected entries do not count.
 */
export function nameClash(
  people: Person[],
  projectId: string,
  names: Pick<Person, 'name' | 'aliases'>,
  exceptId?: string,
): string | null {
  for (const n of namesOf(names)) {
    const other = people.find(
      (p) =>
        p.projectId === projectId &&
        p.id !== exceptId &&
        p.status !== 'rejected' &&
        namesOf(p).some((x) => nameKey(x) === nameKey(n)),
    );
    if (other)
      return other.name === n || nameKey(other.name) === nameKey(n)
        ? `${other.name} is already in who's who.`
        : `"${n}" is already a name of ${other.name}.`;
  }
  return null;
}

/** The names that appear in none of the quotations, ignoring capitals and spacing. */
export function namesNotQuoted(names: string[], quotes: string[]): string[] {
  const said = quotes.map(nameKey);
  return names.filter((n) => !said.some((q) => q.includes(nameKey(n))));
}

/** What the audit log keeps of an entry when it is recorded. */
export function personDetail(p: Person): Record<string, unknown> {
  return {
    personId: p.id,
    name: p.name,
    kind: p.kind,
    ...(p.role ? { role: clip(p.role, 200) } : {}),
    ...(p.aliases.length ? { aliases: p.aliases } : {}),
    citations: p.citations.map((c) => ({ evidenceId: c.evidenceId, sha256: c.sha256, page: c.page })),
  };
}
