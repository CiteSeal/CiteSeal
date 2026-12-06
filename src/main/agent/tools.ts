import { ASK_TOOL, type Source } from '../../shared/types';
import { OutOfScopeError } from '../evidence';
import { browseTools } from './tools/browse';
import { chronologyTools } from './tools/chronology';
import { coverageTools } from './tools/coverage';
import { partsTools } from './tools/parts';
import { peopleTools } from './tools/people';
import { reviewTableTools } from './tools/reviewTable';
import type { AgentTool, ToolContext, ToolKit } from './tools/define';
import { examineTools } from './tools/examine';
import { fileTools } from './tools/files';
import { mediaTools } from './tools/media';
import { readTools } from './tools/read';
import { recordTools } from './tools/record';
import { sessionTools } from './tools/session';

export type { AgentTool, ToolContext, ToolOutput } from './tools/define';

/**
 * The order the tools are given to a model in. Kept fixed: a model's provider remembers the start
 * of a request it has seen before, and a tool that moved would make every request look new.
 */
const ORDER = [
  'list_sources',
  'list_folder',
  'search_files',
  'open_document',
  'read_pages',
  'search_document',
  'record_finding',
  'list_findings',
  'list_evidence',
  'cross_check_files',
  'inspect_metadata',
  'compare_documents',
  'extract_facts',
  'view_image',
  'transcribe_document',
  'transcribe_speech',
  'video_overview',
  'label_files',
  'link_files',
  'list_file_labels',
  'highlight_passage',
  'freeze_document',
  'save_document',
  ASK_TOOL,
  'search_project',
  'search_conversation',
  // Added later, at the end, so the tools before them stay where a provider remembers them.
  'read_finding',
  'list_highlights',
  'reply_in_thread',
  'add_to_chronology',
  'list_chronology',
  'list_reading',
  'add_person',
  'add_person_names',
  'list_people',
  'read_review_table',
  'answer_review_cell',
  'add_review_rows',
  'create_review_table',
  'save_spreadsheet',
  'open_attachment',
  'find_document_parts',
  'split_document',
  'amend_chronology_event',
  'amend_person',
  'withdraw_entry',
  'open_archive_entry',
  'chronology_coverage',
];

/** Everything the assistant can do in one session of one project. The tools themselves are in tools/, by what they are for. */
export function createTools(ctx: ToolContext): AgentTool[] {
  const { project, store, evidence, audit } = ctx;
  const agentActor = `agent:${ctx.memberId}`;

  const sourceById = (id: string): Source => {
    const source = project.sources.find((s) => s.id === id);
    if (!source) throw new Error(`Unknown source_id "${id}". Call list_sources to see the valid ones.`);
    // A shared folder this person's own account cannot reach is not read at all: looking for it by someone else's
    // path could find another folder of theirs.
    if (source.unreachable)
      throw new Error(
        `The folder of source_id "${id}" cannot be opened on this computer: the Dropbox account connected here has no access to it. Work with the other sources; documents from this one that are already on record can still be read with read_pages if a copy is kept here.`,
      );
    return source;
  };

  const kit: ToolKit = {
    ctx,
    project,
    store,
    evidence,
    audit,
    agentActor,
    sourceById,
    async open(evidenceId, via) {
      const rec = evidence.open(evidenceId, project.id, { actor: agentActor, via, chatId: ctx.chatId, ...ctx.access });
      // No copy may be held any more: read it from its source again, checked against its fingerprint.
      await evidence.ensure(rec);
      return rec;
    },
    async fileIn(sourceId, fileId) {
      const source = sourceById(sourceId);
      const connector = ctx.connectorFor(source.connectionId);
      const entry = await connector.stat(fileId);
      if (!connector.within(entry, source.root))
        throw new OutOfScopeError(`"${entry.path}" is outside the folder this source is limited to.`);
      // Labels and links are for files: a folder labeled would be listed among the files, and could not be opened.
      if (entry.kind !== 'file')
        throw new Error(
          `"${entry.path}" is a folder. Labels and links are for files: list_folder shows the files in it.`,
        );
      return { sourceId: source.id, entry };
    },
  };

  const byName = new Map(
    [
      browseTools,
      readTools,
      recordTools,
      examineTools,
      mediaTools,
      fileTools,
      sessionTools,
      chronologyTools,
      coverageTools,
      peopleTools,
      reviewTableTools,
      partsTools,
    ]
      .flatMap((group) => group(kit))
      .map((t) => [t.spec.name, t]),
  );
  const missing = ORDER.filter((name) => !byName.has(name));
  if (missing.length > 0 || byName.size !== ORDER.length)
    throw new Error(`The tool list and its order disagree (${missing.join(', ') || 'a tool is not in the order'}).`);
  return ORDER.map((name) => byName.get(name)!);
}
