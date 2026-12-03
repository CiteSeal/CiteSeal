import path from 'node:path';
import JSZip from 'jszip';
import { compoundStreams, isCompoundFile } from './cfb';
import { openEncryptedPackage, PasswordProtected } from './offcrypto';

/**
 * Word documents (.docx, .docm) read as Word shows them, into plain text the assistant can quote:
 *
 * - the main text, a paragraph to a block (each followed by a blank line, as the app has always laid a .docx out, so
 *   an ordinary document reads exactly as before and its sections keep their numbers);
 * - fields as their results, not their codes;
 * - what the file keeps that Word does not show, never run in with the rest: text deleted with changes tracked as
 *   ⟦deleted: …⟧, inserted text as ⟦inserted: …⟧, moved text as ⟦moved from here: …⟧ and ⟦moved here: …⟧, and text
 *   formatted as hidden as ⟦hidden: …⟧;
 * - then, under headings of their own, the footnotes, endnotes, headers and footers, and the comments, each with
 *   its author, its date and the words it is on.
 *
 * A document saved with a password to open is not a zip package but a compound file holding it encrypted; it is read
 * with the first of `passwords` that opens it.
 */

const LOCKED =
  'This Word document is protected with a password, so its text cannot be read. ' +
  'Enter its password on the document screen to read it.';
const NOT_DOCX = 'This file could not be opened as a Word document: it is not a valid .docx.';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9A-Fa-f]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) =>
    e.startsWith('#x')
      ? String.fromCodePoint(parseInt(e.slice(2), 16))
      : e.startsWith('#')
        ? String.fromCodePoint(Number(e.slice(1)))
        : ENTITIES[e],
  );
const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decode(m[2] ?? m[3]) : undefined;
};
/** A w:vanish, w:b and the like is on unless its value says it is off. */
const isOn = (tag: string) => !['0', 'false', 'off'].includes(attr(tag, 'w:val') ?? 'true');

type Kind = 'deleted' | 'inserted' | 'moved from here' | 'moved here' | 'hidden';
const LABEL: Kind[] = ['deleted', 'moved from here', 'inserted', 'moved here', 'hidden'];

/** Text put together a piece at a time, each piece marked with what the file says about it. */
class Writer {
  private parts: { kind: Kind | null; text: string }[] = [];
  /** Which kinds of marked text it holds. */
  readonly found = new Set<Kind>();
  write(text: string, kind: Kind | null): void {
    if (!text) return;
    const last = this.parts[this.parts.length - 1];
    if (last && last.kind === kind) last.text += text;
    else this.parts.push({ kind, text });
  }
  toString(): string {
    return this.parts
      .map(({ kind, text }) => {
        if (!kind) return text;
        if (!text.trim()) return '';
        this.found.add(kind);
        return `⟦${kind}: ${text}⟧`;
      })
      .join('');
  }
}

interface Comment {
  id: string;
  author?: string;
  date?: string;
  text: string;
}

/**
 * A story of the document (its body, a header, the footnotes) read token by token. `onComment` hears the words
 * each comment is on, by the comment's id.
 */
