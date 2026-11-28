import path from 'node:path';
import type { EvidenceRecord } from '../../shared/types';
import type { ExtractedText } from '../extract';

/**
 * The page a frozen copy is printed from: the document's text, set once and for all, so that a
 * highlight or comment has a fixed page to point at. The header says what it was made from, so
 * the copy can never be mistaken for the original.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const CODE = new Set(['.py', '.sh', '.js', '.ts', '.java', '.c', '.cpp', '.h', '.go', '.rs', '.rb', '.php', '.json', '.xml', '.yaml', '.yml', '.sql', '.log', '.csv', '.tsv', '.ini', '.html', '.htm']);

export function frozenHtml(rec: EvidenceRecord, text: ExtractedText, madeAt: string): string {
  const mono = CODE.has(path.extname(rec.name).toLowerCase());
  const parts = text.pages.map((page, i) =>
    `<section><div class="where">${text.unit} ${i + 1}${text.ocr?.[i + 1] !== undefined ? ' · read by OCR' : ''}</div><div class="text">${esc(page)}</div></section>`).join('\n');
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
  .text { white-space: pre-wrap; overflow-wrap: anywhere; ${mono ? "font: 8.5pt/1.45 Menlo, Consolas, 'Courier New', monospace;" : ''} }
</style>
<header>
  <h1>${esc(rec.name)}</h1>
  <div class="made">Frozen copy made by CiteSeal on ${esc(madeAt)} from the text of the file with SHA-256 ${rec.sha256}${rec.version ? `, version ${esc(rec.version)}` : ''}.
  It shows the document's text only; the original's layout, pictures and formatting are not reproduced. The original is the evidence.</div>
</header>
${parts}
</html>`;
}

/** Turns the page above into a PDF. The app supplies one that uses its own print engine. */
export type Freezer = (html: string, footer: string) => Promise<Buffer>;
