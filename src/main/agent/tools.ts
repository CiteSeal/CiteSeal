import { z } from 'zod';
import type { Citation, CloudEntry, Finding, Project, Source } from '../../shared/types';
import { CLOUD_LABEL } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { Connector } from '../connectors/types';
import type { EvidenceStore } from '../evidence';
import { OutOfScopeError } from '../evidence';
import { normalizeForMatch, quoteAppears } from '../extract';
import type { ToolSpec } from '../models/types';
import type { Store } from '../store';
import { newId, now } from '../util';

export interface ToolContext {
  project: Project;
  chatId: string;
  /** Member the agent is acting for. */
  memberId: string;
  /** "<profile name> / <model id>", recorded on findings. */
  modelLabel: string;
  store: Store;
  evidence: EvidenceStore;
  audit: AuditLog;
  connectorFor(connectionId: string): Connector;
  /**
   * Shared workspaces: copy the finding to the server before it counts as recorded.
   * If this throws, the finding is not stored and the model is told why.
   */
  publishFinding?(finding: Finding): Promise<void>;
}

export interface AgentTool {
  spec: ToolSpec;
  /** Validates the raw model input and runs the tool. Throws on bad input or failure. */
  execute(input: unknown): Promise<string>;
}

const PAGE_CHAR_BUDGET = 60_000;

function defineTool<S extends z.ZodType>(
  name: string,
  description: string,
  schema: S,
  run: (input: z.infer<S>) => Promise<unknown>,
): AgentTool {
  const { $schema: _drop, ...inputSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  return {
    spec: { name, description, inputSchema },
    async execute(raw) {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(`Invalid input for ${name}: ${z.prettifyError(parsed.error)}`);
      }
      const result = await run(parsed.data);
      return typeof result === 'string' ? result : JSON.stringify(result, null, 1);
    },
  };
}

function describeEntry(e: CloudEntry) {
  return {
    id: e.ref,
    kind: e.kind,
    name: e.name,
    path: e.path,
    ...(e.size !== undefined ? { size: e.size } : {}),
    ...(e.modifiedAt ? { modified: e.modifiedAt } : {}),
  };
}

