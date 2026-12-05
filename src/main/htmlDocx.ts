import { type Block, docxBytes, type GridRow, type Paragraph, type Picture, type Run, TEXT_WIDTH } from './docxWriter';
import { imageSize } from './forensics/imagesize';

/**
 * A Word document made from the HTML the app's own reports are written in: the same words, in the same order, as the
 * PDF printed from that HTML. It reads the HTML the report builders write (headings, paragraphs, quotations, lists,
 * tables, pictures given as data addresses), not any page from the web, and it carries meaning over rather than looks:
 * a heading is a heading, a table a table, a fingerprint is set in a monospace face, a note in small grey text.
 * Colors, columns and page breaks are the PDF's own and are not copied.
 */

interface El {
  tag: string;
  attrs: Record<string, string>;
  kids: (El | string)[];
}

const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'col', 'wbr']);
/** Elements whose content is not the document's text. */
const RAW = new Set(['style', 'script', 'title', 'template']);
const BLOCK = new Set([
  ...['html', 'body', 'main', 'div', 'section', 'article', 'header', 'footer', 'figure', 'figcaption', 'p', 'pre'],
  ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'details', 'summary'],
  ...['table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'hr'],
]);
/** An element that ends an open paragraph when it starts. */
const ENDS_P = new Set([...BLOCK].filter((t) => !['html', 'body', 'td', 'th', 'tr'].includes(t)));

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  rarr: '→',
  larr: '←',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  times: '×',
  copy: '©',
};
const decode = (t: string) =>
  t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

const TAG =
  /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** The HTML as a tree. Tags left open are closed where the next one of their kind, or their parent's end, closes them. */
export function parseHtml(html: string): El {
  const root: El = { tag: '#root', attrs: {}, kids: [] };
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1];
  const closeTo = (tags: string[], within: string[]) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (tags.includes(stack[i].tag)) {
        stack.length = i;
        return;
      }
      if (within.includes(stack[i].tag)) return;
    }
  };
  let at = 0;
  TAG.lastIndex = 0;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    if (m.index > at) top().kids.push(decode(html.slice(at, m.index)));
    at = TAG.lastIndex;
    const [, close, open, attrText, selfClosed] = m;
    if (close) {
      const tag = close.toLowerCase();
      const i = stack.map((e) => e.tag).lastIndexOf(tag);
      if (i > 0) stack.length = i;
    } else if (open) {
      const tag = open.toLowerCase();
      if (RAW.has(tag)) {
        // Its content is skipped whole: a style sheet's braces and a script's text are not tags or words.
        const end = html.toLowerCase().indexOf(`</${tag}`, at);
        const after = end < 0 ? html.length : html.indexOf('>', end) + 1;
        at = TAG.lastIndex = after === 0 ? html.length : after;
        continue;
      }
      if (ENDS_P.has(tag)) closeTo(['p'], ['td', 'th', 'li', 'blockquote', 'div', 'section', 'article']);
      if (tag === 'li') closeTo(['li'], ['ul', 'ol']);
      if (tag === 'td' || tag === 'th') closeTo(['td', 'th'], ['tr', 'table']);
      if (tag === 'tr') closeTo(['tr'], ['table']);
      const attrs: Record<string, string> = {};
      ATTR.lastIndex = 0;
      for (let a = ATTR.exec(attrText ?? ''); a; a = ATTR.exec(attrText ?? ''))
        attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      const el: El = { tag, attrs, kids: [] };
      top().kids.push(el);
      if (!VOID.has(tag) && !selfClosed) stack.push(el);
    }
  }
  if (at < html.length) top().kids.push(decode(html.slice(at)));
  return root;
}

/** How text is set, as it comes down from the elements around it. `pre` keeps its line breaks and spacing. */
interface Style extends Omit<Run, 'text'> {
  pre?: boolean;
}

const TAG_STYLE: Record<string, Style> = {
  b: { bold: true },
  strong: { bold: true },
  th: { bold: true },
  dt: { bold: true },
  i: { italic: true },
  em: { italic: true },
  cite: { italic: true },
  code: { mono: true },
  kbd: { mono: true },
  samp: { mono: true },
  tt: { mono: true },
  pre: { mono: true, pre: true },
  small: { small: true },
};
/** What the reports' own class names mean, by what they are used for there. */
const CLASS_STYLE: Record<string, Style> = {
  mono: { mono: true },
  hash: { mono: true },
  result: { mono: true, small: true, pre: true },
  said: { pre: true },
  'page-copy': { pre: true, small: true },
  meta: { muted: true, small: true },
  muted: { muted: true },
  sub: { muted: true },
  by: { muted: true, small: true },
  where: { muted: true, small: true },
  made: { muted: true, small: true },
  ref: { muted: true, small: true },
  small: { small: true },
  tag: { bold: true, small: true },
  num: { bold: true },
  who: { bold: true },
};
/** Classes whose block is set on a grey ground in the PDF: what a tool returned, what someone said. */
const SHADED = new Set(['result', 'said']);

