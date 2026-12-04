import { splitMentions } from './mentions';
import { clock } from './time';
import type { FileLink, FileMention } from './types';

/**
 * A text that may mention documents, and the documents it is written on. A highlight's comment is on the document
 * marked; a finding is on each document it quotes, or on the one it is about as a whole.
 */
export interface MentionSource {
  where: FileMention['where'];
  id: string;
  text: string;
  on: { evidenceId: string; page?: number; atSeconds?: number }[];
  by: string;
  at: string;
}

/** The id a link worked out from mentions carries: the same for the same two files every time. */
export const mentionLinkId = (from: string, to: string) => `mention:${from}→${to}`;

export const isMentionLink = (link: Pick<FileLink, 'mentions'>): boolean => link.mentions !== undefined;

/**
 * The links that mentions make between files: one for each file that mentions another, carrying every place it does.
 * `fileKeyOf` says which file a document belongs to, or null for a document the project does not have. A mention
 * of the file the text is written on is no link. Nothing here is stored; it is worked out again from the texts.
 */
export function deriveMentionLinks(
  projectId: string,
  sources: MentionSource[],
  fileKeyOf: (evidenceId: string) => string | null,
): FileLink[] {
  const links = new Map<string, FileLink>();
  for (const source of sources) {
    // Cheap first: most texts mention nothing, and a project may hold thousands of them.
    if (!source.text.includes('@[')) continue;
    const targets = new Set<string>();
    for (const part of splitMentions(source.text)) {
      if (!('evidenceId' in part)) continue;
      const key = fileKeyOf(part.evidenceId);
      if (key) targets.add(key);
    }
    if (targets.size === 0) continue;
    // One place for each file the text is written on, the first it names.
    const writtenOn = new Map<string, MentionSource['on'][number]>();
    for (const place of source.on) {
      const key = fileKeyOf(place.evidenceId);
      if (key && !writtenOn.has(key)) writtenOn.set(key, place);
    }
    for (const [from, place] of writtenOn) {
      for (const to of targets) {
        if (to === from) continue;
        const id = mentionLinkId(from, to);
        const link: FileLink = links.get(id) ?? {
          id,
          projectId,
          from,
          to,
          relation: 'mentions',
          by: source.by,
          at: source.at,
          mentions: [],
        };
        link.mentions!.push({
          where: source.where,
          id: source.id,
          evidenceId: place.evidenceId,
          ...(place.page !== undefined ? { page: place.page } : {}),
          ...(place.atSeconds !== undefined ? { atSeconds: place.atSeconds } : {}),
          by: source.by,
          at: source.at,
        });
        links.set(id, link);
      }
    }
  }
  for (const link of links.values()) {
    link.mentions!.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    link.by = link.mentions![0].by;
    link.at = link.mentions![0].at;
  }
  return [...links.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Where a mention is written, in a few words: "a highlight on page 3", "a finding about the whole document". */
export function mentionPlace(m: Pick<FileMention, 'where' | 'page' | 'atSeconds'>): string {
  const kind = { highlight: 'a highlight', reply: 'a reply', finding: 'a finding', frame: 'a note on a frame' }[
    m.where
  ];
  if (m.page !== undefined) return `${kind} on page ${m.page}`;
  if (m.atSeconds !== undefined) return `${kind}${m.where === 'reply' ? ' on a frame' : ''} at ${clock(m.atSeconds)}`;
  return m.where === 'finding' ? 'a finding about the whole document' : kind;
}

/** The same, for a sentence that begins with it: "A highlight on page 3". */
export const mentionPlaceCapital = (m: Pick<FileMention, 'where' | 'page' | 'atSeconds'>): string => {
  const text = mentionPlace(m);
  return text[0].toUpperCase() + text.slice(1);
};

/** What takes a mention link away, in a few words, where it has no remove button. */
export const MENTION_REMOVAL = 'Edit the comment or finding to remove it.';
