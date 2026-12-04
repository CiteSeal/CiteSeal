/**
 * A mention inside a comment, reply, finding's text or a message to the assistant: of a document, kept as
 * "@[file name](evidence id)"; of a person on the project, as "@[name](member id)"; of someone in the project's who's
 * who, as "@[name](person id)". It travels wherever the text does (the shared log, the export) and still reads as the
 * name where nothing turns it into a link.
 */

const MENTION = /@\[([^\]\n]+)\]\(((?:ev|mem|per)_[A-Za-z0-9_-]+)\)/g;

export type MentionPart =
  | { text: string }
  | { name: string; evidenceId: string }
  | { name: string; memberId: string }
  | { name: string; personId: string };

export const mentionOf = (target: { id: string; name: string }) =>
  `@[${target.name.replace(/[[\]\n]/g, ' ').trim()}](${target.id})`;

/** The text cut into plain stretches and mentions, in order. */
export function splitMentions(text: string): MentionPart[] {
  const parts: MentionPart[] = [];
  let at = 0;
  for (const m of text.matchAll(MENTION)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index) });
    parts.push(
      m[2].startsWith('mem_')
        ? { name: m[1], memberId: m[2] }
        : m[2].startsWith('per_')
          ? { name: m[1], personId: m[2] }
          : { name: m[1], evidenceId: m[2] },
    );
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** The people a text mentions, by member id, each once. */
export const mentionedMembers = (text: string): string[] => [
  ...new Set(splitMentions(text).flatMap((p) => ('memberId' in p ? [p.memberId] : []))),
];

/** The text with each mention written as just the name, for places that cannot link. */
export const plainMentions = (text: string): string => text.replace(MENTION, '$1');

/** The text as it is typed: each mention written "@name", the way it reads once saved. */
export const shownMentions = (text: string): string => text.replace(MENTION, '@$1');

/** The names a text mentions, with what each one names. */
export const mentionNames = (text: string): Map<string, string> =>
  new Map([...text.matchAll(MENTION)].map((m) => [m[1], m[2]]));

/**
 * Typed text back to its stored form: each "@name" that names something mentioned already becomes that mention
 * again. Longer names go first, so "@Ann Lee" is not taken for "@Ann".
 */
export function storedMentions(shown: string, names: Map<string, string>): string {
  const list = [...names].sort((a, b) => b[0].length - a[0].length);
  if (list.length === 0) return shown;
  const pattern = new RegExp(`@(${list.map(([n]) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  const ids = new Map(list);
  return shown.replace(pattern, (_m, name: string) => mentionOf({ id: ids.get(name)!, name }));
}
