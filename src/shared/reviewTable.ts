import { FACT_DATE_FORMS, factDateLabel, normalFactDate } from './chronology';
import type { ReviewAnswerKind, ReviewCell, ReviewColumn, ReviewTable } from './types';

/**
 * Review tables: documents as rows, questions as columns, and in each cell the answer one document gives,
 * with the passage that shows it. Rules here are shared by the app's engine and its screens.
 */

export const MAX_COLUMNS = 40;
export const MAX_ROWS = 5000;
export const MAX_LABEL = 80;
export const MAX_QUESTION = 1000;
export const MAX_ANSWER = 2000;
export const MAX_TABLE_NAME = 120;

export const KIND_LABEL: Record<ReviewAnswerKind, string> = {
  text: 'Words',
  'yes-no': 'Yes or no',
  date: 'Date',
  number: 'Number',
};

/** The cell of a question and a row, by the question's id and the row's file key. */
export const cellKey = (columnId: string, rowKey: string) => `${columnId}\u0000${rowKey}`;

/** The cells of one table, by document and question. */
export function cellIndex(cells: ReviewCell[]): Map<string, ReviewCell> {
  return new Map(cells.map((c) => [cellKey(c.columnId, c.rowKey), c]));
}

/** The cell answers the question the column asks now, in the form it asks for. */
export const answersColumn = (cell: Pick<ReviewCell, 'question' | 'kind'>, column: ReviewColumn) =>
  cell.question === column.question && cell.kind === column.kind;

/**
 * Where a cell stands: nothing yet, answered to an earlier wording of the question, or its review status. Only a
 * confirmed cell that answers the question as it is now asked counts as done.
 */
export type CellState = 'empty' | 'changed' | ReviewCell['status'];

export function cellState(cell: ReviewCell | undefined, column: ReviewColumn): CellState {
  if (!cell) return 'empty';
  if (!answersColumn(cell, column)) return 'changed';
  return cell.status;
}

/** Cells the assistant may answer: every one but a confirmed answer to the question as it is now asked. */
export const openToAnswer = (state: CellState) => state !== 'confirmed';

/** How far a table has got: cells in all, and how many are confirmed, proposed, rejected, changed or empty. */
export function tableProgress(table: ReviewTable, cells: ReviewCell[]): Record<CellState, number> & { total: number } {
  const index = cellIndex(cells);
  const out = { total: 0, empty: 0, changed: 0, proposed: 0, confirmed: 0, rejected: 0 };
  for (const row of table.rows)
    for (const column of table.columns) {
      out.total += 1;
      out[cellState(index.get(cellKey(column.id, row.key)), column)] += 1;
    }
  return out;
}

const YES = /^(yes|y|true)$/i;
const NO = /^(no|n|false)$/i;

/**
 * An answer as it is kept, in the column's form, or an error saying how to write it. A date is written as the
 * chronology writes one, so it sorts; a number keeps its digits, sign and decimal point, and drops spaces and
 * thousands separators.
 */
export function normalAnswer(kind: ReviewAnswerKind, raw: string): string {
  const text = raw.replace(/[ \t]+/g, ' ').trim();
  if (!text) throw new Error('Give the answer, or mark the question as not stated in the document.');
  if (text.length > MAX_ANSWER)
    throw new Error(`Keep the answer under ${MAX_ANSWER} characters; it has ${text.length}.`);
  switch (kind) {
    case 'yes-no':
      if (YES.test(text)) return 'Yes';
      if (NO.test(text)) return 'No';
      throw new Error('This question takes Yes or No.');
    case 'date': {
      const date = normalFactDate(text);
      if (!date) throw new Error(`"${text}" is not a date the table can read. Write it as ${FACT_DATE_FORMS}.`);
      return date;
    }
    case 'number': {
      const bare = text.replace(/[\s,]/g, '');
      if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(bare))
        throw new Error(
          `"${text}" is not a number. Write the digits alone, such as 125000 or 2.5; put units in the question.`,
        );
      return bare.replace(/^\+/, '');
    }
    default:
      return text;
  }
}

/** An answer as a screen or an export shows it. */
export function answerLabel(cell: Pick<ReviewCell, 'answer' | 'kind' | 'notStated'>): string {
  if (cell.notStated) return 'Not stated';
  if (cell.kind === 'date') return factDateLabel(cell.answer);
  if (cell.kind === 'number') return groupDigits(cell.answer);
  return cell.answer;
}

/** A number as kept, with its whole part grouped in thousands: 18400 reads 18,400; 2.5 and -1250.75 keep their decimals. */
export function groupDigits(digits: string): string {
  const m = digits.match(/^(-?)(\d+)(\.\d*)?$/);
  if (!m) return digits;
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${m[3] ?? ''}`;
}
