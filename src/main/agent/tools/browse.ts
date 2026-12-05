import { z } from 'zod';
import { CLOUD_LABEL } from '../../../shared/types';
import { OutOfScopeError } from '../../evidence';
import { describeEntry } from './define';
import { fileKey } from '../../fileindex';
import { copyMarks, TEXT_COPY_NOTE } from '../../textCopies';
import { type AgentTool, defineTool, type ToolKit } from './define';

// Finding files: the project's folders, what is in them, and search within one source or across the project.
/**
 * What search by meaning covered, for the assistant: while documents are still being worked through, a page not
 * found by meaning may simply not have been reached yet.
 */
export function meaningCovers(c: { documents: number; total: number; working: boolean }): string {
  if (c.documents >= c.total && !c.working)
    return `All ${c.total} documents with readable text are searchable by meaning.`;
  return (
    `${c.documents} of ${c.total} documents with readable text are searchable by meaning so far; the rest are still ` +
    'being worked through, so a page that is not near_in_meaning may just not have been reached. Search again later, or by the words.'
  );
}

export function browseTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, agentActor, sourceById } = kit;
  /** Each listed file with what it is a plain-text copy of, or its copy, when the app has found one (see textCopies.ts). */
  const marksNow = () => copyMarks(kit.store.db, kit.evidence, project.id);
  const withCopies = <T extends object>(
    marks: ReturnType<typeof marksNow>,
    items: T[],
    keyOf: (item: T) => string | null,
  ) => {
    const marked = items.map((item) => {
      const key = keyOf(item);
      const mark = key ? marks.get(key) : undefined;
      return mark ? { ...item, ...mark } : item;
    });
    const any = marked.some((m) => 'text_copy_of' in m);
    return { marked, ...(any ? { text_copy_note: TEXT_COPY_NOTE } : {}) };
  };
  const recordKey = (evidenceId: string) => {
    const rec = kit.store.db.evidence.find((e) => e.id === evidenceId && e.projectId === project.id);
    return rec && !rec.derivedFrom ? fileKey(rec.sourceId, rec.fileRef) : null;
  };

  return [
    defineTool(
      'list_sources',
      'List the folders this project may review, in cloud storage or on this computer. Call this first to get source_id values. ' +
        'A folder marked can_open: false is one the person you work for has no access to: do not try to list, search or open it.',
      z.object({}),
      async () =>
        project.sources.map((s) => ({
          source_id: s.id,
          provider: CLOUD_LABEL[s.provider],
          root_folder: s.uploads
            ? '/ (files uploaded to this project)'
            : s.root
              ? s.root.path
              : s.provider === 'local'
                ? '/ (a folder on this computer)'
                : '/ (entire drive)',
          // Folders this person's account cannot reach are listed, so references to them make sense, but not opened.
          ...(s.unreachable
            ? { can_open: false, why: 'The account connected on this computer has no access to it.' }
            : {}),
        })),
    ),

    defineTool(
      'list_folder',
      "List the files and subfolders in a folder of a source. Omit folder_id to list the source's root folder. " +
        'Results are paginated; pass the returned cursor to get the next page.',
      z.object({
        source_id: z.string(),
        folder_id: z
          .string()
          .optional()
          .describe('The id of a folder returned by an earlier list_folder or search_files call.'),
        cursor: z.string().optional(),
      }),
      async ({ source_id, folder_id, cursor }) => {
        const source = sourceById(source_id);
        const connector = ctx.connectorFor(source.connectionId);
        let folder = source.root;
        if (folder_id) {
          folder = await connector.stat(folder_id);
          if (folder.kind !== 'folder') throw new Error('folder_id refers to a file. Use open_document to read it.');
          if (!connector.within(folder, source.root)) {
            throw new OutOfScopeError(`"${folder.path}" is outside the folder this source is limited to.`);
          }
        }
        const page = await connector.list(folder, cursor);
        const entries = page.entries.filter((e) => connector.within(e, source.root));
        const { marked, ...note } = withCopies(marksNow(), entries.map(describeEntry), (e) =>
          e.kind === 'file' ? fileKey(source.id, e.id) : null,
        );
        return {
          folder: folder ? folder.path : '/',
          entries: marked,
          ...(page.nextCursor ? { cursor: page.nextCursor } : {}),
          ...note,
        };
      },
    ),

    defineTool(
      'search_files',
      "Search a source by file name and, where the provider supports it, file content. Returns up to 25 matching files within the source's folder.",
      z.object({ source_id: z.string(), query: z.string().min(1) }),
      async ({ source_id, query }) => {
        const source = sourceById(source_id);
        const connector = ctx.connectorFor(source.connectionId);
        const hits = await connector.search(query, source.root);
        const { marked, ...note } = withCopies(
          marksNow(),
          hits.filter((e) => connector.within(e, source.root)).map(describeEntry),
          (e) => (e.kind === 'file' ? fileKey(source.id, e.id) : null),
        );
        return { matches: marked, ...note };
      },
    ),

    defineTool(
      'search_project',
      'Search the whole project at once. Use this first whenever the question is about something that could be ' +
        'anywhere in the documents: it is far quicker than opening files one by one. Sources are searched in two ways. ' +
        'Folders on this computer are searched page by page: every word in the query must be on the same page, an exact ' +
        'phrase goes in "double quotes", case is ignored, and each hit gives an evidence_id and page with the words ' +
        'around the match; read that page with read_pages before quoting it, because a snippet is cut short. The first ' +
        'search reads every file in those folders, which can take minutes and records each one as evidence. ' +
        "Folders in cloud storage are never downloaded to be searched: the query is passed to the storage provider's own " +
        'search, which returns matching files (by name and, where the provider indexes it, content) with no page and ' +
        'no snippet. A file listed there has not been read. Open the ones worth reading with open_document, using ' +
        'its source_id and file_id, and open only what the question needs. Start narrow and specific (a name, a term ' +
        'of art, a number), then widen. Where search by meaning is turned on, pages that may say the same thing in ' +
        'other words are listed as near_in_meaning: ask in plain words (where was the key found) to use it, and read ' +
        'such a page before relying on it.',
      z.object({ query: z.string().min(1).max(300), max_results: z.number().int().min(1).max(60).optional() }),
      async ({ query, max_results }) => {
        if (!ctx.search) throw new Error('Search across the project is not available in this session.');
        const r = await ctx.search.search(
          project,
          query,
          { actor: agentActor, via: 'search_project', chatId: ctx.chatId, ...ctx.access },
          max_results ?? 25,
        );
        const local = project.sources.some((s) => s.provider === 'local');
        const marks = marksNow();
        const documents = withCopies(
          marks,
          r.documents.map((d) => ({ evidence_id: d.evidenceId, path: d.path, pages_matching: d.pages })).slice(0, 40),
          (d) => recordKey(d.evidence_id),
        );
        const best = withCopies(
          marks,
          r.hits.map((h) => ({
            evidence_id: h.evidenceId,
            path: h.path,
            [h.unit]: h.page,
            ...(h.ocr ? { read_by_ocr: true } : {}),
            ...(h.partOf
              ? {
                  part_of: {
                    evidence_id: h.partOf.evidenceId,
                    document: h.partOf.name,
                    pages: `${h.partOf.from} to ${h.partOf.to}`,
                    [h.unit]: `${h.page} here is ${h.partOf.from + h.page - 1} there`,
                  },
                }
              : {}),
            snippet: h.snippet,
          })),
          (h) => recordKey(h.evidence_id),
        );
        // Pages near in meaning, marked as the word matches are where a file is a text copy or has one.
        const near = withCopies(
          marks,
          (r.meaning ?? []).map((h) => ({
            evidence_id: h.evidenceId,
            path: h.path,
            [h.unit]: h.page,
            nearness: h.score,
            passage: h.snippet,
          })),
          (h) => recordKey(h.evidence_id),
        );
        return {
          looked_for: r.terms,
          ...(local
            ? {
                searched: `${r.searched.documents} documents, ${r.searched.pages} pages${r.searched.notSearchable ? `; ${r.searched.notSearchable} files have no readable text` : ''}`,
                pages_matching: r.totalPages,
                documents_matching: documents.marked,
                best_matches: best.marked,
                ...((documents.text_copy_note ?? best.text_copy_note)
                  ? { text_copy_note: documents.text_copy_note ?? best.text_copy_note }
                  : {}),
                ...(r.totalPages > r.hits.length
                  ? {
                      note: `Showing the ${r.hits.length} best of ${r.totalPages} matching pages. Narrow the query, or open a document and use search_document for all its matches.`,
                    }
                  : {}),
                ...(r.totalPages === 0
                  ? { note: 'Nothing matched. Try fewer or different words; a phrase in quotes must match exactly.' }
                  : {}),
              }
            : {}),
          // Search by meaning, where it is on: pages that may say this in other words, and how much it covers yet.
          ...(near.marked.length
            ? {
                near_in_meaning: near.marked,
                ...(near.text_copy_note ? { text_copy_note: near.text_copy_note } : {}),
                near_in_meaning_note:
                  'Found by meaning, not by the words: these pages may say what was asked in other words, or only be about something close to it. ' +
                  'Read the page with read_pages before saying what it says or quoting it.',
              }
            : {}),
          ...(r.meaningCoverage ? { near_in_meaning_covers: meaningCovers(r.meaningCoverage) } : {}),
          ...(r.providers.length > 0
            ? {
                cloud_sources: r.providers.map((p) => ({
                  source_id: p.sourceId,
                  provider: p.provider,
                  folder: p.folder,
                  ...(p.error
                    ? { could_not_search: p.error }
                    : { files_matching: p.matches, ...(p.capped ? { more_may_exist: true } : {}) }),
                })),
                cloud_files_matching: r.files.map((f) => ({
                  source_id: f.sourceId,
                  file_id: f.fileRef,
                  path: f.path,
                  ...(f.size !== undefined ? { size: f.size } : {}),
                  ...(f.modifiedAt ? { modified: f.modifiedAt } : {}),
                })),
                cloud_note:
                  'These files were matched by the storage provider and have not been downloaded or read. The provider decides what counts as a match, ' +
                  'and may not index scans or every file type. Open a file with open_document before saying anything about what it contains.',
              }
            : {}),
        };
      },
    ),
  ];
}
