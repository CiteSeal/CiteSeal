import {
  chronologyConflicts,
  chronologyGaps,
  factWhen,
  factWhenAfter,
  gapLength,
  factDateLabel,
} from '../shared/chronology';
import { type Block, docxBytes, type Run } from './docxWriter';
import { appearances } from '../shared/people';
import { assistantChanges, withdrawnByAssistant } from '../shared/assistantChanges';
import type { Citation, Fact, Member, Person, Project, UnreadPassage } from '../shared/types';
import { csv, escapeHtml as esc } from './util';

/** The chronology as it is printed (in the review report and on its own) and as a CSV file for a spreadsheet. */

export const when = (iso: string | null | undefined) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : '');

export const place = (c: Citation) =>
  c.unit === 'frame'
    ? `frame ${c.page}${c.atSeconds !== undefined ? ` at ${Math.floor(c.atSeconds / 60)}:${String(Math.floor(c.atSeconds % 60)).padStart(2, '0')}` : ''}`
    : `${c.unit} ${c.page}${c.cells ? `, ${c.cells}` : ''}`;

/** The passages behind a fact or an entry, each with where it is and the fingerprint of its file. */
const sourcesHtml = (cs: Citation[]) =>
  cs.length
    ? cs
        .map(
          (c) =>
            `<div class="src">“${esc(c.quote)}”<div class="meta">${esc(c.fileName)} · ${esc(place(c))}${c.ocr ? ' · <b>read by OCR</b>' : ''} · SHA-256 <span class="mono">${esc(c.sha256)}</span></div></div>`,
        )
        .join('')
    : '<div class="meta"><i>No quotation: written from what a person knows.</i></div>';

type NameOf = (id: string | null | undefined) => string;

/** Who recorded a fact and who decided on it, in one line. */
function provenance(f: Fact | Person, name: NameOf): string {
  const by = f.author ? `Written by ${name(f.author)}` : `Proposed by ${f.proposedBy}`;
  // Withdrawn by the assistant: no person decided, and the line below says who set it aside and why.
  const decided =
    f.status === 'proposed'
      ? '; not yet reviewed by a person'
      : withdrawnByAssistant(f)
        ? ''
        : `; ${f.status} by ${name(f.reviewedBy)} on ${when(f.reviewedAt)}`;
  const edited = f.edited ? `; changed by ${name(f.edited.by)} on ${when(f.edited.at)}` : '';
  const assistant = assistantChanges(f, when)
    .map((line) => `; ${line}`)
    .join('');
  return `${by} on ${when(f.createdAt)}${decided}${edited}${assistant}.`;
}

