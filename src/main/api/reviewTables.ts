import { answersColumn, cellKey, normalAnswer } from '../../shared/reviewTable';
import type { Api, Citation, ReviewCell, ReviewRow, ReviewTable } from '../../shared/types';
import { checkTypedQuotes } from '../quoteCheck';
import { reviewTableCsv, reviewTableSheets } from '../reviewTableExport';
import {
  cellDetail,
  cellsOf,
  columnOf,
  documentsOfRow,
  pruneCells,
  putCell,
  tableDetail,
  tableFields,
} from '../reviewTables';
import { fileNameBase, newId, now, saveChosenFile, sha256Hex, stampReview } from '../util';
import { xlsxBytes } from '../xlsx';
import type { ApiContext } from './context';

/** Review tables: documents as rows, questions as columns, each cell an answer with a checked quotation. */
export function reviewTableMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'audit' | 'evidence' | 'db' | 'runs' | 'exported'> & {
    team: Pick<ApiContext['team'], 'freshen'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
    storage: Pick<ApiContext['storage'], 'folderContents' | 'connectorFor'>;
  },
): Pick<
  Api,
  | 'listReviewTables'
  | 'listReviewCells'
  | 'createReviewTable'
  | 'editReviewTable'
  | 'deleteReviewTable'
  | 'assignRows'
  | 'setCellsStatus'
  | 'answerCell'
  | 'exportReviewTable'
