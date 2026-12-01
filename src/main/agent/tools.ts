import { z } from 'zod';
import { ASK_TOOL, type Citation, type CloudEntry, type EvidenceRecord, type Finding, HIGHLIGHT_COLORS, type ImageRef, type Project, type Source } from '../../shared/types';
import { clock } from '../../shared/time';
import { CLOUD_LABEL } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { Connector } from '../connectors/types';
import type { AccessInfo, EvidenceStore } from '../evidence';
import { OutOfScopeError } from '../evidence';
import { isMarkdownName, normalizeForMatch, quoteAppears, VIDEO_EXT } from '../extract';
import { compareTexts, extractFacts, FACT_KINDS } from '../forensics/analysis';
import { type ModelImage, sheetTimes } from '../forensics/images';
import { runTriage } from '../triage';
import { inspectMetadata } from '../forensics/metadata';
import type { TranscribeResult } from '../forensics/transcribe';
import { hasSoundtrack, SPEECH_LANGUAGES, type SpeechResult } from '../forensics/speech';
import { saveAnnotation } from '../annotations';
import type { ProjectSearch } from '../search';
import { linkFiles, noteFile } from '../fileindex';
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
  /** Recorded with every document the tools open: who it is for, which model, and from which computer. */
  access?: Pick<AccessInfo, 'user' | 'model' | 'client'>;
  /** Search across every document in the project. Absent in most tests. */
  search?: ProjectSearch;
  /** Makes the frozen PDF of a document. Absent where there is no print engine. */
  freeze?(rec: EvidenceRecord): Promise<EvidenceRecord>;
  /** Has the review's model write a document out in the layout of the original. Absent in most tests. */
  transcribe?(rec: EvidenceRecord): Promise<TranscribeResult>;
  /** Writes out the speech in a recording or a video, on this computer. Absent where there is no recognizer. */
  transcribeSpeech?(rec: EvidenceRecord, language: string): Promise<{ record: EvidenceRecord; result: SpeechResult }>;
  /** Loads a picture from the evidence store for the model. Absent where pictures cannot be shown. */
  loadImage?(ref: ImageRef): Promise<ModelImage>;
  /**
   * Saves a document the assistant wrote as a new file in the app's own folder and records it. The
   * only write the assistant has: it can add a new file there and nothing else. Absent in most tests.
   */
  saveDocument?(args: { title: string; markdown: string; basedOn: EvidenceRecord[] }): Promise<{ record: EvidenceRecord; location: string }>;
}

export interface ToolOutput { content: string; images?: ImageRef[] }

export interface AgentTool {
  spec: ToolSpec;
  /** Validates the raw model input and runs the tool. Throws on bad input or failure. */
  run(input: unknown): Promise<ToolOutput>;
  /** The text of run(), for callers that have no use for pictures. */
  execute(input: unknown): Promise<string>;
}

/** Returned by a tool that also wants pictures shown to the model. */
class WithImages {
  constructor(readonly content: unknown, readonly images: ImageRef[]) {}
}

const PAGE_CHAR_BUDGET = 60_000;
/** Below this, OCR text is more likely wrong than right: handwriting, a poor scan, or a picture with little writing. */
const LOW_OCR_CONFIDENCE = 60;

