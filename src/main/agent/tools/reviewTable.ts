import { z } from 'zod';
import {
  answerLabel,
  cellIndex,
  cellKey,
  cellState,
  KIND_LABEL,
  normalAnswer,
  openToAnswer,
} from '../../../shared/reviewTable';
import { FACT_DATE_HINT } from '../../../shared/chronology';
import { clip } from '../../../shared/text';
import type { ReviewCell, ReviewRow, ReviewTable } from '../../../shared/types';
import { checkCitations } from '../../quoteCheck';
import {
  cellDetail,
  cellsOf,
  columnOf,
  putCell,
  rowOfDocument,
  tableById,
  tableDetail,
  tableFields,
} from '../../reviewTables';
import { fileKey } from '../../fileindex';
import { isArchiveEntry, standsAlone } from '../../../shared/parts';
import { DERIVED_FOLDER } from '../../connectors/derived';
import { OutOfScopeError } from '../../evidence';
import { now, newId } from '../../util';
import { type AgentTool, defineTool, LIST_PAGE, type ToolKit, whoOf } from './define';

/** How each form of answer is written, for the model. */
const HOW: Record<ReviewCell['kind'], string> = {
  text: 'a short answer in words, as the document gives it',
  'yes-no': 'Yes or No',
  date: FACT_DATE_HINT,
  number: 'the number alone, in digits (125000, 2.5), with no units or currency signs',
};

/** Files named one by one, or whole folders, as the tools take them. */
const fileList = z
  .array(z.object({ source_id: z.string(), file_id: z.string() }))
  .max(1000)
  .optional()
  .describe('Files by source_id and file_id, from list_folder or search_files. They need not be opened.');
const folderList = z
  .array(
    z.object({
      source_id: z.string(),
      folder_id: z.string().optional().describe("A folder's id from list_folder; omit for the whole source."),
    }),
  )
  .max(50)
  .optional()
  .describe('Folders whose every file, in every folder inside them too, becomes a row.');

/** Files unpacked from ZIP archives, which no folder lists: by the evidence_id each was given. */
const archiveFileList = z
  .array(z.string())
  .max(1000)
  .optional()
  .describe(
    'Files unpacked from ZIP archives, by the evidence_id open_archive_entry gave each. Each is a row of its own; ' +
      'the archive itself, given in files, is a row whose document is its list of files.',
  );

/** The most files a folder given to a table may hold; more is a sign the wrong folder was named. */
const MAX_FOLDER_FILES = 5000;

