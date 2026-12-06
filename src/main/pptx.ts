import path from 'node:path';
import JSZip from 'jszip';
import { compoundStreams, isCompoundFile, type OfficeFile } from './cfb';
import { PasswordProtected } from './offcrypto';
import { decodeEntities, rawAttr, resolveTarget } from './ooxml';

/**
 * PowerPoint presentations (.pptx, .pptm, .ppsx) read as the slides show them, a slide to a unit, in the order of the
 * slide show:
 *
 * - the words on the slide, shape by shape in the order the file lays them down (the title first, as PowerPoint puts
 *   it), a paragraph to a line; a table as its rows, cells separated by tabs; a picture by its description where it
 *   has one ("[Picture: …]"); the slide number placeholder left out;
 * - a slide hidden from the slide show says so on its first line;
 * - then, under headings of their own, its speaker notes and its comments, each comment with its author and date.
 *
 * A presentation saved with a password to open is a compound file holding it encrypted: it is read once opened
 * (`openProtected`), and until then the reader says it is protected.
 */

const NOT_PPTX = 'This file could not be opened as a PowerPoint presentation: it is not a valid .pptx.';

const attr = (tag: string, name: string): string | undefined => {
  const value = rawAttr(tag, name);
  return value === undefined ? undefined : decodeEntities(value);
};

async function relationships(zip: JSZip, part: string): Promise<{ id: string; type: string; target: string }[]> {
  const rels = await zip
    .file(path.posix.join(path.posix.dirname(part), '_rels', `${path.posix.basename(part)}.rels`))
    ?.async('string');
  return [...(rels ?? '').matchAll(/<Relationship\b[^>]*>/g)].flatMap((m) => {
    const target = attr(m[0], 'Target');
    if (!target || attr(m[0], 'TargetMode') === 'External') return [];
    return [{ id: attr(m[0], 'Id') ?? '', type: attr(m[0], 'Type') ?? '', target: resolveTarget(part, target) }];
  });
}

/** The paragraphs of a text body (a shape's, a cell's, a comment's), a paragraph to a line, line breaks kept. */
function paragraphs(xml: string): string {
  const out: string[] = [];
  for (const p of xml.matchAll(/<a:p\b[^>]*?(?:\/>|>([^]*?)<\/a:p>)/g)) {
    let line = '';
    for (const t of (p[1] ?? '').matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>|<a:br\b[^>]*\/>|<a:tab\b[^>]*\/>/g))
      line += t[1] !== undefined ? decodeEntities(t[1]) : t[0].startsWith('<a:br') ? '\n' : '\t';
    out.push(line.replace(/[ \u00a0]+$/g, ''));
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** What a placeholder is for, from its shape: "title", "body", "sldNum"; undefined for a shape that is not one. */
const placeholder = (shape: string) => {
  const ph = /<p:ph\b[^>]*>/.exec(shape)?.[0];
  return ph ? (attr(ph, 'type') ?? 'body') : undefined;
};

/** A table's rows, its cells separated by tabs and the lines within a cell run together. */
function table(xml: string): string {
  return [...xml.matchAll(/<a:tr\b[^>]*>([^]*?)<\/a:tr>/g)]
    .map((row) =>
      [...row[1].matchAll(/<a:tc\b[^>]*?(?:\/>|>([^]*?)<\/a:tc>)/g)]
        .map((cell) => paragraphs(cell[1] ?? '').replace(/\s*\n\s*/g, ' '))
        .join('\t'),
    )
    .filter((row) => row.trim())
    .join('\n');
}

/** The words of a slide or notes page, shape by shape, leaving out the placeholders in `skip`. */
function slideText(xml: string, keep: (type: string | undefined) => boolean): string {
  const parts: string[] = [];
  // Shapes, tables and pictures in the order the file lays them down; groups hold more of them, read in place.
  for (const m of xml.matchAll(
    /<p:sp\b[^>]*>[^]*?<\/p:sp>|<p:graphicFrame\b[^>]*>[^]*?<\/p:graphicFrame>|<p:pic\b[^>]*>[^]*?<\/p:pic>/g,
  )) {
    const shape = m[0];
    if (!keep(placeholder(shape))) continue;
    if (shape.startsWith('<p:graphicFrame')) {
      const rows = table(shape);
      if (rows) parts.push(rows);
    } else if (shape.startsWith('<p:pic')) {
      const nv = /<p:cNvPr\b[^>]*>/.exec(shape)?.[0];
      const descr = nv && (attr(nv, 'descr') ?? '').trim();
      if (descr) parts.push(`[Picture: ${descr.replace(/\s+/g, ' ')}]`);
    } else {
      const body = /<p:txBody\b[^>]*>([^]*?)<\/p:txBody>/.exec(shape)?.[1];
      const text = body ? paragraphs(body) : '';
      if (text) parts.push(text);
    }
  }
  return parts.join('\n\n');
}

/** Who wrote comments, by the id each comment gives: the older list (ppt/commentAuthors.xml) and the newer one (ppt/authors.xml). */
async function commentAuthors(zip: JSZip): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const file of ['ppt/commentAuthors.xml', 'ppt/authors.xml']) {
    const xml = await zip.file(file)?.async('string');
    for (const m of (xml ?? '').matchAll(/<(?:\w+:)?(?:cmAuthor|author)\b[^>]*>/g)) {
      const id = attr(m[0], 'id');
      const name = attr(m[0], 'name');
      if (id && name) names.set(id, name);
    }
  }
  return names;
}

