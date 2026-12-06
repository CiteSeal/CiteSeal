import { errorText, lowConfidencePages, pageSpans } from '../../../shared/text';
import { z } from 'zod';
import type { EvidenceRecord } from '../../../shared/types';
import { clock } from '../../../shared/time';
import { normalizeForMatch } from '../../extract';
import path from 'node:path';
import { EMAIL_EXT, emailMessages, isOutlookDataFile } from '../../email/read';
import { chatSpan, chatWith, recognizeChat } from '../../../shared/whatsapp';
import { type AgentTool, defineTool, type ToolKit } from './define';

// Reading a document: acquiring it as evidence, its pages, and where a phrase occurs in it.
export function readTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, evidence, agentActor, sourceById, open } = kit;

  const PAGE_CHAR_BUDGET = 60_000;

  const TABLES_NOTE =
    'On these pages text recognition found tables and wrote each as a Markdown table, a cell quoted as it stands in its row. ' +
    'The grid was worked out from where the words sit, so on a poor scan a cell may be in the wrong column or a row split: use view_image to compare with the page when a figure matters.';

  /**
   * Every attachment of an email or mailbox, named as open_attachment takes it ("0.2"). An Outlook data file's are the
   * ones listed when it was read, so none of its attachments is read to list them, and the file is never read whole.
   */
  const attachmentsOf = async (
    rec: EvidenceRecord,
  ): Promise<{ part: string; name: string; size: number; inline?: boolean }[]> => {
    if (isOutlookDataFile(rec.name))
      return (await evidence.mailboxListing(rec)).attachments.flatMap((list, i) =>
        list.map((a, j) => ({ part: `${i}.${j}`, name: a.name, size: a.size, ...(a.inline ? { inline: true } : {}) })),
      );
    return emailMessages(evidence.readVerified(rec), path.extname(rec.name).toLowerCase()).flatMap((m, i) =>
      m.attachments.map((a, j) => ({
        part: `${i}.${j}`,
        name: a.name,
        size: a.data.length,
        ...(a.inline ? { inline: true } : {}),
      })),
    );
  };

  const renderPages = async (evidenceId: string, startPage: number, via: string) => {
    const rec = await open(evidenceId, via);
    const { unit, pages, ocr, times, unread, tables, dismissed } = await evidence.text(rec);
    const partOf = evidence.partOf(rec);
    if (startPage > pages.length) {
      throw new Error(`start_page ${startPage} is past the end; the document has ${pages.length} ${unit}s.`);
    }
    const parts: string[] = [];
    let used = 0;
    let page = startPage;
    for (; page <= pages.length; page++) {
      const text = pages[page - 1];
      if (parts.length > 0 && used + text.length > PAGE_CHAR_BUDGET) break;
      if (times) {
        // Most frames repeat the one before. After the first, a frame lists only the lines that were not
        // on screen in the previous sample, and is left out when there are none; its number still counts.
        const before = new Set(page > startPage ? pages[page - 2].split('\n').map((l) => l.trim()) : []);
        const fresh = text.split('\n').filter((l) => l.trim() !== '' && !before.has(l.trim()));
        if (fresh.length > 0) parts.push(`--- ${unit} ${page} (${clock(times[page - 1])}) ---\n${fresh.join('\n')}`);
        used += fresh.join('\n').length;
        continue;
      }
      parts.push(`--- ${unit} ${page} ---\n${text}`);
      used += text.length;
    }
    const last = page - 1;
    // An email's attachments, which open_attachment unpacks.
    let email: { part: string; name: string; size: number; inline?: boolean }[] | null = null;
    if (EMAIL_EXT.has(path.extname(rec.name).toLowerCase()) || isOutlookDataFile(rec.name)) {
      try {
        email = await attachmentsOf(rec);
      } catch {
        email = [];
      }
    }
    // A ZIP archive reads as the list of its files; each one unpacked is a document of its own, which
    // open_archive_entry opens.
    const archive = evidence.isArchive(rec) ? evidence.entriesOf(rec).length : null;
    const fromArchive = rec.derivedFrom?.method === 'archive-entry' ? evidence.parentOf(rec) : undefined;
    // A WhatsApp chat export, known by its text: who wrote in it, when, and how its dates were read.
    const chat =
      unit === 'section' && path.extname(rec.name).toLowerCase() === '.txt' ? recognizeChat(pages.join('\n')) : null;
    const chatDates = chat ? chatSpan(chat) : null;
    const empty = pages.every((p) => p.trim() === '');
    const shaky = lowConfidencePages(ocr);
    // The pages shown here that text recognition read with tables in them.
    const tabled = Object.keys(tables ?? {})
      .map(Number)
      .filter((p) => p >= startPage && p <= last)
      .sort((a, b) => a - b);
    // The pages shown here where a person said a table the recognizer found is not one; they read as plain lines there.
    const dismissedHere = Object.keys(dismissed ?? {})
      .map(Number)
      .filter((p) => p >= startPage && p <= last)
      .sort((a, b) => a - b);
    const header = {
      evidence_id: rec.id,
      name: rec.name,
      path: rec.path,
      sha256: rec.sha256,
      version: rec.version,
      unit,
      total: pages.length,
      returned: `${startPage}-${last}`,
      ...(rec.derivedFrom?.evidenceId
        ? {
            derived_from: rec.derivedFrom.evidenceId,
            derived_note: partOf
              ? `This is a document of its own cut from pages ${partOf.from} to ${partOf.to} of "${partOf.parent.name}": its page 1 is page ${partOf.from} there. ` +
                'Its text is the text read from those pages of the file, not read a second time. Opening it is recorded against the file as well.'
              : fromArchive
                ? `This is a file unpacked byte for byte from the ZIP archive "${fromArchive.name}", where its path is "${rec.derivedFrom.part}". ` +
                  'It is a document of its own: cite it by this evidence_id. Opening it is recorded against the archive as well.'
                : 'This is the plain-text version of another document, made by OCR. Opening it is recorded against the original as well.',
          }
        : {}),
      ...(evidence.textVersionOf(rec) ? { text_version: evidence.textVersionOf(rec)!.id } : {}),
      ...(last < pages.length ? { next_start_page: last + 1 } : {}),
      ...(times
        ? {
            video_note:
              `Frames were sampled from this video about every ${times.length > 1 ? (times[1] - times[0]).toFixed(1) : '1'} seconds ` +
              'and the writing visible in each was read by OCR. After the first frame, each frame lists only the lines that were not on ' +
              'screen in the frame before, and frames with nothing new are left out; a line stays citable on every frame it is visible in. ' +
              'Speech and sound are not examined. Use video_overview to see what the video shows and view_image with at_seconds to look at one moment.',
          }
        : {}),
      ...(email
        ? {
            email_note:
              (unit === 'message'
                ? 'A mailbox: each message is a unit of its own, its headers (From, To, Cc, Date, Subject) and then its body. '
                : 'An email: its headers (From, To, Cc, Date, Subject) and then its body. ') +
              'Earlier messages it quotes or forwards are part of its text, under their own header lines or an "On … wrote:" ' +
              'line; they are what this email says they were, not the messages themselves. Its attachments are listed below: ' +
              'read one with open_attachment.',
            attachments: email.map((a) => ({
              attachment: a.part,
              name: a.name,
              size: a.size,
              ...(a.inline ? { inline: true } : {}),
            })),
          }
        : {}),
      ...(chat
        ? {
            chat_note:
              'A WhatsApp chat export. Each message starts on a line with the date and time it was sent and who sent it ' +
              '("[14/03/2023, 09:30:12] Ana Diaz: …" or "14/03/2023, 09:30 - Ana Diaz: …"); a line that does not start that ' +
              'way goes on with the message before. A line with no sender (or, from an iPhone, one under the chat’s own ' +
              'name) was written by WhatsApp, not by anyone in the chat. "<attached: …>" and "(file attached)" name a file ' +
              'sent with the message; "omitted" means the chat was exported without its media. The export does not say ' +
              'whose phone it came from, and names are as that phone had them saved. Each section starts with a message ' +
              'and none splits one. Quote messages exactly as written, the date and the name included if you quote them.',
            chat: {
              ...(chatWith(rec.name, fromArchive?.name) ? { with: chatWith(rec.name, fromArchive?.name) } : {}),
              participants: chat.participants,
              messages: chat.messages.length,
              ...(chatDates ? { first: chatDates.first, last: chatDates.last } : {}),
              date_order: chat.order,
              date_order_note:
                chat.order === 'unknown'
                  ? `${chat.orderNote} Do not read a date of this chat as day first or month first without other evidence; say it could be either.`
                  : chat.orderNote,
            },
          }
        : {}),
      ...(archive !== null
        ? {
            archive_note:
              'A ZIP archive: its text is the list of the files in it, each with its path inside the archive, its size and ' +
              'when it was last changed as the archive records it, and for a file not unpacked, why. Every other file was ' +
              'unpacked byte for byte as a document of its own: read one with open_archive_entry, giving its path as listed.',
            files_unpacked: archive,
          }
        : {}),
      ...(unit === 'sheet'
        ? {
            sheet_note:
              'A spreadsheet: each sheet (a long one in parts of whole rows) starts with a line naming it and what it ' +
              'keeps hidden, then a line of column letters; each row is its row number and its cells, tab-separated. Values ' +
              'are as stored: numbers without their display format (4500.1, not $4,500.10), dates as YYYY-MM-DD. Formulas ' +
              'and comments on cells are listed under the rows. Quote cell values and comments exactly as shown; the check ' +
              'records which cells a quote is in.',
          }
        : {}),
      ...(ocr && Object.keys(ocr).length > 0
        ? {
            ocr_pages: Object.fromEntries(Object.entries(ocr).map(([p, c]) => [p, `confidence ${c}%`])),
            ocr_note:
              'These pages are pictures of text, read by OCR. Characters can be misread, especially digits and names. ' +
              'Quote the text exactly as it appears here, say that it was read by OCR, and use view_image to check anything that matters.',
          }
        : {}),
      ...(tabled.length > 0
        ? {
            table_pages: tabled,
            tables_note: TABLES_NOTE,
          }
        : {}),
      ...(dismissedHere.length > 0
        ? {
            dismissed_table_pages: dismissedHere,
            dismissed_tables_note:
              `On ${unit} ${dismissedHere.join(', ')} a person looked at a table text recognition had found and said it is not a table, ` +
              'so its words are written here as plain lines, in the order they sit on the page. A quote of the table as it was written, with its pipes, still checks.',
          }
        : {}),
      ...(unread && unread.length > 0
        ? {
            unread_note:
              `${unit} ${pageSpans(unread)} of this document ${unread.length === 1 ? 'was' : 'were'} not read by text recognition: ` +
              'an earlier version of the app read at most 300 pages of a document. Those pages carry the text the file itself holds, ' +
              'which may be a poor reading (wrong digits in dates and numbers) or empty: look at the page with view_image before relying on it. ' +
              'Every page is read once a person presses "Read again with text recognition" on the document, or on the file it was split from; say so in your answer.',
          }
        : {}),
      ...(shaky.length > 0
        ? {
            low_confidence: shaky,
            low_confidence_note:
              `OCR was unsure on ${unit} ${shaky.join(', ')}. That usually means handwriting, a poor scan or a picture with little writing. ` +
              'The text below for those is unreliable: look with view_image and read it yourself before saying what it says.',
          }
        : {}),
      ...(empty
        ? {
            warning: `No readable text was found, even with OCR. Do not cite it; use ${times ? 'video_overview, ' : ''}view_image or inspect_metadata.`,
          }
        : {}),
    };
    return `${JSON.stringify(header)}\n${parts.join('\n')}`;
  };

  return [
    defineTool(
      'open_document',
      'Acquire a file as evidence and start reading it. The file is downloaded read-only, hashed (SHA-256), checked against ' +
        "the provider's hash and recorded in the chain-of-custody log. Returns an evidence_id plus the text of the first " +
        'pages. Use read_pages with next_start_page to continue. If the question is what documents a long PDF holds or where each ' +
        'begins (a volume of exhibits), call find_document_parts on it instead of reading it page by page. Text is read from PDF, Word (DOCX and DOC, with notes, headers, comments, tracked changes and hidden text), PowerPoint (PPTX and PPT; one slide per unit, with its speaker notes and comments), spreadsheets (XLSX, XLS, ' +
        'ODS; one sheet per unit) and plain-text files; a ZIP archive reads as the list of the files in it, each unpacked ' +
        'as a document of its own that open_archive_entry opens; ' +
        'photographs and scans of documents are read by OCR on this computer, and so is the writing visible in a video ' +
        '(a screen recording, a filmed document), sampled frame by frame. A table on a page read by OCR is written as a Markdown table, found from where its words sit. What is said in a sound recording or a video is ' +
        'read only after transcribe_speech has written it out. A file whose text cannot be read (an unknown ' +
        'format, a video this computer cannot decode) is still acquired and hashed, and the error tells you its evidence_id for inspect_metadata.',
      z.object({ source_id: z.string(), file_id: z.string() }),
      async ({ source_id, file_id }) => {
        const source = sourceById(source_id);
        const rec = await evidence.acquire({
          projectId: project.id,
          source,
          connector: ctx.connectorFor(source.connectionId),
          fileRef: file_id,
          actor: agentActor,
        });
        try {
          return await renderPages(rec.id, 1, 'open_document');
        } catch (err) {
          return {
            evidence_id: rec.id,
            name: rec.name,
            path: rec.path,
            sha256: rec.sha256,
            size: rec.size,
            text_unavailable: errorText(err),
          };
        }
      },
    ),

    defineTool(
      'read_pages',
      'Read more pages of a document already opened with open_document.',
      z.object({ evidence_id: z.string(), start_page: z.number().int().min(1) }),
      async ({ evidence_id, start_page }) => renderPages(evidence_id, start_page, 'read_pages'),
    ),

    defineTool(
      'open_attachment',
      'Read a file attached to an email or to a message in a mailbox: it is unpacked from the email byte for byte, ' +
        'recorded as a document of its own linked to the email, and read like any document (a PDF, a spreadsheet, a ' +
        'Word file, a forwarded email). attachment is the "attachment" value open_document or read_pages lists for ' +
        'the email ("0.2"), or the attachment\'s file name.',
      z.object({ evidence_id: z.string(), attachment: z.string().min(1) }),
      async ({ evidence_id, attachment }) => {
        const email = await open(evidence_id, 'open_attachment');
        let part = attachment.trim();
        if (!/^\d+\.\d+$/.test(part)) {
          const all = await attachmentsOf(email);
          const named = all.filter((a) => a.name.toLowerCase() === part.toLowerCase());
          if (named.length !== 1)
            throw new Error(
              named.length
                ? `Several attachments are named "${part}"; give one of ${named.map((a) => a.part).join(', ')}.`
                : `"${email.name}" has no attachment named "${part}". Its attachments: ${all.map((a) => `${a.part} ${a.name}`).join('; ') || 'none'}.`,
            );
          part = named[0].part;
        }
        const unpacked = await evidence.emailAttachment(email, part, agentActor);
        try {
          return await renderPages(unpacked.id, 1, 'open_attachment');
        } catch (err) {
          return {
            evidence_id: unpacked.id,
            name: unpacked.name,
            sha256: unpacked.sha256,
            size: unpacked.size,
            attached_to: email.name,
            text_unavailable: errorText(err),
          };
        }
      },
    ),

    defineTool(
      'open_archive_entry',
      'Read a file inside a ZIP archive. The archive is opened with open_document (or read_pages) like any file, and its ' +
        'text lists the files in it; each one that could be was unpacked byte for byte as a document of its own, linked to ' +
        "the archive, with its own evidence_id and SHA-256. entry is the file's path inside the archive as the listing " +
        'gives it ("Contracts/lease.pdf"), or its file name when only one file has that name. The file is read like any ' +
        'document (a PDF, a spreadsheet, an email, another archive). A file the listing says was not unpacked cannot be opened.',
      z.object({ evidence_id: z.string(), entry: z.string().min(1) }),
      async ({ evidence_id, entry }) => {
        const archive = await open(evidence_id, 'open_archive_entry');
        if (!evidence.isArchive(archive)) throw new Error(`"${archive.name}" is not a ZIP archive.`);
        // Reading the archive is what unpacks its files; one read before is not read again.
        await evidence.text(archive);
        const wanted = entry.trim().replace(/\\/g, '/');
        const files = evidence.entriesOf(archive);
        let found = files.find((e) => e.derivedFrom!.part === wanted) ?? files.find((e) => e.name === wanted);
        if (!found) {
          const named = files.filter((e) => path.posix.basename(e.name).toLowerCase() === wanted.toLowerCase());
          if (named.length > 1)
            throw new Error(
              `Several files in "${archive.name}" are named "${wanted}"; give the path of one: ${named.map((e) => e.derivedFrom!.part).join('; ')}.`,
            );
          found = named[0];
        }
        if (!found)
          throw new Error(
            `"${archive.name}" has no unpacked file "${wanted}". Read the archive's listing with read_pages: it gives each ` +
              "file's path, and says why a file was not unpacked.",
          );
        try {
          return await renderPages(found.id, 1, 'open_archive_entry');
        } catch (err) {
          return {
            evidence_id: found.id,
            name: found.name,
            sha256: found.sha256,
            size: found.size,
            in_archive: archive.name,
            text_unavailable: errorText(err),
          };
        }
      },
    ),

    defineTool(
      'search_document',
      'Find where a word or phrase occurs inside an opened document. Case-insensitive. Returns page numbers with a short ' +
        'snippet around each hit, up to 3 a page and 50 in a call. When there are more, next_start_page says where the ' +
        'next call should start; start_page and end_page search only those pages, which is how to reach the matches ' +
        'deep in a long document.',
      z.object({
        evidence_id: z.string(),
        query: z.string().min(1),
        start_page: z.number().int().min(1).optional().describe('First page to search. Omit for the first page.'),
        end_page: z.number().int().min(1).optional().describe('Last page to search. Omit for the end of the document.'),
      }),
      async ({ evidence_id, query, start_page, end_page }) => {
        const rec = await open(evidence_id, 'search_document');
        const { unit, pages } = await evidence.text(rec);
        const needle = normalizeForMatch(query).toLowerCase();
        const first = start_page ?? 1;
        const last = Math.min(end_page ?? pages.length, pages.length);
        if (first > pages.length)
          throw new Error(`start_page ${first} is past the end; the document has ${pages.length} ${unit}s.`);
        const hits: { page: number; snippet: string }[] = [];
        let next: number | undefined;
        for (let page = first; page <= last; page++) {
          const hay = normalizeForMatch(pages[page - 1]);
          const lower = hay.toLowerCase();
          const here: { page: number; snippet: string }[] = [];
          let from = 0;
          for (let n = 0; n < 3; n++) {
            const at = lower.indexOf(needle, from);
            if (at < 0) break;
            here.push({ page, snippet: hay.slice(Math.max(0, at - 120), at + needle.length + 120) });
            from = at + needle.length;
          }
          if (here.length === 0) continue;
          // A page is listed whole, so that the next call can start at a page.
          if (hits.length > 0 && hits.length + here.length > 50) {
            next = page;
            break;
          }
          hits.push(...here);
        }
        return {
          unit,
          total_hits_shown: hits.length,
          hits,
          ...(next ? { next_start_page: next } : {}),
        };
      },
    ),
  ];
}
