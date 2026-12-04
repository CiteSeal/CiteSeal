import { escapeHtml } from '../util';
import path from 'node:path';
import type { EvidenceRecord } from '../../shared/types';
import { Marked } from 'marked';
import type { ExtractedText } from '../extract';
import { asideHtml, takeAsides } from './overlays';

/**
 * The page a frozen copy is printed from: the document's text, set once and for all, so that a
 * highlight or comment has a fixed page to point at. The header says what it was made from, so
 * the copy can never be mistaken for the original.
 */

const esc = escapeHtml;
const CODE = new Set([
  '.py',
  '.sh',
  '.js',
  '.ts',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.json',
  '.xml',
  '.yaml',
  '.yml',
  '.sql',
  '.log',
  '.csv',
  '.tsv',
  '.ini',
  '.html',
  '.htm',
]);

/**
 * Markdown as the transcript wrote it, with any HTML in it shown as text, apart from underlining.
 * The print window runs no scripts and loads nothing, so this is about faithfulness, not safety.
 */
function markdownWith(linksAsText: boolean) {
  const m = new Marked({ gfm: true, breaks: false, async: false });
  m.use({
    renderer: {
      // A transcript made now keeps a line break the model wrote where the line before it is short (see keepShortLines).
      ...(linksAsText
        ? {
            paragraph(token) {
              return `<p>${keepShortLines(this.parser.parseInline(token.tokens), token.text)}</p>\n`;
            },
          }
        : {}),
      html({ text }) {
        return /^<\/?u>$/i.test(text.trim()) ? text : esc(text);
      },
      // Nothing is fetched: a picture is shown as its description.
      image({ text }) {
        return esc(text ? `[picture: ${text}]` : '[picture]');
      },
      // A transcript is not a web page: an address in it is words, shown with the text it was written under, and goes nowhere.
      ...(linksAsText
        ? {
            link({ href, tokens }) {
              const text = this.parser.parseInline(tokens);
              return text.replace(/<[^>]*>/g, '') === esc(href) ? text : `${text} (${esc(href)})`;
            },
          }
        : {}),
    },
  });
  return m;
}
/**
 * A line of this many characters or fewer, followed by another line of the same paragraph, is a line the model meant
 * to end there: an address, a letterhead, a signature block. Text wrapped only by a page's width is written (the prompt
 * asks) as one line, and a model that wraps anyway does so near 70 to 80 characters, past this, so it still joins. The
 * lines of the sample letterhead are 22 to 38 characters.
 */
const SHORT_LINE = 60;

/**
 * Markdown joins the lines of a paragraph, so a letterhead would print as one run-on line. This puts a break after each
 * short line and leaves the rest joined. It works on the finished HTML, so emphasis, tables and code are not touched,
 * and does nothing when the newlines in the HTML and in the source do not match one for one (an explicit break the
 * model wrote with two spaces has already been made).
 */
function keepShortLines(html: string, source: string): string {
  const lines = source.split('\n');
  if (lines.length < 2) return html;
  const parts = html.split('\n');
  if (parts.length !== lines.length) return html;
  return parts
    .map((part, i) => (i === parts.length - 1 ? part : `${part}${lines[i].length <= SHORT_LINE ? '<br>' : ''}\n`))
    .join('');
}

const markdown = markdownWith(false);
const transcriptMarkdownIt = markdownWith(true);
const renderMarkdown = (md: string, md_ = markdown) => md_.parse(md) as string;

export function frozenHtml(rec: EvidenceRecord, text: ExtractedText, madeAt: string): string {
  const mono = CODE.has(path.extname(rec.name).toLowerCase());
  // A transcript is Markdown: printed with its headings, lists and tables. So is a Markdown file,
  // such as a document the assistant saved, rendered for reading.
  const transcript = rec.derivedFrom?.method === 'model-transcript';
  const markdownFile = !transcript && /\.(md|markdown)$/i.test(rec.name);
  const formatted = transcript || markdownFile;
  const parts = text.pages
    .map(
      (page, i) =>
        `<section${markdownFile ? ' class="flow"' : ''}><div class="where">${text.unit} ${i + 1}${text.ocr?.[i + 1] !== undefined ? ' · read by OCR' : ''}</div>${formatted ? `<div class="md">${renderMarkdown(page)}</div>` : `<div class="text">${esc(page)}</div>`}</section>`,
    )
    .join('\n');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(rec.name)} (frozen copy)</title>
