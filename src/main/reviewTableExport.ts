import { answerLabel, cellIndex, cellKey, cellState, KIND_LABEL } from '../shared/reviewTable';
import type { EvidenceRecord, Member, ReviewCell, ReviewTable } from '../shared/types';
import { place } from './chronologyReport';
import type { Sheet } from './xlsx';

/** A review table as a workbook or a CSV file: the grid as it is shown, and every quotation behind it. */

const STATE_LABEL = {
  empty: 'Not answered',
  changed: 'Answers an earlier question',
  proposed: 'Proposed',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
} as const;

interface ExportInput {
  table: ReviewTable;
  cells: ReviewCell[];
  evidence: EvidenceRecord[];
  members: Member[];
  exportedAt: string;
  exportedBy: string;
}

/** The grid: one row per document, and for each question its answer and where that answer stands. */
function grid({ table, cells, evidence }: ExportInput): (string | number)[][] {
  const index = cellIndex(cells);
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const head = ['Document', 'Path', ...table.columns.flatMap((c) => [c.label, `${c.label}: status`])];
  const rows = table.rows.map((evidenceId) => {
    const rec = byId.get(evidenceId);
    return [
      rec?.name ?? evidenceId,
      rec?.path ?? '',
      ...table.columns.flatMap((col) => {
        const cell = index.get(cellKey(col.id, evidenceId));
        const state = cellState(cell, col);
        const answer = cell ? answerLabel(cell) : '';
        // A number answered to the question as asked now goes in as a number, so it adds up.
        const value =
          cell && state !== 'changed' && col.kind === 'number' && !cell.notStated ? Number(cell.answer) : answer;
        return [value, STATE_LABEL[state]];
      }),
    ];
  });
  return [head, ...rows];
}

/** Every answer with its quotations, who gave it and who decided it. */
function quotations({ table, cells, evidence, members }: ExportInput): (string | number)[][] {
  const name = (id: string | null | undefined) => (id ? (members.find((m) => m.id === id)?.name ?? id) : '');
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const index = cellIndex(cells);
  const head = [
    'Document',
    'Question',
    'Answer',
    'Status',
    'Quotation',
    'Where',
    'Read by OCR',
    'SHA-256',
    'Answered by',
    'Answered at',
    'Reviewed by',
    'Reviewed at',
    'Asked as',
  ];
  const out: (string | number)[][] = [head];
  for (const evidenceId of table.rows)
    for (const col of table.columns) {
      const cell = index.get(cellKey(col.id, evidenceId));
      if (!cell) continue;
      const common = (quote: string, where: string, ocr: string, sha: string) => [
        byId.get(evidenceId)?.name ?? evidenceId,
        col.label,
        answerLabel(cell),
        STATE_LABEL[cellState(cell, col)],
        quote,
        where,
        ocr,
        sha,
        cell.author ? name(cell.author) : cell.proposedBy,
        cell.createdAt,
        name(cell.reviewedBy),
        cell.reviewedAt ?? '',
        cell.question === col.question ? '' : cell.question,
      ];
      if (cell.citations.length === 0) out.push(common('', '', '', ''));
      for (const c of cell.citations) out.push(common(c.quote, place(c), c.ocr ? 'yes' : '', c.sha256));
    }
  return out;
}

export function reviewTableSheets(input: ExportInput): Sheet[] {
  const { table } = input;
  const about: (string | number)[][] = [
    ['Review table', table.name],
    ['Exported', input.exportedAt],
    ['Exported by', input.exportedBy],
    ['Documents', table.rows.length],
    [],
    ['Question', 'Asked of each document', 'Form of answer'],
    ...table.columns.map((c) => [c.label, c.question, KIND_LABEL[c.kind]]),
    [],
    [
      'Each quotation was checked word for word against the stored text of the page it names before the answer was kept. The check does not show that the answer is a fair reading of the quotation; the status says whether a person has confirmed it.',
    ],
  ];
  return [
    { name: 'Answers', rows: grid(input), widths: [36, 40, ...table.columns.flatMap(() => [32, 14])] },
    { name: 'Quotations', rows: quotations(input), widths: [36, 24, 28, 14, 60, 16, 10, 20, 24, 22, 20, 22, 30] },
    { name: 'About', rows: about, widths: [24, 70, 16] },
  ];
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The grid alone, as CSV with a byte-order mark so spreadsheet programs read its accents. */
export function reviewTableCsv(input: ExportInput): string {
  return `\uFEFF${grid(input)
    .map((r) => r.map(csvCell).join(','))
    .join('\r\n')}\r\n`;
}
