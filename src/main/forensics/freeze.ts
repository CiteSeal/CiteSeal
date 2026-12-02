import { escapeHtml } from '../util';
import path from 'node:path';
import type { EvidenceRecord } from '../../shared/types';
import { Marked } from 'marked';
import type { ExtractedText } from '../extract';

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
const markdown = new Marked({ gfm: true, breaks: false, async: false });
markdown.use({
  renderer: {
    html({ text }) {
      return /^<\/?u>$/i.test(text.trim()) ? text : esc(text);
    },
    // Nothing is fetched: a picture is shown as its description.
    image({ text }) {
      return esc(text ? `[picture: ${text}]` : '[picture]');
    },
  },
});
const renderMarkdown = (md: string) => markdown.parse(md) as string;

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

/**
 * The page a transcription is printed from: each page of the original, as the model wrote it in
 * Markdown, starting a page of its own. `about` says how it was made, under the title.
 */
export function transcriptHtml(parent: EvidenceRecord, pages: string[], about: string[]): string {
  const parts = pages
    .map(
      (page, i) =>
        `<section><div class="where">page ${i + 1} of the original</div><div class="md">${renderMarkdown(page)}</div></section>`,
    )
    .join('\n');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Transcript of ${esc(parent.name)}</title>
<style>
  @page { size: A4; margin: 18mm 18mm 20mm; }
  body { margin: 0; color: #111; font: 10.5pt/1.5 Georgia, 'Times New Roman', serif; }
  header { border-bottom: 1px solid #999; padding-bottom: 8pt; margin-bottom: 14pt; }
  header h1 { font-size: 15pt; margin: 0 0 4pt; }
  .made { font: 8pt/1.4 Helvetica, Arial, sans-serif; color: #444; overflow-wrap: anywhere; }
  .made p { margin: 0 0 2pt; }
  section + section { break-before: page; }
  .where { font: 7.5pt/1 Helvetica, Arial, sans-serif; color: #777; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 4pt; break-after: avoid; }
  .md h1, .md h2, .md h3, .md h4 { font-family: Helvetica, Arial, sans-serif; margin: 10pt 0 4pt; break-after: avoid; }
  .md h1 { font-size: 14pt; } .md h2 { font-size: 12.5pt; } .md h3 { font-size: 11pt; } .md h4 { font-size: 10.5pt; }
  .md p { margin: 0 0 6pt; overflow-wrap: anywhere; } .md ul, .md ol { margin: 0 0 6pt; padding-left: 18pt; }
  .md table { border-collapse: collapse; margin: 4pt 0 8pt; font-size: 9.5pt; }
  .md th, .md td { border: 1px solid #999; padding: 2pt 5pt; text-align: left; vertical-align: top; }
</style>
<header>
  <h1>Transcript of ${esc(parent.name)}</h1>
  <div class="made">${about.map((l) => `<p>${esc(l)}</p>`).join('')}</div>
</header>
${parts}
</html>`;
}

/** Turns the page above into a PDF. The app supplies one that uses its own print engine. */
export type Freezer = (html: string, footer: string) => Promise<Buffer>;
