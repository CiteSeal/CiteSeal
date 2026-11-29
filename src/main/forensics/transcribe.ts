import { accessOf, privacyParams, regionOf } from '../../shared/providers';
import type { EvidenceRecord, ImageRef, ModelProfile, Turn } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import { describeModelError } from '../models';
import type { ModelProvider, ToolSpec } from '../models/types';
import { now, sha256Hex } from '../util';
import { transcriptHtml } from './freeze';
import { evidenceImage, imageKey, type ModelImage, type PrepareImage } from './images';


/** The review a transcript is made for: its model, and what to record with each call. */
export interface TranscribeRun {
  profile: ModelProfile;
  provider: ModelProvider;
  /** The review it was made in; absent when a reviewer asked for it from the Evidence tab. */
  chatId?: string;
  signal: AbortSignal;
  /** The computer's addresses, written with each model call as the review's own calls are. */
  client?: Record<string, unknown>;
  /** Told as the work moves on, so a screen can show it. */
  onProgress?(done: number, total: number, step: string): void;
}
export interface TranscribeResult { record: EvidenceRecord; transcribed: number[]; fromFile: number[]; failed: number[] }

/** Prints HTML to a PDF; the app's own print engine. Absent where nothing can print, as in tests. */
export type RenderPdf = (html: string, footer: string) => Promise<Buffer>;

/**
 * Keep a transcript under the original: printed as one PDF, `<name>.transcribed.pdf`, with the
 * model's headings, lists and tables, each original page on a page of its own. Where nothing can
 * print, the Markdown itself is kept instead.
 */
export async function saveTranscript(
  evidence: EvidenceStore, rec: EvidenceRecord, actor: string, engine: string, about: string[], pages: string[], render?: RenderPdf,
): Promise<EvidenceRecord> {
  if (render) {
    const pdf = await render(transcriptHtml(rec, pages.map(pageBody), about), `Transcript of ${rec.name} · original SHA-256 ${rec.sha256.slice(0, 16)}…`);
    return evidence.addTranscript(rec, pdf, actor, engine, 'pdf');
  }
  const md = `# Transcript of "${rec.name}"\n\n${about.join('\n')}\n\n${pages.join('\n\n')}\n`;
  return evidence.addTranscript(rec, Buffer.from(md), actor, engine);
}

/**
 * A page of the transcript as printed: its words, with how it was made in italics above them
 * when that is anything but the usual, such as a page the model could not read.
 */
export function pageBody(entry: string): string {
  const m = /^--- page \d+ \(([^)]*)\) ---\n*/.exec(entry);
  if (!m) return entry;
  const body = entry.slice(m[0].length);
  return /^(transcribed|formatted) by /.test(m[1]) ? body : `*${m[1][0].toUpperCase()}${m[1].slice(1)}.*\n\n${body}`;
}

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
 * Have a model write a document out as Markdown in the layout of the original, a few page pictures
 * at a time, and keep it as evidence beside the original. Each page is a model call of its own,
 * logged like any other with the picture it carried, so the Evidence tab shows where it went.
 * Pages with no picture on them keep the text taken from the file.
 */
/** How many pages are sent to the model at once. */
export const TRANSCRIBE_PARALLEL = 3;

/** Tries again after a rate limit, overload or dropped connection, waiting longer each time. */
export async function withRetry<T>(call: () => Promise<T>, signal: AbortSignal, tries = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      const status = (err as { status?: number }).status;
      const text = String((err as Error)?.message ?? err);
      const passing = status === 429 || status === 408 || status === 529 || (status !== undefined && status >= 500) ||
        /rate.?limit|overloaded|too many requests|ECONNRESET|ETIMEDOUT|socket hang up|fetch failed/i.test(text);
      if (!passing || attempt >= tries || signal.aborted) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1) + Math.random() * 500));
    }
  }
}

export async function transcribeDocument(
  deps: { evidence: EvidenceStore; audit: AuditLog; prepareImage?: PrepareImage; render?: RenderPdf }, rec: EvidenceRecord, actor: string, run: TranscribeRun,
): Promise<TranscribeResult> {
  const { evidence, audit } = deps;
  if (rec.derivedFrom) throw new Error(`"${rec.name}" is itself a copy made by the app. Transcribe the original instead.`);
  run.onProgress?.(0, 0, 'Reading the document');
  const text = await evidence.text(rec);
  if (text.unit !== 'page' || text.times) throw new Error(`Only scans, photographs and PDFs can be transcribed; "${rec.name}" is not one.`);
  const { profile, provider } = run;
  const endpoint = profile.baseUrl ?? 'api.anthropic.com';
  const engine = `${profile.name} · ${profile.model}`;
  const out: string[] = new Array(text.pages.length);
  const transcribed: number[] = [], fromFile: number[] = [], failed: number[] = [];
  let firstFailure = '';
  const doPage = async (i: number) => {
    const page = i + 1;
    if (run.signal.aborted) throw new Error('Cancelled before the transcript was finished.');
    const ref = { evidenceId: rec.id, page };
    const image = await evidenceImage(evidence, rec, ref, deps.prepareImage).catch(() => null);
    if (!image) {
      fromFile.push(page);
      out[i] = `${pageHeading(page, 'no picture on this page; text taken from the file')}\n\n${text.pages[i].trim()}`;
      return;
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
      const res = await withRetry(() => transcribePage(provider, ref, image, `page ${page} of "${rec.name}"`, run.signal, actor), run.signal);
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
      out[i] = `${pageHeading(page, `transcribed by ${res.servedModel} from the page picture`)}\n\n${res.text}${cut}`;
    } catch (err) {
      if (run.signal.aborted) throw err;
      failed.push(page);
      firstFailure ||= describeModelError(err).slice(0, 300);
      out[i] = `${pageHeading(page, 'not transcribed; text as read before')}\n\n[The model could not transcribe this page: ${describeModelError(err).slice(0, 200)}]\n\n${text.pages[i].trim()}`;
    }
  };
  // A few pages at a time: much faster than one by one, and gentle enough that providers rarely throttle it.
  let next = 0, finished = 0;
  run.onProgress?.(0, text.pages.length, 'Transcribing pages');
  await Promise.all(Array.from({ length: Math.min(TRANSCRIBE_PARALLEL, text.pages.length) }, async () => {
    while (next < text.pages.length) {
      await doPage(next++);
      finished += 1;
      run.onProgress?.(finished, text.pages.length, 'Transcribing pages');
    }
  }));
  for (const list of [transcribed, fromFile, failed]) list.sort((a, b) => a - b);
  if (transcribed.length === 0) throw new Error(`No page of "${rec.name}" could be transcribed${failed.length ? `: ${firstFailure}` : ': it has no page pictures. Its text is already taken from the file'}.`);
  run.onProgress?.(text.pages.length, text.pages.length, deps.render ? 'Making the PDF' : 'Saving');
  const about = [
    `Made from the file with SHA-256 ${rec.sha256}.`,
    `Transcribed by ${engine}, ${now()}, from pictures of the pages.`,
    'A model wrote this, keeping the layout. It can misread or leave out words. The original is the evidence: check anything that matters against it.',
  ];
  const record = await saveTranscript(evidence, rec, actor, engine, about, out, deps.render);
  return { record, transcribed, fromFile, failed };
}