// Review tables: the reviewers ask the same questions of many documents, and each cell is one document's answer.
export function reviewTableTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open, sourceById } = kit;

  /**
   * The rows the files and folders given stand for, each looked up in its folder, so only files inside the project's
   * folders become rows. A folder brings every file under it, leaving out the copies the app keeps in _CiteSeal.
   */
  const rowsFrom = async (
    files: { source_id: string; file_id: string }[] = [],
    folders: { source_id: string; folder_id?: string }[] = [],
    archived: string[] = [],
  ): Promise<Map<string, ReviewRow>> => {
    const out = new Map<string, ReviewRow>();
    const add = (sourceId: string, e: { ref: string; name: string; path: string }) => {
      const key = fileKey(sourceId, e.ref);
      out.set(key, { key, sourceId, fileRef: e.ref, name: e.name, path: e.path });
    };
    for (const id of archived) {
      const rec = store.db.evidence.find((e) => e.id === id && e.projectId === project.id);
      if (!rec || !isArchiveEntry(rec))
        throw new Error(
          `${id} is not a file unpacked from an archive. Give files in folders by source_id and file_id in files.`,
        );
      const row = rowOfDocument(store, rec);
      if (row) out.set(row.key, row);
    }
    for (const f of files) {
      const { sourceId, entry } = await kit.fileIn(f.source_id, f.file_id);
      add(sourceId, entry);
    }
    for (const f of folders) {
      const source = sourceById(f.source_id);
      const connector = ctx.connectorFor(source.connectionId);
      let top = source.root;
      if (f.folder_id) {
        top = await connector.stat(f.folder_id);
        if (top.kind !== 'folder') throw new Error(`"${top.path}" is a file. Give it in files, not folders.`);
        if (!connector.within(top, source.root))
          throw new OutOfScopeError(`"${top.path}" is outside the folder this source is limited to.`);
      }
      const pending = [top];
      let found = 0;
      while (pending.length > 0) {
        const folder = pending.shift()!;
        let cursor: string | undefined;
        do {
          const page = await connector.list(folder, cursor);
          for (const e of page.entries) {
            if (!connector.within(e, source.root)) continue;
            if (e.kind === 'folder') {
              if (e.name !== DERIVED_FOLDER) pending.push(e);
              continue;
            }
            if (++found > MAX_FOLDER_FILES)
              throw new Error(
                `"${top?.path ?? '/'}" holds more than ${MAX_FOLDER_FILES} files. Name a folder further down, or the files themselves.`,
              );
            add(source.id, e);
          }
          cursor = page.nextCursor;
        } while (cursor);
      }
    }
    return out;
  };

  return [
    defineTool(
      'read_review_table',
      "Read the project's review tables. Without table_id: each table with its questions and how far it has got. " +
        'With table_id: its questions (column ids, the question, the form each answer takes) and its rows, which are ' +
        'files in the project folders (source_id and file_id to open each with open_document, and its evidence_id ' +
        'once opened), with every cell: its answer and status, or "empty". A cell is open for you to answer ' +
        'unless it is confirmed; "changed" means it answers an earlier wording of its question. Use open_only to list ' +
        'only the rows with open cells.',
      z.object({
        table_id: z.string().optional(),
        open_only: z.boolean().optional().describe('Only rows with at least one cell still to answer.'),
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start in the rows, from next_start of an earlier call. Omit for the beginning.'),
      }),
      async ({ table_id, open_only, start = 0 }) => {
        const tables = store.db.reviewTables.filter((t) => t.projectId === project.id);
        if (!table_id) {
          if (tables.length === 0)
            return 'This project has no review tables. A reviewer sets one up on the Review tab.';
          return {
            tables: tables.map((t) => {
              const cells = cellIndex(cellsOf(store, t.id));
              let open = 0;
              for (const r of t.rows)
                for (const c of t.columns) if (openToAnswer(cellState(cells.get(cellKey(c.id, r.key)), c))) open++;
              return {
                table_id: t.id,
                name: t.name,
                questions: t.columns.map((c) => c.label),
                files: t.rows.length,
                cells_open: open,
              };
            }),
          };
        }
        const table = tableById(store, table_id, project.id);
        const cells = cellIndex(cellsOf(store, table.id));
        // Each file's newest version on record, found in one pass over the documents, not one for every row.
        const newest = new Map<string, (typeof store.db.evidence)[number]>();
        for (const e of store.db.evidence) {
          // A file from an archive is a row of its own, on record from when its archive was read.
          if (e.projectId !== project.id || !standsAlone(e)) continue;
          const key = fileKey(e.sourceId, e.fileRef);
          const held = newest.get(key);
          if (!held || e.acquiredAt.localeCompare(held.acquiredAt) > 0) newest.set(key, e);
        }
        const rows = table.rows
          .map((row) => ({
            file: row.name,
            path: row.path,
            source_id: row.sourceId,
            file_id: row.fileRef,
            // The newest version opened, if any: answer with it, or with a text made from it.
            ...(() => {
              const opened = newest.get(row.key);
              return opened
                ? { evidence_id: opened.id }
                : { evidence_id: 'not opened yet: open it with open_document(source_id, file_id)' };
            })(),
            cells: Object.fromEntries(
              table.columns.map((c) => {
                const cell = cells.get(cellKey(c.id, row.key));
                const state = cellState(cell, c);
                if (!cell) return [c.id, 'empty'];
                return [
                  c.id,
                  {
                    status: state,
                    answer: clip(answerLabel(cell), 200),
                    by: cell.author ? whoOf(store, cell.author) : 'the AI assistant',
                  },
                ];
              }),
            ),
            open: table.columns.some((c) => openToAnswer(cellState(cells.get(cellKey(c.id, row.key)), c))),
          }))
          .filter((r) => !open_only || r.open);
        // Rows are long: a smaller page than other lists.
        const per = Math.min(50, LIST_PAGE);
        const items = rows.slice(start, start + per);
        const next = start + items.length;
        return {
          table_id: table.id,
          name: table.name,
          questions: table.columns.map((c) => ({
            column_id: c.id,
            heading: c.label,
            question: c.question,
            answer_as: `${KIND_LABEL[c.kind]}: ${HOW[c.kind]}`,
          })),
          rows: items.map(({ open: _open, ...r }) => r),
          total_rows: rows.length,
          ...(next < rows.length
            ? {
                next_start: next,
                note: `Showing rows ${start + 1} to ${next} of ${rows.length}. Call again with start set to next_start for the rest.`,
              }
            : {}),
        };
      },
    ),

    defineTool(
      'answer_review_cell',
      "Answer one question of a review table for one row. Open the row's file with open_document first. The answer must " +
        'come from that file alone: give the evidence_id of the file as opened, or of a text made from it (the text OCR ' +
        'read from a scan), and quote it verbatim: each quote is checked against the stored text of that ' +
        'page and the answer is refused if it does not appear there. Quote the words that give the answer. When the ' +
        'document does not answer the question, set not_stated and give no answer; quote nothing, or the passage that ' +
        'comes closest. A cell a reviewer has confirmed is not changed. Answering a cell again replaces your earlier answer. ' +
        'One cell per call.',
      z.object({
        table_id: z.string(),
        column_id: z.string(),
        evidence_id: z
          .string()
          .describe("The row's file as opened with open_document, or a text made from it; the row is the file it is."),
        answer: z.string().max(2000).optional().describe('In the form the question asks for. Omit when not_stated.'),
        not_stated: z.boolean().optional().describe('True when the document does not answer the question.'),
        citations: z
          .array(
            z.object({
              page: z
                .number()
                .int()
                .min(1)
                .describe(
                  'Page, section, frame or sheet number of the row\'s document, as shown in the "--- page N ---" marker.',
                ),
              quote: z.string().min(8),
            }),
          )
          .max(10)
          .default([]),
      }),
      async (input) => {
        const table = tableById(store, input.table_id, project.id);
        const column = columnOf(table, input.column_id);
        const doc = store.db.evidence.find((e) => e.id === input.evidence_id && e.projectId === project.id);
        if (!doc)
          throw new Error(
            `${input.evidence_id} is not on record. Open the row's file with open_document(source_id, file_id) first.`,
          );
        const row = rowOfDocument(store, doc);
        if (!row || !table.rows.some((r) => r.key === row.key))
          throw new Error(
            `"${doc.name}" is not a row of "${table.name}". Answer only for its files; a reviewer, or add_review_rows, adds more.`,
          );
        const existing = store.db.reviewCells.find(
          (c) => c.tableId === table.id && c.columnId === column.id && c.rowKey === row.key,
        );
        if (existing && cellState(existing, column) === 'confirmed')
          throw new Error(
            `A reviewer has confirmed this cell ("${clip(answerLabel(existing), 120)}"). It is not changed; move on to the next.`,
          );
        const notStated = Boolean(input.not_stated);
        const answer = notStated ? '' : normalAnswer(column.kind, input.answer ?? '');
        if (!notStated && input.citations.length === 0)
          throw new Error(
            'Quote the passage that gives the answer. If the document does not answer the question, set not_stated.',
          );
        const { verified, problems } = await checkCitations(
          evidence,
          (id) => open(id, 'answer_review_cell'),
          input.citations.map((c) => ({ ...c, evidence_id: input.evidence_id })),
        );
        if (problems.length > 0) {
          audit.append({
            actor: agentActor,
            projectId: project.id,
            action: 'cell.rejected_unverified',
            detail: {
              chatId: ctx.chatId,
              tableId: table.id,
              columnId: column.id,
              rowKey: row.key,
              evidenceId: input.evidence_id,
              answer: clip(answer, 300),
              problems,
            },
          });
          throw new Error(
            `Not answered because citations could not be verified:\n${problems.join('\n')}\n` +
              "Re-read the page of the row's document and quote it exactly.",
          );
        }
        const cell = putCell(store, {
          projectId: project.id,
          tableId: table.id,
          columnId: column.id,
          rowKey: row.key,
          evidenceId: input.evidence_id,
          question: column.question,
          kind: column.kind,
          answer,
          ...(notStated ? { notStated: true } : {}),
          citations: verified,
          status: 'proposed',
          chatId: ctx.chatId,
          createdAt: now(),
          proposedBy: ctx.modelLabel,
          reviewedBy: null,
          reviewedAt: null,
        });
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'cell.record',
          detail: {
            ...cellDetail(cell),
            chatId: ctx.chatId,
            model: ctx.modelLabel,
            ...(existing ? { before: { answer: existing.answer, status: existing.status } } : {}),
          },
        });
        return {
          cell_id: cell.id,
          answer: answerLabel(cell),
          status: 'proposed',
          note: 'Answered. A human reviewer must confirm or reject it.',
        };
      },
    ),

    defineTool(
      'create_review_table',
      'Set up a new review table, when the reviewer asks for one or agrees to your suggestion of one: the same questions ' +
        'asked of many files, one row per file and one column per question. Give each question a short heading, the ' +
        'question as a reviewer would ask it of one document, and the form of its answer. Give the files by source_id ' +
        'and file_id, or whole folders; nothing need be opened. Files unpacked from ZIP archives go in archive_files. The table is made empty: fill it afterwards with ' +
        'answer_review_cell, or hand rows to helpers. Read the existing tables with read_review_table first, and do not ' +
        'make a second table for the same questions. A reviewer can change the table on the Review tab.',
      z.object({
        name: z.string().min(1).max(120).describe('What the table is of, as the reviewer would call it: "Leases".'),
        questions: z
          .array(
            z.object({
              heading: z.string().min(1).max(80).describe('The column\'s heading: "Term", "Governing law".'),
              question: z
                .string()
                .min(1)
                .max(1000)
                .describe('The question asked of each document: "When does the lease end?"'),
              answer_as: z
                .enum(['text', 'yes-no', 'date', 'number'])
                .describe(
                  'text: a short answer in words. yes-no: Yes or No. date: as the chronology writes one. number: digits ' +
                    'alone, so put the unit in the question ("What is the monthly rent, in USD?").',
                ),
            }),
          )
          .min(1)
          .max(40),
        files: fileList,
        folders: folderList,
        archive_files: archiveFileList,
      }),
      async ({ name, questions, files, folders, archive_files }) => {
        const same = store.db.reviewTables.find(
          (t) => t.projectId === project.id && t.name.trim().toLowerCase() === name.trim().toLowerCase(),
        );
        if (same)
          throw new Error(
            `This project already has a table named "${same.name}" (${same.id}). Use it, or give the new one another name.`,
          );
        const listed = await rowsFrom(files, folders, archive_files);
        const at = now();
        const table: ReviewTable = {
          id: newId('tbl'),
          projectId: project.id,
          ...tableFields(
            store,
            project.id,
            {
              name,
              columns: questions.map((q) => ({ label: q.heading, question: q.question, kind: q.answer_as })),
              rows: [...listed.keys()],
            },
            undefined,
            listed,
          ),
          createdAt: at,
          // Who it is made for: the reviewer whose session asked for it. The audit log says the assistant made it.
          createdBy: ctx.memberId,
          updatedAt: at,
        };
        store.db.reviewTables.push(table);
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'table.create',
          detail: { ...tableDetail(table), chatId: ctx.chatId, model: ctx.modelLabel },
        });
        return {
          table_id: table.id,
          name: table.name,
          questions: table.columns.map((c) => ({ column_id: c.id, heading: c.label })),
          files: table.rows.length,
          note:
            table.rows.length === 0
              ? 'Made with no files yet. Add them with add_review_rows.'
              : 'Made, with every cell empty. It is on the Review tab; fill it with answer_review_cell.',
        };
      },
    ),

    defineTool(
      'add_review_rows',
      'Add files to a review table as new rows, when the reviewer asks for files to be added (for example ' +
        '"every contract in the Leases folder"). Give files by source_id and file_id, or whole folders; nothing ' +
        'need be opened. A file unpacked from a ZIP archive is added by its evidence_id in archive_files. Rows already ' +
        'in the table are left as they are.',
      z.object({ table_id: z.string(), files: fileList, folders: folderList, archive_files: archiveFileList }),
      async ({ table_id, files, folders, archive_files }) => {
        const table = tableById(store, table_id, project.id);
        if (!files?.length && !folders?.length && !archive_files?.length)
          throw new Error('Name the files or the folders to add.');
        const listed = await rowsFrom(files, folders, archive_files);
        const fresh = [...listed.keys()].filter((k) => !table.rows.some((r) => r.key === k));
        if (fresh.length === 0) return { added: 0, note: 'Every one of these files is already a row.' };
        const next = tableFields(
          store,
          project.id,
          { ...table, rows: [...table.rows.map((r) => r.key), ...fresh] },
          table,
          listed,
        );
        Object.assign(table, next, { updatedAt: now() });
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'table.edit',
          detail: { ...tableDetail(table), chatId: ctx.chatId, changes: { rowsAdded: fresh.length } },
        });
        return { added: fresh.length, rows: table.rows.length };
      },
    ),
  ];
}