export function createTools(ctx: ToolContext): AgentTool[] {
  const { project, store, evidence, audit } = ctx;
  const agentActor = `agent:${ctx.memberId}`;

  const sourceById = (id: string): Source => {
    const source = project.sources.find((s) => s.id === id);
    if (!source) throw new Error(`Unknown source_id "${id}". Call list_sources to see the valid ones.`);
    return source;
  };

  const renderPages = async (evidenceId: string, startPage: number) => {
    const rec = evidence.get(evidenceId, project.id);
    const { unit, pages } = await evidence.text(rec);
    if (startPage > pages.length) {
      throw new Error(`start_page ${startPage} is past the end; the document has ${pages.length} ${unit}s.`);
    }
    const parts: string[] = [];
    let used = 0;
    let page = startPage;
    for (; page <= pages.length; page++) {
      const text = pages[page - 1];
      if (parts.length > 0 && used + text.length > PAGE_CHAR_BUDGET) break;
      parts.push(`--- ${unit} ${page} ---\n${text}`);
      used += text.length;
    }
    const last = page - 1;
    const empty = pages.every((p) => p.trim() === '');
    const header = {
      evidence_id: rec.id,
      name: rec.name,
      path: rec.path,
      sha256: rec.sha256,
      version: rec.version,
      unit,
      total: pages.length,
      returned: `${startPage}-${last}`,
      ...(last < pages.length ? { next_start_page: last + 1 } : {}),
      ...(empty ? { warning: 'No extractable text. This may be a scanned document that needs OCR; do not cite it.' } : {}),
    };
    return `${JSON.stringify(header)}\n${parts.join('\n')}`;
  };

  return [
    defineTool(
      'list_sources',
      'List the cloud folders this project may review. Call this first to get source_id values.',
      z.object({}),
      async () =>
        project.sources.map((s) => ({
          source_id: s.id,
          provider: CLOUD_LABEL[s.provider],
          root_folder: s.root ? s.root.path : '/ (entire drive)',
        })),
    ),

    defineTool(
      'list_folder',
      'List the files and subfolders in a folder of a source. Omit folder_id to list the source\'s root folder. ' +
        'Results are paginated; pass the returned cursor to get the next page.',
      z.object({
        source_id: z.string(),
        folder_id: z.string().optional().describe('The id of a folder returned by an earlier list_folder or search_files call.'),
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
        return {
          folder: folder ? folder.path : '/',
          entries: entries.map(describeEntry),
          ...(page.nextCursor ? { cursor: page.nextCursor } : {}),
        };
      },
    ),

    defineTool(
      'search_files',
      'Search a source by file name and, where the provider supports it, file content. Returns up to 25 matching files within the source\'s folder.',
      z.object({ source_id: z.string(), query: z.string().min(1) }),
      async ({ source_id, query }) => {
        const source = sourceById(source_id);
        const connector = ctx.connectorFor(source.connectionId);
        const hits = await connector.search(query, source.root);
        return { matches: hits.filter((e) => connector.within(e, source.root)).map(describeEntry) };
      },
    ),

    defineTool(
      'open_document',
      'Acquire a file as evidence and start reading it. The file is downloaded read-only, hashed (SHA-256), checked against ' +
        'the provider\'s hash and recorded in the chain-of-custody log. Returns an evidence_id plus the text of the first ' +
        'pages. Use read_pages with next_start_page to continue. Supported for text: PDF, DOCX and plain-text formats.',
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
        return renderPages(rec.id, 1);
      },
    ),

    defineTool(
      'read_pages',
      'Read more pages of a document already opened with open_document.',
      z.object({ evidence_id: z.string(), start_page: z.number().int().min(1) }),
      async ({ evidence_id, start_page }) => renderPages(evidence_id, start_page),
    ),

    defineTool(
      'search_document',
      'Find where a word or phrase occurs inside an opened document. Case-insensitive. Returns page numbers with a short snippet around each hit.',
      z.object({ evidence_id: z.string(), query: z.string().min(1) }),
      async ({ evidence_id, query }) => {
        const rec = evidence.get(evidence_id, project.id);
        const { unit, pages } = await evidence.text(rec);
        const needle = normalizeForMatch(query).toLowerCase();
        const hits: { page: number; snippet: string }[] = [];
        pages.forEach((text, i) => {
          const hay = normalizeForMatch(text);
          let from = 0;
          for (let n = 0; n < 3; n++) {
            const at = hay.toLowerCase().indexOf(needle, from);
            if (at < 0) break;
            hits.push({ page: i + 1, snippet: hay.slice(Math.max(0, at - 120), at + needle.length + 120) });
            from = at + needle.length;
          }
        });
        return { unit, total_hits_shown: Math.min(hits.length, 50), hits: hits.slice(0, 50) };
      },
    ),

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
              page: z.number().int().min(1).describe('Page or section number as shown in the "--- page N ---" marker.'),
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
            const rec = evidence.get(c.evidence_id, project.id);
            const { unit, pages } = await evidence.text(rec);
            const pageText = pages[c.page - 1];
            if (pageText === undefined) {
              problems.push(`Citation ${i + 1}: ${unit} ${c.page} does not exist (document has ${pages.length}).`);
            } else if (!quoteAppears(pageText, c.quote)) {
              problems.push(`Citation ${i + 1}: the quote does not appear verbatim on ${unit} ${c.page} of "${rec.name}".`);
            } else {
              verified.push({
                evidenceId: rec.id, page: c.page, quote: c.quote, fileName: rec.name, filePath: rec.path,
                sha256: rec.sha256, version: rec.version, unit,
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
      z.object({}),
      async () =>
        store.db.findings
          .filter((f) => f.projectId === project.id)
          .map((f) => ({
            finding_id: f.id, title: f.title, severity: f.severity, status: f.status,
            documents: [...new Set(f.citations.map((c) => c.fileName))],
          })),
    ),
  ];
}
