import { chronologyGaps, factWhen, gapLength, factDateLabel } from '../shared/chronology';
import { appearances } from '../shared/people';
import type { Citation, Fact, Member, Person, Project } from '../shared/types';
import { escapeHtml as esc } from './util';

/** The chronology as it is printed (in the review report and on its own) and as a CSV file for a spreadsheet. */

const when = (iso: string | null | undefined) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : '');

const place = (c: Citation) =>
  c.unit === 'frame'
    ? `frame ${c.page}${c.atSeconds !== undefined ? ` at ${Math.floor(c.atSeconds / 60)}:${String(Math.floor(c.atSeconds % 60)).padStart(2, '0')}` : ''}`
    : `${c.unit} ${c.page}`;

type NameOf = (id: string | null | undefined) => string;

/** Who recorded a fact and who decided on it, in one line. */
function provenance(f: Fact | Person, name: NameOf): string {
  const by = f.author ? `Written by ${name(f.author)}` : `Proposed by ${f.proposedBy}`;
  const decided =
    f.status === 'proposed'
      ? 'not yet reviewed by a person'
      : `${f.status} by ${name(f.reviewedBy)} on ${when(f.reviewedAt)}`;
  const edited = f.edited ? `; changed by ${name(f.edited.by)} on ${when(f.edited.at)}` : '';
  return `${by} on ${when(f.createdAt)}; ${decided}${edited}.`;
}

