import { z } from 'zod';
import { clip } from '../../../shared/text';
import type { Citation, EvidenceRecord, Finding, ImageRef, Project, Source } from '../../../shared/types';
import type { AuditLog } from '../../audit';
import type { Connector } from '../../connectors/types';
import type { AccessInfo, EvidenceStore } from '../../evidence';
import type { ModelImage } from '../../forensics/images';
import type { TranscribeResult } from '../../forensics/transcribe';
import type { SpeechResult } from '../../forensics/speech';
import type { ProjectSearch } from '../../search';
import type { ToolSpec } from '../../models/types';
import type { Store } from '../../store';
import type { CloudEntry } from '../../../shared/types';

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
  /** Recorded with every document the tools open: who it is for, which model, and from which computer. */
  access?: Pick<AccessInfo, 'user' | 'model' | 'client'>;
  /** Search across every document in the project. Absent in most tests. */
  search?: ProjectSearch;
  /** Makes the frozen PDF of a document. Absent where there is no print engine. */
  freeze?(rec: EvidenceRecord): Promise<EvidenceRecord>;
  /** Has the review's model write a document out in the layout of the original. Absent in most tests. */
  transcribe?(rec: EvidenceRecord): Promise<TranscribeResult>;
  /**
   * Writes out the speech in a recording or a video: on this computer (fetching the speech model first if it is
   * not there yet), or on the model server of the connection `on` names. Absent where there is no recognizer.
   */
  transcribeSpeech?(
    rec: EvidenceRecord,
    language: string,
    on: SpeechPlace,
  ): Promise<{ record: EvidenceRecord; result: SpeechResult }>;
  /** Where speech can be written out: this computer, and the model servers connected that can do it. */
  speechPlaces?(): SpeechPlaces;
  /** Loads a picture from the evidence store for the model. Absent where pictures cannot be shown. */
  loadImage?(ref: ImageRef): Promise<ModelImage>;
  /**
   * For a session whose model does not read pictures: the project's model that does looks at the picture instead,
   * and says what it reads there and what it makes of `asked`. Absent when the session's model sees for itself.
   */
  look?(ref: ImageRef, label: string, asked: string): Promise<{ model: string; text: string }>;
  /**
   * Saves a document the assistant wrote as a new file in the app's own folder and records it. The
   * only write the assistant has: it can add a new file there and nothing else. Absent in most tests.
   */
  saveDocument?(args: {
    title: string;
    /** The document as Markdown, or a workbook's bytes, saved as .xlsx. */
    markdown: string | { xlsx: Buffer };
    basedOn: EvidenceRecord[];
    /** How many quotations in it were checked word for word, and how many links to a page it has with no quotation. */
    checked?: { quotations: number; pageLinks: number };
  }): Promise<{ record: EvidenceRecord; location: string }>;
}

/** The citations a recording tool takes: each a document, a page of it, and the words quoted from that page. */
export const citationsSchema = z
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
  .min(1);

/** "this_computer", or the id of a model connection whose server writes out speech. */
export type SpeechPlace = string;
export const THIS_COMPUTER = 'this_computer';

export interface SpeechPlaces {
  /** Whether the speech model is on this computer, and what fetching it once would take. */
  thisComputer: { ready: boolean; model: string; downloadBytes: number; source: string };
  servers: { id: string; name: string; host: string; model: string }[];
}

export interface ToolOutput {
  content: string;
  images?: ImageRef[];
}

export interface AgentTool {
  spec: ToolSpec;
  /** Validates the raw model input and runs the tool. Throws on bad input or failure. */
  run(input: unknown): Promise<ToolOutput>;
  /** The text of run(), for callers that have no use for pictures. */
  execute(input: unknown): Promise<string>;
}

/** Returned by a tool that also wants pictures shown to the model. */
export class WithImages {
  constructor(
    readonly content: unknown,
    readonly images: ImageRef[],
  ) {}
}

/**
 * What every group of tools is given: the session they act in, and the few ways they all reach the
 * project's folders and documents, so that scope is checked and access is logged in one place.
 */
export interface ToolKit {
  ctx: ToolContext;
  project: Project;
  store: Store;
  evidence: EvidenceStore;
  audit: AuditLog;
  /** The audit actor for what the assistant does: "agent:<member id>". */
  agentActor: string;
  sourceById(id: string): Source;
  /** Every tool reaches a document through here, so every access is logged with who, which model and from where. */
  open(evidenceId: string, via: string): Promise<EvidenceRecord>;
  /** A file in one of the project's sources, checked to be inside that source's folder. */
  fileIn(sourceId: string, fileId: string): Promise<{ sourceId: string; entry: CloudEntry }>;
}

