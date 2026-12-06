import { z } from 'zod';
import { withdrawnByAssistant } from '../../../shared/assistantChanges';
import { compareFacts, factDateBounds, FACT_DATE_HINT, normalFactDate } from '../../../shared/chronology';
import { clip } from '../../../shared/text';
import type { Citation, Fact } from '../../../shared/types';
import { factDetail, factFields, sameFact } from '../../facts';
import { personDetail } from '../../people';
import { DATE_BUCKET, dateDensity } from '../../forensics/analysis';
import { checkCitations } from '../../quoteCheck';
import { changedFields, newId, now } from '../../util';
import { type AgentTool, citationsSchema, defineTool, pageOf, type ToolKit, whoOf } from './define';
import { reasonSchema, refuseUnlessOwnProposal } from './ownProposals';

/** A citation as the audit log keeps it when a fact's quotations change: enough to see which passage it was. */
const cited = (c: Citation) => ({
  evidenceId: c.evidenceId,
  page: c.page,
  sha256: c.sha256,
  quote: clip(c.quote, 300),
});
const citeKey = (c: Pick<Citation, 'evidenceId' | 'page' | 'quote'>) =>
  `${c.evidenceId}\u0000${c.page}\u0000${c.quote.replace(/\s+/g, ' ').trim()}`;