/** The table of facts, earliest first, with a line wherever nothing is on record for a long stretch. Rejected ones are left out. */
export function chronologyTable(facts: Fact[], name: NameOf): string {
  const shown = facts.filter((f) => f.status !== 'rejected');
  if (shown.length === 0) return '<p>No facts are in the chronology.</p>';
  const gaps = new Map(chronologyGaps(shown).map((g) => [g.afterId, g]));
  const rows = shown.map((f, i) => {
    const gap = gaps.get(f.id);
    const sources = sourcesHtml(f.citations);
    // A day is said once, as on the screen: the facts after the first on the same day give only their time.
    const when = factWhenAfter(f, shown[i - 1]);
    return `<tr>
    <td class="when${when.sameDay ? ' same-day' : ''}">${esc(when.text)}</td>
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
  .chron td.when.same-day { color: #666; }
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
  /** Pages a model's provider refused in this project, and whether each was read since. */
  unread?: UnreadPassage[];
}

/** What was not read, in words: one line per passage a provider refused and nothing has read since. */
export function unreadLines(unread: UnreadPassage[] | undefined): string[] {
  return (unread ?? [])
    .filter((g) => !g.readLater)
    .map(
      (g) => `“${g.name}”, pages ${g.pages}: refused by ${g.refusedBy}'s content filter (${g.code}), not read since.`,
    );
}

const UNREAD_NOTE =
  'A model was not sent these pages because its provider refused them for their content, and no model has read them since. ' +
  'Nothing in this chronology rests on them.';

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
${
  unreadLines(r.unread).length
    ? `<h3>Not read</h3><p class="meta">${UNREAD_NOTE}</p><ul>${unreadLines(r.unread)
        .map((l) => `<li>${esc(l)}</li>`)
        .join('')}</ul>`
    : ''
}
${chronologyTable(r.facts, name)}
${rejectedFacts(r.facts, name)}
</html>`;
}

/** The chronology as a Word document: the same as the printed one, to edit and send on. */
export async function chronologyDocx(r: ChronologyExportInput): Promise<Buffer> {
  const name: NameOf = (id) => r.members.find((m) => m.id === id)?.name ?? id ?? 'unknown';
  const count = (s: Fact['status']) => r.facts.filter((f) => f.status === s).length;
  const shown = r.facts.filter((f) => f.status !== 'rejected');
  const gaps = new Map(chronologyGaps(shown).map((g) => [g.afterId, g]));
  const byId = new Map(r.facts.map((f) => [f.id, f]));
  const rows: Run[][][] = [];
  for (const [i, f] of shown.entries()) {
    // A day is said once, as on the screen: the facts after the first on the same day give only their time.
    const when = factWhenAfter(f, shown[i - 1]);
    rows.push([
      [
        ...(when.text ? [{ text: when.text, bold: !when.sameDay, muted: when.sameDay }] : []),
        { text: f.status, small: true, muted: true },
      ],
      [
        { text: f.statement },
        { text: f.author ? `Written by ${name(f.author)}` : `Proposed by ${f.proposedBy}`, small: true, muted: true },
      ],
      [
        ...(f.people.length ? [{ text: `People: ${f.people.join(', ')}`, small: true }] : []),
        ...(f.issues.length ? [{ text: `Issues: ${f.issues.join(', ')}`, small: true }] : []),
      ],
      f.citations.length
        ? f.citations.flatMap((c) => [
            { text: `“${c.quote}”`, italic: true, small: true },
            { text: `${c.fileName}, ${place(c)}${c.ocr ? ' (read by OCR)' : ''}`, small: true, muted: true },
            { text: `SHA-256 ${c.sha256}`, small: true, muted: true, mono: true },
          ])
        : [{ text: 'No quotation: a person’s own knowledge.', small: true, muted: true }],
    ]);
    const gap = gaps.get(f.id);
    if (gap)
      rows.push([
        [],
        [
          {
            text: `Nothing on record for ${gapLength(gap.days)}, ${factDateLabel(gap.from)} to ${factDateLabel(gap.to)}.`,
            italic: true,
            muted: true,
          },
        ],
        [],
        [],
      ]);
  }
  const conflicts = chronologyConflicts(r.facts);
  const blocks: Block[] = [
    { kind: 'heading', level: 1, text: `${r.project.name}: chronology` },
    {
      kind: 'paragraph',
      runs: [
        {
          text: `${count('confirmed')} confirmed, ${count('proposed')} proposed and ${count('rejected')} rejected. Exported ${when(r.exportedAt)} by ${r.exportedBy}, from CiteSeal.`,
          small: true,
          muted: true,
        },
      ],
    },
    { kind: 'paragraph', runs: [{ text: NOTE, small: true, muted: true }] },
    ...(unreadLines(r.unread).length
      ? ([
          { kind: 'heading', level: 2, text: 'Not read' },
          { kind: 'paragraph', runs: [{ text: UNREAD_NOTE, small: true, muted: true }] },
          ...unreadLines(r.unread).map((l): Block => ({ kind: 'paragraph', runs: [{ text: l }] })),
        ] as Block[])
      : []),
    shown.length
      ? {
          kind: 'table',
          widths: [1500, 4000, 1700, 2438],
          header: ['When', 'What happened', 'People and issues', 'Sources'],
          rows,
        }
      : { kind: 'paragraph', runs: [{ text: 'No facts are in the chronology.' }] },
    ...(conflicts.length
      ? ([
          { kind: 'heading', level: 2, text: 'Facts that may contradict each other' },
          {
            kind: 'paragraph',
            runs: [
              {
                text: 'Found by the app from the facts’ words and dates: a lead to read, not a finding.',
                small: true,
                muted: true,
              },
            ],
          },
          ...conflicts.map((c): Block => ({
            kind: 'paragraph',
            runs: [
              {
                text:
                  c.kind === 'date'
                    ? `Dated apart: ${factWhen(byId.get(c.a)!)} and ${factWhen(byId.get(c.b)!)}. `
                    : `Different figures: ${c.figures![0].join(', ')} and ${c.figures![1].join(', ')}. `,
                bold: true,
              },
              { text: `“${byId.get(c.a)!.statement}” and “${byId.get(c.b)!.statement}”` },
            ],
          })),
        ] as Block[])
      : []),
    ...(count('rejected')
      ? ([
          { kind: 'heading', level: 2, text: 'Rejected' },
          ...r.facts
            .filter((f) => f.status === 'rejected')
            .map((f): Block => ({
              kind: 'paragraph',
              runs: [
                { text: `${factWhen(f)}: `, bold: true },
                { text: f.statement },
                {
                  text: withdrawnByAssistant(f)
                    ? `  ${assistantChanges(f, when)[0]}.`
                    : `  Rejected by ${name(f.reviewedBy)}.`,
                  small: true,
                  muted: true,
                },
              ],
            })),
        ] as Block[])
      : []),
  ];
  return docxBytes(blocks, `${r.project.name} chronology`);
}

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
    withdrawnByAssistant(f) ? `withdrawn by the assistant (${f.withdrawn!.by})` : name(f.reviewedBy),
    f.reviewedAt ?? '',
    f.citations.map((c) => `“${c.quote}”`).join('\n'),
    f.citations.map((c) => `${c.fileName}, ${place(c)}`).join('\n'),
    f.citations.map((c) => c.sha256).join('\n'),
    f.id,
  ]);
  return csv([head, ...rows]);
}

/** Who's who in the review report: each entry with its other names, role, the passages behind it and the facts naming it. */
export function peopleTable(people: Person[], facts: Fact[], name: NameOf): string {
  const standing = people.filter((p) => p.status !== 'rejected');
  if (standing.length === 0) return '<p>No one is listed in who’s who.</p>';
  const seen = appearances(people, facts);
  const rows = standing.map((p) => {
    const a = seen.get(p.id);
    const sources = sourcesHtml(p.citations);
    return `<tr>
    <td><b>${esc(p.name)}</b> <span class="tag ${p.status}">${p.status}</span><div class="meta">${p.kind === 'organization' ? 'Organization' : 'Person'}${p.aliases.length ? ` · also named ${esc(p.aliases.join(', '))}` : ''}</div></td>
    <td>${p.role ? esc(p.role) : '<span class="meta">No role recorded.</span>'}${sources}
      ${p.note ? `<div class="meta">Reviewer’s note: ${esc(p.note)}</div>` : ''}
      <div class="meta">${a ? `Named in ${a.facts.length === 1 ? '1 fact' : `${a.facts.length} facts`} of the chronology, ${a.first === a.last ? `dated ${esc(factDateLabel(a.first!))}` : `from ${esc(factDateLabel(a.first!))} to ${esc(factDateLabel(a.last!))}`}.` : 'Named in no fact of the chronology.'} ${esc(provenance(p, name))}</div></td>
  </tr>`;
  });
  return `<table class="chron"><thead><tr><th style="width:26%">Who</th><th>What the documents say, and the passages that show it</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
