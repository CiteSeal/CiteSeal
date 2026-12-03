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
import { clip, errorText } from '../../../shared/text';
import type { Citation, ReviewCell } from '../../../shared/types';
import { checkQuote } from '../../quoteCheck';
import { cellDetail, cellsOf, columnOf, putCell, tableById, tableDetail, tableFields } from '../../reviewTables';
import { now } from '../../util';
import { type AgentTool, defineTool, LIST_PAGE, type ToolKit, whoOf } from './define';

/** How each form of answer is written, for the model. */
const HOW: Record<ReviewCell['kind'], string> = {
  text: 'a short answer in words, as the document gives it',
  'yes-no': 'Yes or No',
  date: FACT_DATE_HINT,
  number: 'the number alone, in digits (125000, 2.5), with no units or currency signs',
};

// Review tables: the reviewers ask the same questions of many documents, and each cell is one document's answer.
export function reviewTableTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open } = kit;

  return [
    defineTool(
      'read_review_table',
      "Read the project's review tables. Without table_id: each table with its questions and how far it has got. " +
        'With table_id: its questions (column ids, the question, the form each answer takes) and its documents as ' +
        'rows (evidence ids), with every cell: its answer and status, or "empty". A cell is open for you to answer ' +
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
            return 'This project has no review tables. A reviewer sets one up on the Review tables tab.';
          return {
            tables: tables.map((t) => {
              const cells = cellIndex(cellsOf(store, t.id));
              let open = 0;
              for (const r of t.rows)
                for (const c of t.columns) if (openToAnswer(cellState(cells.get(cellKey(c.id, r)), c))) open++;
              return {
                table_id: t.id,
                name: t.name,
                questions: t.columns.map((c) => c.label),
                documents: t.rows.length,
                cells_open: open,
              };
            }),
          };
        }
        const table = tableById(store, table_id, project.id);
        const cells = cellIndex(cellsOf(store, table.id));
        const names = new Map(store.db.evidence.filter((e) => e.projectId === project.id).map((e) => [e.id, e.name]));
        const rows = table.rows
          .map((evidenceId) => ({
            evidence_id: evidenceId,
            document: names.get(evidenceId) ?? evidenceId,
            cells: Object.fromEntries(
              table.columns.map((c) => {
                const cell = cells.get(cellKey(c.id, evidenceId));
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
            open: table.columns.some((c) => openToAnswer(cellState(cells.get(cellKey(c.id, evidenceId)), c))),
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
      "Answer one question of a review table for one document. The answer must come from that document alone (the row's " +
        'evidence_id), and every citation must quote it verbatim: each quote is checked against the stored text of that ' +
        'page and the answer is refused if it does not appear there. Quote the words that give the answer. When the ' +
        'document does not answer the question, set not_stated and give no answer; quote nothing, or the passage that ' +
        'comes closest. A cell a reviewer has confirmed is not changed. Answering a cell again replaces your earlier answer. ' +
        'One cell per call.',
      z.object({
        table_id: z.string(),
        column_id: z.string(),
        evidence_id: z.string().describe("The row's document."),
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
                  'Page, section or frame number of the row\'s document, as shown in the "--- page N ---" marker.',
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
        if (!table.rows.includes(input.evidence_id))
          throw new Error(
            `${input.evidence_id} is not a row of "${table.name}". Answer only for its documents; a reviewer, or add_review_rows, adds more.`,
          );
        const existing = store.db.reviewCells.find(
          (c) => c.tableId === table.id && c.columnId === column.id && c.evidenceId === input.evidence_id,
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
        const verified: Citation[] = [];
        const problems: string[] = [];
        for (const [i, c] of input.citations.entries()) {
          try {
            const rec = await open(input.evidence_id, 'answer_review_cell');
            const checked = await checkQuote(evidence, rec, c.page, c.quote);
            if ('problem' in checked) problems.push(`Citation ${i + 1}: ${checked.problem}`);
            else verified.push(checked.citation);
          } catch (err) {
            problems.push(`Citation ${i + 1}: ${errorText(err)}`);
          }
        }
        if (problems.length > 0) {
          audit.append({
            actor: agentActor,
            projectId: project.id,
            action: 'cell.rejected_unverified',
            detail: {
              chatId: ctx.chatId,
              tableId: table.id,
              columnId: column.id,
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
      'add_review_rows',
      'Add documents to a review table as new rows, when the reviewer asks for documents to be added (for example ' +
        '"every contract in the Leases folder"). Each must already be on record: open it first with open_document. ' +
        'Rows already in the table are left as they are.',
      z.object({
        table_id: z.string(),
        evidence_ids: z.array(z.string()).min(1).max(500),
      }),
      async ({ table_id, evidence_ids }) => {
        const table = tableById(store, table_id, project.id);
        const fresh = evidence_ids.filter((id) => !table.rows.includes(id));
        if (fresh.length === 0) return { added: 0, note: 'Every one of these documents is already a row.' };
        const next = tableFields(store, project.id, { ...table, rows: [...table.rows, ...fresh] }, table);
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
