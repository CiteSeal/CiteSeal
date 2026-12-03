import type { MissingDocument } from '../shared/types';

/**
 * Documents the project's documents refer to that the project does not hold: a file named in the text
 * ("Invoice 2023-114.pdf"), or an exhibit, annex, appendix, schedule or attachment by its number or letter
 * ("Exhibit 12", "Annex B"), when no file in the project's folders has that name or that label in its name. Each with
 * where it is mentioned. A lead for a person: the document may be elsewhere, under another name, or not exist.
 */

export interface ReadText {
  evidenceId: string;
  name: string;
  unit: string;
  pages: string[];
}

const EXT = 'pdf|docx?|xlsx?|xlsm|pptx?|msg|eml|mbox|csv|txt|rtf|odt|ods|zip|jpe?g|png|tiff?|heic|mp4|mov|mp3|wav|m4a';
/** A file name: up to five words, the last ending in a known extension. */
const FILE = new RegExp(
  `(?<![\\p{L}\\p{N}_.-])((?:[\\p{L}\\p{N}_&'#-]+[ _.-]){0,4}[\\p{L}\\p{N}_&'#-]+\\.(?:${EXT}))(?![\\p{L}\\p{N}])`,
  'giu',
);
/** Words a sentence puts before a file name that are not part of it. */
const LEADING =
  /^(?:(?:see|the|a|an|attached|enclosed|please|find|file|document|in|of|and|our|your|its|from|to|at|per|under|copy|named|called|as|is|was|re|fw|fwd|anexo|em|no|na|do|da|le|la|el|der|die|das)\s+)+/i;
const LABEL =
  /\b(Exhibit|Ex\.|Annex|Appendix|Schedule|Attachment|Enclosure|Anexo|Annexe|Anlage)\s+(\d{1,4}[A-Z]?|[A-Z]{1,2})\b/g;

const near = (page: string, at: number, len: number) =>
  `${at > 60 ? '…' : ''}${page
    .slice(Math.max(0, at - 60), at + len + 60)
    .replace(/\s+/g, ' ')
    .trim()}${at + len + 60 < page.length ? '…' : ''}`;

/** A label as a file's name may carry it: "Exhibit 12" as "Ex 12", "Exhibit_012", "PX-12". */
function labelIn(fileName: string, word: string, id: string): boolean {
  const kinds = /^ex/i.test(word) ? 'ex(?:hibit)?|px|dx' : word.replace(/\.$/, '').toLowerCase();
  return new RegExp(`(^|[^a-z0-9])(${kinds})[\\s._-]*0*${id}([^a-z0-9]|$)`, 'i').test(fileName.replace(/\.[^.]+$/, ''));
}

export function missingDocuments(texts: ReadText[], known: string[]): MissingDocument[] {
  const names = known.map((n) => n.toLowerCase());
  const found = new Map<string, MissingDocument>();
  const add = (
    key: string,
    reference: string,
    kind: MissingDocument['kind'],
    t: ReadText,
    p: number,
    at: number,
    len: number,
  ) => {
    let m = found.get(key);
    if (!m) {
      m = { reference, kind, mentions: [] };
      found.set(key, m);
    }
    if (m.mentions.length < 20 && !m.mentions.some((x) => x.evidenceId === t.evidenceId && x.page === p + 1))
      m.mentions.push({
        evidenceId: t.evidenceId,
        name: t.name,
        unit: t.unit,
        page: p + 1,
        snippet: near(t.pages[p], at, len),
      });
  };
  for (const t of texts)
    for (const [p, page] of t.pages.entries()) {
      for (const m of page.matchAll(FILE)) {
        const name = m[1].replace(LEADING, '').trim();
        const lower = name.toLowerCase();
        if (name.length < 5 || lower === t.name.toLowerCase()) continue;
        // Held under that name, or under a longer one that ends with it (a name cut at a line break, or a path).
        if (names.some((n) => n === lower || n.endsWith(lower) || lower.endsWith(` ${n}`) || lower.endsWith(`/${n}`)))
          continue;
        add(`file:${lower}`, name, 'file', t, p, m.index + m[0].indexOf(m[1]), m[1].length);
      }
      for (const m of page.matchAll(LABEL)) {
        const [, word, id] = m;
        // A document's own stamp ("EXHIBIT 12" on the exhibit itself) is not a reference to another.
        if (labelIn(t.name, word, id)) continue;
        if (known.some((n) => labelIn(n, word, id))) continue;
        const reference = `${word.replace(/\.$/, '') === 'Ex' ? 'Exhibit' : word.replace(/\.$/, '')} ${id}`;
        add(`label:${reference.toLowerCase()}`, reference, 'label', t, p, m.index, m[0].length);
      }
    }
  return [...found.values()].sort(
    (a, b) =>
      b.mentions.length - a.mentions.length || a.reference.localeCompare(b.reference, undefined, { numeric: true }),
  );
}
