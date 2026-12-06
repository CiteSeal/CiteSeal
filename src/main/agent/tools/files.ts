import { z } from 'zod';
import { findCitations, savedMarkdown, unitLabel, type WrittenCitation } from '../../../shared/citations';
import { clip, errorText } from '../../../shared/text';
import type { EvidenceRecord, FileMention } from '../../../shared/types';
import { type ExtractedText, isMarkdownName, normalizeForMatch, quoteAppears } from '../../extract';
import { linkFiles, noteFile } from '../../fileindex';
import { allLinks, notesByKey } from '../../mentionLinks';
import { textCopiesIn, textCopyLink } from '../../textCopies';
import { sheetCells } from '../../spreadsheet';
import { columnName } from '../../util';
import { type Cell, dateSerial, type Sheet, xlsxBytes } from '../../xlsx';
import { pageOf, whoOf } from './define';
import { type AgentTool, defineTool, type ToolKit } from './define';

type Cited = { rec: EvidenceRecord; text: ExtractedText };

/** Columns as wide as their longest line, within reason: 8 to 60 characters. */
const widthsOf = (rows: Cell[][]): number[] => {
  const widths: number[] = [];
  for (const row of rows)
    row.forEach((v, c) => {
      const len =
        typeof v === 'string'
          ? Math.max(...v.split('\n').map((l) => l.length))
          : typeof v === 'number'
            ? String(v).length
            : 12;
      widths[c] = Math.min(60, Math.max(widths[c] ?? 8, len + 2));
    });
  return Array.from(widths, (w) => w ?? 8);
};

/** Where a link worked out from mentions comes from, in words: "highlight, page 3; finding, page 5". */
const mentionGrounds = (mentions: FileMention[]): string =>
  `Worked out from mentions: ${mentions
    .map(
      (m) =>
        `${m.where}${m.page !== undefined ? `, page ${m.page}` : ''}${m.atSeconds !== undefined ? `, at ${Math.round(m.atSeconds)} s` : ''}`,
    )
    .join('; ')}`;

