import { z } from 'zod';
import { compareFacts, factDateBounds, FACT_DATE_HINT, normalFactDate } from '../../../shared/chronology';
import { clip, errorText } from '../../../shared/text';
import type { Citation, Fact } from '../../../shared/types';
import { factDetail, factFields, sameFact } from '../../facts';
import { checkQuote } from '../../quoteCheck';
import { newId, now } from '../../util';
import { type AgentTool, defineTool, pageOf, type ToolKit, whoOf } from './define';

// The project's chronology: dated events, each backed by a quotation checked like a finding's.
export function chronologyTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open } = kit;
  const factBy = (f: Fact) =>
    f.author ? whoOf(store, f.author) : `the AI assistant${f.proposedBy ? ` (${f.proposedBy})` : ''}`;

  return [
    defineTool(
      'add_to_chronology',
      "Add one dated event to the project's chronology, for the reviewers to confirm or reject. Give the date as " +
        'precisely as the documents state it and no more precisely: a year, a month or a day, with a time only when ' +
        'one is written. Every event needs at least one citation, and every citation must quote the document ' +
        'verbatim: the quote is checked against the stored text of that page and the event is refused if it does not ' +
        'appear there. Quote the words that show the event and, where the document states it, its date. One event ' +
        'per call. An event already in the chronology with the same date and quotation is refused.',
      z.object({
        date: z.string().describe(`When it happened. ${FACT_DATE_HINT}`),
        until: z
          .string()
          .optional()
          .describe('For an event that ran over a period: when it ended, in the same form. Omit otherwise.'),
        approximate: z
          .boolean()
          .optional()
          .describe('True when the documents give the date only roughly ("about", "early March", "that summer").'),
        statement: z
          .string()
          .min(1)
          .max(1000)
          .describe('What happened, in one or two plain sentences: who did what. No opinion on what it means.'),
        people: z
          .array(z.string())
          .max(30)
          .optional()
          .describe('The people and organizations involved, by the names the documents use.'),
        issues: z
          .array(z.string())
          .max(10)
          .optional()
          .describe(
            "Short labels for the questions in the review this bears on, reusing the chronology's existing ones where they fit.",
          ),
        citations: z
          .array(
            z.object({
              evidence_id: z.string(),
              page: z
                .number()
                .int()
                .min(1)
                .describe('Page, section, frame or sheet number as shown in the "--- page N ---" marker.'),
              quote: z.string().min(8),
            }),
          )
          .min(1),
      }),
      async (input) => {
        const fields = factFields({ ...input, people: input.people ?? [], issues: input.issues ?? [] });
        const verified: Citation[] = [];
        const problems: string[] = [];
        for (const [i, c] of input.citations.entries()) {
          try {
            const rec = await open(c.evidence_id, 'add_to_chronology');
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
            action: 'fact.rejected_unverified',
            detail: { chatId: ctx.chatId, date: fields.date, statement: clip(fields.statement, 300), problems },
          });
          throw new Error(
            `Not added to the chronology because citations could not be verified:\n${problems.join('\n')}\n` +
              'Re-read the page and quote it exactly, or leave the event out.',
          );
        }
        const already = store.db.facts.find(
          (f) =>
            f.projectId === project.id &&
            f.status !== 'rejected' &&
            sameFact(f, { date: fields.date, citations: verified }),
        );
        if (already)
          throw new Error(
            `Already in the chronology as ${already.id} (${already.status}): "${clip(already.statement, 200)}". ` +
              'Do not add it again.',
          );
        const fact: Fact = {
          id: newId('fct'),
          projectId: project.id,
          chatId: ctx.chatId,
          ...fields,
          citations: verified,
          status: 'proposed',
          createdAt: now(),
          proposedBy: ctx.modelLabel,
          reviewedBy: null,
          reviewedAt: null,
        };
        store.db.facts.push(fact);
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'fact.record',
          detail: { ...factDetail(fact), chatId: ctx.chatId, model: ctx.modelLabel },
        });
        return {
          fact_id: fact.id,
          date: fact.date,
          status: 'proposed',
          note: 'Added to the chronology. A human reviewer must confirm or reject it.',
        };
      },
    ),

    defineTool(
      'list_chronology',
      "Read the project's chronology, earliest first: every dated event recorded by you or by the reviewers, with " +
        'its people, issues, review status, who recorded it and the passages it quotes. A reviewer may have added an ' +
        'event with no quotation: that is their statement, not document text. Rejected events are left out unless ' +
        'asked for.',
      z.object({
        from: z.string().optional().describe('Only events on or after this date, in the same form as a date.'),
        to: z.string().optional().describe('Only events on or before this date.'),
        person: z.string().optional().describe('Only events naming this person (any part of the name).'),
        issue: z.string().optional().describe('Only events with this issue.'),
        include_rejected: z.boolean().optional(),
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start in the list, from next_start of an earlier call. Omit for the beginning.'),
      }),
      async ({ from, to, person, issue, include_rejected, start }) => {
        const bound = (text: string | undefined, end: 0 | 1) => {
          if (!text) return undefined;
          const date = normalFactDate(text);
          if (!date) throw new Error(`"${text}" is not a date. ${FACT_DATE_HINT}`);
          return factDateBounds(date)[end];
        };
        const after = bound(from, 0);
        const before = bound(to, 1);
        const who = person?.trim().toLowerCase();
        const about = issue?.trim().toLowerCase();
        const all = store.db.facts
          .filter((f) => f.projectId === project.id && (include_rejected || f.status !== 'rejected'))
          .filter((f) => after === undefined || factDateBounds(f.until ?? f.date)[1] >= after)
          .filter((f) => before === undefined || factDateBounds(f.date)[0] <= before)
          .filter((f) => !who || f.people.some((p) => p.toLowerCase().includes(who)))
          .filter((f) => !about || f.issues.some((i) => i.toLowerCase() === about))
          .sort(compareFacts);
        const { items, more } = pageOf(all, start);
        const issues = [...new Set(store.db.facts.filter((f) => f.projectId === project.id).flatMap((f) => f.issues))];
        return {
          events: items.map((f) => ({
            fact_id: f.id,
            date: f.date,
            ...(f.until ? { until: f.until } : {}),
            ...(f.approximate ? { approximate: true } : {}),
            statement: f.statement,
            ...(f.people.length ? { people: f.people } : {}),
            ...(f.issues.length ? { issues: f.issues } : {}),
            status: f.status,
            by: factBy(f),
            ...(f.citations.length
              ? {
                  quotations: f.citations.map((c) => ({
                    evidence_id: c.evidenceId,
                    document: c.fileName,
                    [c.unit ?? 'page']: c.page,
                    ...(c.cells ? { cells: c.cells } : {}),
                    quote: clip(c.quote, 300),
                    ...(c.ocr ? { read_by_ocr: true } : {}),
                  })),
                }
              : { quotations: 'none: a reviewer wrote this from their own knowledge' }),
          })),
          total: all.length,
          ...(issues.length ? { issues_in_use: issues } : {}),
          ...more,
        };
      },
    ),
  ];
}