/** The table of facts, earliest first, with a line wherever nothing is on record for a long stretch. Rejected ones are left out. */
export function chronologyTable(facts: Fact[], name: NameOf): string {
  const shown = facts.filter((f) => f.status !== 'rejected');
  if (shown.length === 0) return '<p>No facts are in the chronology.</p>';
  const gaps = new Map(chronologyGaps(shown).map((g) => [g.afterId, g]));
  const rows = shown.map((f) => {
    const gap = gaps.get(f.id);
    const sources = f.citations.length
      ? f.citations
          .map(
            (c) =>
              `<div class="src">“${esc(c.quote)}”<div class="meta">${esc(c.fileName)} · ${esc(place(c))}${c.ocr ? ' · <b>read by OCR</b>' : ''} · SHA-256 <span class="mono">${esc(c.sha256)}</span></div></div>`,
          )
          .join('')
      : '<div class="meta"><i>No quotation: written from what a person knows.</i></div>';
    return `<tr>
    <td class="when">${esc(factWhen(f))}</td>
    <td><div>${esc(f.statement)} <span class="tag ${f.status}">${f.status}</span></div>
      ${f.people.length ? `<div class="meta">People: ${esc(f.people.join(', '))}</div>` : ''}
      ${f.issues.length ? `<div class="meta">Issues: ${esc(f.issues.join(', '))}</div>` : ''}
      ${sources}
      <div class="meta">${esc(provenance(f, name))}</div></td>
  </tr>${gap ? `<tr class="gap"><td colspan="2">Nothing on record between ${esc(factDateLabel(gap.from))} and ${esc(factDateLabel(gap.to))} (${gapLength(gap.days)}).</td></tr>` : ''}`;
  });
  return `<table class="chron"><thead><tr><th style="width:20%">When</th><th>What happened, and the passages that show it</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/** Rejected facts, listed briefly so the record shows what was set aside. */
export function rejectedFacts(facts: Fact[], name: NameOf): string {
  const rejected = facts.filter((f) => f.status === 'rejected');
  if (rejected.length === 0) return '';
  return `<h3>Rejected (${rejected.length})</h3><ul class="rejected">${rejected
    .map(
      (f) => `<li>${esc(factWhen(f))}: ${esc(f.statement)} <span class="meta">${esc(provenance(f, name))}</span></li>`,
    )
    .join('')}</ul>`;
}

/** Styles for the chronology, shared by the review report and the chronology's own PDF. */
export const CHRONOLOGY_STYLE = `
  .chron td.when { font-family: Helvetica, Arial, sans-serif; font-size: 8.5pt; white-space: nowrap; }
  .chron .src { margin: 3pt 0; padding: 3pt 6pt; background: #f1efe8; font-size: 9pt; break-inside: avoid; }
  .chron tr.gap td { font-family: Helvetica, Arial, sans-serif; font-size: 7.5pt; color: #8a5a08; font-style: italic; border-bottom: none; padding: 4pt 0; }
  .rejected { font-size: 8.5pt; color: #555; padding-left: 14pt; }
`;

export interface ChronologyExportInput {
  project: Project;
  facts: Fact[];
  members: Member[];
  exportedAt: string;
  exportedBy: string;
}

const NOTE =
  'Each quotation was checked word for word against the stored text of the page it names when the fact was recorded. ' +
  'The date, the statement and the people are the reading of whoever recorded the fact, and its status says whether a person has confirmed it. ' +
  'A line saying nothing is on record describes this chronology, not what happened.';

/** The chronology on its own, to print. */
export function chronologyHtml(r: ChronologyExportInput): string {
  const name: NameOf = (id) => r.members.find((m) => m.id === id)?.name ?? id ?? 'unknown';
  const count = (s: Fact['status']) => r.facts.filter((f) => f.status === s).length;
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<title>${esc(r.project.name)} · chronology</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font: 10pt/1.45 Georgia, 'Times New Roman', serif; color: #111; }
  h1 { font-size: 18pt; margin: 0 0 4pt; }
  h3 { font-size: 11pt; margin: 14pt 0 4pt; }
  .meta, th, .tag { font-family: Helvetica, Arial, sans-serif; }
  .meta { font-size: 7.5pt; line-height: 1.4; color: #555; overflow-wrap: anywhere; }
  .mono { font-family: Menlo, Consolas, 'Courier New', monospace; font-size: 7pt; overflow-wrap: anywhere; }
  .tag { display: inline-block; font-size: 7pt; padding: 1pt 5pt; border: .6pt solid #777; border-radius: 8pt; vertical-align: 1pt; color: #333; }
  .tag.confirmed { color: #1f6b3f; border-color: #1f6b3f; }
  .tag.proposed { color: #8a5a08; border-color: #8a5a08; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 4pt 6pt 4pt 0; border-bottom: .4pt solid #ccc; }
  th { font-size: 7.5pt; color: #444; }
  thead th { border-bottom: .8pt solid #111; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  ${CHRONOLOGY_STYLE}
</style>
<div class="meta">CiteSeal chronology</div>
<h1>${esc(r.project.name)}</h1>
<p class="meta">${count('confirmed')} confirmed, ${count('proposed')} proposed and ${count('rejected')} rejected. Exported ${when(r.exportedAt)} by ${esc(r.exportedBy)}.</p>
<p class="meta">${NOTE}</p>
${chronologyTable(r.facts, name)}
${rejectedFacts(r.facts, name)}
</html>`;
}

/** One field of a CSV row: quoted when it holds a comma, a quote mark or a line break. */
const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The chronology as CSV, one fact a row, earliest first, every status included. It starts with a byte-order
 * mark so that spreadsheet programs read it as UTF-8.
 */
export function chronologyCsv(facts: Fact[], members: Member[]): string {
  const name: NameOf = (id) => (id ? (members.find((m) => m.id === id)?.name ?? id) : '');
  const head = [
    'Date',
    'Until',
    'Approximate',
    'When',
    'What happened',
    'People',
    'Issues',
    'Status',
    'Recorded by',
    'Recorded at',
    'Reviewed by',
    'Reviewed at',
    'Quotations',
    'Documents',
    'SHA-256',
    'Fact id',
  ];
  const rows = facts.map((f) => [
    f.date,
    f.until ?? '',
    f.approximate ? 'yes' : '',
    factWhen(f),
    f.statement,
    f.people.join('; '),
    f.issues.join('; '),
    f.status,
    f.author ? name(f.author) : f.proposedBy,
    f.createdAt,
    name(f.reviewedBy),
    f.reviewedAt ?? '',
    f.citations.map((c) => `“${c.quote}”`).join('\n'),
    f.citations.map((c) => `${c.fileName}, ${place(c)}`).join('\n'),
    f.citations.map((c) => c.sha256).join('\n'),
    f.id,
  ]);
  return `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** Who's who in the review report: each entry with its other names, role, the passages behind it and the facts naming it. */
export function peopleTable(people: Person[], facts: Fact[], name: NameOf): string {
  const standing = people.filter((p) => p.status !== 'rejected');
  if (standing.length === 0) return '<p>No one is listed in who’s who.</p>';
  const seen = appearances(people, facts);
  const rows = standing.map((p) => {
    const a = seen.get(p.id);
    const sources = p.citations.length
      ? p.citations
          .map(
            (c) =>
              `<div class="src">“${esc(c.quote)}”<div class="meta">${esc(c.fileName)} · ${esc(place(c))}${c.ocr ? ' · <b>read by OCR</b>' : ''} · SHA-256 <span class="mono">${esc(c.sha256)}</span></div></div>`,
          )
          .join('')
      : '<div class="meta"><i>No quotation: written from what a person knows.</i></div>';
    return `<tr>
    <td><b>${esc(p.name)}</b> <span class="tag ${p.status}">${p.status}</span><div class="meta">${p.kind === 'organization' ? 'Organization' : 'Person'}${p.aliases.length ? ` · also named ${esc(p.aliases.join(', '))}` : ''}</div></td>
    <td>${p.role ? esc(p.role) : '<span class="meta">No role recorded.</span>'}${sources}
      ${p.note ? `<div class="meta">Reviewer’s note: ${esc(p.note)}</div>` : ''}
      <div class="meta">${a ? `Named in ${a.facts.length === 1 ? '1 fact' : `${a.facts.length} facts`} of the chronology, ${a.first === a.last ? `dated ${esc(factDateLabel(a.first!))}` : `from ${esc(factDateLabel(a.first!))} to ${esc(factDateLabel(a.last!))}`}.` : 'Named in no fact of the chronology.'} ${esc(provenance(p, name))}</div></td>
  </tr>`;
  });
  return `<table class="chron"><thead><tr><th style="width:26%">Who</th><th>What the documents say, and the passages that show it</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
