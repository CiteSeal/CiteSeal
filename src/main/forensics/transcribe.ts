import { accessOf, privacyParams, regionOf } from '../../shared/providers';
import type { EvidenceRecord, ImageRef, ModelProfile, Turn } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import { describeModelError } from '../models';
import type { ModelProvider, ToolSpec } from '../models/types';
import { now, sha256Hex } from '../util';
import { evidenceImage, imageKey, type ModelImage, type PrepareImage } from './images';

/** Each page is one model call, so a long document is done in parts the reviewer can follow. */
export const MAX_TRANSCRIBE_PAGES = 60;

/** The review a transcript is made for: its model, and what to record with each call. */
export interface TranscribeRun {
  profile: ModelProfile;
  provider: ModelProvider;
  /** The review it was made in; absent when a reviewer asked for it from the Evidence tab. */
  chatId?: string;
  signal: AbortSignal;
  /** The computer's addresses, written with each model call as the review's own calls are. */
  client?: Record<string, unknown>;
}
export interface TranscribeResult { record: EvidenceRecord; transcribed: number[]; fromFile: number[]; failed: number[] }

/**
 * Asks a model to write out one page of a scan or photograph as Markdown, keeping its layout:
 * headings, paragraphs, lists, tables, emphasis and line breaks where they carry meaning.
 */
export const TRANSCRIBE_PROMPT = `You transcribe one page of a document from a picture of it, for a forensic review. The transcription is stored as evidence beside the original, so it must be faithful.

Write the page out in Markdown, reproducing its structure and formatting:
- Headings as Markdown headings at the level their size and position suggest.
- Paragraphs as paragraphs. Keep line breaks only where they carry meaning: addresses, letterheads, signature blocks, poems, forms.
- Bulleted and numbered lists as Markdown lists, keeping the document's own numbering ("1.", "(a)", "iv.").
- Tables as Markdown tables with the same rows and columns. Leave an empty cell empty.
- Bold, italic and underlined text as **bold**, *italic* and <u>underlined</u>. Struck-through text as ~~struck~~.
- Form fields as "Label: value"; a ticked box as [x], an empty one as [ ].
- Text in the margin, a header or a footer where it appears, marked [margin], [header] or [footer].

Rules:
- Copy the words exactly as written, including spelling mistakes, odd capitalisation and punctuation. Do not correct, summarise, translate or complete anything.
- Write [illegible] for a word you cannot read, and [illegible: about N words] for a longer passage. Never guess.
- Describe what is not text in square brackets: [signature], [handwritten initials], [stamp: "RECEIVED 3 MAR 2019"], [logo: Acme Ltd], [photograph], [redacted].
- Mark handwriting as [handwritten: ...] around the words.
- Write nothing but the transcription: no introduction, no notes, no code fences.`;

/** The one tool the transcription conversation refers to; it is never run, it only carries the picture. */
const VIEW_PAGE: ToolSpec = {
  name: 'view_page',
  description: 'Shows a page of the document.',
  inputSchema: { type: 'object', properties: { page: { type: 'number' } }, required: ['page'] },
};

export interface TranscribedPage { text: string; servedModel: string; stop: string; usage?: { inputTokens: number; outputTokens: number } }

/**
 * Transcribe one page picture. Providers attach pictures to tool results, so the picture is put to
 * the model as the result of a call to view the page.
 */
export async function transcribePage(
  provider: ModelProvider, ref: ImageRef, image: ModelImage, label: string, signal: AbortSignal, by: string,
): Promise<TranscribedPage> {
  const at = new Date().toISOString();
  const turns: Turn[] = [
    { role: 'user', text: `Transcribe ${label}.`, by, at },
    { role: 'assistant', text: '', toolCalls: [{ id: 'page', name: VIEW_PAGE.name, input: { page: ref.page ?? 1 } }], profileId: '', model: '', at },
    { role: 'tool', results: [{ id: 'page', name: VIEW_PAGE.name, content: `${label} follows.`, isError: false, images: [ref] }] },
  ];
  const res = await provider.run({
    system: TRANSCRIBE_PROMPT, turns, tools: [VIEW_PAGE], images: new Map([[imageKey(ref), image]]), signal, onText: () => {},
  });
  return { text: stripFences(res.text.trim()), servedModel: res.servedModel, stop: res.stop, usage: res.usage };
}

/** Some models wrap Markdown in a code fence despite being asked not to. */
export function stripFences(text: string): string {
  const m = /^```(?:markdown|md)?\n([\s\S]*?)\n```$/.exec(text);
  return m ? m[1].trim() : text;
}

const PAGE_MARK = /^--- page (\d+) \(([^)]*)\) ---$/gm;

/** The heading put above each page in a transcript file. */
export const pageHeading = (page: number, how: string) => `--- page ${page} (${how}) ---`;

