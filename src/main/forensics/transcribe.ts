import type { EvidenceRecord, ImageRef, ModelProfile } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import type { ModelProvider, ModelTurn, ToolSpec } from '../models/types';
import { now } from '../util';
import { madeWhen, type PageJob, runLive } from './pagejob';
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
export interface TranscribeResult {
  record: EvidenceRecord;
  transcribed: number[];
  fromFile: number[];
  failed: number[];
}

/** Prints HTML to a PDF; the app's own print engine. Absent where nothing can print, as in tests. */
export type RenderPdf = (html: string, footer: string) => Promise<Buffer>;

/**
 * Keep a transcript under the original: printed as one PDF, `<name>.transcribed.pdf`, with the
 * model's headings, lists and tables, each original page on a page of its own. Where nothing can
 * print, the Markdown itself is kept instead.
 */
export async function saveTranscript(
  evidence: EvidenceStore,
  rec: EvidenceRecord,
  actor: string,
  engine: string,
  about: string[],
  pages: string[],
  render?: RenderPdf,
): Promise<EvidenceRecord> {
  if (render) {
    const pdf = await render(
      transcriptHtml(rec, pages.map(pageBody), about),
      `Transcript of ${rec.name} · original SHA-256 ${rec.sha256.slice(0, 16)}…`,
    );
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
- Copy the words exactly as written, including spelling mistakes, odd capitalization and punctuation. Do not correct, summarize, translate or complete anything.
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

export interface TranscribedPage {
  text: string;
  servedModel: string;
  stop: string;
  usage?: { inputTokens: number; outputTokens: number };
}

/**
 * Transcribe one page picture. Providers attach pictures to tool results, so the picture is put to
 * the model as the result of a call to view the page.
 */
export async function transcribePage(
  provider: ModelProvider,
  ref: ImageRef,
  image: ModelImage,
  label: string,
  signal: AbortSignal,
  by: string,
): Promise<TranscribedPage> {
  const at = now();
  const turns: ModelTurn[] = [
    { role: 'user', text: `Transcribe ${label}.`, by, at },
    {
      role: 'assistant',
      text: '',
      toolCalls: [{ id: 'page', name: VIEW_PAGE.name, input: { page: ref.page ?? 1 } }],
      profileId: '',
      model: '',
      at,
    },
    {
      role: 'tool',
      results: [{ id: 'page', name: VIEW_PAGE.name, content: `${label} follows.`, isError: false, images: [ref] }],
    },
  ];
  const res = await provider.run({
    system: TRANSCRIBE_PROMPT,
    turns,
    tools: [VIEW_PAGE],
    images: new Map([[imageKey(ref), image]]),
    signal,
    onText: () => {},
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
      const passing =
        status === 429 ||
        status === 408 ||
        status === 529 ||
        (status !== undefined && status >= 500) ||
        /rate.?limit|overloaded|too many requests|ECONNRESET|ETIMEDOUT|socket hang up|fetch failed/i.test(text);
      if (!passing || attempt >= tries || signal.aborted) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1) + Math.random() * 500));
    }
  }
}

/** The plan for a transcript made from page pictures. */
export async function transcribeJob(
  deps: { evidence: EvidenceStore; prepareImage?: PrepareImage },
  rec: EvidenceRecord,
  actor: string,
): Promise<PageJob> {
  const { evidence } = deps;
  if (rec.derivedFrom)
    throw new Error(`"${rec.name}" is itself a copy made by the app. Transcribe the original instead.`);
  const text = await evidence.text(rec);
  if (text.unit !== 'page' || text.times)
    throw new Error(`Only scans, photographs and PDFs can be transcribed; "${rec.name}" is not one.`);
  return {
    rec,
    purpose: 'transcribe',
    pages: text.pages.length,
    step: 'Transcribing pages',
    async plan(i, payload) {
      const page = i + 1;
      const ref = { evidenceId: rec.id, page };
      // Whether the page has a picture is known from the file; the picture itself is only made to send it.
      const image = await evidenceImage(evidence, rec, ref, deps.prepareImage).catch(() => null);
      if (!image)
        return {
          skip: `${pageHeading(page, 'no picture on this page; text taken from the file')}\n\n${text.pages[i].trim()}`,
        };
      const label = `page ${page} of "${rec.name}"`;
      const at = now();
      const turns: ModelTurn[] = [
        { role: 'user', text: `Transcribe ${label}.`, by: actor, at },
        {
          role: 'assistant',
          text: '',
          toolCalls: [{ id: 'page', name: VIEW_PAGE.name, input: { page } }],
          profileId: '',
          model: '',
          at,
        },
        {
          role: 'tool',
          results: [{ id: 'page', name: VIEW_PAGE.name, content: `${label} follows.`, isError: false, images: [ref] }],
        },
      ];
      return {
        req: {
          system: TRANSCRIBE_PROMPT,
          turns,
          tools: [VIEW_PAGE],
          images: payload ? new Map([[imageKey(ref), image]]) : undefined,
        },
        sent: { picturesSent: [rec.id] },
        finish(res) {
          const body = stripFences(res.text.trim());
          if (res.stop === 'refusal' || !body) throw new Error('no transcript came back');
          const cut =
            res.stop === 'max_tokens'
              ? "\n\n[The transcript of this page was cut off at the model's output limit.]"
              : '';
          return `${pageHeading(page, `transcribed by ${res.servedModel} from the page picture`)}\n\n${body}${cut}`;
        },
        fail: (why) =>
          `${pageHeading(page, 'not transcribed; text as read before')}\n\n[The model could not transcribe this page: ${why}]\n\n${text.pages[i].trim()}`,
      };
    },
    none: (first) =>
      `No page of "${rec.name}" could be transcribed${first ? `: ${first}` : ': it has no page pictures. Its text is already taken from the file'}.`,
    engine: (engine) => engine,
    about: (engine, batched) => [
      `Made from the file with SHA-256 ${rec.sha256}.`,
      `Transcribed by ${engine}, ${madeWhen(batched)}, from pictures of the pages.`,
      'A model wrote this, keeping the layout. It can misread or leave out words. The original is the evidence: check anything that matters against it.',
    ],
  };
}

/**
 * Have a model write a document out as Markdown in the layout of the original, a few page pictures
 * at a time, and keep it as evidence beside the original. Each page is a model call of its own,
 * logged like any other with the picture it carried, so the Evidence tab shows where it went.
 * Pages with no picture on them keep the text taken from the file.
 */
export async function transcribeDocument(
  deps: { evidence: EvidenceStore; audit: AuditLog; prepareImage?: PrepareImage; render?: RenderPdf },
  rec: EvidenceRecord,
  actor: string,
  run: TranscribeRun,
): Promise<TranscribeResult> {
  run.onProgress?.(0, 0, 'Reading the document');
  return runLive(deps, await transcribeJob(deps, rec, actor), actor, run);
}