> {
  const { deps, store, audit, evidence, db, runs, exported } = ctx;
  const { freshen } = ctx.team;
  const { projectFor } = ctx.access;
  const { folderContents, connectorFor } = ctx.storage;

  /** Every file in the project's folders, by key, as last listed: the files a table's rows may be. */
  const listedFiles = async (projectId: string, wanted: string[], known: ReviewRow[] = []) => {
    const out = new Map<string, ReviewRow>();
    // Rows already in the table, or opened before, need no walk of the folders; a file chosen from the list does.
    if (wanted.every((k) => known.some((r) => r.key === k))) return out;
    const { project } = projectFor(projectId, false);
    for (const f of (await folderContents(project)).files)
      out.set(f.key, { key: f.key, sourceId: f.sourceId, fileRef: f.fileRef, name: f.name, path: f.path });
    return out;
  };

  const tableFor = (tableId: string, write: boolean) => {
    const table = db.reviewTables.find((t) => t.id === tableId);
    if (!table) throw new Error('That review table is no longer in the project.');
    return { table, ...projectFor(table.projectId, write) };
  };

  return {
    async listReviewTables(projectId) {
      projectFor(projectId, false);
      // Teammates' tables and answers arrive through the shared log; fetch what is new before listing.
      await freshen();
      return db.reviewTables
        .filter((t) => t.projectId === projectId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async listReviewCells(tableId) {
      tableFor(tableId, false);
      await freshen();
      return cellsOf(store, tableId);
    },

    async createReviewTable(projectId, input) {
      const { member } = projectFor(projectId, true);
      const at = now();
      const table: ReviewTable = {
        id: newId('tbl'),
        projectId,
        ...tableFields(store, projectId, input, undefined, await listedFiles(projectId, input.rows)),
        createdAt: at,
        createdBy: member.id,
        updatedAt: at,
      };
      db.reviewTables.push(table);
      store.save();
      audit.append({ actor: member.id, projectId, action: 'table.create', detail: tableDetail(table) });
      return table;
    },

    async editReviewTable(tableId, patch) {
      const { table, member } = tableFor(tableId, true);
      const rows = patch.rows ?? table.rows.map((r) => r.key);
      const next = tableFields(
        store,
        table.projectId,
        { name: patch.name ?? table.name, columns: patch.columns ?? table.columns, rows },
        table,
        await listedFiles(table.projectId, rows, table.rows),
      );
      const before = new Map(table.columns.map((c) => [c.id, c]));
      const after = new Set(next.columns.map((c) => c.id));
      const rowsBefore = new Set(table.rows.map((r) => r.key));
      const rowsAfter = new Set(next.rows.map((r) => r.key));
      const changes = {
        ...(next.name !== table.name ? { renamed: { from: table.name, to: next.name } } : {}),
        added: next.columns.filter((c) => !before.has(c.id)).map((c) => c.label),
        removed: table.columns.filter((c) => !after.has(c.id)).map((c) => c.label),
        // A question asked differently: its answers stay, shown as answers to the earlier question until answered again.
        reworded: next.columns
          .filter((c) => before.has(c.id) && !answersColumn(before.get(c.id)!, c))
          .map((c) => c.label),
        rowsAdded: next.rows.filter((r) => !rowsBefore.has(r.key)).length,
        rowsRemoved: table.rows.filter((r) => !rowsAfter.has(r.key)).length,
      };
      Object.assign(table, next, { updatedAt: now() });
      // A row taken out of the table is no longer given to anyone.
      if (table.assignments)
        table.assignments = Object.fromEntries(Object.entries(table.assignments).filter(([k]) => rowsAfter.has(k)));
      const cellsRemoved = pruneCells(store, table);
      store.save();
      audit.append({
        actor: member.id,
        projectId: table.projectId,
        action: 'table.edit',
        detail: { ...tableDetail(table), changes: { ...changes, cellsRemoved } },
      });
      return table;
    },

    async assignRows(tableId, rowKeys, memberId) {
      const { table, project, member } = tableFor(tableId, true);
      if (memberId !== null && !project.memberIds.includes(memberId))
        throw new Error('Rows can only be given to someone on the project.');
      const inTable = new Set(table.rows.map((r) => r.key));
      const keys = [...new Set(rowKeys)].filter((k) => inTable.has(k));
      if (keys.length === 0) throw new Error('None of those rows is in the table.');
      const next = { ...(table.assignments ?? {}) };
      for (const k of keys) {
        if (memberId === null) delete next[k];
        else next[k] = memberId;
      }
      table.assignments = next;
      table.updatedAt = now();
      store.save();
      audit.append({
        actor: member.id,
        projectId: table.projectId,
        action: 'table.assign',
        detail: {
          tableId,
          name: table.name,
          rows: keys.length,
          documents: keys.slice(0, 50).map((k) => table.rows.find((r) => r.key === k)!.name),
          to: memberId,
        },
      });
      return table;
    },

    async deleteReviewTable(tableId) {
      const { table, member } = tableFor(tableId, true);
      const cells = cellsOf(store, tableId).length;
      db.reviewTables = db.reviewTables.filter((t) => t.id !== tableId);
      db.reviewCells = db.reviewCells.filter((c) => c.tableId !== tableId);
      store.save();
      audit.append({
        actor: member.id,
        projectId: table.projectId,
        action: 'table.delete',
        detail: { tableId, name: table.name, cells },
      });
    },

    async setCellsStatus(tableId, cellIds, status) {
      const { table, member } = tableFor(tableId, true);
      const wanted = new Set(cellIds);
      const columns = new Map(table.columns.map((c) => [c.id, c]));
      const changing = db.reviewCells.filter(
        (c) =>
          c.tableId === tableId &&
          wanted.has(c.id) &&
          c.status !== status &&
          // An answer to an earlier wording of the question is answered again, not confirmed.
          !(status === 'confirmed' && !answersColumn(c, columns.get(c.columnId)!)),
      );
      if (changing.length === 0) return 0;
      const at = now();
      for (const cell of changing) stampReview(cell, status, member.id, at);
      store.save();
      // One entry each, so the log names every cell decided and each reaches teammates with its new status.
      for (const cell of changing)
        audit.append({
          actor: member.id,
          projectId: table.projectId,
          action: 'cell.review',
          detail: {
            tableId,
            cellId: cell.id,
            columnId: cell.columnId,
            rowKey: cell.rowKey,
            evidenceId: cell.evidenceId,
            status,
            ...(changing.length > 1 ? { together: changing.length } : {}),
          },
        });
      return changing.length;
    },

    async answerCell(tableId, columnId, rowKey, input) {
      const { table, project, member } = tableFor(tableId, true);
      const column = columnOf(table, columnId);
      const row = table.rows.find((r) => r.key === rowKey);
      if (!row) throw new Error('That file is not a row of this table.');
      const existing = db.reviewCells.find(
        (c) => c.tableId === tableId && cellKey(c.columnId, c.rowKey) === cellKey(columnId, rowKey),
      );
      const notStated = Boolean(input.notStated);
      const answer = notStated ? '' : normalAnswer(column.kind, input.answer);
      // The documents the quotes may be from: the row's file, opened now if no one has yet, then the texts made
      // from it (a scan's words are in the text OCR read). Each quote is checked as the assistant's are.
      let docs = documentsOfRow(store, project.id, rowKey);
      if (docs.length === 0 && (input.citations.length > 0 || !notStated)) {
        const source = project.sources.find((s) => s.id === row.sourceId);
        if (!source) throw new Error("This file's folder is no longer part of the project, so it cannot be opened.");
        // A file from an archive has no place in a folder: it is on record from the moment its archive was read.
        if (row.fileRef.startsWith('derived:'))
          throw new Error('This file was unpacked from an archive that is not on record here. Open the archive first.');
        await evidence.acquire({
          projectId: project.id,
          source,
          connector: connectorFor(source.connectionId),
          fileRef: row.fileRef,
          actor: member.id,
        });
        docs = documentsOfRow(store, project.id, rowKey);
      }
      let citations: Citation[] = [];
      let problems: string[] = [];
      for (const [i, doc] of docs.entries()) {
        const tried = await checkTypedQuotes(
          evidence,
          project.id,
          member,
          'answer_review_cell',
          input.citations.map((c) => ({ ...c, evidenceId: doc.id })),
        );
        if (i === 0) problems = tried.problems;
        if (tried.problems.length === 0) {
          citations = tried.citations;
          problems = [];
          break;
        }
      }
      if (runs.size === 0) evidence.releaseWorkingCopies();
      if (problems.length > 0) throw new Error(`Not saved. ${problems.join(' ')}`);
      const evidenceId = citations[0]?.evidenceId ?? existing?.evidenceId ?? docs[0]?.id ?? '';
      // Quotations already checked stay with the cell, unless the person takes them out or the question changed.
      const kept = existing && !input.dropQuotes && answersColumn(existing, column) ? existing.citations : [];
      const seen = new Set<string>();
      const all = [...kept, ...citations].filter((c) => {
        const k = `${c.page}\u0000${c.quote.replace(/\s+/g, ' ').trim()}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      const at = now();
      // Writing it is putting your name to it, so it starts confirmed by its author, as a finding does.
      const cell: ReviewCell = putCell(store, {
        projectId: project.id,
        tableId,
        columnId,
        rowKey,
        evidenceId,
        question: column.question,
        kind: column.kind,
        answer,
        ...(notStated ? { notStated: true } : {}),
        citations: all,
        status: 'confirmed',
        chatId: '',
        createdAt: existing?.createdAt ?? at,
        proposedBy: member.name,
        author: member.id,
        reviewedBy: member.id,
        reviewedAt: at,
        ...(existing ? { edited: { by: member.id, at } } : {}),
      });
      store.save();
      audit.append({
        actor: member.id,
        projectId: project.id,
        action: existing ? 'cell.edit' : 'cell.record',
        detail: {
          ...cellDetail(cell),
          by: 'person',
          ...(existing
            ? {
                before: {
                  answer: existing.answer,
                  ...(existing.notStated ? { notStated: true } : {}),
                  status: existing.status,
                },
              }
            : {}),
        },
      });
      return cell;
    },

    async exportReviewTable(tableId, format) {
      const { table, project, member } = tableFor(tableId, false);
      const cells = cellsOf(store, tableId);
      const base = fileNameBase(`${project.name}-${table.name}`);
      const file = await deps.chooseSavePath(`${base}.${format}`);
      if (!file) return null;
      const input = {
        table,
        cells,
        members: db.workspace.members,
        exportedAt: now(),
        exportedBy: member.name,
      };
      const bytes =
        format === 'csv' ? Buffer.from(reviewTableCsv(input), 'utf8') : await xlsxBytes(reviewTableSheets(input));
      saveChosenFile(file, bytes);
      const sha256 = sha256Hex(bytes);
      audit.append({
        actor: member.id,
        projectId: table.projectId,
        action: 'table.export',
        detail: { tableId, name: table.name, format, sha256, bytes: bytes.length, cells: cells.length },
      });
      exported.add(file);
      return { file, sha256, bytes: bytes.length };
    },
  };
}
