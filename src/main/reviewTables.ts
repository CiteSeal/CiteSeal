import { cellKey, MAX_COLUMNS, MAX_LABEL, MAX_QUESTION, MAX_ROWS, MAX_TABLE_NAME } from '../shared/reviewTable';
import { clip } from '../shared/text';
import type {
  EvidenceRecord,
  ReviewCell,
  ReviewColumn,
  ReviewRow,
  ReviewTable,
  ReviewTableInput,
} from '../shared/types';
import { fileKey } from './fileindex';
import { isArchiveEntry, standsAlone } from '../shared/parts';
import type { Store } from './store';
import { newId } from './util';

/** Review tables checked and tidied the same way whoever sets them up, and the cells kept one per document and question. */

const KINDS = new Set(['text', 'yes-no', 'date', 'number']);
const tidy = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * The file a document is, or was made from: the original at the end of its chain of derived copies. A file unpacked
 * from an archive is a file of its own, so the chain stops there: its text version belongs to it, not to the archive.
 */
export function originalOf(store: Store, rec: EvidenceRecord): EvidenceRecord {
  let r = rec;
  for (let i = 0; i < 20 && r.derivedFrom?.evidenceId && !isArchiveEntry(r); i++) {
    const parent = store.db.evidence.find((e) => e.id === r.derivedFrom!.evidenceId);
    if (!parent) break;
    r = parent;
  }
  return r;
}

/**
 * A document's row: the file in the project's folders it is, or was made from, or the file from an archive it is or
 * was made from. Null for one the assistant wrote.
 */
export function rowOfDocument(store: Store, rec: EvidenceRecord): ReviewRow | null {
  const original = originalOf(store, rec);
  if (!standsAlone(original)) return null;
  return {
    key: fileKey(original.sourceId, original.fileRef),
    sourceId: original.sourceId,
    fileRef: original.fileRef,
    name: original.name,
    path: original.path,
  };
}

/**
 * Every file a project's tables may ask about that is known without walking its folders: the files opened so far, and
 * the files unpacked from the archives among them.
 */
export function filesOnRecord(store: Store, projectId: string): Map<string, ReviewRow> {
  const out = new Map<string, ReviewRow>();
  for (const rec of store.db.evidence)
    if (rec.projectId === projectId && standsAlone(rec)) {
      const row = rowOfDocument(store, rec);
      if (row) out.set(row.key, row);
    }
  return out;
}

/**
 * The documents an answer for a row may quote: the row's file as opened (the newest version first), then the texts
 * the app made from it, such as the text OCR read from a scan. Empty while the file has not been opened.
 */
export function documentsOfRow(store: Store, projectId: string, rowKey: string): EvidenceRecord[] {
  const originals = store.db.evidence
    .filter((e) => e.projectId === projectId && standsAlone(e) && fileKey(e.sourceId, e.fileRef) === rowKey)
    .sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt));
  const ids = new Set(originals.map((e) => e.id));
  const made = store.db.evidence.filter(
    (e) => e.projectId === projectId && e.derivedFrom?.evidenceId && ids.has(originalOf(store, e).id) && !ids.has(e.id),
  );
  return [...originals, ...made];
}

/**
 * A table's name, columns and rows as they are kept, or an error saying in plain words what is wrong. Columns that
 * keep their id keep their cells. Rows are files, by key: each must be in the project's folders as last listed
 * (`listed`), opened before, or already a row; each is kept once.
 */
export function tableFields(
  store: Store,
  projectId: string,
  input: ReviewTableInput,
  before?: ReviewTable,
  listed?: Map<string, ReviewRow>,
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
  const kept = new Map((before?.rows ?? []).map((r) => [r.key, r]));
  const opened = filesOnRecord(store, projectId);
  const rows: ReviewRow[] = [];
  const seen = new Set<string>();
  for (const key of input.rows) {
    if (seen.has(key)) continue;
    // What the folder lists now wins: a file renamed or moved since it was opened shows as it is now.
    const row = listed?.get(key) ?? kept.get(key) ?? opened.get(key);
    if (!row) throw new Error("One of the files chosen is not in the project's folders any more. List them again.");
    seen.add(key);
    rows.push(row);
  }
  if (rows.length > MAX_ROWS) throw new Error(`A table takes up to ${MAX_ROWS} files.`);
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
    rowKey: c.rowKey,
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
    (c) => c.tableId === cell.tableId && cellKey(c.columnId, c.rowKey) === cellKey(cell.columnId, cell.rowKey),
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

/** Cells left without a place after a table changed: of a question taken out, or of a file no longer a row. */
export function pruneCells(store: Store, table: ReviewTable): number {
  const columns = new Set(table.columns.map((c) => c.id));
  const rows = new Set(table.rows.map((r) => r.key));
  const before = store.db.reviewCells.length;
  store.db.reviewCells = store.db.reviewCells.filter(
    (c) => c.tableId !== table.id || (columns.has(c.columnId) && rows.has(c.rowKey)),
  );
  return before - store.db.reviewCells.length;
}