// The project's chronology: dated events, each backed by a quotation checked like a finding's.
export function chronologyTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open } = kit;
  const factBy = (f: Fact) =>
    f.author ? whoOf(store, f.author) : `the AI assistant${f.proposedBy ? ` (${f.proposedBy})` : ''}`;
  /** A fact of this project the assistant may still correct, or an error saying why not. */
  const ownFact = (factId: string): Fact => {
    const f = store.db.facts.find((x) => x.id === factId && x.projectId === project.id);
    if (!f) throw new Error(`No event "${factId}" in the chronology. Call list_chronology to see the valid ones.`);
    refuseUnlessOwnProposal(f, `The event ${f.id} ("${clip(f.statement, 80)}")`);
    return f;
  };

  return [
    defineTool(
      'add_to_chronology',
      "Add one dated event to the project's chronology, for the reviewers to confirm or reject. Give the date as " +
        'precisely as the documents state it and no more precisely: a year, a month or a day, with a time only when ' +
        'one is written. Every event needs at least one citation, and every citation must quote the document ' +
        'verbatim: the quote is checked against the stored text of that page and the event is refused if it does not ' +
        'appear there. Quote the words that show the event and, where the document states it, its date. One event ' +
        'per call. An event already in the chronology with the same date and quotation is refused. If you find an ' +
        'event you proposed is wrong, correct it with amend_chronology_event or withdraw it with withdraw_entry.',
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
        citations: citationsSchema,
      }),
      async (input) => {
        const fields = factFields({ ...input, people: input.people ?? [], issues: input.issues ?? [] });
        const { verified, problems } = await checkCitations(
          evidence,
          (id) => open(id, 'add_to_chronology'),
          input.citations,
        );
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
      'amend_chronology_event',
      'Correct an event in the chronology that you or a helper proposed, while no reviewer has confirmed, ' +
        'rejected or changed it: a misspelled label, a wrong or too precise date, a statement the document does not ' +
        'bear out. Give only what changes and why; people and issues, when given, replace its lists. Citations are ' +
        'checked as on adding and added to its quotations (or replace them, with replace_citations).',
      z.object({
        fact_id: z.string().describe('From list_chronology.'),
        reason: reasonSchema,
        date: z.string().optional().describe('As on adding.'),
        until: z.string().optional().describe('An empty string removes it.'),
        approximate: z.boolean().optional(),
        statement: z.string().min(1).max(1000).optional(),
        people: z.array(z.string()).max(30).optional().describe('The whole list, as it should be.'),
        issues: z.array(z.string()).max(10).optional().describe('The whole list, as it should be.'),
        citations: citationsSchema.optional(),
        replace_citations: z.boolean().optional().describe('True: the citations given replace all its quotations.'),
      }),
      async ({ fact_id, reason, citations, replace_citations, ...patch }) => {
        const fact = ownFact(fact_id);
        if (replace_citations && !citations) throw new Error('Give the citations that are to replace the old ones.');
        const next = factFields({
          date: patch.date ?? fact.date,
          until: patch.until !== undefined ? patch.until : fact.until,
          approximate: patch.approximate ?? fact.approximate,
          statement: patch.statement ?? fact.statement,
          people: patch.people ?? fact.people,
          issues: patch.issues ?? fact.issues,
        });
        let quotes = fact.citations;
        if (citations) {
          const { verified, problems } = await checkCitations(
            evidence,
            (id) => open(id, 'amend_chronology_event'),
            citations,
          );
          if (problems.length > 0) {
            audit.append({
              actor: agentActor,
              projectId: project.id,
              action: 'fact.rejected_unverified',
              detail: {
                chatId: ctx.chatId,
                factId: fact.id,
                amending: true,
                statement: clip(next.statement, 300),
                problems,
              },
            });
            throw new Error(
              `Not amended because citations could not be verified:\n${problems.join('\n')}\n` +
                'Re-read the page and quote it exactly. The event is unchanged.',
            );
          }
          const had = new Set(replace_citations ? [] : fact.citations.map(citeKey));
          quotes = [...(replace_citations ? [] : fact.citations)];
          for (const c of verified)
            if (!had.has(citeKey(c))) {
              had.add(citeKey(c));
              quotes.push(c);
            }
        }
        const changed: Record<string, { from: unknown; to: unknown }> = changedFields(fact, next, [
          'date',
          'until',
          'approximate',
          'statement',
          'people',
          'issues',
        ]);
        if (quotes.map(citeKey).join('\n') !== fact.citations.map(citeKey).join('\n'))
          changed.citations = { from: fact.citations.map(cited), to: quotes.map(cited) };
        if (Object.keys(changed).length === 0)
          return { fact_id, status: fact.status, note: 'Nothing changed: the event already reads that way.' };
        const twin = store.db.facts.find(
          (f) =>
            f.projectId === project.id &&
            f.id !== fact.id &&
            f.status !== 'rejected' &&
            sameFact(f, { date: next.date, citations: quotes }),
        );
        if (twin)
          throw new Error(
            `That would make it the same event as ${twin.id} (${twin.status}): "${clip(twin.statement, 200)}". ` +
              'If it is the same event, withdraw this one with withdraw_entry instead.',
          );
        delete fact.until;
        delete fact.approximate;
        const at = now();
        Object.assign(fact, next, { citations: quotes, amended: { by: ctx.modelLabel, at, reason: reason.trim() } });
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'fact.amend',
          detail: { factId: fact.id, reason: reason.trim(), changed, chatId: ctx.chatId, model: ctx.modelLabel },
        });
        return {
          fact_id: fact.id,
          date: fact.date,
          changed: Object.keys(changed),
          status: fact.status,
          note: 'Amended. The reviewers see that you amended it and why; it is still for them to confirm or reject.',
        };
      },
    ),

    defineTool(
      'withdraw_entry',
      "Withdraw an event in the chronology or an entry in who's who that you or a helper proposed, while no " +
        'reviewer has confirmed, rejected or changed it, when it should not be there at all (entered twice, or not ' +
        'borne out by the documents). It is set aside as rejected, not deleted, marked as withdrawn by you with your ' +
        'reason. To fix a detail, amend it instead.',
      z.object({ id: z.string().describe('A fact_id or person_id.'), reason: reasonSchema }),
      async ({ id, reason }) => {
        const person = store.db.people.find((p) => p.id === id && p.projectId === project.id);
        const entry = person ?? ownFact(id);
        if (person) refuseUnlessOwnProposal(person, `The entry ${person.id} for ${person.name}`);
        const at = now();
        const why = reason.trim();
        Object.assign(entry, {
          status: 'rejected',
          reviewedBy: null,
          reviewedAt: at,
          withdrawn: { by: ctx.modelLabel, at, reason: why },
        });
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: person ? 'person.withdraw' : 'fact.withdraw',
          detail: {
            ...(person ? personDetail(person) : factDetail(entry as Fact)),
            reason: why,
            chatId: ctx.chatId,
            model: ctx.modelLabel,
          },
        });
        return {
          id,
          status: 'rejected',
          note: 'Withdrawn: set aside, marked as withdrawn by you with your reason. A reviewer can bring it back.',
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
            ...(f.amended ? { amended_by_the_assistant: f.amended.reason } : {}),
            ...(withdrawnByAssistant(f) ? { withdrawn_by_the_assistant: f.withdrawn!.reason } : {}),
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

    defineTool(
      'chronology_coverage',
      "Where the chronology stands against the documents. With evidence_id: that document's dates stretch by stretch of " +
        'pages, and how many chronology events (not rejected) quote pages in each; stretches that hold dates and have no ' +
        'event are listed under not_covered, which is where to read next. Without evidence_id: how many events quote each ' +
        'document of the project, and the documents none quotes. Dates are found by pattern matching, so a stretch may ' +
        'hold dates that are not events (a case number, a date of birth); read it before deciding. Call it before ' +
        'building a chronology from a long document, and again before saying it is complete.',
      z.object({ evidence_id: z.string().optional() }),
      async ({ evidence_id }) => {
        const events = store.db.facts.filter((f) => f.projectId === project.id && f.status !== 'rejected');
        if (!evidence_id) {
          const count = new Map<string, number>();
          for (const f of events)
            for (const id of new Set(f.citations.map((c) => c.evidenceId))) count.set(id, (count.get(id) ?? 0) + 1);
          const docs = store.db.evidence.filter((e) => e.projectId === project.id && !e.derivedFrom);
          const row = (e: (typeof docs)[number]) => ({ evidence_id: e.id, name: e.name, path: e.path });
          return {
            events: events.length,
            quoted: docs.filter((e) => count.has(e.id)).map((e) => ({ ...row(e), events: count.get(e.id) })),
            not_quoted: docs.filter((e) => !count.has(e.id)).map(row),
            note: 'Only documents already opened in this project are listed; list_folder shows the rest.',
          };
        }
        const rec = await open(evidence_id, 'chronology_coverage');
        const { unit, pages } = await evidence.text(rec);
        const buckets = dateDensity(pages, DATE_BUCKET).map((b) => {
          const [from, to] = b.pages.split('-').map(Number);
          const quoted = events.filter((f) =>
            f.citations.some((c) => c.evidenceId === rec.id && c.page >= from && c.page <= (to ?? from)),
          ).length;
          return { [unit + 's']: b.pages, dates: b.dates, events: quoted };
        });
        return {
          evidence_id: rec.id,
          name: rec.name,
          [`${unit}s`]: pages.length,
          by_pages: buckets,
          not_covered: buckets.filter((b) => b.events === 0).map((b) => b[unit + 's']),
        };
      },
    ),
  ];
}
