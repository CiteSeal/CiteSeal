import type { CiteCheckReport, CiteCheckResult } from '../shared/types';
import { escapeHtml as esc } from './util';
import { when } from './chronologyReport';
import { HOW, VERDICT, verdictLine, where } from '../shared/citeCheck';

/** A cite-check as it is printed: what was checked, against what, and each quotation's verdict with where it is. */

export function citeCheckHtml(r: CiteCheckReport, project: string): string {
  const count = (v: CiteCheckResult['verdict']) => r.results.filter((x) => x.verdict === v).length;
  const rows = r.results
    .map(
      (x, i) => `<tr class="${x.verdict}">
  <td>${i + 1}</td>
  <td><div class="quote">“${esc(x.quote)}”</div><div class="meta">${r.draft.unit === 'page' ? 'p.' : r.draft.unit} ${x.draftPage}${x.citedAs ? ` · cited as ${esc(x.citedAs)}` : ' · no citation beside it'}</div></td>
  <td><span class="tag ${x.verdict}">${VERDICT[x.verdict]}</span>${x.how ? `<div class="meta">${HOW[x.how]}</div>` : ''}</td>
  <td>${esc(verdictLine(x))}${
    x.closest
      ? `<div class="meta">The document reads: “${esc(x.closest.passage)}”.${x.closest.changes.length ? ` Differences: ${x.closest.changes.map((c) => (c.draft && c.document ? `“${esc(c.draft)}” for “${esc(c.document)}”` : c.draft ? `“${esc(c.draft)}” added` : `“${esc(c.document)}” left out`)).join('; ')}.` : ''}</div>`
      : ''
  }${
    x.found.length > 1
      ? `<div class="meta">Also in ${x.found
          .slice(1)
          .map((l) => esc(where(l)))
          .join('; ')}.</div>`
      : ''
  }</td>
</tr>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<title>${esc(r.draft.name)} · cite-check</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font: 10pt/1.45 Georgia, 'Times New Roman', serif; color: #111; }
  h1 { font-size: 17pt; margin: 0 0 4pt; }
  .meta, th, .tag, .summary { font-family: Helvetica, Arial, sans-serif; }
  .meta { font-size: 7.5pt; line-height: 1.4; color: #555; overflow-wrap: anywhere; margin-top: 2pt; }
  .mono { font-family: Menlo, Consolas, 'Courier New', monospace; font-size: 7pt; overflow-wrap: anywhere; }
  .summary { font-size: 8.5pt; margin: 8pt 0 12pt; }
  .tag { display: inline-block; font-size: 7pt; padding: 1pt 5pt; border: .6pt solid #777; border-radius: 8pt; white-space: nowrap; }
  .tag.verified { color: #1f6b3f; border-color: #1f6b3f; }
  .tag.wrong-page, .tag.other-document { color: #8a5a08; border-color: #8a5a08; }
  .tag.differs, .tag.not-found { color: #a8322a; border-color: #a8322a; }
  .quote { font-style: italic; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 5pt 6pt 5pt 0; border-bottom: .4pt solid #ccc; }
  th { font-size: 7.5pt; color: #444; }
  thead th { border-bottom: .8pt solid #111; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
</style>
<div class="meta">CiteSeal cite-check · ${esc(project)}</div>
<h1>${esc(r.draft.name)}</h1>
<div class="meta">SHA-256 <span class="mono">${esc(r.draft.sha256)}</span><br>Checked ${when(r.checkedAt)} by ${esc(r.checkedBy)}, against the text of ${r.documentsSearched} document${r.documentsSearched === 1 ? '' : 's'} the project has read.</div>
<p class="summary">${r.results.length} quotation${r.results.length === 1 ? '' : 's'}: ${count('verified')} verified, ${count('wrong-page')} on another page than cited, ${count('other-document')} in another document than cited, ${count('differs')} not word for word, ${count('not-found')} not found.</p>
<table><thead><tr><th>No.</th><th>Quotation in the draft</th><th>Verdict</th><th>Where the words are</th></tr></thead><tbody>${rows}</tbody></table>
<p class="meta">A quotation is verified when its words are on the page of the document cited, spacing, quotation marks and dashes aside, and with any words left out or changed marked as such ("…", "[ ]"). The check shows that the words are there; it does not show that the draft reads them fairly. Documents the project has not read are not searched.</p>`;
}
