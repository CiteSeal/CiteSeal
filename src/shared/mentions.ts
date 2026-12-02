/**
 * A mention of another document inside a comment or a finding's text. It is kept in the text as
 * "@[file name](evidence id)", so it travels wherever the text does (the shared log, the export)
 * and still reads as the file's name where nothing turns it into a link.
 */

const MENTION = /@\[([^\]\n]+)\]\((ev_[A-Za-z0-9_-]+)\)/g;

export type MentionPart = { text: string } | { name: string; evidenceId: string };

export const mentionOf = (doc: { id: string; name: string }) =>
  `@[${doc.name.replace(/[[\]\n]/g, ' ').trim()}](${doc.id})`;

/** The text cut into plain stretches and mentions, in order. */
export function splitMentions(text: string): MentionPart[] {
  const parts: MentionPart[] = [];
  let at = 0;
  for (const m of text.matchAll(MENTION)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ name: m[1], evidenceId: m[2] });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** The text with each mention written as just the file's name, for places that cannot link. */
export const plainMentions = (text: string): string => text.replace(MENTION, '$1');
