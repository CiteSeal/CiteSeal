import { z } from 'zod';
import { ASK_TOOL, type Citation, type Finding, HIGHLIGHT_COLORS } from '../../../shared/types';
import { saveAnnotation } from '../../annotations';
import { isMarkdownName, quoteAppears } from '../../extract';
import { newId, now } from '../../util';
import { pageOf } from './define';
import { type AgentTool, defineTool, type ToolKit } from './define';

// What the assistant leaves for the reviewers: findings, highlights, and questions put to them.
export function recordTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open } = kit;

  return [
    defineTool(
      'record_finding',
      'Record a finding for the human reviewers. Every finding needs at least one citation, and every citation must quote ' +
        'the document verbatim: the quote is checked against the stored text of that page and the finding is rejected if it ' +
        'does not appear there. Quote short, exact passages (a sentence or two) copied from open_document/read_pages output.',
      z.object({
        title: z.string().min(1).max(200),
        summary: z.string().min(1).describe('What was found and why it matters, in plain language.'),
        severity: z.enum(['info', 'low', 'medium', 'high']),
        citations: z
          .array(
            z.object({
              evidence_id: z.string(),
              page: z.number().int().min(1).describe('Page, section or frame number as shown in the "--- page N ---" marker.'),
              quote: z.string().min(8),
            }),
          )
          .min(1),
      }),
      async ({ title, summary, severity, citations }) => {
        const verified: Citation[] = [];
        const problems: string[] = [];
        for (const [i, c] of citations.entries()) {
          try {
            const rec = await open(c.evidence_id, 'record_finding');
            const { unit, pages, ocr, times } = await evidence.text(rec);
            const pageText = pages[c.page - 1];
            if (pageText === undefined) {
              problems.push(`Citation ${i + 1}: ${unit} ${c.page} does not exist (document has ${pages.length}).`);
            } else if (!quoteAppears(pageText, c.quote, isMarkdownName(rec.name))) {
              problems.push(`Citation ${i + 1}: the quote does not appear verbatim on ${unit} ${c.page} of "${rec.name}".`);
            } else {
              verified.push({
                evidenceId: rec.id, page: c.page, quote: c.quote, fileName: rec.name, filePath: rec.path,
                sha256: rec.sha256, version: rec.version, unit,
                ...(times ? { atSeconds: times[c.page - 1] } : {}),
                ...(ocr?.[c.page] !== undefined ? { ocr: true } : {}),
              });
            }
          } catch (err) {
            problems.push(`Citation ${i + 1}: ${(err as Error).message}`);
          }
        }
        if (problems.length > 0) {
          audit.append({
            actor: agentActor, projectId: project.id, action: 'finding.rejected_unverified',
            detail: { chatId: ctx.chatId, title, problems },
          });
          throw new Error(
            `Finding not recorded because citations could not be verified:\n${problems.join('\n')}\n` +
              'Re-read the page and quote it exactly, or drop the claim.',
          );
        }
        const finding: Finding = {
          id: newId('fnd'), projectId: project.id, chatId: ctx.chatId, title, summary, severity,
          citations: verified, status: 'proposed', createdAt: now(), proposedBy: ctx.modelLabel,
          reviewedBy: null, reviewedAt: null,
        };
        await ctx.publishFinding?.(finding);
        store.db.findings.push(finding);
        store.save();
        audit.append({
          actor: agentActor, projectId: project.id, action: 'finding.record',
          detail: {
            findingId: finding.id, chatId: ctx.chatId, title, severity, model: ctx.modelLabel,
            citations: verified.map((c) => ({ evidenceId: c.evidenceId, sha256: c.sha256, page: c.page })),
          },
        });
        return { finding_id: finding.id, status: 'proposed', note: 'Recorded. A human reviewer must confirm or reject it.' };
      },
    ),

    defineTool(
      'list_findings',
      'List the findings already recorded in this project, with their review status.',
      z.object({ start: z.number().int().min(0).optional().describe('Where to start in the list, from next_start of an earlier call. Omit for the beginning.') }),
      async ({ start }) => {
        const { items, more } = pageOf(store.db.findings.filter((f) => f.projectId === project.id), start);
        return {
          findings: items.map((f) => ({
            finding_id: f.id, title: f.title, severity: f.severity, status: f.status,
            documents: [...new Set(f.citations.map((c) => c.fileName))],
          })),
          ...more,
        };
      },
    ),

    defineTool(
      'highlight_passage',
      'Highlight a passage in a document for the reviewers, with a comment saying why it matters. They see it marked ' +
        'on the page when they open the document. The words must be copied exactly from the page: the highlight is ' +
        'refused if they are not there. Use it to point at the places worth a person\'s attention; use record_finding ' +
        'for a conclusion. A text document (plain text, Word, code) is highlighted directly: give the section number ' +
        'as the page, as read_pages numbers it.',
      z.object({
        evidence_id: z.string(),
        page: z.number().int().min(1),
        quote: z.string().min(2).max(2000),
        comment: z.string().max(2000).optional(),
        color: z.enum(HIGHLIGHT_COLORS).optional(),
      }),
      async ({ evidence_id, page, quote, comment, color }) => {
        const a = await saveAnnotation({ store, audit, evidence }, project, { evidenceId: evidence_id, page, quote, comment, color },
          { actor: agentActor, via: 'highlight_passage', chatId: ctx.chatId, ...ctx.access });
        return { highlight_id: a.id, page: a.page, ...(a.origin ? { also_shown_on: a.origin.name, ...(a.origin.page ? { there_at: `${a.origin.unit} ${a.origin.page}` } : {}) } : {}) };
      },
    ),

    defineTool(
      ASK_TOOL,
      'Put questions to the reviewer and wait for their answers. The questions appear on their screen as a form: each ' +
        'has choices to click and a box for an answer in their own words. Calling this ends your turn; their answers ' +
        'arrive as the next message. Use it before starting a review to pin down exactly what they want, and again ' +
        'whenever a decision is theirs to make. Ask up to six questions in one call, the most consequential first. ' +
        'Each question must be specific and answerable, with two to six choices that are real alternatives; put the ' +
        'one you would recommend first and say why in its description. Do not add a choice for "other": the form ' +
        'always has one. Do not ask what the documents or earlier answers already tell you. Call it on its own, ' +
        'not together with other tools.',
      z.object({
        questions: z.array(z.object({
          question: z.string().min(3).max(400),
          why: z.string().max(300).optional().describe('One line on what the answer changes about the work.'),
          options: z.array(z.object({ label: z.string().min(1).max(80), description: z.string().max(240).optional() })).min(2).max(6),
          allow_several: z.boolean().optional().describe('True when more than one choice can apply.'),
        })).min(1).max(6),
      }),
      async ({ questions }) =>
        `${questions.length === 1 ? 'The question is' : `${questions.length} questions are`} on the reviewer's screen. Your turn ends here. ` +
        'Their answers come in the next message; do not answer for them or carry on with the work until then.',
    ),
  ];
}