/** Splits a transcript file back into its pages, so it is cited page for page like the original. */
export function transcriptPages(file: string): string[] {
  const marks = [...file.matchAll(PAGE_MARK)];
  if (marks.length === 0) return [file];
  const pages: string[] = [];
  marks.forEach((m, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : file.length;
    pages[Number(m[1]) - 1] = file.slice(m.index + m[0].length, end).trim();
  });
  return Array.from(pages, (p) => p ?? '');
}

/**
 * Have a model write a document out as Markdown in the layout of the original, one page picture at
 * a time, and keep it as evidence beside the original. Each page is a model call of its own,
 * logged like any other with the picture it carried, so the Evidence tab shows where it went.
 * Pages with no picture on them keep the text taken from the file.
 */
export async function transcribeDocument(
  deps: { evidence: EvidenceStore; audit: AuditLog; prepareImage?: PrepareImage }, rec: EvidenceRecord, actor: string, run: TranscribeRun,
): Promise<TranscribeResult> {
  const { evidence, audit } = deps;
  if (rec.derivedFrom) throw new Error(`"${rec.name}" is itself a copy made by the app. Transcribe the original instead.`);
  const text = await evidence.text(rec);
  if (text.unit !== 'page' || text.times) throw new Error(`Only scans, photographs and PDFs can be transcribed; "${rec.name}" is not one.`);
  if (text.pages.length > MAX_TRANSCRIBE_PAGES) {
    throw new Error(`"${rec.name}" has ${text.pages.length} pages; at most ${MAX_TRANSCRIBE_PAGES} can be transcribed at once.`);
  }
  const { profile, provider } = run;
  const endpoint = profile.baseUrl ?? 'api.anthropic.com';
  const engine = `${profile.name} · ${profile.model}`;
  const out: string[] = [];
  const transcribed: number[] = [], fromFile: number[] = [], failed: number[] = [];
  for (let i = 0; i < text.pages.length; i++) {
    const page = i + 1;
    if (run.signal.aborted) throw new Error('Cancelled before the transcript was finished.');
    const ref = { evidenceId: rec.id, page };
    const image = await evidenceImage(evidence, rec, ref, deps.prepareImage).catch(() => null);
    if (!image) {
      fromFile.push(page);
      out.push(`${pageHeading(page, 'no picture on this page; text taken from the file')}\n\n${text.pages[i].trim()}`);
      continue;
    }
    audit.append({
      actor, projectId: rec.projectId, action: 'model.request',
      detail: {
        ...(run.chatId ? { chatId: run.chatId } : {}), purpose: 'transcribe', page, profile: profile.name, requestedModel: profile.model, endpoint,
        access: accessOf(profile), dataPolicy: profile.dataPolicy, ...(profile.zdrOnly ? { zdrOnlyRequested: true } : {}),
        ...(regionOf(profile) ? { region: regionOf(profile) } : {}), ...(Object.keys(privacyParams(profile)).length ? { privacyParams: privacyParams(profile) } : {}),
        evidenceSent: [rec.id], picturesSent: [rec.id], ...(run.client ?? {}),
      },
    });
    try {
      const res = await transcribePage(provider, ref, image, `page ${page} of "${rec.name}"`, run.signal, actor);
      audit.append({
        actor, projectId: rec.projectId, action: 'model.response',
        detail: {
          ...(run.chatId ? { chatId: run.chatId } : {}), purpose: 'transcribe', page, profile: profile.name, kind: profile.kind, requestedModel: profile.model,
          servedModel: res.servedModel, endpoint, access: accessOf(profile), stop: res.stop, textSha256: sha256Hex(res.text), usage: res.usage,
        },
      });
      if (res.stop === 'refusal' || !res.text) throw new Error('no transcript came back');
      const cut = res.stop === 'max_tokens' ? '\n\n[The transcript of this page was cut off at the model\'s output limit.]' : '';
      transcribed.push(page);
      out.push(`${pageHeading(page, `transcribed by ${res.servedModel} from the page picture`)}\n\n${res.text}${cut}`);
    } catch (err) {
      if (run.signal.aborted) throw err;
      failed.push(page);
      out.push(`${pageHeading(page, 'not transcribed; text as read before')}\n\n[The model could not transcribe this page: ${describeModelError(err).slice(0, 200)}]\n\n${text.pages[i].trim()}`);
    }
  }
  if (transcribed.length === 0) throw new Error(`No page of "${rec.name}" could be transcribed${failed.length ? '' : ': it has no page pictures. Its text is already taken from the file'}.`);
  const bytes = Buffer.from(
    `# Transcript of "${rec.name}"\n\nMade from the file with SHA-256 ${rec.sha256}\nTranscribed by: ${engine}, ${now()}\n` +
      'A model wrote this from pictures of the pages, keeping their layout. It can misread or leave out words. The original is the evidence: check anything that matters against it.\n\n' +
      `${out.join('\n\n')}\n`,
  );
  return { record: evidence.addTranscript(rec, bytes, actor, engine), transcribed, fromFile, failed };
}