// Labels and links on files, and the copies and documents the assistant may add. Nothing here changes a file that is already there.
export function fileTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open, fileIn } = kit;

  /**
   * The citations written in something the assistant is saving, each checked as a finding's quotation is: the page
   * must exist and the quoted words be on it. Each document cited is opened once, as any document read in a session
   * is, and its text read once. Problems are added to `problems`; the documents read are returned.
   */
  const checkWritten = async (
    found: { citation: WrittenCitation; where: string }[],
    via: string,
    problems: string[],
  ): Promise<Map<string, Promise<Cited>>> => {
    const read = new Map<string, Promise<Cited>>();
    const readDoc = (id: string) => {
      let r = read.get(id);
      if (!r) {
        r = open(id, via).then(async (rec) => ({ rec, text: await evidence.text(rec) }));
        r.catch(() => {});
        read.set(id, r);
      }
      return r;
    };
    for (const [i, { citation: c, where }] of found.entries()) {
      const which = `Citation ${i + 1} (${where}${c.quote ? `, "${clip(c.quote.replace(/\s+/g, ' '), 50)}"` : ''})`;
      try {
        const { rec, text } = await readDoc(c.evidenceId);
        const pageText = text.pages[c.page - 1];
        if (pageText === undefined)
          problems.push(`${which}: ${text.unit} ${c.page} does not exist ("${rec.name}" has ${text.pages.length}).`);
        else if (c.quote !== null && normalizeForMatch(c.quote).length < 8)
          problems.push(`${which}: the quotation is too short to check; quote at least a few words.`);
        else if (
          c.quote !== null &&
          !quoteAppears(pageText, c.quote, isMarkdownName(rec.name), text.dismissed?.[c.page])
        )
          problems.push(`${which}: the quotation does not appear verbatim on ${text.unit} ${c.page} of "${rec.name}".`);
      } catch (err) {
        problems.push(`${which}: ${errorText(err)}`);
      }
    }
    return read;
  };

  return [
    defineTool(
      'label_files',
      'Put labels on files so the reviewers can sort, filter and chart them: a title (what the document is, as a ' +
        'person would name it, taken from its own heading where it has one: "Reading Procedures, Class of 2018", ' +
        '"Letter from J. Smith to the Board, 3 March 2019"; never just the file name, and only after opening the ' +
        'file), a category (one broad kind such as ' +
        '"contract", "invoice", "email", "source code", "log"), any number of tags (language, party, topic, status), and ' +
        'the date the document was written. Labels belong to the project; nothing is written to the files or their ' +
        'storage. A file can be labeled from its name and folder alone, but only state what you know: open the file ' +
        'before labeling its language, parties or date. authored_date is the date ON or IN the document (the date at ' +
        "the top of a letter, the signing date, a log's first entry), not when the file was created, copied or " +
        'modified; give authored_basis saying where you found it. Up to 100 files per call.',
      z.object({
        files: z
          .array(
            z.object({
              source_id: z.string(),
              file_id: z.string(),
              title: z
                .string()
                .max(200)
                .optional()
                .describe('What the document is, from the document itself. Open it first.'),
              category: z.string().max(60).optional(),
              add_tags: z.array(z.string().min(1).max(60)).max(20).optional(),
              remove_tags: z.array(z.string()).max(20).optional(),
              authored_date: z.string().optional().describe('YYYY, YYYY-MM or YYYY-MM-DD'),
              authored_basis: z.string().max(200).optional(),
            }),
          )
          .min(1)
          .max(100),
      }),
      async ({ files }) => {
        const labeled: unknown[] = [];
        const problems: string[] = [];
        for (const f of files) {
          try {
            const note = noteFile(store, audit, agentActor, project, await fileIn(f.source_id, f.file_id), {
              title: f.title,
              category: f.category,
              addTags: f.add_tags,
              removeTags: f.remove_tags,
              authoredAt: f.authored_date,
              authoredBasis: f.authored_basis,
            });
            labeled.push({
              path: note.path,
              ...(note.title ? { title: note.title } : {}),
              category: note.category,
              tags: note.tags,
              ...(note.authoredAt ? { authored_date: note.authoredAt } : {}),
            });
          } catch (err) {
            problems.push(`${f.file_id}: ${errorText(err)}`);
          }
        }
        return {
          labeled,
          ...(problems.length > 0 ? { not_labeled: problems } : {}),
          note: "The reviewers see these under the project's Files tab.",
        };
      },
    ),

    defineTool(
      'link_files',
      'Record that two files are related, so the reviewers can see the documents as a web of connections. Say how, ' +
        'reading from the first file to the second: "is a later version of", "is attached to", "replies to", "refers to", ' +
        '"is a translation of", "is the signed copy of". Only link what you have grounds for, and put the grounds in note.',
      z.object({
        from: z.object({ source_id: z.string(), file_id: z.string() }),
        to: z.object({ source_id: z.string(), file_id: z.string() }),
        relation: z.string().min(3).max(80),
        note: z.string().max(300).optional(),
      }),
      async ({ from, to, relation, note }) => {
        const link = linkFiles(
          store,
          audit,
          agentActor,
          project,
          await fileIn(from.source_id, from.file_id),
          await fileIn(to.source_id, to.file_id),
          relation,
          note,
        );
        return { link_id: link.id, relation: link.relation };
      },
    ),

    defineTool(
      'list_file_labels',
      "List the labels and links already recorded for this project's files: category, tags, authored date, and which files are related to which, with who recorded each link (a reviewer or the assistant) and the grounds given. " +
        'A link whose relation is "mentions" was not recorded by anyone: it is worked out from the highlights, replies and findings in which one file\'s reviewers wrote an @-mention of another, and its note says where. It cannot be changed here; it goes when the mention is edited out of the text. ' +
        'Nor was one whose relation is "is a text copy of": the app found a .txt file with the other\'s name whose words agree with it. Quote the original, not the copy.',
      z.object({
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start in the list, from next_start of an earlier call. Omit for the beginning.'),
      }),
      async ({ start }) => {
        const notes = store.db.fileNotes.filter((n) => n.projectId === project.id);
        const links = [
          ...allLinks(store.db, project.id),
          ...textCopiesIn(store.db, evidence, project.id).map((c) => textCopyLink(project.id, c)),
        ];
        const noteOf = notesByKey(store.db, project.id);
        const pathOf = (key: string) => noteOf(key)?.path;
        // Files and links are paged together: the same start applies to both lists.
        const files = pageOf(notes, start);
        const linked = pageOf(links, start);
        return {
          files: files.items.map((n) => ({
            source_id: n.sourceId,
            file_id: n.fileRef,
            path: n.path,
            category: n.category ?? null,
            tags: n.tags,
            authored_date: n.authoredAt ?? null,
            authored_basis: n.authoredBasis ?? null,
          })),
          links: linked.items.map((l) => ({
            from: pathOf(l.from),
            relation: l.relation,
            to: pathOf(l.to),
            note: l.mentions ? mentionGrounds(l.mentions) : (l.note ?? null),
            by: l.textCopy ? 'the app' : whoOf(store, l.by),
          })),
          ...(files.more.next_start !== undefined ? files.more : linked.more),
        };
      },
    ),

    defineTool(
      'freeze_document',
      'Make a fixed PDF copy of a text document (plain text, Word, source code, a transcript) when a fixed, printable copy is wanted. ' +
        "Not needed to highlight: text documents are highlighted by section directly. Returns the frozen copy's evidence_id; read it with read_pages to get its " +
        'page numbers. The copy holds the text only and says on its first page which file it was made from. Opening ' +
        'or marking the copy is recorded against the original. Not needed for a file that is already a PDF.',
      z.object({ evidence_id: z.string() }),
      async ({ evidence_id }) => {
        const rec = await open(evidence_id, 'freeze_document');
        if (!ctx.freeze) throw new Error('Frozen copies cannot be made in this session.');
        const frozen = await ctx.freeze(rec);
        const { pages } = await evidence.text(frozen);
        return {
          evidence_id: frozen.id,
          name: frozen.name,
          sha256: frozen.sha256,
          pages: pages.length,
          made_from: rec.name,
        };
      },
    ),

    defineTool(
      'save_document',
      'Save something you wrote in this session (a timeline, a table, a chronology, a memo) as a new Markdown file, ' +
        'so the reviewer keeps it outside the chat. It is saved as a new file in the app\'s own "_CiteSeal" folder ' +
        "inside the project's folder, with its own fingerprint, and listed under Files; the result says exactly where. It can only add a new " +
        'file: it cannot change, replace, move or delete any file, and saving again makes another new file. Use it when ' +
        'the reviewer asks for a result to be saved or written up, not for every answer. Write the whole document in ' +
        'markdown. Cite the documents in it like this, and only like this: [[ev_… p.6 "exact words"]] puts a quotation ' +
        'from page 6 of that document (section, frame or sheet number for a text document, a video or a workbook, as read_pages numbers ' +
        'it); [[ev_… p.6]] links to a page without quoting it. Every quotation is checked word for word against the ' +
        "stored text of that page, as a finding's are, and nothing is saved if any is not found there: you get the list " +
        'to fix or drop. Do not also put quotation marks or the document and page around a citation: the saved file ' +
        'writes each one out as "exact words" (name, p. 6) with a link that opens the page, and ends with a note ' +
        'saying what was checked. Quote short exact passages, one page each. Do not quote in plain text: anything ' +
        'not in a citation is not checked. based_on lists the evidence_id of every document the content is drawn from ' +
        '(at least one); each must already be on record. The documents cited are added to it.',
      z.object({
        title: z.string().min(1).max(120).describe('Short title; also the file name.'),
        markdown: z.string().min(1).max(200_000),
        based_on: z.array(z.string()).min(1).max(200),
      }),
      async ({ title, markdown, based_on }) => {
        if (!ctx.saveDocument) throw new Error('Documents cannot be saved in this session.');
        const { citations, malformed } = findCitations(markdown);
        const problems = malformed.map(
          (m) =>
            `Line ${m.line}: "${clip(m.raw, 60)}" is not a citation the app can read. Write [[ev_… p.6 "exact words"]] or [[ev_… p.6]].`,
        );
        const read = await checkWritten(
          citations.map((c) => ({ citation: c, where: `line ${c.line}` })),
          'save_document',
          problems,
        );
        if (problems.length > 0) {
          audit.append({
            actor: agentActor,
            projectId: project.id,
            action: 'document.rejected_unverified',
            detail: { chatId: ctx.chatId, title, citations: citations.length, problems },
          });
          const shown = problems.slice(0, 40);
          throw new Error(
            `Nothing was saved: ${problems.length === 1 ? 'one citation' : `${problems.length} citations`} could not be checked.\n` +
              `${shown.join('\n')}${problems.length > shown.length ? `\n…and ${problems.length - shown.length} more.` : ''}\n` +
              'Re-read each page and quote it exactly, or drop the quotation, then save the whole document again.',
          );
        }
        const cited = new Map<string, Cited>();
        for (const id of read.keys()) cited.set(id, await read.get(id)!);
        const saved = savedMarkdown(markdown, (id) => ({
          name: cited.get(id)!.rec.name,
          unit: cited.get(id)!.text.unit,
        }));
        const basedOn = [...new Set([...based_on, ...cited.keys()])].map(
          (id) => cited.get(id)?.rec ?? evidence.get(id, project.id),
        );
        const { record: rec, location } = await ctx.saveDocument({
          title,
          markdown: saved.markdown,
          basedOn,
          checked: { quotations: saved.quotations, pageLinks: saved.pageLinks },
        });
        return {
          evidence_id: rec.id,
          name: rec.name,
          sha256: rec.sha256,
          size: rec.size,
          saved_in: location,
          based_on: basedOn.map((b) => b.name),
          quotations_checked: saved.quotations,
          page_links: saved.pageLinks,
          ...(rec.savedTo ? { on_this_computer: true } : {}),
          note:
            'Saved as a new file. Tell the reviewer its name and where it was saved, in the words of saved_in, and that it is on the Files tab. ' +
            (saved.quotations > 0
              ? `Its ${saved.quotations === 1 ? 'quotation was' : `${saved.quotations} quotations were`} found word for word on the pages cited. `
              : 'It has no checked quotation: if it quotes the documents, say that those quotes were not checked. ') +
            'Do not mention the evidence_id or the fingerprint to them; the session shows a button to open the document.',
        };
      },
    ),
    defineTool(
      'save_spreadsheet',
      'Save a table you made as a new Excel workbook (.xlsx) for the reviewer to sort, filter and total, when they ask for ' +
        'a spreadsheet. Saved like save_document: a new file in the "_CiteSeal" folder, listed under Files; nothing else is ' +
        'written. Row 1 of each sheet is its columns; data starts on row 2. A cell is text, a number (amounts as numbers, ' +
        'not text), {"date": "YYYY-MM-DD"}, {"formula": "SUM(C2:C40)"} (worked out by Excel on opening), or null. A text ' +
        'cell may hold citations written as in save_document, checked the same way before anything is saved; a last ' +
        'sheet, "Sources", lists each checked quotation. based_on: the evidence_id of every document drawn from.',
      z.object({
        title: z.string().min(1).max(120).describe('Short title; also the file name.'),
        sheets: z
          .array(
            z.object({
              name: z.string().min(1).max(31),
              columns: z.array(z.string().max(200)).min(1).max(200),
              rows: z
                .array(
                  z
                    .array(
                      z.union([
                        z.string().max(32_000),
                        z.number(),
                        z.null(),
                        z.object({ date: z.string() }).strict(),
                        z.object({ formula: z.string().min(1).max(8_000) }).strict(),
                      ]),
                    )
                    .max(200),
                )
                .max(20_000),
            }),
          )
          .min(1)
          .max(20),
        based_on: z.array(z.string()).min(1).max(200),
      }),
      async ({ title, sheets, based_on }) => {
        if (!ctx.saveDocument) throw new Error('Spreadsheets cannot be saved in this session.');
        const problems: string[] = [];
        if (sheets.some((s) => s.name.toLowerCase() === 'sources'))
          problems.push(
            '"Sources" is the name of the sheet the app adds to list the quotations; name the sheet otherwise.',
          );
        // Every citation, with the cell it is written in.
        const found: { citation: WrittenCitation; where: string; sheet: string; cell: string }[] = [];
        for (const sheet of sheets) {
          if (sheet.rows.length + 1 > 20_000) problems.push(`Sheet "${sheet.name}" has too many rows.`);
          for (const [r, row] of sheet.rows.entries())
            for (const [c, value] of row.entries()) {
              const cell = `${columnName(c)}${r + 2}`;
              if (value && typeof value === 'object' && 'date' in value && dateSerial(value.date) === null)
                problems.push(
                  `Sheet "${sheet.name}", cell ${cell}: "${clip(value.date, 30)}" is not a date written YYYY-MM-DD.`,
                );
              if (typeof value !== 'string') continue;
              const { citations, malformed } = findCitations(value);
              for (const m of malformed)
                problems.push(
                  `Sheet "${sheet.name}", cell ${cell}: "${clip(m.raw, 60)}" is not a citation the app can read. Write [[ev_… p.6 "exact words"]] or [[ev_… p.6]].`,
                );
              for (const citation of citations)
                found.push({ citation, where: `sheet "${sheet.name}", cell ${cell}`, sheet: sheet.name, cell });
            }
        }
        const read = await checkWritten(found, 'save_spreadsheet', problems);
        if (problems.length > 0) {
          audit.append({
            actor: agentActor,
            projectId: project.id,
            action: 'document.rejected_unverified',
            detail: { chatId: ctx.chatId, title, citations: found.length, problems },
          });
          const shown = problems.slice(0, 40);
          throw new Error(
            `Nothing was saved: ${problems.length === 1 ? 'one problem' : `${problems.length} problems`}.\n` +
              `${shown.join('\n')}${problems.length > shown.length ? `\n…and ${problems.length - shown.length} more.` : ''}\n` +
              'Re-read each page and quote it exactly, or drop the quotation, then save the whole spreadsheet again.',
          );
        }
        const cited = new Map<string, Cited>();
        for (const id of read.keys()) cited.set(id, await read.get(id)!);
        // Each citation written out as the words and where they are; each quotation listed on the Sources sheet.
        const sources: Cell[][] = [['Sheet', 'Cell', 'Quotation', 'Document', 'Where', 'SHA-256', 'Checked']];
        const written = (sheet: string, cell: string, text: string) =>
          text.replace(/\[\[[^]*?\]\]/g, (raw) => {
            const c = findCitations(raw).citations[0];
            if (!c) return raw;
            const { rec, text: doc } = cited.get(c.evidenceId)!;
            const cells = c.quote !== null && doc.unit === 'sheet' ? sheetCells(doc.pages[c.page - 1], c.quote) : null;
            const place = `${unitLabel(doc.unit, c.page)}${cells ? `, ${cells}` : ''}`;
            if (c.quote === null) return `(${rec.name}, ${place})`;
            const quote = c.quote.replace(/\s+/g, ' ').trim();
            sources.push([sheet, cell, quote, rec.name, place, rec.sha256, 'Found word for word']);
            return `“${quote}” (${rec.name}, ${place})`;
          });
        const out: Sheet[] = sheets.map((sheet) => {
          const rows: Cell[][] = [
            sheet.columns,
            ...sheet.rows.map((row, r) =>
              row.map((v, c) =>
                v === null ? '' : typeof v === 'string' ? written(sheet.name, `${columnName(c)}${r + 2}`, v) : v,
              ),
            ),
          ];
          return { name: sheet.name, rows, widths: widthsOf(rows) };
        });
        const quotations = sources.length - 1;
        if (quotations > 0) out.push({ name: 'Sources', rows: sources, widths: [16, 8, 60, 30, 20, 66, 18] });
        const basedOn = [...new Set([...based_on, ...cited.keys()])].map(
          (id) => cited.get(id)?.rec ?? evidence.get(id, project.id),
        );
        const pageLinks = found.length - quotations;
        const { record: rec, location } = await ctx.saveDocument({
          title,
          markdown: { xlsx: await xlsxBytes(out) },
          basedOn,
          checked: { quotations, pageLinks },
        });
        return {
          evidence_id: rec.id,
          name: rec.name,
          sha256: rec.sha256,
          size: rec.size,
          saved_in: location,
          sheets: out.map((s) => ({ name: s.name, rows: s.rows.length })),
          based_on: basedOn.map((b) => b.name),
          quotations_checked: quotations,
          page_links: pageLinks,
          ...(rec.savedTo ? { on_this_computer: true } : {}),
          note:
            'Saved as a new file. Tell the reviewer its name and where it was saved, in the words of saved_in, and that it is on the Files tab. ' +
            (quotations > 0
              ? `Its ${quotations === 1 ? 'quotation was' : `${quotations} quotations were`} found word for word on the pages cited, and are listed on its Sources sheet. `
              : 'It has no checked quotation: if it quotes the documents, say that those quotes were not checked. ') +
            (out.some((s) => s.rows.some((r) => r.some((v) => typeof v === 'object')))
              ? 'Its formulas are worked out by Excel when the file is opened, not by the app. '
              : '') +
            'Do not mention the evidence_id or the fingerprint to them; the session shows a button to open the file.',
        };
      },
    ),
  ];
}