/**
 * The most of one result a model is given. Tools keep well under it by paging what they return;
 * this is the net under one that does not, so that a single result can never be more than a model
 * can take in and end the session.
 */
export const MAX_RESULT_CHARS = 200_000;

/** How many records a tool that lists them returns at a time. */
export const LIST_PAGE = 300;

/** Who made something on record, for the model: a reviewer by name, or the assistant, from a member id or "agent:<member id>". */
export function whoOf(store: Store, by: string): string {
  if (by.startsWith('agent:')) return 'the AI assistant';
  return store.db.workspace.members.find((m) => m.id === by)?.name ?? 'a reviewer';
}

/**
 * Who a finding, event or person is by, for the model: the reviewer who wrote it, or the assistant with the model that
 * proposed it. One wording, so the three lists read the same.
 */
export function madeBy(store: Store, item: { author?: string; proposedBy?: string }): string {
  return item.author ? whoOf(store, item.author) : `the AI assistant${item.proposedBy ? ` (${item.proposedBy})` : ''}`;
}

/** One page of a list, and where the next one starts if there is more. */
export function pageOf<T>(list: T[], start = 0): { items: T[]; more: { next_start?: number; note?: string } } {
  const items = list.slice(start, start + LIST_PAGE);
  const next = start + items.length;
  return {
    items,
    more:
      next < list.length
        ? {
            next_start: next,
            note: `Showing ${start + 1} to ${next} of ${list.length}. Call again with start set to next_start for the rest.`,
          }
        : {},
  };
}

export function defineTool<S extends z.ZodType>(
  name: string,
  description: string,
  schema: S,
  run: (input: z.infer<S>) => Promise<unknown>,
): AgentTool {
  const { $schema: _drop, ...inputSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  const text = (result: unknown) => (typeof result === 'string' ? result : JSON.stringify(result, null, 1));
  const capped = (content: string) =>
    content.length > MAX_RESULT_CHARS
      ? `${content.slice(0, MAX_RESULT_CHARS)}\n… [cut here: ${content.length - MAX_RESULT_CHARS} more characters are not shown. Ask for less at a time.]`
      : content;
  const runTool = async (raw: unknown): Promise<ToolOutput> => {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`Invalid input for ${name}: ${z.prettifyError(parsed.error)}`);
    }
    const result = await run(parsed.data);
    return result instanceof WithImages
      ? { content: capped(text(result.content)), images: result.images }
      : { content: capped(text(result)) };
  };
  return {
    spec: { name, description, inputSchema },
    run: runTool,
    execute: async (raw) => (await runTool(raw)).content,
  };
}

export function describeEntry(e: CloudEntry) {
  return {
    id: e.ref,
    kind: e.kind,
    name: e.name,
    path: e.path,
    ...(e.size !== undefined ? { size: e.size } : {}),
    ...(e.modifiedAt ? { modified: e.modifiedAt } : {}),
  };
}

/**
 * Logs that a write was refused because its citations did not check out, then stops the tool with `message` for the
 * model to act on. Every tool that takes citations ends a failed check this way: the same audit entry, with the chat
 * it happened in, and the same refusal.
 */
export function rejectUnverified(
  kit: Pick<ToolKit, 'audit' | 'agentActor' | 'project' | 'ctx'>,
  action: string,
  detail: Record<string, unknown>,
  message: string,
): never {
  kit.audit.append({
    actor: kit.agentActor,
    projectId: kit.project.id,
    action,
    detail: { chatId: kit.ctx.chatId, ...detail },
  });
  throw new Error(message);
}

/** A citation as the audit log keeps it when a record's quotations change: enough to see which passage it was. */
export const cited = (c: Citation) => ({
  evidenceId: c.evidenceId,
  page: c.page,
  sha256: c.sha256,
  quote: clip(c.quote, 300),
});

/** A citation's identity for telling whether a quotation was already there: the document, the page and the words. */
export const citeKey = (c: Pick<Citation, 'evidenceId' | 'page' | 'quote'>) =>
  `${c.evidenceId}\u0000${c.page}\u0000${c.quote.replace(/\s+/g, ' ').trim()}`;