const classes = (el: El) => (el.attrs.class ?? '').split(/\s+/).filter(Boolean);
const styleOf = (el: El, from: Style): Style =>
  Object.assign({}, from, TAG_STYLE[el.tag], ...classes(el).map((c) => CLASS_STYLE[c]));

const textOf = (el: El): string =>
  el.kids.map((k) => (typeof k === 'string' ? k : RAW.has(k.tag) ? '' : k.tag === 'br' ? ' ' : textOf(k))).join('');

interface Place {
  indent: number;
  quote: boolean;
  shade: boolean;
  /** Inside a table's cell: headings are bold lines, and a table inside is written as its lines. */
  cell: boolean;
  /** The width there is to draw in, in points. */
  width: number;
}

/** A picture given in the HTML as a data address, at the size it fits in; undefined when it is not one. */
function picture(el: El, place: Place): Picture | undefined {
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec((el.attrs.src ?? '').trim());
  if (!m) return undefined;
  const data = Buffer.from(m[2], 'base64');
  const size = imageSize(data);
  if (!size || !size.width || !size.height) return undefined;
  // A pixel of a screen picture is three quarters of a point; no wider than the text, no taller than half a page.
  const scale = Math.min(0.75, place.width / size.width, 340 / size.height);
  return {
    kind: 'image',
    data,
    type: m[1].toLowerCase() === 'png' ? 'png' : 'jpeg',
    width: Math.round(size.width * scale * 10) / 10,
    height: Math.round(size.height * scale * 10) / 10,
  };
}

/** The runs of a paragraph with their spacing as a browser shows it: runs of spaces as one, none at either end. */
function settle(runs: (Run & { pre?: boolean })[]): Run[] {
  const out: Run[] = [];
  let spaced = true;
  for (const { pre, ...r } of runs) {
    let text = r.text;
    if (!pre) {
      text = text.replace(/[ \t\r\n\f]+/g, ' ');
      if (spaced) text = text.replace(/^ /, '');
    }
    if (!text) continue;
    spaced = /[ \n]$/.test(text);
    const last = out[out.length - 1];
    const same =
      last && (['bold', 'italic', 'small', 'muted', 'mono'] as const).every((k) => Boolean(last[k]) === Boolean(r[k]));
    if (same) last.text += text;
    else out.push({ ...r, text });
  }
  while (out.length) {
    const last = out[out.length - 1];
    last.text = last.text.replace(/[ \n]+$/, '');
    if (last.text) break;
    out.pop();
  }
  if (out[0]) out[0].text = out[0].text.replace(/^\n+/, '');
  return out.filter((r) => r.text);
}

