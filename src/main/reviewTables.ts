import { cellKey, MAX_COLUMNS, MAX_LABEL, MAX_QUESTION, MAX_ROWS, MAX_TABLE_NAME } from '../shared/reviewTable';
import { clip } from '../shared/text';
import type { ReviewCell, ReviewColumn, ReviewTable, ReviewTableInput } from '../shared/types';
import type { Store } from './store';
import { newId } from './util';

/** Review tables checked and tidied the same way whoever sets them up, and the cells kept one per document and question. */

const KINDS = new Set(['text', 'yes-no', 'date', 'number']);
const tidy = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * A table's name, columns and rows as they are kept, or an error saying in plain words what is wrong. Columns that
 * keep their id keep their cells; rows must be documents on record in the project, each listed once.
 */
export function tableFields(
  store: Store,
  projectId: string,
  input: ReviewTableInput,
  before?: ReviewTable,
): Pick<ReviewTable, 'name' | 'columns' | 'rows'> {
  const name = tidy(input.name);
  if (!name) throw new Error('Give the table a name.');
  if (name.length > MAX_TABLE_NAME) throw new Error(`Keep the name under ${MAX_TABLE_NAME} characters.`);
  if (input.columns.length === 0) throw new Error('Add at least one question.');
  if (input.columns.length > MAX_COLUMNS) throw new Error(`A table takes up to ${MAX_COLUMNS} questions.`);
  const known = new Set(before?.columns.map((c) => c.id) ?? []);
  const labels = new Set<string>();
  const columns: ReviewColumn[] = input.columns.map((c, i) => {
    const label = tidy(c.label);
    const question = (c.question ?? '').replace(/[ \t]+/g, ' ').trim();
    const where = label ? `"${clip(label, 30)}"` : `Question ${i + 1}`;
    if (!label) throw new Error(`${where} needs a heading.`);
    if (label.length > MAX_LABEL) throw new Error(`Keep the heading ${where} under ${MAX_LABEL} characters.`);
    if (labels.has(label.toLowerCase()))
      throw new Error(`Two questions are headed ${where}. Give each its own heading.`);
    labels.add(label.toLowerCase());
    if (!question) throw new Error(`${where} needs a question to ask of each document.`);
    if (question.length > MAX_QUESTION)
      throw new Error(`Keep the question of ${where} under ${MAX_QUESTION} characters.`);
    if (!KINDS.has(c.kind)) throw new Error(`Say what form the answer to ${where} takes.`);
    const id = c.id && known.has(c.id) ? c.id : newId('col');
    return { id, label, question, kind: c.kind };
  });
  const rows: string[] = [];
  const seen = new Set<string>();
  for (const evidenceId of input.rows) {
    if (seen.has(evidenceId)) continue;
    const rec = store.db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
    if (!rec) throw new Error('One of the documents chosen is not on record in this project.');
    seen.add(evidenceId);
    rows.push(evidenceId);
  }
  if (rows.length > MAX_ROWS) throw new Error(`A table takes up to ${MAX_ROWS} documents.`);
  return { name, columns, rows };
}

/** What the audit log keeps of a table: enough to read what was asked of which documents. */
export function tableDetail(t: ReviewTable): Record<string, unknown> {
  return {
    tableId: t.id,
    name: t.name,
    columns: t.columns.map((c) => ({ id: c.id, label: c.label, question: clip(c.question, 300), kind: c.kind })),
    rows: t.rows.length,
  };
}

/** What the audit log keeps of a cell when it is answered. */
export function cellDetail(c: ReviewCell): Record<string, unknown> {
  return {
    tableId: c.tableId,
    columnId: c.columnId,
    evidenceId: c.evidenceId,
    cellId: c.id,
    answer: clip(c.answer, 300),
    ...(c.notStated ? { notStated: true } : {}),
    citations: c.citations.map((q) => ({ evidenceId: q.evidenceId, sha256: q.sha256, page: q.page })),
  };
}

/** The table, or an error a person or the assistant can act on. */
export function tableById(store: Store, tableId: string, projectId?: string): ReviewTable {
  const table = store.db.reviewTables.find((t) => t.id === tableId && (!projectId || t.projectId === projectId));
  if (!table) throw new Error(`There is no review table "${tableId}" in this project.`);
  return table;
}

export function columnOf(table: ReviewTable, columnId: string): ReviewColumn {
  const column = table.columns.find((c) => c.id === columnId);
  if (!column)
    throw new Error(
      `"${table.name}" has no question "${columnId}". Its questions are ${table.columns.map((c) => `${c.id} (${c.label})`).join(', ')}.`,
    );
  return column;
}

export function cellsOf(store: Store, tableId: string): ReviewCell[] {
  return store.db.reviewCells.filter((c) => c.tableId === tableId);
}

/**
 * Keep a cell as the one answer of its document to its question: one already there is replaced in place, keeping
 * its id, so the table shows one answer and the audit log keeps every one given.
 */
export function putCell(store: Store, cell: Omit<ReviewCell, 'id'>): ReviewCell {
  const at = store.db.reviewCells.findIndex(
    (c) => c.tableId === cell.tableId && cellKey(c.columnId, c.evidenceId) === cellKey(cell.columnId, cell.evidenceId),
  );
  if (at >= 0) {
    const kept: ReviewCell = { ...cell, id: store.db.reviewCells[at].id };
    store.db.reviewCells[at] = kept;
    return kept;
  }
  const fresh: ReviewCell = { ...cell, id: newId('cel') };
  store.db.reviewCells.push(fresh);
  return fresh;
}

/** Cells left without a place after a table changed: of a question taken out, or of a document no longer a row. */
export function pruneCells(store: Store, table: ReviewTable): number {
  const columns = new Set(table.columns.map((c) => c.id));
  const rows = new Set(table.rows);
  const before = store.db.reviewCells.length;
  store.db.reviewCells = store.db.reviewCells.filter(
    (c) => c.tableId !== table.id || (columns.has(c.columnId) && rows.has(c.evidenceId)),
  );
  return before - store.db.reviewCells.length;
}
