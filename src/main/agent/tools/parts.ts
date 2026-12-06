import { z } from 'zod';
import { proposeParts } from '../../forensics/documentParts';
import { pagesInWords, plural } from '../../../shared/text';
import { sha256Hex } from '../../util';
import { type AgentTool, defineTool, LIST_PAGE, pageOf, type ToolKit } from './define';
import { reviewerChoice } from './media';

// Finding the documents inside a file that holds several (a volume of exhibits), and making each one a document of its own.
export function partsTools(kit: ToolKit): AgentTool[] {
  const { ctx, evidence, open, store, agentActor } = kit;

  return [
    defineTool(
      'find_document_parts',
      'START HERE for any question about what one PDF holds, how many documents are in it, where each document begins ' +
        'or ends, or which exhibits a volume contains (for example "which documents does this file hold and where does ' +
        'each begin?"). Do not work that out by reading pages or looking at pictures one by one: this finds the ' +
        'boundaries for the whole file in one call, and what it finds is then checked. It looks inside one PDF that holds ' +
        'several documents (a volume of court exhibits with a cover, separators and exhibit stickers, a scanned bundle, a ' +
        'file of many letters), weighing exhibit stamps, bookmarks, pages that repeat the same short text and, weakly, ' +
        'changes of page kind and size. It lists the parts it proposes in page order with their first page and pages, a ' +
        'title, how sure it is (0 to 1, and 0.75 or more rests on a stamp, a bookmark or repeated pages), the reasons, and ' +
        'the first words of each. It only proposes and changes nothing. Stamps are read by text recognition and a ' +
        'handwritten number is often misread or dropped, so a title can be wrong, lack its number, or two exhibits can ' +
        'sit inside one part. If exact numbers matter, look at the first page of each part with view_image once, ' +
        'at the default size (first_page in the result; handwritten numbers need it), stating the number you read in your reply before the next look. A part with a low confidence and a title of ' +
        '"Pages 6 to 160" only means no evidence was found there, not that it is one document. Reads the file first if it ' +
        'has not been read. Use split_document to make parts.',
      z.object({ evidence_id: z.string() }),
      async ({ evidence_id }) => {
        const rec = await open(evidence_id, 'find_document_parts');
        const found = await proposeParts(evidence, rec);
        if (found.unavailable)
          return { evidence_id: rec.id, name: rec.name, can_be_split: false, reason: found.unavailable };
        const listed = pageOf(found.parts);
        return {
          evidence_id: rec.id,
          name: rec.name,
          pages: found.pages,
          bookmarks_used: found.bookmarks,
          // Listed only: they are not split out, and the reviewer is told of them on the review screen.
          ...(found.attachments.length > 0
            ? { files_attached_inside: found.attachments.map((a) => ({ name: a.name, bytes: a.size })) }
            : {}),
          parts: listed.items.map((p) => ({
            first_page: p.from,
            pages: `${p.from}-${p.to}`,
            title: p.title,
            confidence: Math.round(p.confidence * 100) / 100,
            reasons: p.reasons,
            ...(p.placeholder
              ? {
                  placeholder_pages_only:
                    'Only the running line of the file and a page number: withheld or blank pages, not a document.',
                }
              : {}),
            first_words: p.firstWords,
            ...(p.splitAs ? { already_a_document: p.splitAs.evidenceId } : {}),
          })),
          ...listed.more,
          // One bounded way to check: each first page once, the number written down before the next look.
          check:
            'Titles come from text recognition, so a handwritten number may be misread or missing; if exact numbers matter, look at each listed first page ONCE at the default size (handwritten numbers need it; small pictures are for telling what a page is), and state the number you read for that page in your reply text before looking at the next, so it survives when older pictures are dropped.',
          note:
            'Proposals for the reviewer to confirm. Files attached inside the PDF are listed (files_attached_inside) but not split out. ' +
            'A document is made from a part only with split_document, after the reviewer has agreed to it.',
        };
      },
    ),

    defineTool(
      'split_document',
      'Make the documents inside a PDF documents of their own: each range of pages becomes a new PDF, linked to the file, ' +
        'that can be read, searched, cited, labeled and linked by itself (for example as "State\'s Exhibit 302"). Its text ' +
        "is the file's own for those pages, not read again. The reviewer decides where a document begins and ends, " +
        'so this only goes ahead once they have agreed to exactly the parts you give. Call it with the parts (from, to, ' +
        'title; pages from 1, inclusive, not overlapping, never the page CiteSeal adds when a file is exported with ' +
        'comments): it answers with the exact option to put to the reviewer with ask_reviewer, whose label you must use ' +
        'word for word. Their answer is read from this session; call it again with the same parts and it makes them. ' +
        'Change a part, and the option changes, so they must agree again. Pages already made into a part are returned ' +
        'as they are. Only an original PDF that is not encrypted. Each part is recorded as proposed by you and confirmed ' +
        'by the reviewer, and the result gives each its evidence_id, pages and title for you to open and cite.',
      z.object({
        evidence_id: z.string(),
        parts: z
          .array(
            z.object({
              from: z.number().int().min(1),
              to: z.number().int().min(1),
              title: z
                .string()
                .min(1)
                .max(200)
                .describe('What the document is: "State\'s Exhibit 302", "Lease, 2019".'),
            }),
          )
          .min(1)
          .max(500),
      }),
      async ({ evidence_id, parts }) => {
        const rec = await open(evidence_id, 'split_document');
        const asked = [...parts].sort((a, b) => a.from - b.from);
        const known = evidence.partsOf(rec);
        const made = (p: { from: number; to: number }) =>
          known.find((k) => k.derivedFrom!.pages![0] === p.from && k.derivedFrom!.pages![1] === p.to);
        const describe = (r: {
          id: string;
          name: string;
          sha256: string;
          size: number;
          derivedFrom?: { pages?: [number, number] };
        }) => ({
          evidence_id: r.id,
          name: r.name,
          pages: `${r.derivedFrom!.pages![0]}-${r.derivedFrom!.pages![1]}`,
          sha256: r.sha256,
          size: r.size,
        });
        // Nothing new to make: the parts are returned as they are, and nobody needs to agree to that.
        if (asked.every((p) => made(p))) {
          return {
            parts: asked.map((p) => describe(made(p)!)),
            already_existed: true,
            note: 'Every one of these was a document already. Nothing was changed.',
          };
        }
        const code = sha256Hex(
          Buffer.from(`${rec.id}|${asked.map((p) => `${p.from}-${p.to}:${p.title.trim()}`).join('|')}`),
        ).slice(0, 6);
        const choice = {
          on: 'split',
          option_label: `Split into ${plural(asked.length, 'document')} (${code})`,
        };
        const agreed = reviewerChoice(store.loadChat(ctx.chatId).turns, [choice]) === 'split';
        if (!agreed) {
          return {
            started: false,
            needs_reviewer_choice: true,
            nothing_was_changed: true,
            will_make: asked.map((p) => ({
              pages: pagesInWords(p.from, p.to),
              title: p.title,
              ...(made(p) ? { already_a_document: made(p)!.id } : {}),
            })),
            note:
              `Nothing was split yet. Ask the reviewer with ask_reviewer: one question that says what will be made (${asked.length} ` +
              `documents from "${rec.name}", each with its pages and title, in plain words) with the options "${choice.option_label}" ` +
              'and "Do not split", the first word for word. Their answer is read from this session; then call this again with the same parts. ' +
              'If they want a boundary or a title changed, change it and ask again.',
          };
        }
        const records = await evidence.addParts(
          rec,
          asked.map((p) => ({ ...p, proposedBy: 'assistant' as const })),
          agentActor,
        );
        return {
          parts: records.map(describe),
          // A long list first says so: the model reads the note, and a list this long is read one part at a time.
          note:
            (records.length > LIST_PAGE ? 'A long list; read each with read_pages. ' : '') +
            "Each is a document of its own now. Read one with read_pages using its evidence_id, and cite it by name and page. Its pages are the file's pages, counted from 1.",
        };
      },
    ),
  ];
}
