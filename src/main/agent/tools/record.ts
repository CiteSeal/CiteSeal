import { z } from 'zod';
import { clip, errorText } from '../../../shared/text';
import {
  ASK_TOOL,
  type Citation,
  type Finding,
  HIGHLIGHT_COLORS,
  type Resolution,
  type ThreadTarget,
} from '../../../shared/types';
import { annotationsFor, saveAnnotation } from '../../annotations';
import { isMarkdownName, quoteAppears } from '../../extract';
import { sheetCells } from '../../spreadsheet';
import { MAX_REPLY, repliesTo, replyToThread } from '../../threads';
import { newId, now } from '../../util';
import { pageOf, whoOf } from './define';
import { type AgentTool, defineTool, type ToolKit } from './define';

// What the assistant leaves for the reviewers: findings, highlights, and questions put to them.
export function recordTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open } = kit;
  /** Who a finding is by: the reviewer who wrote it, or the assistant with the model that proposed it. */
  const findingBy = (f: Finding) =>
    f.author ? whoOf(store, f.author) : `the AI assistant${f.proposedBy ? ` (${f.proposedBy})` : ''}`;
  const nameOf = (evidenceId: string) =>
    store.db.evidence.find((e) => e.id === evidenceId && e.projectId === project.id)?.name ??
    'a document no longer on record';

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
              problems.push(
                `Citation ${i + 1}: the quote does not appear verbatim on ${unit} ${c.page} of "${rec.name}".`,
              );
            } else {
              const cells = unit === 'sheet' ? sheetCells(pageText, c.quote) : null;
              verified.push({
                evidenceId: rec.id,
                page: c.page,
                quote: c.quote,
                fileName: rec.name,
                filePath: rec.path,
                sha256: rec.sha256,
                version: rec.version,
                unit,
                ...(times ? { atSeconds: times[c.page - 1] } : {}),
                ...(cells ? { cells } : {}),
                ...(ocr?.[c.page] !== undefined ? { ocr: true } : {}),
              });
            }
          } catch (err) {
            problems.push(`Citation ${i + 1}: ${errorText(err)}`);
          }
        }
        if (problems.length > 0) {
          audit.append({
            actor: agentActor,
            projectId: project.id,
            action: 'finding.rejected_unverified',
            detail: { chatId: ctx.chatId, title, problems },
          });
          throw new Error(
            `Finding not recorded because citations could not be verified:\n${problems.join('\n')}\n` +
              'Re-read the page and quote it exactly, or drop the claim.',
          );
        }
        const finding: Finding = {
          id: newId('fnd'),
          projectId: project.id,
          chatId: ctx.chatId,
          title,
          summary,
          severity,
          citations: verified,
          status: 'proposed',
          createdAt: now(),
          proposedBy: ctx.modelLabel,
          reviewedBy: null,
          reviewedAt: null,
        };
        await ctx.publishFinding?.(finding);
        store.db.findings.push(finding);
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'finding.record',
          detail: {
            findingId: finding.id,
            chatId: ctx.chatId,
            title,
            severity,
            model: ctx.modelLabel,
            citations: verified.map((c) => ({ evidenceId: c.evidenceId, sha256: c.sha256, page: c.page })),
          },
        });
        return {
          finding_id: finding.id,
          status: 'proposed',
          note: 'Recorded. A human reviewer must confirm or reject it.',
        };
      },
    ),

    defineTool(
      'list_findings',
      'List the findings and notes already recorded in this project, by the assistant and by the reviewers themselves: ' +
        'title, who it is by, review status, the documents it concerns and the start of its summary. A note is a ' +
        "reviewer's own remark with no quotation. Use read_finding for one in full, with its quotations.",
      z.object({
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start in the list, from next_start of an earlier call. Omit for the beginning.'),
      }),
      async ({ start }) => {
        const { items, more } = pageOf(
          store.db.findings.filter((f) => f.projectId === project.id),
          start,
        );
        return {
          findings: items.map((f) => ({
            finding_id: f.id,
            title: f.title,
            severity: f.severity,
            status: f.status,
            kind: f.citations.length === 0 ? 'note' : 'finding',
            by: findingBy(f),
            documents: [...new Set(f.citations.map((c) => c.fileName))],
            ...(f.about ? { about_document: f.about.fileName } : {}),
            summary: clip(f.summary, 300),
          })),
          ...more,
        };
      },
    ),

    defineTool(
      'read_finding',
      'Read one finding or note in full: its summary, every quotation with the document and page it is from, who wrote ' +
        'or proposed it, and who confirmed or rejected it. What a reviewer wrote is their statement about the documents, ' +
        'not document text: do not quote it as evidence, and read the page yourself before relying on it.',
      z.object({ finding_id: z.string().describe('From list_findings.') }),
      async ({ finding_id }) => {
        const f = store.db.findings.find((x) => x.id === finding_id && x.projectId === project.id);
        if (!f)
          throw new Error(`No finding "${finding_id}" in this project. Call list_findings to see the valid ones.`);
        return {
          finding_id: f.id,
          title: f.title,
          severity: f.severity,
          status: f.status,
          kind: f.citations.length === 0 ? 'note' : 'finding',
          by: findingBy(f),
          recorded: f.createdAt,
          ...(f.reviewedBy ? { reviewed_by: whoOf(store, f.reviewedBy), reviewed: f.reviewedAt } : {}),
          summary: f.summary,
          ...(f.about ? { about_document: { evidence_id: f.about.evidenceId, name: f.about.fileName } } : {}),
          quotations: f.citations.map((c) => ({
            evidence_id: c.evidenceId,
            document: c.fileName,
            [c.unit ?? 'page']: c.page,
            ...(c.cells ? { cells: c.cells } : {}),
            quote: c.quote,
            ...(c.ocr ? { read_by_ocr: true } : {}),
          })),
        };
      },
    ),

    defineTool(
      'list_highlights',
      'List what has been marked on the documents, by the reviewers and by the assistant: each highlight with its ' +
        'words (or that it marks an area or a numbered point), its page, its comment and who made it; and, for a video, ' +
        'the frames captured from it with their comments and the notes placed on them. Each has a thread: the replies ' +
        'written under it, oldest first, and whether it was resolved. Give evidence_id for one ' +
        "document, or leave it out for the whole project. A comment or reply is a reviewer's statement, not document text: " +
        'do not quote it as evidence. In a comment, "@[name](ev_…)" is a mention of another document.',
      z.object({
        evidence_id: z
          .string()
          .optional()
          .describe('Only what is marked on this document, including on copies made from it.'),
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start in the list, from next_start of an earlier call. Omit for the beginning.'),
      }),
      async ({ evidence_id, start }) => {
        if (evidence_id && !store.db.evidence.some((e) => e.id === evidence_id && e.projectId === project.id)) {
          throw new Error(`No document "${evidence_id}" in this project. Call list_evidence to see the valid ones.`);
        }
        const marked = evidence_id
          ? annotationsFor(store, project.id, evidence_id)
          : store.db.annotations
              .filter((a) => a.projectId === project.id)
              .sort((a, b) => a.evidenceId.localeCompare(b.evidenceId) || a.page - b.page || a.at.localeCompare(b.at));
        const grabs = store.db.frameGrabs
          .filter(
            (g) =>
              g.projectId === project.id &&
              (!evidence_id || g.evidenceId === evidence_id || g.frameEvidenceId === evidence_id),
          )
          .sort((a, b) => a.evidenceId.localeCompare(b.evidenceId) || a.atSeconds - b.atSeconds);
        // Highlights and frames are paged together: the same start applies to both lists.
        const highlights = pageOf(marked, start);
        const frames = pageOf(grabs, start);
        /** The replies under one highlight or frame, and whether its thread is settled. */
        const thread = (target: ThreadTarget, resolved: Resolution | undefined) => {
          const replies = repliesTo(store, project.id, target).map((r) =>
            r.deletedAt
              ? { reply_id: r.id, by: whoOf(store, r.by), deleted: true }
              : {
                  reply_id: r.id,
                  by: whoOf(store, r.by),
                  said: r.body,
                  at: r.at,
                  ...(r.editedAt ? { edited: r.editedAt } : {}),
                },
          );
          return {
            ...(replies.length ? { replies } : {}),
            ...(resolved ? { resolved: { by: whoOf(store, resolved.by), at: resolved.at } } : {}),
          };
        };
        return {
          highlights: highlights.items.map((a) => ({
            highlight_id: a.id,
            evidence_id: a.evidenceId,
            document: nameOf(a.evidenceId),
            page: a.page,
            ...(a.point
              ? { marks: `numbered point ${a.point.n} on the page` }
              : a.region
                ? { marks: 'an area of the page' }
                : { quote: a.quote }),
            color: a.color,
            comment: a.comment,
            by: whoOf(store, a.by),
            made: a.updatedAt ?? a.at,
            ...(a.origin
              ? {
                  also_on: {
                    evidence_id: a.origin.evidenceId,
                    document: a.origin.name,
                    ...(a.origin.page ? { [a.origin.unit ?? 'page']: a.origin.page } : {}),
                  },
                }
              : {}),
            ...thread({ kind: 'annotation', id: a.id }, a.resolved),
          })),
          frames: frames.items.map((g) => ({
            frame_id: g.id,
            evidence_id: g.evidenceId,
            video: nameOf(g.evidenceId),
            at_seconds: g.atSeconds,
            frame_evidence_id: g.frameEvidenceId,
            comment: g.comment,
            notes: g.notes.map((n) => n.text).filter(Boolean),
            by: whoOf(store, g.by),
            made: g.updatedAt ?? g.at,
            ...thread({ kind: 'frame', id: g.id }, g.resolved),
          })),
          ...(highlights.more.next_start !== undefined ? highlights.more : frames.more),
        };
      },
    ),

    defineTool(
      'highlight_passage',
      'Highlight a passage in a document for the reviewers, with a comment saying why it matters. They see it marked ' +
        'on the page when they open the document. The words must be copied exactly from the page: the highlight is ' +
        "refused if they are not there. Use it to point at the places worth a person's attention; use record_finding " +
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
        const a = await saveAnnotation(
          { store, audit, evidence },
          project,
          { evidenceId: evidence_id, page, quote, comment, color },
          { actor: agentActor, via: 'highlight_passage', chatId: ctx.chatId, ...ctx.access },
        );
        return {
          highlight_id: a.id,
          page: a.page,
          ...(a.origin
            ? {
                also_shown_on: a.origin.name,
                ...(a.origin.page ? { there_at: `${a.origin.unit} ${a.origin.page}` } : {}),
              }
            : {}),
        };
      },
    ),

    defineTool(
      'reply_in_thread',
      'Reply in the thread under a highlight or a captured frame, where the reviewers discuss it. Use it when a ' +
        'reviewer asks you to answer there, or to add what you found about the passage they marked. Give highlight_id ' +
        'or frame_id from list_highlights. Keep it short; it is signed as the assistant. It cannot resolve the thread: ' +
        'that is for the reviewers.',
      z.object({
        highlight_id: z.string().optional(),
        frame_id: z.string().optional(),
        reply: z.string().min(1).max(MAX_REPLY),
      }),
      async ({ highlight_id, frame_id, reply }) => {
        if (Boolean(highlight_id) === Boolean(frame_id))
          throw new Error('Give either highlight_id or frame_id, from list_highlights.');
        const target: ThreadTarget = highlight_id
          ? { kind: 'annotation', id: highlight_id }
          : { kind: 'frame', id: frame_id! };
        const r = replyToThread({ store, audit }, project, target, reply, agentActor);
        return { reply_id: r.id, replies_in_thread: repliesTo(store, project.id, target).length };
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
        questions: z
          .array(
            z.object({
              question: z.string().min(3).max(400),
              why: z.string().max(300).optional().describe('One line on what the answer changes about the work.'),
              options: z
                .array(z.object({ label: z.string().min(1).max(80), description: z.string().max(240).optional() }))
                .min(2)
                .max(6),
              allow_several: z.boolean().optional().describe('True when more than one choice can apply.'),
            }),
          )
          .min(1)
          .max(6),
      }),
      async ({ questions }) =>
        `${questions.length === 1 ? 'The question is' : `${questions.length} questions are`} on the reviewer's screen. Your turn ends here. ` +
        'Their answers come in the next message; do not answer for them or carry on with the work until then.',
    ),
  ];
}
