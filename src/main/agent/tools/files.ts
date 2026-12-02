import { z } from 'zod';
import { linkFiles, noteFile } from '../../fileindex';
import { pageOf, whoOf } from './define';
import { type AgentTool, defineTool, type ToolKit } from './define';

// Labels and links on files, and the copies and documents the assistant may add. Nothing here changes a file that is already there.
export function fileTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open, fileIn } = kit;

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
            problems.push(`${f.file_id}: ${(err as Error).message}`);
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
      "List the labels and links already recorded for this project's files: category, tags, authored date, and which files are related to which, with who recorded each link (a reviewer or the assistant) and the grounds given.",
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
        const pathOf = new Map(notes.map((n) => [n.key, n.path]));
        const links = store.db.fileLinks.filter((l) => l.projectId === project.id);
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
            from: pathOf.get(l.from),
            relation: l.relation,
            to: pathOf.get(l.to),
            note: l.note ?? null,
            by: whoOf(store, l.by),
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
        'markdown, with quotes copied exactly and each one followed by the document and page it is from. based_on lists ' +
        'the evidence_id of every document the content is drawn from (at least one); each must already be on record.',
      z.object({
        title: z.string().min(1).max(120).describe('Short title; also the file name.'),
        markdown: z.string().min(1).max(200_000),
        based_on: z.array(z.string()).min(1).max(200),
      }),
      async ({ title, markdown, based_on }) => {
        if (!ctx.saveDocument) throw new Error('Documents cannot be saved in this session.');
        const basedOn = [...new Set(based_on)].map((id) => evidence.get(id, project.id));
        const { record: rec, location } = await ctx.saveDocument({ title, markdown, basedOn });
        return {
          evidence_id: rec.id,
          name: rec.name,
          sha256: rec.sha256,
          size: rec.size,
          saved_in: location,
          based_on: basedOn.map((b) => b.name),
          ...(rec.savedTo ? { on_this_computer: true } : {}),
          note:
            'Saved as a new file. Tell the reviewer its name and where it was saved, in the words of saved_in, and that it is on the Files tab. ' +
            'Do not mention the evidence_id or the fingerprint to them; the session shows a button to open the document.',
        };
      },
    ),
  ];
}