/** The comments in a comments part, older or newer kind, replies after the comment they answer. */
function comments(xml: string, authors: Map<string, string>): string[] {
  const lines: string[] = [];
  const said = (tag: string, body: string) => {
    const who = authors.get(attr(tag, 'authorId') ?? '') ?? 'Someone';
    const when = (attr(tag, 'dt') ?? attr(tag, 'created'))?.slice(0, 16).replace('T', ' ');
    // The older kind keeps its words in p:text; the newer in a text body of paragraphs.
    const plain = /<p:text>([^<]*)<\/p:text>/.exec(body)?.[1];
    const text = (plain !== undefined ? decodeEntities(plain) : paragraphs(body)).replace(/\s+/g, ' ').trim();
    return text ? `${[who, when].filter(Boolean).join(', ')}: ${text}` : '';
  };
  for (const m of xml.matchAll(/<(\w+:)?cm\b([^>]*)>([^]*?)<\/\1cm>/g)) {
    const [, , tagAttrs, inner] = m;
    const replies = /<(\w+:)?replyLst\b[^>]*>([^]*?)<\/\1replyLst>/.exec(inner);
    const own = replies ? inner.replace(replies[0], '') : inner;
    const line = said(`<x${tagAttrs}>`, own);
    if (line) lines.push(line);
    for (const r of (replies?.[2] ?? '').matchAll(/<(\w+:)?reply\b([^>]*)>([^]*?)<\/\1reply>/g)) {
      const reply = said(`<x${r[2]}>`, r[3]);
      if (reply) lines.push(`↳ ${reply}`);
    }
  }
  return lines;
}

/** The presentation's slides, in the order of the slide show, each as its text. */
export async function readPptx(file: OfficeFile): Promise<string[]> {
  // A compound file is not a .pptx, unless it is one protected with a password, which it holds encrypted.
  if (!Buffer.isBuffer(file) || isCompoundFile(file)) {
    const streams = Buffer.isBuffer(file) ? compoundStreams(file, () => new Error(NOT_PPTX)) : file;
    throw streams.has('EncryptedPackage') ? new PasswordProtected('presentation') : new Error(NOT_PPTX);
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error(NOT_PPTX);
  }
  const main =
    (await relationships(zip, '')).find((r) => /\/officeDocument$/.test(r.type))?.target ?? 'ppt/presentation.xml';
  const presentation = await zip.file(main)?.async('string');
  if (!presentation) throw new Error('This file is not a PowerPoint presentation: it has no presentation part.');
  const rels = await relationships(zip, main);
  const byId = new Map(rels.map((r) => [r.id, r.target]));
  // The slide show's order is the presentation's list of slides; the files' own numbers need not follow it.
  const order = [...presentation.matchAll(/<p:sldId\b[^>]*>/g)]
    .map((m) => byId.get(attr(m[0], 'r:id') ?? ''))
    .filter((t): t is string => Boolean(t));
  const authors = await commentAuthors(zip);

  const slides: string[] = [];
  for (const part of order) {
    const xml = await zip.file(part)?.async('string');
    if (xml === undefined) {
      slides.push('');
      continue;
    }
    const own = await relationships(zip, part);
    const hidden = /<p:sld\b[^>]*\sshow\s*=\s*["'](?:0|false)["']/.test(xml);
    const text = slideText(xml, (type) => type !== 'sldNum');
    const notesPart = own.find((r) => /\/notesSlide$/.test(r.type))?.target;
    const notesXml = notesPart ? await zip.file(notesPart)?.async('string') : undefined;
    const notes = notesXml ? slideText(notesXml, (type) => type === 'body') : '';
    const said: string[] = [];
    for (const r of own.filter((x) => /\/comments$/.test(x.type))) {
      const c = await zip.file(r.target)?.async('string');
      if (c) said.push(...comments(c, authors));
    }
    slides.push(
      [
        hidden ? 'This slide is hidden in the slide show.' : '',
        text,
        notes ? `--- Speaker notes ---\n${notes}` : '',
        said.length ? `--- Comments ---\n${said.join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    );
  }
  if (slides.length === 0) throw new Error('This presentation has no slides.');
  return slides;
}
