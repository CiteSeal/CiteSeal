import type { Finding, Member } from '../shared/types';
import { place } from './chronologyReport';
import type { Sheet } from './xlsx';

/**
 * A project's findings as a workbook: one row per finding, to sort and filter, and one row per quotation behind
 * them, each with its document, where in it, and the document's fingerprint, so every row can be traced back.
 */

const STATUS = { proposed: 'Proposed', confirmed: 'Confirmed', rejected: 'Rejected' } as const;
const SEVERITY = { info: 'Info', low: 'Low', medium: 'Medium', high: 'High' } as const;

/** Who recorded a finding: the member who wrote it, or the model that proposed it. */
function recordedBy(f: Finding, name: (id: string | null) => string): string {
  if (f.author) return name(f.author);
  return `AI assistant (${f.proposedBy})`;
}

export function findingsSheets(input: { findings: Finding[]; members: Member[] }): Sheet[] {
  const name = (id: string | null) => (id ? (input.members.find((m) => m.id === id)?.name ?? id) : '');
  // Confirmed first, then those still to decide, then those rejected; the most severe first within each.
  const order = { confirmed: 0, proposed: 1, rejected: 2 } as const;
  const weight = { high: 0, medium: 1, low: 2, info: 3 } as const;
  const findings = [...input.findings].sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      weight[a.severity] - weight[b.severity] ||
      a.createdAt.localeCompare(b.createdAt),
  );
  const number = new Map(findings.map((f, i) => [f.id, i + 1]));
  const summary: Sheet = {
    name: 'Findings',
    widths: [6, 40, 12, 10, 70, 10, 26, 22, 22, 22, 30],
    rows: [
      [
        'No.',
        'Title',
        'Status',
        'Severity',
        'Summary',
        'Quotations',
        'Recorded by',
        'Recorded at',
        'Decided by',
        'Decided at',
        'About the document',
      ],
      ...findings.map((f) => [
        number.get(f.id)!,
        f.title,
        STATUS[f.status],
        SEVERITY[f.severity],
        f.summary,
        f.citations.length || (f.author ? 'None: a note' : 0),
        recordedBy(f, name),
        f.createdAt,
        name(f.reviewedBy),
        f.reviewedAt ?? '',
        f.about?.fileName ?? '',
      ]),
    ],
  };
  const quotations: Sheet = {
    name: 'Quotations',
    widths: [6, 40, 12, 70, 34, 24, 10, 66, 14],
    rows: [
      ['No.', 'Finding', 'Status', 'Quotation', 'Document', 'Where', 'OCR', 'SHA-256', 'Version'],
      ...findings.flatMap((f) =>
        f.citations.map((c) => [
          number.get(f.id)!,
          f.title,
          STATUS[f.status],
          c.quote,
          c.fileName,
          place(c),
          c.ocr ? 'Read by OCR' : '',
          c.sha256,
          c.version ?? '',
        ]),
      ),
    ],
  };
  return [summary, quotations];
}
