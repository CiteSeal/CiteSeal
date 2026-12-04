// A line of a session's text shown as a search result: Markdown's marks taken off, the words found kept whole.

/**
 * Markdown made into plain words on one line. An asterisk or underscore is a mark only at the edge of a word, so
 * "07_civil_suit" and "2*3" keep theirs; links keep their words, headings, quotes and table rules lose their marks.
 */
export function plainLine(text: string): string {
  return (
    text
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^[ \t]*(?:#{1,6}|>+)[ \t]*/gm, '')
      // A table's rule under its heading, or a line drawn across.
      .replace(/^[ \t|:-]*-{3,}[ \t|:-]*$/gm, '')
      .replace(/`+/g, '')
      .replace(/\|/g, ' ')
      .replace(/(^|[^\p{L}\p{N}])[*_]+(?=[\p{L}\p{N}])/gu, '$1')
      .replace(/([\p{L}\p{N}.,;:!?)])[*_]+(?![\p{L}\p{N}])/gu, '$1')
      .replace(/(^|\s)[*_]{2,}(?=\s|$)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** The words around the first of `words` (already lowercase) in `text`, on one line. */
export function around(text: string, words: string[]): string {
  const flat = plainLine(text);
  const hit = Math.max(0, words.length ? flat.toLowerCase().indexOf(words[0]) : 0);
  const from = Math.max(0, hit - 40);
  const to = Math.min(flat.length, hit + 110);
  return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
}

/** `text` cut into pieces, each marked whether it is one of `words` (lowercase), for the words found to be drawn bold. */
export function markWords(text: string, words: string[]): { text: string; hit: boolean }[] {
  const wanted = [...new Set(words.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!wanted.length) return [{ text, hit: false }];
  const pattern = new RegExp(wanted.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    const i = m.index ?? 0;
    if (i > at) out.push({ text: text.slice(at, i), hit: false });
    out.push({ text: m[0], hit: true });
    at = i + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}