function defineTool<S extends z.ZodType>(
  name: string,
  description: string,
  schema: S,
  run: (input: z.infer<S>) => Promise<unknown>,
): AgentTool {
  const { $schema: _drop, ...inputSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  const text = (result: unknown) => (typeof result === 'string' ? result : JSON.stringify(result, null, 1));
  const runTool = async (raw: unknown): Promise<ToolOutput> => {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`Invalid input for ${name}: ${z.prettifyError(parsed.error)}`);
    }
    const result = await run(parsed.data);
    return result instanceof WithImages ? { content: text(result.content), images: result.images } : { content: text(result) };
  };
  return {
    spec: { name, description, inputSchema },
    run: runTool,
    execute: async (raw) => (await runTool(raw)).content,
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

  /** Every tool reaches a document through here, so every access is logged with who, which model and from where. */
  const open = async (evidenceId: string, via: string) => {
    const rec = evidence.open(evidenceId, project.id, { actor: agentActor, via, chatId: ctx.chatId, ...ctx.access });
    // No copy may be held any more: read it from its source again, checked against its fingerprint.
    await evidence.ensure(rec);
    return rec;
  };

  /** A file in one of the project's sources, checked to be inside that source's folder. */
  const fileIn = async (sourceId: string, fileId: string) => {
    const source = sourceById(sourceId);
    const connector = ctx.connectorFor(source.connectionId);
    const entry = await connector.stat(fileId);
    if (!connector.within(entry, source.root)) throw new OutOfScopeError(`"${entry.path}" is outside the folder this source is limited to.`);
    return { sourceId: source.id, entry };
  };

  const renderPages = async (evidenceId: string, startPage: number, via: string) => {
    const rec = await open(evidenceId, via);
    const { unit, pages, ocr, times } = await evidence.text(rec);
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
    const empty = pages.every((p) => p.trim() === '');
    const shaky = Object.entries(ocr ?? {}).filter(([, c]) => c < LOW_OCR_CONFIDENCE).map(([p]) => Number(p));
    const header = {
      evidence_id: rec.id,
      name: rec.name,
      path: rec.path,
      sha256: rec.sha256,
      version: rec.version,
      unit,
      total: pages.length,
      returned: `${startPage}-${last}`,
      ...(rec.derivedFrom?.evidenceId ? { derived_from: rec.derivedFrom.evidenceId, derived_note: 'This is the plain-text version of another document, made by OCR. Opening it is recorded against the original as well.' } : {}),
      ...(evidence.textVersionOf(rec) ? { text_version: evidence.textVersionOf(rec)!.id } : {}),
      ...(last < pages.length ? { next_start_page: last + 1 } : {}),
      ...(times
        ? {
            video_note: `Frames were sampled from this video about every ${times.length > 1 ? (times[1] - times[0]).toFixed(1) : '1'} seconds ` +
              'and the writing visible in each was read by OCR. After the first frame, each frame lists only the lines that were not on ' +
              'screen in the frame before, and frames with nothing new are left out; a line stays citable on every frame it is visible in. ' +
              'Speech and sound are not examined. Use video_overview to see what the video shows and view_image with at_seconds to look at one moment.',
          }
        : {}),
      ...(ocr && Object.keys(ocr).length > 0
        ? {
            ocr_pages: Object.fromEntries(Object.entries(ocr).map(([p, c]) => [p, `confidence ${c}%`])),
            ocr_note: 'These pages are pictures of text, read by OCR. Characters can be misread, especially digits and names. ' +
              'Quote the text exactly as it appears here, say that it was read by OCR, and use view_image to check anything that matters.',
          }
        : {}),
      ...(shaky.length > 0
        ? {
            low_confidence: shaky,
            low_confidence_note: `OCR was unsure on ${unit} ${shaky.join(', ')}. That usually means handwriting, a poor scan or a picture with little writing. ` +
              'The text below for those is unreliable: look with view_image and read it yourself before saying what it says.',
          }
        : {}),
      ...(empty
        ? { warning: `No readable text was found, even with OCR. Do not cite it; use ${times ? 'video_overview, ' : ''}view_image or inspect_metadata.` }
        : {}),
    };
    return `${JSON.stringify(header)}\n${parts.join('\n')}`;
  };

  return [
    defineTool(
      'list_sources',
      'List the folders this project may review, in cloud storage or on this computer. Call this first to get source_id values.',
      z.object({}),
      async () =>
        project.sources.map((s) => ({
          source_id: s.id,
          provider: CLOUD_LABEL[s.provider],
          root_folder: s.uploads ? '/ (files uploaded to this project)' : s.root ? s.root.path : s.provider === 'local' ? '/ (a folder on this computer)' : '/ (entire drive)',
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
        'pages. Use read_pages with next_start_page to continue. Text is read from PDF, DOCX and plain-text files; ' +
        'photographs and scans of documents are read by OCR on this computer, and so is the writing visible in a video ' +
        '(a screen recording, a filmed document), sampled frame by frame. What is said in a sound recording or a video is ' +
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
            evidence_id: rec.id, name: rec.name, path: rec.path, sha256: rec.sha256, size: rec.size,
            text_unavailable: (err as Error).message,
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
      'search_document',
      'Find where a word or phrase occurs inside an opened document. Case-insensitive. Returns page numbers with a short snippet around each hit.',
      z.object({ evidence_id: z.string(), query: z.string().min(1) }),
      async ({ evidence_id, query }) => {
        const rec = await open(evidence_id, 'search_document');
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
      z.object({}),
      async () =>
        store.db.findings
          .filter((f) => f.projectId === project.id)
          .map((f) => ({
            finding_id: f.id, title: f.title, severity: f.severity, status: f.status,
            documents: [...new Set(f.citations.map((c) => c.fileName))],
          })),
    ),

    defineTool(
      'list_evidence',
      'List every document already acquired in this project with its SHA-256, size, provider version and when it was ' +
        'acquired. Files with identical content (the same SHA-256 under different names or paths) are grouped as duplicates.',
      z.object({}),
      async () => {
        const records = store.db.evidence.filter((e) => e.projectId === project.id);
        const byHash = new Map<string, string[]>();
        for (const r of records) byHash.set(r.sha256, [...new Set([...(byHash.get(r.sha256) ?? []), r.path])]);
        return {
          documents: records.map((r) => ({
            evidence_id: r.id, name: r.name, path: r.path, sha256: r.sha256, size: r.size, version: r.version,
            cloud_modified: r.modifiedAt, acquired: r.acquiredAt,
            ...(r.derivedFrom ? { ...(r.derivedFrom.evidenceId ? { derived_from: r.derivedFrom.evidenceId } : { based_on: r.derivedFrom.basedOn }), made_by: `${r.derivedFrom.method} (${r.derivedFrom.engine})` } : {}),
          })),
          identical_content: [...byHash.entries()].filter(([, paths]) => paths.length > 1).map(([sha256, paths]) => ({ sha256, paths })),
        };
      },
    ),

    defineTool(
      'cross_check_files',
      'Check every document acquired in this project against the others, without a model: files with the same bytes or ' +
        'the same words under different names, files that are versions of one another (sharing most of their wording, ' +
        'oldest first, so compare_documents can show what changed), reference numbers, IBANs, sums of 1,000 or more and ' +
        'email addresses found in more than one file, and points about single files (metadata observations, a date in the ' +
        'text later than the file records being created, versions made with different software). Use it early in a ' +
        'review of many files to decide what to read first and what to compare. Only files already acquired are checked; ' +
        'cloud files never opened are not. Each result is a lead to read and confirm, not a finding.',
      z.object({}),
      async () => {
        const report = await runTriage(store, evidence, project.id, { actor: agentActor, via: 'cross_check_files', chatId: ctx.chatId, ...ctx.access });
        return { ...report, shared: report.shared.slice(0, 80) };
      },
    ),

    defineTool(
      'inspect_metadata',
      'Read what a file says about itself: author, creating software, embedded creation and modification dates, PDF save ' +
        'history and signatures, tracked changes and comments in Word files, camera, capture time, editing software and GPS ' +
        'position in photographs, and recording time, duration, codecs and encoder in videos. Also reports whether the ' +
        'content matches the file extension. Works on any acquired file, including ones whose text cannot be read. ' +
        'Embedded metadata can be edited or removed, so treat it as a lead to corroborate, not as proof.',
      z.object({ evidence_id: z.string() }),
      async ({ evidence_id }) => {
        const rec = await open(evidence_id, 'inspect_metadata');
        const report = await inspectMetadata(evidence.readVerified(rec), rec.name);
        return {
          evidence_id: rec.id, name: rec.name, sha256: rec.sha256, size: rec.size,
          cloud_storage: { provider: CLOUD_LABEL[rec.provider], path: rec.path, version: rec.version, modified: rec.modifiedAt },
          detected_type: report.detectedType,
          embedded: report.fields,
          observations: report.observations,
        };
      },
    ),

    defineTool(
      'compare_documents',
      'Compare the text of two acquired documents, for example two versions of a contract or a draft and a signed copy. ' +
        'Returns how similar they are and the passages that appear in only one of them, each with its page number. ' +
        'Read the pages named before drawing conclusions; record a finding with quotes from both documents.',
      z.object({ evidence_id_a: z.string(), evidence_id_b: z.string() }),
      async ({ evidence_id_a, evidence_id_b }) => {
        const a = await open(evidence_id_a, 'compare_documents');
        const b = await open(evidence_id_b, 'compare_documents');
        if (a.sha256 === b.sha256) return { identical_files: true, sha256: a.sha256, note: 'The two files are byte-for-byte identical.' };
        const [ta, tb] = [await evidence.text(a), await evidence.text(b)];
        const diff = compareTexts(ta.pages, tb.pages);
        const side = (rec: typeof a, unit: string, list: typeof diff.onlyInA) => ({
          evidence_id: rec.id, name: rec.name, sha256: rec.sha256, only_here: list.map((p) => ({ [unit]: p.page, text: p.text })),
        });
        return {
          identical_files: false,
          identical_text: diff.onlyInA.length === 0 && diff.onlyInB.length === 0,
          similarity_percent: Math.round(diff.similarity * 100),
          a: side(a, ta.unit, diff.onlyInA),
          b: side(b, tb.unit, diff.onlyInB),
          ...(diff.truncated ? { note: 'More differences exist than are listed. Read the documents for the rest.' } : {}),
          ...(ta.ocr || tb.ocr ? { ocr_note: 'At least one side was read by OCR, so small differences may be misread characters rather than real changes.' } : {}),
        };
      },
    ),

    defineTool(
      'extract_facts',
      'Pull every date, money amount, email address, phone number and web address out of an acquired document, each with ' +
        'its page and the surrounding words. Useful for building timelines and for spotting amounts or dates that disagree ' +
        'between documents. This is pattern matching, so check a value on its page before citing it.',
      z.object({ evidence_id: z.string(), kinds: z.array(z.enum(FACT_KINDS)).optional() }),
      async ({ evidence_id, kinds }) => {
        const rec = await open(evidence_id, 'extract_facts');
        const { unit, pages, ocr } = await evidence.text(rec);
        const { facts, truncated } = extractFacts(pages, kinds ?? FACT_KINDS);
        return {
          evidence_id: rec.id, name: rec.name, unit,
          facts: facts.map((f) => ({ kind: f.kind, value: f.value, [unit]: f.page, context: f.context })),
          ...(truncated ? { note: 'Only the first 200 are listed.' } : {}),
          ...(ocr ? { ocr_note: 'Some of this text was read by OCR; digits in dates and amounts are the characters most often misread.' } : {}),
        };
      },
    ),

    defineTool(
      'view_image',
      'Look at a picture yourself: a photograph or screenshot acquired with open_document, the scan on one page of a ' +
        'PDF, or one moment of a video. Use it to describe what a picture shows, to read handwriting, to check OCR text ' +
        'against the original, and to look for signs of alteration such as mismatched fonts, misaligned text, erased areas ' +
        'or a pasted signature. The picture is sent to the model endpoint this review runs on. Describe only what is ' +
        'visible; what you see is your observation, not a verified quote.',
      z.object({
        evidence_id: z.string(),
        page: z.number().int().min(1).optional().describe('For a PDF: which page. Omit for an image file.'),
        at_seconds: z.number().min(0).optional().describe('For a video: the moment to look at, in seconds from the start.'),
      }),
      async ({ evidence_id, page, at_seconds }) => {
        const rec = await open(evidence_id, 'view_image');
        if (!ctx.loadImage) throw new Error('Pictures cannot be shown to the model in this session.');
        const isVideo = VIDEO_EXT.has(rec.name.slice(rec.name.lastIndexOf('.')).toLowerCase());
        const ref: ImageRef = {
          evidenceId: rec.id,
          ...(isVideo ? { atSeconds: at_seconds ?? 0 } : page ? { page } : {}),
        };
        await ctx.loadImage(ref);
        return new WithImages(
          {
            evidence_id: rec.id, name: rec.name, sha256: rec.sha256,
            ...(ref.page ? { page: ref.page } : {}),
            ...(ref.atSeconds !== undefined ? { at: clock(ref.atSeconds), at_seconds: ref.atSeconds } : {}),
            note: 'The picture follows.',
          },
          [ref],
        );
      },
    ),

    defineTool(
      'transcribe_document',
      'Have the model this review runs on write a scan or photographed document out as a Markdown transcript in the ' +
        'layout of the original: headings, paragraphs, lists, tables, emphasis, form fields, and signatures, stamps and ' +
        'handwriting marked in brackets. Each page picture is sent to the endpoint in a call of its own. The transcript is ' +
        'kept as evidence beside the original and can be read, searched and cited like any document. Use it when a scan ' +
        'or photograph has tables, forms or a layout that plain OCR text loses, or when the reviewer asks for one. ' +
        'Not needed for a PDF that has its own text. Pages with no picture keep the text taken from the file.',
      z.object({
        evidence_id: z.string(),
        again: z.boolean().optional().describe('Make a new transcript even though one exists. Only when the reviewer asks.'),
      }),
      async ({ evidence_id, again }) => {
        const rec = await open(evidence_id, 'transcribe_document');
        if (!ctx.transcribe) throw new Error('Transcripts cannot be made in this session.');
        const existing = evidence.transcriptOf(rec);
        if (existing && !again) {
          return {
            evidence_id: existing.id, name: existing.name, sha256: existing.sha256, made_by: existing.derivedFrom?.engine, already_existed: true,
            note: 'A transcript of this document already exists. Read it with read_pages; pass again: true only if the reviewer wants a new one.',
          };
        }
        const { record, transcribed, fromFile, failed } = await ctx.transcribe(rec);
        return {
          evidence_id: record.id, name: record.name, sha256: record.sha256, made_by: record.derivedFrom?.engine,
          pages_transcribed: transcribed,
          ...(fromFile.length ? { pages_with_text_from_the_file: fromFile } : {}),
          ...(failed.length ? { pages_that_failed: failed, failed_note: 'These pages keep the earlier OCR text, marked in the transcript.' } : {}),
          note: 'Read it with read_pages. It is a model\'s reading of the pages, not the original: when you quote it, say it is from the transcript, and check names, dates and amounts with view_image.',
        };
      },
    ),

    defineTool(
      'transcribe_speech',
      'Write out what is said in a sound recording (MP3, WAV, M4A, OGG, FLAC) or in the soundtrack of a video, with the ' +
        'time each line was spoken. A speech recognizer on the reviewer\'s own computer does it: no sound is sent to any ' +
        'endpoint. The transcript is kept as evidence beside the recording and can be read, searched and cited like any ' +
        'text document; each line starts with its times, as "[0:42 - 0:51]". It takes about a minute for every ten ' +
        'minutes of recording. The recognizer can mishear names and numbers, can write words nobody said over noise, and ' +
        'does not tell speakers apart.',
      z.object({
        evidence_id: z.string(),
        language: z.string().optional().describe(`The language spoken, as a code: ${SPEECH_LANGUAGES.map((l) => `${l.code} (${l.label})`).join(', ')}. Defaults to en. Ask the reviewer if you cannot tell.`),
        again: z.boolean().optional().describe('Make a new transcript even though one exists. Only when the reviewer asks, or the first was made in the wrong language.'),
      }),
      async ({ evidence_id, language, again }) => {
        const rec = await open(evidence_id, 'transcribe_speech');
        if (!ctx.transcribeSpeech) throw new Error('Speech cannot be written out in this session.');
        if (!hasSoundtrack(rec.name)) throw new Error(`"${rec.name}" is not a sound recording or a video.`);
        const existing = evidence.speechTranscriptOf(rec);
        if (existing && !again) {
          return {
            evidence_id: existing.id, name: existing.name, sha256: existing.sha256, made_by: existing.derivedFrom?.engine, already_existed: true,
            note: 'A speech transcript of this recording already exists. Read it with read_pages; pass again: true only if the reviewer wants a new one.',
          };
        }
        const { record, result } = await ctx.transcribeSpeech(rec, language ?? 'en');
        return {
          evidence_id: record.id, name: record.name, sha256: record.sha256, made_by: record.derivedFrom?.engine,
          recording_seconds: Math.round(result.duration), lines: result.segments.length,
          ...(result.quietSeconds >= 1 ? { seconds_too_quiet_to_hold_speech: Math.round(result.quietSeconds) } : {}),
          note: 'Read it with read_pages. It is a recognizer\'s hearing of the recording, not the recording: when you quote it, say it is from the speech transcript, give the time, and tell the reviewer to listen to that moment before relying on a name, a number or an exact wording. It does not say who is speaking; do not guess.',
        };
      },
    ),

    defineTool(
      'video_overview',
      'See what a video shows: one picture with frames spread evenly across the video (or across the part between ' +
        'start_seconds and end_seconds), each labeled with its time. Use it first on any video, then narrow the range to ' +
        'look closer at a part, or use view_image with at_seconds for one moment at full size. The picture is sent to the ' +
        'model endpoint this review runs on. Frames between the ones shown are not seen, and sound is not examined, so ' +
        'say which moments you looked at.',
      z.object({
        evidence_id: z.string(),
        start_seconds: z.number().min(0).optional(),
        end_seconds: z.number().min(0).optional(),
        frames: z.number().int().min(2).max(16).optional().describe('How many frames to show. Default 12.'),
      }),
      async ({ evidence_id, start_seconds, end_seconds, frames }) => {
        const rec = await open(evidence_id, 'video_overview');
        if (!ctx.loadImage) throw new Error('Pictures cannot be shown to the model in this session.');
        const report = await inspectMetadata(evidence.readVerified(rec), rec.name);
        const known = Number(report.fields['Duration (seconds)']);
        const text = await evidence.text(rec).catch(() => null);
        // The container's own duration when it states one; otherwise the span the text samples covered.
        const duration = known > 0 ? known : text?.times?.length ? text.times[text.times.length - 1] + 1 : 0;
        if (!(duration > 0) && end_seconds === undefined) {
          throw new Error('The length of this video is not recorded in the file. Pass end_seconds to say how far to look.');
        }
        const start = Math.min(start_seconds ?? 0, Math.max(0, duration - 0.1));
        const end = Math.max(start + 0.1, duration > 0 ? Math.min(end_seconds ?? duration, duration) : end_seconds!);
        const sheet = { start: Number(start.toFixed(2)), end: Number(end.toFixed(2)), count: frames ?? 12 };
        const ref: ImageRef = { evidenceId: rec.id, sheet };
        await ctx.loadImage(ref);
        return new WithImages(
          {
            evidence_id: rec.id, name: rec.name, sha256: rec.sha256,
            ...(duration > 0 ? { duration: clock(duration), duration_seconds: duration } : {}),
            frames_shown_at_seconds: sheetTimes(sheet),
            note: 'The picture follows: frames in reading order, left to right then top to bottom, each labeled with its time.',
          },
          [ref],
        );
      },
    ),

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
        'the top of a letter, the signing date, a log\'s first entry), not when the file was created, copied or ' +
        'modified; give authored_basis saying where you found it. Up to 100 files per call.',
      z.object({
        files: z.array(z.object({
          source_id: z.string(), file_id: z.string(),
          title: z.string().max(200).optional().describe('What the document is, from the document itself. Open it first.'),
          category: z.string().max(60).optional(),
          add_tags: z.array(z.string().min(1).max(60)).max(20).optional(),
          remove_tags: z.array(z.string()).max(20).optional(),
          authored_date: z.string().optional().describe('YYYY, YYYY-MM or YYYY-MM-DD'),
          authored_basis: z.string().max(200).optional(),
        })).min(1).max(100),
      }),
      async ({ files }) => {
        const labeled: unknown[] = [];
        const problems: string[] = [];
        for (const f of files) {
          try {
            const note = noteFile(store, audit, agentActor, project, await fileIn(f.source_id, f.file_id), {
              title: f.title, category: f.category, addTags: f.add_tags, removeTags: f.remove_tags, authoredAt: f.authored_date, authoredBasis: f.authored_basis,
            });
            labeled.push({ path: note.path, ...(note.title ? { title: note.title } : {}), category: note.category, tags: note.tags, ...(note.authoredAt ? { authored_date: note.authoredAt } : {}) });
          } catch (err) {
            problems.push(`${f.file_id}: ${(err as Error).message}`);
          }
        }
        return { labeled, ...(problems.length > 0 ? { not_labelled: problems } : {}), note: 'The reviewers see these under the project\'s Files tab.' };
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
        const link = linkFiles(store, audit, agentActor, project, await fileIn(from.source_id, from.file_id), await fileIn(to.source_id, to.file_id), relation, note);
        return { link_id: link.id, relation: link.relation };
      },
    ),

    defineTool(
      'list_file_labels',
      'List the labels and links already recorded for this project\'s files: category, tags, authored date, and which files are related to which.',
      z.object({}),
      async () => {
        const notes = store.db.fileNotes.filter((n) => n.projectId === project.id);
        const pathOf = new Map(notes.map((n) => [n.key, n.path]));
        return {
          files: notes.map((n) => ({
            source_id: n.sourceId, file_id: n.fileRef, path: n.path, category: n.category ?? null, tags: n.tags,
            authored_date: n.authoredAt ?? null, authored_basis: n.authoredBasis ?? null,
          })),
          links: store.db.fileLinks.filter((l) => l.projectId === project.id).map((l) => ({ from: pathOf.get(l.from), relation: l.relation, to: pathOf.get(l.to), note: l.note ?? null })),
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
      'freeze_document',
      'Make a fixed PDF copy of a text document (plain text, Word, source code, a transcript) when a fixed, printable copy is wanted. ' +
        'Not needed to highlight: text documents are highlighted by section directly. Returns the frozen copy\'s evidence_id; read it with read_pages to get its ' +
        'page numbers. The copy holds the text only and says on its first page which file it was made from. Opening ' +
        'or marking the copy is recorded against the original. Not needed for a file that is already a PDF.',
      z.object({ evidence_id: z.string() }),
      async ({ evidence_id }) => {
        const rec = await open(evidence_id, 'freeze_document');
        if (!ctx.freeze) throw new Error('Frozen copies cannot be made in this session.');
        const frozen = await ctx.freeze(rec);
        const { pages } = await evidence.text(frozen);
        return { evidence_id: frozen.id, name: frozen.name, sha256: frozen.sha256, pages: pages.length, made_from: rec.name };
      },
    ),

    defineTool(
      'save_document',
      'Save something you wrote in this session (a timeline, a table, a chronology, a memo) as a new Markdown file, ' +
        'so the reviewer keeps it outside the chat. It is saved as a new file in the app\'s own "_CiteSeal" folder ' +
        'inside the project\'s folder, with its own fingerprint, and listed under Files; the result says exactly where. It can only add a new ' +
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
          evidence_id: rec.id, name: rec.name, sha256: rec.sha256, size: rec.size,
          saved_in: location, based_on: basedOn.map((b) => b.name),
          ...(rec.savedTo ? { on_this_computer: true } : {}),
          note: 'Saved as a new file. Tell the reviewer its name and where it was saved, in the words of saved_in, and that it is on the Files tab. ' +
            'Do not mention the evidence_id or the fingerprint to them; the session shows a button to open the document.',
        };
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

    defineTool(
      'search_project',
      'Search the whole project at once. Use this first whenever the question is about something that could be ' +
        'anywhere in the documents: it is far quicker than opening files one by one. Sources are searched in two ways. ' +
        'Folders on this computer are searched page by page: every word in the query must be on the same page, an exact ' +
        'phrase goes in "double quotes", case is ignored, and each hit gives an evidence_id and page with the words ' +
        'around the match; read that page with read_pages before quoting it, because a snippet is cut short. The first ' +
        'search reads every file in those folders, which can take minutes and records each one as evidence. ' +
        'Folders in cloud storage are never downloaded to be searched: the query is passed to the storage provider\'s own ' +
        'search, which returns matching files (by name and, where the provider indexes it, content) with no page and ' +
        'no snippet. A file listed there has not been read. Open the ones worth reading with open_document, using ' +
        'its source_id and file_id, and open only what the question needs. Start narrow and specific (a name, a term ' +
        'of art, a number), then widen.',
      z.object({ query: z.string().min(1).max(300), max_results: z.number().int().min(1).max(60).optional() }),
      async ({ query, max_results }) => {
        if (!ctx.search) throw new Error('Search across the project is not available in this session.');
        const r = await ctx.search.search(project, query, { actor: agentActor, via: 'search_project', chatId: ctx.chatId, ...ctx.access }, max_results ?? 25);
        const local = project.sources.some((s) => s.provider === 'local');
        return {
          looked_for: r.terms,
          ...(local ? {
            searched: `${r.searched.documents} documents, ${r.searched.pages} pages${r.searched.notSearchable ? `; ${r.searched.notSearchable} files have no readable text` : ''}`,
            pages_matching: r.totalPages,
            documents_matching: r.documents.map((d) => ({ evidence_id: d.evidenceId, path: d.path, pages_matching: d.pages })).slice(0, 40),
            best_matches: r.hits.map((h) => ({ evidence_id: h.evidenceId, path: h.path, [h.unit]: h.page, ...(h.ocr ? { read_by_ocr: true } : {}), snippet: h.snippet })),
            ...(r.totalPages > r.hits.length ? { note: `Showing the ${r.hits.length} best of ${r.totalPages} matching pages. Narrow the query, or open a document and use search_document for all its matches.` } : {}),
            ...(r.totalPages === 0 ? { note: 'Nothing matched. Try fewer or different words; a phrase in quotes must match exactly.' } : {}),
          } : {}),
          ...(r.providers.length > 0 ? {
            cloud_sources: r.providers.map((p) => ({
              source_id: p.sourceId, provider: p.provider, folder: p.folder,
              ...(p.error ? { could_not_search: p.error } : { files_matching: p.matches, ...(p.capped ? { more_may_exist: true } : {}) }),
            })),
            cloud_files_matching: r.files.map((f) => ({ source_id: f.sourceId, file_id: f.fileRef, path: f.path, ...(f.size !== undefined ? { size: f.size } : {}), ...(f.modifiedAt ? { modified: f.modifiedAt } : {}) })),
            cloud_note: 'These files were matched by the storage provider and have not been downloaded or read. The provider decides what counts as a match, ' +
              'and may not index scans or every file type. Open a file with open_document before saying anything about what it contains.',
          } : {}),
        };
      },
    ),
  ];
}
