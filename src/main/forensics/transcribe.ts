import type { EvidenceRecord, ModelProfile } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import type { ModelProvider, ModelTurn, ToolSpec } from '../models/types';
import { now } from '../util';
import { madeWhen, type PageJob, runLive } from './pagejob';
import { type PrintedPage, transcriptHtml } from './freeze';
import { asidesAsText } from './overlays';
import { evidenceImage, imageKey, type PrepareImage } from './images';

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

/** The entry of a page as a job writes it, taken apart: how the page was made, and its Markdown. */
function splitEntry(entry: string): { how: string; body: string } {
  const m = /^--- page \d+ \(([^)]*)\) ---\n*/.exec(entry);
  return m ? { how: m[1], body: entry.slice(m[0].length) } : { how: '', body: entry };
}

/** An app-made <page> tag is the only one a transcript holds: one a model wrote is shown as text, never read as a page. */
const noPageTags = (s: string) => s.replace(/<(\/?)page\b/gi, '&lt;$1page');

const attr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A transcript as Markdown, each page of the original wrapped in the app's own tag: `<page n="3" how="...">`, then the
 * page, then `</page>`. A last page, `<page n="9" kind="about">`, says what it was made from and by; it belongs to no
 * page of the original. A file that starts with `<page n="1"` is of this kind; an older one starts with its
 * title or a `--- page 1 (…) ---` heading and is read the old way (see transcriptPages).
 */
export function transcriptMarkdown(rec: EvidenceRecord, about: string[], pages: PrintedPage[]): string {
  const wrapped = pages.map(
    (p) =>
      `<page n="${p.n}"${p.landscape ? ' landscape' : ''}${p.how ? ` how="${attr(p.how)}"` : ''}>\n${noPageTags(p.body).trim()}\n</page>`,
  );
  const last = `<page n="${pages.length + 1}" kind="about">\n# About this transcript\n\nTranscript of "${rec.name.replace(/[\r\n]+/g, ' ')}".\n\n${about.join('\n\n')}\n</page>`;
  return `${[...wrapped, last].join('\n\n')}\n`;
}

/**
 * Keep a transcript under the original: printed as one PDF, `<name>.transcribed.pdf`, with the model's headings,
 * lists and tables, each original page on a page of its own and what it was made from on a last page. Where nothing can
 * print, the Markdown itself is kept instead.
 */
export async function saveTranscript(
  evidence: EvidenceStore,
  rec: EvidenceRecord,
  actor: string,
  engine: string,
  about: string[],
  entries: string[],
  render?: RenderPdf,
  landscape: boolean[] = [],
): Promise<EvidenceRecord> {
  const pages: PrintedPage[] = entries.map((e, i) => {
    const { how, body } = splitEntry(e);
    return { n: i + 1, how, body: noPageTags(body), landscape: landscape[i] };
  });
  if (render) {
    const pdf = await render(
      transcriptHtml(rec, pages, about),
      `Transcript of ${rec.name} · original SHA-256 ${rec.sha256.slice(0, 16)}…`,
    );
    return evidence.addTranscript(rec, pdf, actor, engine, 'pdf');
  }
  return evidence.addTranscript(rec, Buffer.from(transcriptMarkdown(rec, about, pages)), actor, engine);
}

/**
 * Asks a model to write out one page of a scan or photograph as Markdown, keeping its layout:
 * headings, paragraphs, lists, tables, emphasis and line breaks where they carry meaning.
 */
