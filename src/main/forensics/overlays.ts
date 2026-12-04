import { randomBytes } from 'node:crypto';

/**
 * The few things a transcript may say in HTML: a stamp, seal, sticker, handwritten note, signature or margin note
 * that sits on top of the text or apart from it, written as `<aside data-kind="stamp" data-at="top-left">WORDS</aside>`.
 * Everything else a model writes in angle brackets stays visible text. This is a hand-written allow-list rather than a
 * general sanitizer on purpose: it knows three attributes (a kind from six, a place from nine, a box of four numbers)
 * and nothing else, so there is nothing to get past.
 */
export const ASIDE_KINDS = ['stamp', 'seal', 'sticker', 'handwriting', 'signature', 'margin'] as const;
export type AsideKind = (typeof ASIDE_KINDS)[number];

export const ASIDE_AT = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
] as const;
export type AsideAt = (typeof ASIDE_AT)[number];

/** A rough box in whole percent of the page: left, top, width, height. */
export type AsideBox = [number, number, number, number];

export interface Aside {
  kind: AsideKind | null;
  at: AsideAt | null;
  box: AsideBox | null;
  /** The words on the thing, on one line, as the model wrote them (Markdown inside is not yet rendered). */
  text: string;
  /** The same words in the lines the model wrote them in: a stamp that reads RECEIVED over MAR 30 2006 has two. */
  lines: string[];
}

const LABEL: Record<AsideKind, string> = {
  stamp: 'Stamp',
  seal: 'Seal',
  sticker: 'Sticker',
  handwriting: 'Handwriting',
  signature: 'Signature',
  margin: 'Margin note',
};
export const asideLabel = (kind: AsideKind | null) => (kind ? LABEL[kind] : 'Note');

// At most eight attributes, each a name with an optional value: nothing in it can match two ways, so it cannot blow up.
const ATTRS = String.raw`(?:\s+[^\s"'=<>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=` + '`' + String.raw`]+))?){0,8}`;
const ASIDE = new RegExp(String.raw`<aside(${ATTRS})\s*>([\s\S]*?)</aside\s*>`, 'gi');
const ATTR = /([^\s"'=<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;

/** The three attributes that are kept, validated; anything else, and any value out of range, is dropped. */
function readAttrs(src: string): Pick<Aside, 'kind' | 'at' | 'box'> {
  const out: Pick<Aside, 'kind' | 'at' | 'box'> = { kind: null, at: null, box: null };
  for (const m of src.matchAll(ATTR)) {
    const name = m[1].toLowerCase();
    const value = (m[2] ?? m[3] ?? m[4] ?? '').trim().toLowerCase();
    if (name === 'data-kind' && (ASIDE_KINDS as readonly string[]).includes(value)) out.kind = value as AsideKind;
    else if (name === 'data-at' && (ASIDE_AT as readonly string[]).includes(value)) out.at = value as AsideAt;
    else if (name === 'data-box') out.box = readBox(value);
  }
  return out;
}

/** "x y w h" in whole percent: four numbers of up to three digits, left and top inside the page, the box not past its edge. */
export function readBox(value: string): AsideBox | null {
  const m = /^(\d{1,3})[ ,]+(\d{1,3})[ ,]+(\d{1,3})[ ,]+(\d{1,3})$/.exec(value.trim());
  if (!m) return null;
  const [x, y, w, h] = m.slice(1).map(Number);
  if (x > 99 || y > 99 || w < 1 || h < 1 || w > 100 || h > 100) return null;
  return [x, y, Math.min(w, 100 - x), Math.min(h, 100 - y)];
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** An aside as parsed from the text between its tags and the attributes of its opening tag. */
function asideOf(attrs: string, inner: string): Aside {
  const a = readAttrs(attrs);
  const text = oneLine(inner) || `[${a.kind ?? 'note'}]`;
  // Line breaks are kept for drawing; the words of the page (search, quotes) stay on one line as before.
  const lines = inner.split(/\r?\n/).map(oneLine).filter(Boolean);
  return { ...a, text, lines: lines.length ? lines : [text] };
}

/**
 * How an aside reads in a page's text: the bracket form older transcripts use, so that the words of a stamp are
 * found in it as they were, and a quote of them verifies. Tags never appear.
 */
export function asideAsText(a: Aside): string {
  if (/^\[[^\]]*\]$/.test(a.text)) return a.text;
  return a.kind === 'handwriting' ? `[handwritten: ${a.text}]` : `[${a.kind === null ? 'note' : a.kind}: "${a.text}"]`;
}

/** The Markdown with each well-formed aside written in the bracket form; the rest is untouched. */
export function asidesAsText(md: string): string {
  return md.replace(ASIDE, (_all, attrs: string, inner: string) => asideAsText(asideOf(attrs, inner)));
}

/** The words of each aside in place of the aside, for comparing a page's words. */
export function asidesAsWords(md: string): string {
  return md.replace(ASIDE, (_all, _attrs: string, inner: string) => ` ${oneLine(inner)} `);
}

/**
 * The Markdown with each aside replaced by a token no model could have written (it holds a number chosen as the page is
 * printed), and the asides found, in order. An aside with no closing tag is not found: it stays in the text, where it
 * is shown as text like any other tag.
 */
export function takeAsides(md: string): { source: string; found: Aside[]; token(i: number): string } {
  const nonce = randomBytes(6).toString('hex');
  const token = (i: number) => `CSOVERLAY${nonce}N${i}X`;
  const found: Aside[] = [];
  const source = md.replace(ASIDE, (_all, attrs: string, inner: string) => {
    found.push(asideOf(attrs, inner));
    return token(found.length - 1);
  });
  return { source, found, token };
}

/**
 * The HTML of an aside. `words` is each of its lines already turned into HTML (inline Markdown, other tags shown as
 * text); the lines are kept as lines, as stamped.
 *
 * A box the model gave says where the thing sits and how big it looks, and is a minimum: the thing grows as wide as its
 * longest line needs and its words wrap only when the page itself is not wide enough. It is drawn as a row that spans
 * the page, holding a gap and the thing: the gap is as wide as the box's left edge, and shrinks first when the thing
 * would run past the page's right edge, so it moves left instead of off the page.
 */
export function asideHtml(a: Aside, words: string[]): string {
  const kind = a.kind ?? 'note';
  const label = asideLabel(a.kind);
  const html = words.join('<br>');
  if (a.box) {
    const [x, y, w, h] = a.box;
    return `<span class="ovrow" style="top:${y}%;height:${h}%"><span class="ovgap" style="flex-basis:${x}%"></span><span class="ov boxed k-${kind}" style="min-width:${w}%"><i>${label}</i> ${html}</span></span>`;
  }
  if (a.at) return `<span class="ov k-${kind} at-${a.at}"><i>${label}</i> ${html}</span>`;
  return `<span class="flowbox k-${kind}"><b>${label}:</b> ${html}</span>`;
}