/** The text of an inline element and what is inside it, as runs. A link's address follows its words. */
function inline(el: El, style: Style): (Run & { pre?: boolean })[] {
  const s = styleOf(el, style);
  const runs: (Run & { pre?: boolean })[] = [];
  for (const k of el.kids) {
    if (typeof k === 'string') runs.push({ ...s, text: k });
    else if (k.tag === 'br') runs.push({ ...s, text: '\n', pre: true });
    else if (!RAW.has(k.tag) && k.tag !== 'img') runs.push(...inline(k, s));
  }
  const href = el.tag === 'a' ? (el.attrs.href ?? '') : '';
  if (/^https?:\/\//i.test(href) && !textOf(el).includes(href)) runs.push({ ...s, text: ` (${href})` });
  return runs;
}

/** What an element holds, as blocks: its text gathered into paragraphs, broken wherever a block inside it starts. */
function flow(el: El, style: Style, place: Place): Block[] {
  const out: Block[] = [];
  let runs: (Run & { pre?: boolean })[] = [];
  const flush = () => {
    const settled = settle(runs);
    runs = [];
    if (settled.length === 0) return;
    out.push({
      kind: 'paragraph',
      runs: settled,
      ...(place.indent ? { indent: place.indent } : {}),
      ...(place.quote ? { quote: true } : {}),
      ...(place.shade ? { shade: true } : {}),
    });
  };
  for (const k of el.kids) {
    if (typeof k === 'string') runs.push({ ...style, text: k });
    else if (RAW.has(k.tag)) continue;
    else if (k.tag === 'br') runs.push({ ...style, text: '\n', pre: true });
    else if (k.tag === 'img') {
      flush();
      const p = picture(k, place);
      if (p) out.push(p);
    } else if (!BLOCK.has(k.tag)) runs.push(...inline(k, style));
    else {
      flush();
      out.push(...block(k, style, place));
    }
  }
  flush();
  return out;
}

function block(el: El, style: Style, place: Place): Block[] {
  const s = styleOf(el, style);
  const heading = /^h([1-6])$/.exec(el.tag);
  if (heading) {
    const text = textOf(el).replace(/\s+/g, ' ').trim();
    if (!text) return [];
    if (place.cell) return [{ kind: 'paragraph', runs: [{ text, bold: true }] }];
    return [{ kind: 'heading', level: Math.min(3, Number(heading[1])) as 1 | 2 | 3, text }];
  }
  if (el.tag === 'hr') return place.cell ? [] : [{ kind: 'rule' }];
  if (el.tag === 'blockquote')
    return flow(el, s, { ...place, quote: true, indent: place.indent + 240, width: place.width - 12 });
  if (el.tag === 'ul' || el.tag === 'ol') {
    const items = el.kids.filter((k): k is El => typeof k !== 'string' && k.tag === 'li');
    return items.flatMap((li, i) => {
      const inside = flow(li, styleOf(li, s), { ...place, indent: place.indent + 360, width: place.width - 18 });
      const first = inside.find((b): b is Paragraph => b.kind === 'paragraph');
      const mark = el.tag === 'ol' ? `${i + 1}. ` : '• ';
      if (first) first.runs.unshift({ text: mark });
      return inside;
    });
  }
  if (el.tag === 'table') return table(el, s, place);
  const shade = place.shade || classes(el).some((c) => SHADED.has(c));
  return flow(el, s, { ...place, shade });
}

/** The rows of a table, not those of a table inside one of its cells. */
function rowsOf(el: El, head = false): { tr: El; head: boolean }[] {
  return el.kids.flatMap((k) => {
    if (typeof k === 'string') return [];
    if (k.tag === 'tr') return [{ tr: k, head }];
    if (k.tag === 'thead' || k.tag === 'tbody' || k.tag === 'tfoot') return rowsOf(k, k.tag === 'thead');
    return [];
  });
}

function table(el: El, style: Style, place: Place): Block[] {
  const rows = rowsOf(el).map(({ tr, head }) => {
    const cells = tr.kids.filter((k): k is El => typeof k !== 'string' && (k.tag === 'td' || k.tag === 'th'));
    return { cells, head: head || (cells.length > 0 && cells.every((c) => c.tag === 'th')) };
  });
  const columns = Math.max(
    0,
    ...rows.map((r) => r.cells.reduce((n, c) => n + Math.max(1, Number(c.attrs.colspan) || 1), 0)),
  );
  if (columns === 0) return [];
  if (place.cell) {
    // A table inside a cell is written as its rows, a line each: Word's nested tables do not survive every reader.
    return rows.flatMap((r) => {
      const text = r.cells
        .map((c) => textOf(c).replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(' · ');
      return text ? [{ kind: 'paragraph' as const, runs: [{ ...style, text, pre: undefined }] }] : [];
    });
  }
  // Each column as wide as its longest cell asks for, within limits, so a column of dates is not as wide as one of prose.
  const weight = Array.from({ length: columns }, () => 6);
  for (const r of rows) {
    let at = 0;
    for (const c of r.cells) {
      const span = Math.max(1, Number(c.attrs.colspan) || 1);
      if (span === 1 && at < columns) weight[at] = Math.max(weight[at], Math.min(48, textOf(c).trim().length));
      at += span;
    }
  }
  const total = TEXT_WIDTH - place.indent;
  const sum = weight.reduce((a, b) => a + b, 0);
  const widths = weight.map((w) => Math.floor((w / sum) * total));
  widths[widths.length - 1] += total - widths.reduce((a, b) => a + b, 0);
  const grid: GridRow[] = rows.map((r) => {
    let at = 0;
    return {
      ...(r.head ? { header: true } : {}),
      cells: r.cells.map((c) => {
        const span = Math.max(1, Math.min(Number(c.attrs.colspan) || 1, columns - at));
        const width = widths.slice(at, at + span).reduce((a, b) => a + b, 0) / 20 - 8;
        at += span;
        const cellStyle = styleOf(c, r.head ? { ...style, bold: true, small: true } : style);
        const blocks = flow(c, cellStyle, { indent: 0, quote: false, shade: false, cell: true, width }).filter(
          (b): b is Paragraph | Picture => b.kind === 'paragraph' || b.kind === 'image',
        );
        return { ...(span > 1 ? { span } : {}), blocks };
      }),
    };
  });
  return [{ kind: 'grid', widths, rows: grid }];
}

/** The report's HTML as the blocks of a Word document. */
export function htmlBlocks(html: string): Block[] {
  const root = parseHtml(html);
  const find = (el: El, tag: string): El | undefined => {
    for (const k of el.kids) {
      if (typeof k === 'string') continue;
      if (k.tag === tag) return k;
      const inside = find(k, tag);
      if (inside) return inside;
    }
    return undefined;
  };
  return flow(find(root, 'body') ?? root, {}, { indent: 0, quote: false, shade: false, cell: false, width: 481 });
}

/**
 * A Word document of one of the app's reports, from the HTML its PDF is printed from. `footer` is the line the PDF
 * carries at the foot of each page; here too it is followed by the page's number.
 */
export function htmlToDocx(html: string, title: string, footer?: string): Promise<Buffer> {
  return docxBytes(htmlBlocks(html), title, { footer });
}