function readStory(
  xml: string,
  opts: { notes?: boolean } = {},
): { text: string; found: Set<Kind>; on: Map<string, string> } {
  const out = new Writer();
  // What the reader is inside: the open elements, by name.
  const open: string[] = [];
  const depth = (name: string) => open.filter((n) => n === name).length;
  let runHidden = false;
  const on = new Map<string, string>();
  const ranges = new Set<string>();
  /** Inside a footnote or endnote of the kind that is only a separator line. */
  let skipNote = false;

  const kind = (): Kind | null =>
    depth('w:del')
      ? 'deleted'
      : depth('w:moveFrom')
        ? 'moved from here'
        : depth('w:ins')
          ? 'inserted'
          : depth('w:moveTo')
            ? 'moved here'
            : runHidden
              ? 'hidden'
              : null;
  const emit = (text: string) => {
    if (skipNote || !text) return;
    // Not read: a field's code, Word's fallback copy of a drawing (its first form is read), and a run's settings.
    if (depth('w:instrText') || depth('w:delInstrText') || depth('mc:Fallback')) return;
    out.write(text, kind());
    for (const id of ranges) on.set(id, (on.get(id) ?? '') + text);
  };

  for (const m of xml.matchAll(/<(\/?)([\w.:-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (m[5] !== undefined) {
      const inside = open[open.length - 1];
      if (inside === 'w:t' || inside === 'w:delText') emit(decode(m[5]));
      continue;
    }
    const [, closing, name, attrs, selfClosing] = m;
    const tag = `<${name}${attrs}>`;
    if (closing) {
      const at = open.lastIndexOf(name);
      if (at >= 0) open.length = at;
      if (name === 'w:p') emit('\n\n');
      if (name === 'w:r') runHidden = false;
      if ((name === 'w:footnote' || name === 'w:endnote') && opts.notes) skipNote = false;
      continue;
    }
    switch (name) {
      case 'w:r':
        runHidden = false;
        break;
      case 'w:vanish':
        // Hidden text: a run's own setting, not a paragraph mark's (w:pPr/w:rPr) or a style's.
        if (open[open.length - 1] === 'w:rPr' && open[open.length - 2] === 'w:r') runHidden = isOn(tag);
        break;
      case 'w:tab':
        if (open[open.length - 1] === 'w:r') emit('\t');
        break;
      case 'w:br':
      case 'w:cr':
        emit('\n');
        break;
      case 'w:noBreakHyphen':
        emit('-');
        break;
      case 'w:commentRangeStart':
        ranges.add(attr(tag, 'w:id') ?? '');
        break;
      case 'w:commentRangeEnd':
        ranges.delete(attr(tag, 'w:id') ?? '');
        break;
      case 'w:footnote':
      case 'w:endnote': {
        const type = attr(tag, 'w:type');
        if (opts.notes)
          skipNote = type === 'separator' || type === 'continuationSeparator' || type === 'continuationNotice';
        break;
      }
    }
    if (!selfClosing) open.push(name);
  }
  const text = out.toString();
  return { text, found: out.found, on };
}

/** The text of a story as it reads once its blank lines are tidied: for notes, headers and comments. */
const tidy = (text: string) =>
  text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

async function relationships(zip: JSZip, part: string): Promise<{ type: string; target: string }[]> {
  const rels = await zip
    .file(path.posix.join(path.posix.dirname(part), '_rels', `${path.posix.basename(part)}.rels`))
    ?.async('string');
  return [...(rels ?? '').matchAll(/<Relationship\b[^>]*>/g)].flatMap((m) => {
    const target = attr(m[0], 'Target');
    if (!target || attr(m[0], 'TargetMode') === 'External') return [];
    const resolved = target.startsWith('/')
      ? target.slice(1)
      : path.posix.normalize(path.posix.join(path.posix.dirname(part), target));
    return [{ type: attr(m[0], 'Type') ?? '', target: resolved }];
  });
}

export async function readDocx(bytes: Buffer, passwords: readonly string[] = []): Promise<string> {
  // A .docx protected with a password is not a zip package but a compound file holding it encrypted.
  if (isCompoundFile(bytes))
    bytes = openEncryptedPackage(
      compoundStreams(bytes, () => new Error(NOT_DOCX)),
      passwords,
      LOCKED,
    );
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error(NOT_DOCX);
  }
  if (zip.file('EncryptedPackage')) throw new PasswordProtected(LOCKED);
  const main =
    (await relationships(zip, '')).find((r) => /\/officeDocument$/.test(r.type))?.target ?? 'word/document.xml';
  const body = await zip.file(main)?.async('string');
  if (!body) throw new Error('This file is not a Word document: it has no document part.');
  const rels = await relationships(zip, main);
  const partsOf = async (type: RegExp) =>
    Promise.all(
      rels
        .filter((r) => type.test(r.type))
        // Headers before footers, then in the order of their numbers.
        .sort(
          (a, b) =>
            Number(/footer$/.test(a.type)) - Number(/footer$/.test(b.type)) ||
            a.target.localeCompare(b.target, undefined, { numeric: true }),
        )
        .map(async (r) => (await zip.file(r.target)?.async('string')) ?? ''),
    );

  const doc = readStory(body);
  const found = new Set(doc.found);
  const story = async (type: RegExp, notes = false) => {
    const texts = (await partsOf(type)).map((xml) => readStory(xml, { notes }));
    for (const t of texts) for (const k of t.found) found.add(k);
    return tidy(
      texts
        .map((t) => tidy(t.text))
        .filter(Boolean)
        .join('\n\n'),
    );
  };
  const footnotes = await story(/\/footnotes$/, true);
  const endnotes = await story(/\/endnotes$/, true);
  const headers = await story(/\/(header|footer)$/);

  const comments: Comment[] = [];
  for (const xml of await partsOf(/\/comments$/))
    for (const m of xml.matchAll(/<w:comment\b([^>]*)>([^]*?)<\/w:comment>/g)) {
      const tag = `<x${m[1]}>`;
      const read = readStory(m[2]);
      for (const k of read.found) found.add(k);
      comments.push({
        id: attr(tag, 'w:id') ?? '',
        author: attr(tag, 'w:author'),
        date: attr(tag, 'w:date')?.slice(0, 16).replace('T', ' '),
        text: tidy(read.text).replace(/\s+/g, ' '),
      });
    }
  const commentLines = comments
    .filter((c) => c.text)
    .map((c) => {
      const on = doc.on.get(c.id)?.replace(/\s+/g, ' ').trim();
      const who = [c.author || 'Someone', c.date].filter(Boolean).join(', ');
      return `${who}${on ? `, on “${on.length > 120 ? `${on.slice(0, 117)}…` : on}”` : ''}: ${c.text}`;
    });

  const kinds = LABEL.filter((k) => found.has(k));
  const note = kinds.length
    ? `This document has ${[
        found.has('deleted') || found.has('inserted') || found.has('moved from here') || found.has('moved here')
          ? 'tracked changes'
          : '',
        found.has('hidden') ? 'hidden text' : '',
      ]
        .filter(Boolean)
        .join(
          ' and ',
        )}. ${kinds.map((k) => `⟦${k}: …⟧`).join(', ')} mark text the file keeps that Word does not show as ordinary text.\n\n`
    : '';
  const extra = [
    footnotes ? `--- Footnotes ---\n${footnotes}` : '',
    endnotes ? `--- Endnotes ---\n${endnotes}` : '',
    headers ? `--- Headers and footers ---\n${headers}` : '',
    commentLines.length ? `--- Comments ---\n${commentLines.join('\n')}` : '',
  ].filter(Boolean);
  return `${note}${doc.text}${extra.length ? `${extra.join('\n\n')}\n` : ''}`;
}