<style>
  @page { size: A4; margin: 18mm 18mm 20mm; }
  body { margin: 0; color: #111; font: 10.5pt/1.5 Georgia, 'Times New Roman', serif; }
  header { border-bottom: 1px solid #999; padding-bottom: 8pt; margin-bottom: 14pt; }
  h1 { font-size: 15pt; margin: 0 0 4pt; }
  .made { font: 8pt/1.4 Helvetica, Arial, sans-serif; color: #444; overflow-wrap: anywhere; }
  section { margin-bottom: 12pt; }
  .where { font: 7.5pt/1 Helvetica, Arial, sans-serif; color: #777; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 4pt; break-after: avoid; }
  .md h1, .md h2, .md h3, .md h4 { font-family: Helvetica, Arial, sans-serif; margin: 10pt 0 4pt; break-after: avoid; }
  .md h1 { font-size: 14pt; } .md h2 { font-size: 12.5pt; } .md h3 { font-size: 11pt; } .md h4 { font-size: 10.5pt; }
  .md p { margin: 0 0 6pt; } .md ul, .md ol { margin: 0 0 6pt; padding-left: 18pt; }
  .md table { border-collapse: collapse; margin: 4pt 0 8pt; font-size: 9.5pt; }
  .md th, .md td { border: 1px solid #999; padding: 2pt 5pt; text-align: left; vertical-align: top; }
  .md p { overflow-wrap: anywhere; }
  section:has(.md):not(.flow) + section { break-before: page; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; ${mono ? "font: 8.5pt/1.45 Menlo, Consolas, 'Courier New', monospace;" : ''} }
</style>
<header>
  <h1>${esc(rec.name)}</h1>
  <div class="made">Frozen copy made by CiteSeal on ${esc(madeAt)} from the text of the file with SHA-256 ${rec.sha256}${rec.version ? `, version ${esc(rec.version)}` : ''}.
  ${markdownFile ? 'The file is Markdown, rendered here for reading: its headings, lists, tables and emphasis are laid out, and the marks that make them (#, |, *) are not shown. Pictures are shown by their description only.' : transcript ? "It prints a transcript a model wrote of the original, with its headings, lists and tables; each page of the original starts a new page here. The words are the transcript's, not the original's pictures." : "It shows the document's text only; the original's layout, pictures and formatting are not reproduced."} The original is the evidence.</div>
</header>
${parts}
</html>`;
}

/** One page of a transcript as it is printed: which page of the original it is, how it was made, and its Markdown. */
export interface PrintedPage {
  n: number;
  /** How the page was made, as the heading of an entry says: "transcribed by X from the page picture", or why it was not. */
  how: string;
  body: string;
  /** The original's page is wider than it is tall, so this one is printed that way too. */
  landscape?: boolean;
}

/** Markdown with the few overlay elements a transcript may hold drawn as what they are; any other HTML is shown as text. */
function renderPage(md: string): string {
  const { source, found, token } = takeAsides(md);
  let html = renderMarkdown(source, transcriptMarkdownIt);
  found.forEach((a, i) => {
    const span = asideHtml(
      a,
      a.lines.map((l) => transcriptMarkdownIt.parseInline(l) as string),
    );
    // On a line of its own the token has been made a paragraph; a span is not one.
    html = html.replace(`<p>${token(i)}</p>`, () => span).replace(token(i), () => span);
  });
  return html;
}

/** What a page's way of being made says, when it is not the usual: "Not transcribed; text as read before." */
export function unusualHow(how: string): string | null {
  if (!how || /^(transcribed|formatted) by /.test(how)) return null;
  return `${how[0].toUpperCase()}${how.slice(1)}.`;
}

const CUT_OFF = /\[The transcript of this page was cut off/;

/** The smallest the type of a page is scaled to, to make it fit one page: this fraction of its usual size. */
export const FIT_FLOOR = 0.65;

/**
 * Run in the print window by the app, from outside the page: the window runs no scripts of its own. It sets each page's
 * type size so its text fits one printed page, as large as will fit and no smaller than the floor. A page that does not
 * fit even then is left to run onto a second sheet and says so; the pages that did are listed on the last page. The
 * overlays are placed on the page and take no room in the text, so they are not measured.
 */
export const FIT_SCRIPT = `(() => {
  const FLOOR = ${FIT_FLOOR}, spilled = [];
  for (const sheet of document.querySelectorAll('section[data-fit]')) {
    const box = sheet.querySelector('.box'), fit = sheet.querySelector('.fit');
    if (!box || !fit) continue;
    const set = (s) => fit.style.setProperty('--s', String(s));
    const fits = () => fit.offsetHeight <= box.clientHeight && fit.scrollWidth <= box.clientWidth + 1;
    set(1);
    if (fits()) continue;
    set(FLOOR);
    if (!fits()) { sheet.classList.add('spill'); spilled.push(Number(sheet.dataset.n)); continue; }
    let lo = FLOOR, hi = 1;
    for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; set(mid); if (fits()) lo = mid; else hi = mid; }
    set(lo);
  }
  const note = document.getElementById('spilled');
  if (note && spilled.length) {
    note.textContent = (note.getAttribute('data-say') || '') + ' ' + spilled.join(', ') + '.';
    note.classList.add('on');
  }
  return JSON.stringify({ spilled });
})()`;

/**
 * The page a transcription is printed from: each page of the original, as the model wrote it in Markdown, on exactly
 * one page of the PDF, so page n of the transcript is page n of the original. What it was made from and by, and any
 * page that is not the model's usual work, is told on a last page, after the pages, so the numbers line up.
 */
export function transcriptHtml(parent: EvidenceRecord, pages: PrintedPage[], about: string[]): string {
  const sheets = pages
    .map((p) => {
      const how = unusualHow(p.how);
      return `<section class="sheet${p.landscape ? ' land' : ''}" data-fit data-n="${p.n}"><div class="where">page ${p.n} of the original</div>
<div class="spillnote">This page of the original runs onto the next sheet.</div>
<div class="box"><div class="fit md">${how ? `<p class="how"><em>${esc(how)}</em></p>` : ''}${renderPage(p.body)}</div></div></section>`;
    })
    .join('\n');
  const notes = pages.flatMap((p) => {
    const lines: string[] = [];
    const how = unusualHow(p.how);
    if (how) lines.push(`Page ${p.n}: ${how}`);
    if (CUT_OFF.test(p.body))
      lines.push(`Page ${p.n}: the model's answer was cut off, so the end of the page may be missing.`);
    return lines;
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Transcript of ${esc(parent.name)}</title>
<style>
  @page { size: A4; margin: 18mm 18mm 20mm; }
  @page land { size: A4 landscape; margin: 18mm 18mm 20mm; }
  body { margin: 0; color: #111; font: 10.5pt/1.5 Georgia, 'Times New Roman', serif; }
  .land { page: land; }
  /* One original page, one printed page: a little under the room the page has, so rounding cannot add a blank one. The width is the printed one, so the measuring on screen sees what the print will. */
  .sheet { width: 174mm; height: 256mm; display: flex; flex-direction: column; break-after: page; }
  .sheet.land { width: 261mm; height: 169mm; }
  .box { flex: 1; min-height: 0; position: relative; overflow: hidden; }
  .sheet.spill { height: auto; display: block; }
  .spill .box { overflow: visible; }
  .where { font: 7pt/1 Helvetica, Arial, sans-serif; color: #999; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 3pt; break-after: avoid; }
  .spillnote { display: none; font: italic 7.5pt/1.2 Helvetica, Arial, sans-serif; color: #444; margin-bottom: 3pt; }
  .spill .spillnote { display: block; }
  .fit { font-size: calc(10.5pt * var(--s, 1)); line-height: 1.5; }
  .md h1, .md h2, .md h3, .md h4 { font-family: Helvetica, Arial, sans-serif; margin: .95em 0 .4em; break-after: avoid; }
  .md h1 { font-size: 1.33em; } .md h2 { font-size: 1.19em; } .md h3 { font-size: 1.05em; } .md h4 { font-size: 1em; }
  .md > :first-child { margin-top: 0; }
  .md p { margin: 0 0 .57em; overflow-wrap: anywhere; } .md ul, .md ol { margin: 0 0 .57em; padding-left: 1.7em; }
  .md p.how { color: #444; font: .8em/1.3 Helvetica, Arial, sans-serif; }
  .md table { border-collapse: collapse; margin: .4em 0 .75em; font-size: .92em; max-width: 100%; }
  .md th, .md td { border: 1px solid #999; padding: .2em .5em; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  /* What sits on top of the page, or apart from its text: drawn in place, outlined, with the words under it still readable. */
  .ovrow { position: absolute; left: 0; right: 0; z-index: 2; display: flex; align-items: flex-start; pointer-events: none; }
  .ovgap { flex: 0 1 0; min-width: 0; }
  .ov { box-sizing: border-box; padding: .2em .5em; font: .85em/1.25 Helvetica, Arial, sans-serif; transform: rotate(var(--rot, 0deg)); }
  /* In a box the model judged, the thing is at least that wide and as wide as its longest line; it wraps only past the page's edge. */
  .ov.boxed { flex: 0 0 auto; max-width: 100%; min-height: 100%; overflow-wrap: break-word; }
  .ov[class*='at-'] { position: absolute; z-index: 2; width: max-content; max-width: 90%; overflow-wrap: break-word; transform: translate(var(--tx, 0), var(--ty, 0)) rotate(var(--rot, 0deg)); }
  .ov i, .flowbox b { font: normal .62em/1 Helvetica, Arial, sans-serif; letter-spacing: .08em; text-transform: uppercase; opacity: .75; }
  .ov i { display: block; margin-bottom: .2em; }
  .at-top-left { left: 2%; top: 2%; } .at-top { left: 50%; top: 2%; --tx: -50%; } .at-top-right { right: 2%; top: 2%; }
  .at-left { left: 2%; top: 50%; --ty: -50%; } .at-center { left: 50%; top: 50%; --tx: -50%; --ty: -50%; } .at-right { right: 2%; top: 50%; --ty: -50%; }
  .at-bottom-left { left: 2%; bottom: 2%; } .at-bottom { left: 50%; bottom: 2%; --tx: -50%; } .at-bottom-right { right: 2%; bottom: 2%; }
  .flowbox { display: block; width: fit-content; max-width: 100%; box-sizing: border-box; margin: .3em 0; padding: .15em .5em; font: .85em/1.25 Helvetica, Arial, sans-serif; }
  .k-stamp { color: #b3261e; border: 1.5pt solid #b3261e; font-weight: bold; --rot: -4deg; }
  .k-seal { color: #1f4e8c; border: 2.5pt double #1f4e8c; border-radius: 6pt; --rot: -2deg; }
  .k-sticker { color: #5a4a00; background: rgba(255, 226, 90, .35); border: 1pt solid #c9a400; --rot: 2deg; }
  .k-handwriting { color: #1a3d8f; font-family: 'Snell Roundhand', 'Bradley Hand', 'Segoe Script', 'Brush Script MT', cursive; font-style: italic; font-size: 1.05em; --rot: -2deg; }
  .k-signature { color: #1a3d8f; border-bottom: 1pt solid #1a3d8f; font-family: 'Snell Roundhand', 'Bradley Hand', 'Segoe Script', 'Brush Script MT', cursive; font-style: italic; }
  .k-margin, .k-note { color: #555; border: 1pt dashed #888; }
  .flowbox[class*='k-'] { --rot: 0deg; }
  .about { font: 9.5pt/1.5 Helvetica, Arial, sans-serif; }
  .about h1 { font-size: 15pt; margin: 0 0 6pt; }
  .about h2 { font-size: 10.5pt; margin: 12pt 0 3pt; }
  .about p { margin: 0 0 4pt; overflow-wrap: anywhere; color: #333; }
  #spilled { display: none; } #spilled.on { display: block; }
</style>
${sheets}
<section class="about">
<h1>About this transcript</h1>
<p>Transcript of ${esc(parent.name)}</p>
${about.map((l) => `<p>${esc(l)}</p>`).join('\n')}
<p>Page n of this transcript is page n of the original; this last page has no page of the original.</p>
${notes.length ? `<h2>Pages that are not the model's usual work</h2>\n${notes.map((l) => `<p>${esc(l)}</p>`).join('\n')}` : ''}
<p id="spilled" data-say="These pages did not fit one page at the smallest type used, so each runs over onto the sheets after it, and the pages after them are further on than their numbers:"></p>
</section>
</html>`;
}

/** Turns the page above into a PDF. The app supplies one that uses its own print engine. */
export type Freezer = (html: string, footer: string) => Promise<Buffer>;
