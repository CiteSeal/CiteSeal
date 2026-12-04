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
  return { ...a, text };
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

/** The class names and style that place an aside on its page; null when it has no position and sits in the text. */
export function placement(a: Aside): { cls: string; style: string } | null {
  if (a.box) {
    const [x, y, w, h] = a.box;
    return { cls: 'boxed', style: `left:${x}%;top:${y}%;width:${w}%;min-height:${h}%` };
  }
  if (a.at) return { cls: `at-${a.at}`, style: '' };
  return null;
}

/** The HTML of an aside. `words` is its text already turned into HTML (inline Markdown, other tags shown as text). */
export function asideHtml(a: Aside, words: string): string {
  const kind = a.kind ?? 'note';
  const label = asideLabel(a.kind);
  const at = placement(a);
  if (!at) return `<span class="flowbox k-${kind}"><b>${label}:</b> ${words}</span>`;
  return `<span class="ov k-${kind} ${at.cls}"${at.style ? ` style="${at.style}"` : ''}><i>${label}</i> ${words}</span>`;
}