export const TRANSCRIBE_PROMPT = `You transcribe one page of a document from a picture of it, for a forensic review. The transcription is stored as evidence beside the original, so it must be faithful.

Write the page out in Markdown, reproducing its structure and formatting:
- Headings as Markdown headings at the level their size and position suggest.
- Paragraphs as paragraphs: a sentence that the page only wraps at its edge is written on one line. Keep line breaks only where they carry meaning: addresses, letterheads, signature blocks, poems, forms. There, write each line of the block on a line of its own, one under the other with no blank line between them, and they print as separate lines.
- Bulleted and numbered lists as Markdown lists, keeping the document's own numbering ("1.", "(a)", "iv.").
- Tables as Markdown tables with the same rows and columns. Leave an empty cell empty. A heading that spans several columns is written once, in the first of them, with the others left empty: do not repeat it and do not drop it.
- Codes and numbers in a table cell, such as allele calls in a DNA report, are copied character for character: asterisks, parentheses, commas, decimal points and letters stay as printed ("**15,16,18", "16,(17),18", "28,34.2", "INC").
- Bold, italic and underlined text as **bold**, *italic* and <u>underlined</u>. Struck-through text as ~~struck~~.
- Form fields as "Label: value"; a ticked box as [x], an empty one as [ ].
- Text in the margin, a header or a footer where it appears, marked [margin], [header] or [footer].

Rules:
- Copy the words exactly as written, including spelling mistakes, odd capitalization and punctuation. Do not correct, summarize, translate or complete anything.
- Write [illegible] for a word you cannot read, and [illegible: about N words] for a longer passage. Never guess.
- A stamp, seal, sticker, handwritten note, signature or margin note that sits on top of the text, or apart from it, is written as an element of its own, not inside a sentence: <aside data-kind="stamp" data-at="top-left">RECEIVED MAR 30 2006</aside>. data-kind is one of stamp, seal, sticker, handwriting, signature, margin. data-at is where it sits on the page: top-left, top, top-right, left, center, right, bottom-left, bottom, bottom-right. Add data-box="x y w h", in whole percent of the page (left, top, width, height), when you can judge it. The element holds only the words visibly on that thing, exactly as written, or a short description in square brackets when it has no words: <aside data-kind="seal" data-at="top-left">[seal of the State of Wisconsin]</aside>. Words that are on several lines of the thing are written on several lines inside the element. It is drawn as wide as its longest line needs, so data-box says where it sits, not how wide its words may be.
- Write the text under or around such a thing in full, as if the thing were lifted off the page, with [illegible] for words that cannot be read under it.
- Describe other things that are not text in square brackets: [handwritten initials], [logo: Acme Ltd], [photograph], [redacted]. Handwriting inside the text, such as a filled-in form field, is [handwritten: ...] around the words.
- Write nothing but the transcription: no introduction, no notes, no code fences.`;

/** The one tool the transcription conversation refers to; it is never run, it only carries the picture. */
const VIEW_PAGE: ToolSpec = {
  name: 'view_page',
  description: 'Shows a page of the document.',
  inputSchema: { type: 'object', properties: { page: { type: 'number' } }, required: ['page'] },
};

/** Some models wrap Markdown in a code fence despite being asked not to. */
export function stripFences(text: string): string {
  const m = /^```(?:markdown|md)?\n([\s\S]*?)\n```$/.exec(text);
  return m ? m[1].trim() : text;
}

const PAGE_MARK = /^--- page (\d+) \(([^)]*)\) ---$/gm;

/** The heading put above each page in a transcript file. */
export const pageHeading = (page: number, how: string) => `--- page ${page} (${how}) ---`;

const PAGE_TAG = /^<page n="(\d+)"[^>\n]*>\n([\s\S]*?)\n<\/page>$/gm;

/**
 * Splits a transcript file back into its pages, so it is cited page for page like the original. A page's overlays
 * (stamps, seals, handwriting) read in the bracket form older transcripts use, in the place the model wrote them.
 * A new file has the original's pages and then its own last page (see transcriptMarkdown); an older one has
 * `--- page N (…) ---` headings.
 */
export function transcriptPages(file: string): string[] {
  if (file.startsWith('<page n="1"')) {
    const pages: string[] = [];
    for (const m of file.matchAll(PAGE_TAG)) pages[Number(m[1]) - 1] = asidesAsText(m[2]).trim();
    return Array.from(pages, (p) => p ?? '');
  }
  const marks = [...file.matchAll(PAGE_MARK)];
  if (marks.length === 0) return [file];
  const pages: string[] = [];
  marks.forEach((m, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : file.length;
    pages[Number(m[1]) - 1] = file.slice(m.index + m[0].length, end).trim();
  });
  return Array.from(pages, (p) => p ?? '');
}

/** How many pages are sent to the model at once: four, each tried again after a rate limit or a dropped connection, waiting longer each time (see withRetry). */
export const TRANSCRIBE_PARALLEL = 4;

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

/**
 * Which pages of a PDF are wider than they are tall as they are shown (a page turned a quarter is judged as turned),
 * so the transcript prints them that way too. Empty for anything that is not a PDF, or one that cannot be opened:
 * every page then prints upright.
 */
export async function landscapePages(evidence: EvidenceStore, rec: EvidenceRecord): Promise<boolean[]> {
  if (!/\.pdf$/i.test(rec.name)) return [];
  try {
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(evidence.readVerified(rec), { ignoreEncryption: true, updateMetadata: false });
    return doc.getPages().map((p) => {
      const { width, height } = p.getSize();
      return p.getRotation().angle % 180 !== 0 ? height > width : width > height;
    });
  } catch {
    return [];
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
    landscape: await landscapePages(evidence, rec),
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
