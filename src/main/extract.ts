import path from 'node:path';
import { spreadTimes, type VideoOpener, withVideo } from './forensics/video';
import { withoutLineNumbers } from './forensics/transcript';
import { tagPages, type PageLayout } from './forensics/layout';
import { encodePng } from './forensics/heic';
import { imageSize } from './forensics/imagesize';
import { pictureFacts, type Matrix } from './forensics/pdfpage';
import type { PagePicture } from './forensics/scanplace';
import { readingRule, type PageReading } from './forensics/pagekind';
import { readPage } from './forensics/readpage';
import { suspectTextLayer } from './forensics/textlayer';
import { LOW_OCR_CONFIDENCE, errorText } from '../shared/text';
import type { PageTable, ScanWord } from '../shared/types';
import type { SkipKind } from './skipReason';
import { openProtected, PasswordProtected } from './offcrypto';
import { compoundStreams, isCompoundFile, type OfficeFile } from './cfb';
import { chatSections, recognizeChat } from '../shared/whatsapp';

export type TextUnit = 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';

export interface ExtractedText {
  /**
   * "page" for paginated formats (PDF); "section" for formats we split ourselves; "frame" for stills sampled from a
   * video; "sheet" for a workbook's sheets (a long sheet in parts of whole rows); "message" for a mailbox's messages.
   */
  unit: TextUnit;
  /** pages[0] is page/section 1. */
  pages: string[];
  /**
   * Pages whose text was read from an image by OCR rather than taken from the file, with the
   * recognizer's confidence (0-100). OCR can misread characters, so these pages are flagged wherever
   * they are quoted.
   */
  ocr?: Record<number, number>;
  /**
   * For a page of a PDF whose text is now the recognizer's although the file has text of its own: what the file's own
   * text said, and why it was not used (the page is a scan carrying a hidden text layer, or its own text shows the
   * marks of a poor earlier reading). Kept so a reviewer can see what was set aside.
   */
  own?: Record<number, { text: string; reasons: string[] }>;
  /**
   * Pages that qualified for reading by the recognizer but were not read. Every such page is read now; earlier versions
   * of the app read at most 300 pages of a document, and a reading kept from then lists the rest here. They carry the
   * file's own text, whatever it is worth, until the document is read again.
   */
  unread?: number[];
  /**
   * The pages read by text recognition that have tables written into their text (as Markdown tables), and how many
   * each has. The grids themselves are kept a page at a time beside the document's copy.
   */
  tables?: Record<number, number>;
  /**
   * For a page where a person said a table that was found is not one: the Markdown of each such table, as it was
   * written before. The page's text now reads those lines as lines. These are not shown; they are what a quote made
   * of the table's rows, with its pipes, is still checked against.
   */
  dismissed?: Record<number, string[]>;
  /** Videos only: times[i] is the moment, in seconds, that pages[i] was sampled at. */
  times?: number[];
}

/**
 * What reading a document by its pages gives: the text, and, not kept with it, the words the recognizer found on each
 * page it read, as fractions of the page's picture. The store keeps them beside the document, one page at a time.
 */
export interface ReadPages extends ExtractedText {
  words?: Record<number, ScanWord[][]>;
  /** The tables found on each page that has any, as grids with their boxes (`tables` counts them). */
  grids?: Record<number, PageTable[]>;
}

export interface ExtractOptions {
  /**
   * Reads the text in a PNG or JPEG, given its size in pixels when known. With the size, the words may come back
   * placed (see `lines`); without it, only the text is used. Without `ocr`, images and scanned pages are not readable.
   */
  ocr?(
    image: Buffer,
    size?: { width: number; height: number },
  ): Promise<{ text: string; confidence: number; lines?: ScanWord[][] }>;
  /** How many scanned pages of one document `ocr` may be given at once: as many as it reads side by side. */
  parallel?: number;
  /** Told how many scanned pages or pictures `ocr` will read, and again as each is read. */
  onOcr?(done: number, total: number): void;
  /**
   * Where each page of a PDF is kept as soon as the recognizer has read it, so that a long scan whose reading stopped
   * part way (the app was closed, the recognizer failed on a page) goes on from where it stopped: a page `get` has is
   * not read again. The caller removes what it keeps once the whole document is read.
   */
  kept?: {
    get(page: number): PageRead | null;
    put(page: number, read: PageRead): void;
  };
  /** Decodes videos into still pictures. Without it, the text shown in a video is not readable. */
  video?: VideoOpener;
  /**
   * Passwords that may open a Word document or workbook saved with a password to open, tried in turn. Without the
   * one that opens it, nothing in such a document is read.
   */
  passwords?: readonly string[];
  /**
   * For a ZIP archive: how deep it is (1 for one in a folder, 2 for one inside another archive), and where each file in
   * it is handed as it is unpacked, one at a time, for the store to keep as a document of its own. Without it, an
   * archive is read as one in a folder and its files are unpacked only to be checked.
   */
  archive?: {
    depth: number;
    onFile?(entry: import('./forensics/zip').ListedEntry, data: Buffer): Promise<void> | void;
  };
}

export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']);
/** Sound recordings: read only once their speech has been written out (see forensics/speech.ts). */
export const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.weba']);
export const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi']);
/** Videos are sampled for on-screen text at most this often and this many times. */
const VIDEO_TEXT_GAP_SECONDS = 1;
const VIDEO_TEXT_FRAMES = 40;
/** Footage with no writing in it still yields a few stray characters; below this confidence they are dropped. */
const VIDEO_TEXT_MIN_CONFIDENCE = 35;

/** Pictures are handed over as pixels, never as bitmaps a canvas holds, which is how unpdf opens a document it reads pictures from. */
const PICTURE_OPTIONS = { isOffscreenCanvasSupported: false, isImageDecoderSupported: false };

/** A PDF opened for reading: opened once, then asked for its text, its pages' facts and their pictures. */
type PdfDocument = Awaited<ReturnType<(typeof import('unpdf'))['getDocumentProxy']>>;

/** The largest picture painted on a PDF page: for a scanned document, the scan itself. */
export async function pdfPageImage(bytes: Buffer, page: number): Promise<Buffer | null> {
  return (await pdfPageScan(bytes, page))?.image ?? null;
}

/** The picture a scanned page is made of, with its size in pixels. The same picture OCR reads. */
export async function pdfPageScan(
  bytes: Buffer,
  page: number,
): Promise<{ image: Buffer; width: number; height: number } | null> {
  const { getDocumentProxy, registerImageDecoders } = await import('unpdf');
  registerImageDecoders();
  const pdf = await getDocumentProxy(new Uint8Array(bytes), PICTURE_OPTIONS);
  try {
    return await pdfPageScanIn(pdf, page);
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** `pdfPageScan` for a document already open, so that reading many pages parses the file once. */
export async function pdfPageScanIn(
  pdf: PdfDocument,
  page: number,
): Promise<{ image: Buffer; width: number; height: number } | null> {
  const { extractImages } = await import('unpdf');
  const images = await extractImages(pdf, page, { format: 'rgba' });
  const best = images.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (!best || best.width * best.height < 200 * 200) return null;
  return { image: encodePng(best.width, best.height, onWhite(best.data), 6), width: best.width, height: best.height };
}

/**
 * Where the picture a scanned page is made of sits on each of `pages` (from 1), in the page's own coordinates: the
 * same picture `pdfPageScan` hands to OCR, so a word's place in the picture can be carried to its place on the page.
 * A page with no such picture, or whose drawing instructions cannot be read, is left out.
 */
export async function pdfPicturePlacements(bytes: Buffer, pages: number[]): Promise<Map<number, Matrix>> {
  const pictures = await pdfPagePictures(bytes, pages);
  return new Map([...pictures].map(([n, p]) => [n, p.placement]));
}

/**
 * The same, with the box of each page that a reader shows and the page's turn: what is needed to say where a place
 * in the picture is on the page as shown (`wordsAsShown`).
 */
export async function pdfPagePictures(bytes: Buffer, pages: number[]): Promise<Map<number, PagePicture>> {
  const { getDocumentProxy, getResolvedPDFJS, registerImageDecoders } = await import('unpdf');
  registerImageDecoders();
  const pdf = await getDocumentProxy(new Uint8Array(bytes), PICTURE_OPTIONS);
  const placed = new Map<number, PagePicture>();
  try {
    const { OPS } = await getResolvedPDFJS();
    for (const n of pages) {
      const seen = await pdf
        .getPage(n)
        .then(async (page) => ({
          facts: pictureFacts(await page.getOperatorList(), OPS, page.view),
          view: [...page.view],
          rotate: page.rotate,
        }))
        .catch(() => null);
      if (seen?.facts.placement)
        placed.set(n, { placement: seen.facts.placement, view: seen.view, rotate: seen.rotate });
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
  return placed;
}

/**
 * A picture's pixels as they look on a white page. A scan stored as an image mask (a stencil of the text, often
 * JBIG2) comes out black where it paints and see-through elsewhere, and its see-through pixels are black with no
 * opacity: OCR, and the conversions a picture goes through before a model sees it, drop the opacity and read a black
 * page. Painted onto white, it reads as it prints.
 */
export function onWhite(rgba: Uint8Array): Uint8Array {
  let clear = false;
  for (let i = 3; i < rgba.length; i += 4)
    if (rgba[i] !== 255) {
      clear = true;
      break;
    }
  if (!clear) return rgba;
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    const white = 255 * (255 - a);
    out[i] = Math.round((rgba[i] * a + white) / 255);
    out[i + 1] = Math.round((rgba[i + 1] * a + white) / 255);
    out[i + 2] = Math.round((rgba[i + 2] * a + white) / 255);
    out[i + 3] = 255;
  }
  return out;
}

export class UnsupportedDocument extends Error {
  /** The document is protected with a password to open: nothing in it can be read until that password is given. */
  readonly password: boolean;
  /** Why it has no text, when that is a reason the app acts on; the message is only for a person to read. */
  readonly kind: SkipKind | undefined;

  constructor(message: string, options?: { cause?: unknown; password?: boolean; kind?: SkipKind }) {
    super(message, options);
    this.password = options?.password === true;
    this.kind = options?.kind;
  }
}

/** Why a Word document or workbook could not be read, saying whether a password would open it. */
const unreadable = (err: unknown) =>
  new UnsupportedDocument(errorText(err), { cause: err, password: err instanceof PasswordProtected });

/** The streams of a compound file that may hold a document saved with a password to open; null when it is not one, or is damaged (its reader says how). */
function lockable(bytes: Buffer): Map<string, Buffer> | null {
  if (!isCompoundFile(bytes)) return null;
  try {
    return compoundStreams(bytes, (what) => new Error(what));
  } catch {
    return null;
  }
}

/**
 * A Word document or workbook as its reader takes it. One saved with a password to open is opened here, with the
 * first of `passwords` that fits, before any reader sees it: no reader knows of passwords, only whether what it is
 * handed is still protected.
 */
function office(bytes: Buffer, passwords: readonly string[] = []): OfficeFile {
  const streams = passwords.length > 0 ? lockable(bytes) : null;
  return streams ? openProtected(streams, passwords) : bytes;
}

/** Whether `password` opens a Word document or workbook that was saved with a password to open. */
export function passwordOpens(bytes: Buffer, password: string): boolean {
  const streams = lockable(bytes);
  return streams !== null && openProtected(streams, [password]) !== streams;
}

const TEXT_EXT = new Set([
  '.txt',
  '.md',
  '.csv',
  '.tsv',
  '.json',
  '.xml',
  '.html',
  '.htm',
  '.log',
  '.yaml',
  '.yml',
  '.ini',
  '.sql',
]);
const MAX_SNIFFED_TEXT_BYTES = 5 * 1024 * 1024;

/**
 * Whether a file of unknown type is text: valid UTF-8 with no NUL bytes and almost no control
 * characters. That covers source code, scripts, configuration and logs under any name.
 */
export function looksLikeText(bytes: Buffer): boolean {
  if (bytes.length === 0 || bytes.length > MAX_SNIFFED_TEXT_BYTES) return false;
  const sample = bytes.subarray(0, 64 * 1024);
  if (sample.includes(0)) return false;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(
      bytes.length > sample.length ? sample.subarray(0, sample.length - 4) : sample,
    );
  } catch {
    return false;
  }
  const control = text.replace(/[\t\n\r\x20-\uffff]/g, '').length;
  return control / Math.max(1, text.length) < 0.01;
}
const SECTION_CHARS = 3000;

/** Split text on line boundaries into sections of roughly `max` characters so citations can point at a small span. */
export function splitSections(text: string, max = SECTION_CHARS): string[] {
  const sections: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (current.length > 0 && current.length + line.length + 1 > max) {
      sections.push(current);
      current = '';
    }
    current += current.length > 0 ? `\n${line}` : line;
    while (current.length > max * 2) {
      sections.push(current.slice(0, max));
      current = current.slice(max);
    }
  }
  if (current.length > 0 || sections.length === 0) sections.push(current);
  return sections;
}

/** How many pages' facts are worked out at once: the pages' drawing instructions are read by one worker, so a few ahead keep it busy. */
const FACT_BATCH = 8;

/** A page chosen to be read, and by which rule. */
interface PageJob {
  page: number;
  reading: PageReading;
}

/** The grids of the pages that have tables, and how many each has, as a result of reading takes them. */
function tablesOf(grids: Record<number, PageTable[]>): Pick<ReadPages, 'grids' | 'tables'> {
  const pages = Object.keys(grids).map(Number);
  if (pages.length === 0) return {};
  return { grids, tables: Object.fromEntries(pages.map((n) => [n, grids[n].length])) };
}

/** What the recognizer made of one page, with the picture's size the words are placed on. */
export interface PageRead {
  text: string;
  confidence: number;
  lines: ScanWord[][];
  size: { width: number; height: number };
}

/**
 * A PDF's pages, each as its own text, with the pages that are pictures of text read by the recognizer instead or as
 * well. The file is opened once and every page's text, facts and picture come from that. Which pages are read, and
 * how a page's text is put together from the file's and the recognizer's, is explained where it is decided below.
 */
async function pdfPages(bytes: Buffer, options: ExtractOptions): Promise<ReadPages> {
  const { extractText, getDocumentProxy, getResolvedPDFJS, registerImageDecoders } = await import('unpdf');
  // Before the pages' drawing instructions are read: a scan's picture that needs a decoder (a fax's JBIG2, a JPEG 2000)
  // is decoded as they are read, and one read before the decoders are known stays undecoded for good.
  registerImageDecoders();
  const pdf = await getDocumentProxy(new Uint8Array(bytes), PICTURE_OPTIONS);
  try {
    const { text } = await extractText(pdf, { mergePages: false });
    const read = options.ocr;
    if (!read) return { unit: 'page', pages: text };
    const { OPS } = await getResolvedPDFJS();

    // Which pages are read: those with a picture, and a reason (see readingRule).
    const jobs: PageJob[] = [];
    for (let first = 1; first <= text.length; first += FACT_BATCH) {
      const batch = Array.from({ length: Math.min(FACT_BATCH, text.length - first + 1) }, (_, k) => first + k);
      const facts = await Promise.all(
        batch.map(async (n) => {
          const chars = text[n - 1].trim().length;
          try {
            const page = await pdf.getPage(n);
            const seen = pictureFacts(await page.getOperatorList(), OPS, page.view);
            const score = seen.hasPicture ? suspectTextLayer(text[n - 1]) : null;
            return { chars, ...seen, score };
          } catch {
            // Its drawing instructions could not be read: a page with little text is still tried, as it always was.
            return { chars, hasPicture: true, coverage: 0, hiddenText: false, score: null };
          }
        }),
      );
      batch.forEach((n, k) => {
        const reading = readingRule(facts[k]);
        if (reading) jobs.push({ page: n, reading });
      });
    }

    // Every page with a picture is read, several at once, as many as there are recognizers to read them, each put
    // back on its own page. Only one page's picture is in hand per recognizer at a time, and each page read is kept
    // (`kept`) as it is read, so a reading that stops part way goes on from there and a page is never read twice.
    const done = new Map<number, PageRead>();
    let next = 0;
    let readSoFar = 0;
    const total = jobs.length;
    for (const job of jobs) {
      const had = options.kept?.get(job.page);
      if (had) done.set(job.page, had);
    }
    readSoFar = done.size;
    if (total > 0) options.onOcr?.(readSoFar, total);
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        if (done.has(job.page)) continue;
        const scan = await pdfPageScanIn(pdf, job.page).catch(() => null);
        if (!scan) {
          // No picture to read after all: counted, so the count still reaches the total.
          options.onOcr?.((readSoFar += 1), total);
          continue;
        }
        const size = { width: scan.width, height: scan.height };
        const got = await read(scan.image, size);
        const page: PageRead = { text: got.text, confidence: got.confidence, lines: got.lines ?? [], size };
        options.kept?.put(job.page, page);
        options.onOcr?.((readSoFar += 1), total);
        done.set(job.page, page);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, options.parallel ?? 1) }, worker));

    // A reading is used when it found words and, on a page whose own text is set aside, is sure enough of them to
    // stand in for it: a poor reading is not allowed to replace text that may be better.
    const used = new Map<number, PageJob>();
    for (const job of jobs) {
      const got = done.get(job.page);
      if (!got?.text.trim()) continue;
      if (job.reading.rule !== 'short' && got.confidence < LOW_OCR_CONFIDENCE) continue;
      used.set(job.page, job);
    }
    // Headers, footers and stamps are found across the pages that were read, in order.
    const order = [...used.keys()];
    const layouts = new Map<number, PageLayout>();
    tagPages(order.map((n) => done.get(n)!.lines)).forEach((layout, k) => layouts.set(order[k], layout));

    const pages = [...text];
    const ocr: Record<number, number> = {};
    const own: Record<number, { text: string; reasons: string[] }> = {};
    const words: Record<number, ScanWord[][]> = {};
    const grids: Record<number, PageTable[]> = {};
    for (const [n, job] of used) {
      const got = done.get(n)!;
      const ownText = text[n - 1].trim();
      const short = job.reading.rule === 'short';
      const page = readPage({
        reading: got.text,
        layout: got.lines.length > 0 ? layouts.get(n)! : null,
        size: got.size,
        keptOwn: short ? ownText : '',
      });
      pages[n - 1] = page.text;
      if (page.tables.length > 0) grids[n] = page.tables;
      ocr[n] = got.confidence;
      if (got.lines.length > 0) words[n] = got.lines;
      if (!short && ownText) own[n] = { text: ownText, reasons: job.reading.reasons };
    }
    return {
      unit: 'page',
      pages,
      ...(Object.keys(ocr).length > 0 ? { ocr } : {}),
      ...(Object.keys(own).length > 0 ? { own } : {}),
      ...(Object.keys(words).length > 0 ? { words } : {}),
      ...tablesOf(grids),
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

export async function extractPages(bytes: Buffer, fileName: string, options: ExtractOptions = {}): Promise<ReadPages> {
  const ext = path.extname(fileName).toLowerCase();

  if (ext === '.pdf') return pdfPages(bytes, options);

  if (IMAGE_EXT.has(ext)) {
    if (!options.ocr) throw new UnsupportedDocument('Reading text from images is not available here.');
    let read: Awaited<ReturnType<NonNullable<ExtractOptions['ocr']>>>;
    const size = imageSize(bytes);
    try {
      options.onOcr?.(0, 1);
      read = await options.ocr(bytes, size ?? undefined);
      options.onOcr?.(1, 1);
    } catch (err) {
      throw new UnsupportedDocument(
        `The image could not be read for text (${errorText(err)}). Use inspect_metadata or view_image instead.`,
      );
    }
    // One page: only a stamp or sticker can be told apart from the rest (a running header needs three pages).
    const lines = read.lines ?? [];
    const layout = lines.length > 0 ? tagPages([lines])[0] : null;
    const page = readPage({ reading: read.text, layout, size, keptOwn: '' });
    return {
      unit: 'page',
      pages: [page.text],
      ocr: { 1: read.confidence },
      ...(lines.length > 0 ? { words: { 1: lines } } : {}),
      ...tablesOf(page.tables.length > 0 ? { 1: page.tables } : {}),
    };
  }

  if (VIDEO_EXT.has(ext)) {
    const { video, ocr } = options;
    if (!video || !ocr) {
      throw new UnsupportedDocument(
        'This is a video. It was acquired and hashed, and inspect_metadata reports its recording details, but its pictures cannot be examined here.',
      );
    }
    let sampled;
    try {
      sampled = await withVideo(video, bytes, fileName, async (v) =>
        v.frames(spreadTimes(0, v.info.duration, VIDEO_TEXT_FRAMES, VIDEO_TEXT_GAP_SECONDS), 1280),
      );
    } catch (err) {
      throw new UnsupportedDocument(errorText(err));
    }
    const pages: string[] = [];
    const confidence: Record<number, number> = {};
    for (const [i, frame] of sampled.entries()) {
      const read = await ocr(frame.jpeg).catch(() => ({ text: '', confidence: 0 }));
      const text =
        read.confidence >= VIDEO_TEXT_MIN_CONFIDENCE && read.text.replace(/\s/g, '').length >= 4 ? read.text : '';
      pages.push(text);
      if (text) confidence[i + 1] = read.confidence;
    }
    return { unit: 'frame', pages, ocr: confidence, times: sampled.map((f) => f.time) };
  }

  if (['.xlsx', '.xlsm', '.xls', '.ods'].includes(ext)) {
    const { readWorkbook } = await import('./spreadsheet');
    try {
      return { unit: 'sheet', pages: await readWorkbook(office(bytes, options.passwords)) };
    } catch (err) {
      throw unreadable(err);
    }
  }

  // Email: a message (.eml, Outlook's .msg) or a mailbox of them (.mbox), each as its headers and then its body.
  if (ext === '.eml' || ext === '.msg' || ext === '.mbox') {
    const { emailPages } = await import('./email/read');
    try {
      return emailPages(bytes, ext);
    } catch (err) {
      throw new UnsupportedDocument(errorText(err), { cause: err });
    }
  }

  // A ZIP archive reads as the list of the files in it; each file is unpacked as a document of its own as it is read.
  // Only ".zip" is an archive: Word documents and workbooks are ZIP containers too, and are read above and below.
  if (ext === '.zip') {
    const { archiveListing, NotAnArchive, unpackArchive } = await import('./forensics/zip');
    try {
      const entries = await unpackArchive(bytes, options.archive?.depth ?? 1, options.archive?.onFile);
      return { unit: 'section', pages: archiveListing(path.basename(fileName), entries) };
    } catch (err) {
      // A file that fails to unpack is listed, not thrown: what is thrown is about the archive's own list of files.
      throw new UnsupportedDocument(
        err instanceof NotAnArchive ? err.message : `The archive is damaged: its list of files cannot be read.`,
        { cause: err },
      );
    }
  }

  // A Word 97–2003 document; a ".doc" that is really text (HTML or RTF saved under that name) is read as text below.
  if (ext === '.doc' && isCompoundFile(bytes)) {
    const { readDoc } = await import('./doc');
    try {
      return { unit: 'section', pages: splitSections(readDoc(office(bytes, options.passwords))) };
    } catch (err) {
      throw unreadable(err);
    }
  }

  // PowerPoint: a slide to a unit, with its speaker notes and comments.
  if (['.pptx', '.pptm', '.ppsx', '.ppsm'].includes(ext)) {
    const { readPptx } = await import('./pptx');
    try {
      return { unit: 'slide', pages: await readPptx(office(bytes, options.passwords)) };
    } catch (err) {
      throw unreadable(err);
    }
  }
  if ((ext === '.ppt' || ext === '.pps') && isCompoundFile(bytes)) {
    const { readPpt } = await import('./ppt');
    try {
      return { unit: 'slide', pages: readPpt(office(bytes, options.passwords)) };
    } catch (err) {
      throw unreadable(err);
    }
  }

  if (ext === '.docx' || ext === '.docm') {
    const { readDocx } = await import('./docx');
    try {
      return { unit: 'section', pages: splitSections(await readDocx(office(bytes, options.passwords))) };
    } catch (err) {
      throw unreadable(err);
    }
  }

  // Known text formats, and anything else that turns out to be text: scripts, source code, configuration.
  if (TEXT_EXT.has(ext) || looksLikeText(bytes)) {
    const text = bytes.toString('utf8');
    // A WhatsApp chat export is cut between its messages, never inside one; its text is the file's all the same.
    const chat = ext === '.txt' ? recognizeChat(text) : null;
    return { unit: 'section', pages: chat ? chatSections(text, chat) : splitSections(text) };
  }

  if (AUDIO_EXT.has(ext)) {
    throw new UnsupportedDocument(
      'This is a sound recording. It was acquired and hashed. Its speech is not text until it is written out: use transcribe_speech, then read the transcript it makes.',
    );
  }

  throw new UnsupportedDocument(
    `Text extraction is not supported for "${ext || 'files without an extension'}". ` +
      'Supported: PDF (including scans), Word (DOCX, DOC), PowerPoint (PPTX, PPT), Excel and OpenDocument workbooks (XLSX, XLS, ODS), email (EML, MSG, MBOX), ZIP archives, images, videos, and any plain-text file such as source code, scripts and logs. The file was still acquired and hashed; inspect_metadata still works on it.',
    { kind: 'unsupported-type' },
  );
}

/** Normalization applied to both sides before checking that a quote appears in a page. */
export function normalizeForMatch(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export const isMarkdownName = (name: string) => /\.(md|markdown)$/i.test(name);

/**
 * The words of Markdown as it reads once formatted: the marks that only shape it (heading hashes,
 * list bullets, emphasis, code ticks, link targets, table pipes) taken out, the words left as they are.
 */
export function markdownText(md: string): string {
  return md
    .replace(/^ {0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/gm, '')
    .replace(/^ {0,3}([-*_]\s*){3,}$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|`+)(?=\S)([^]*?\S)\1/g, '$2')
    .replace(TABLE_RULE_ROW, '')
    .replace(TABLE_PIPE, ' ');
}

/** The row of dashes under a Markdown table's heading. */
const TABLE_RULE_ROW = /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/gm;
/** A table written as Markdown: its heading's row of dashes between pipes. */
const WRITTEN_TABLE = /^\|(?: ?---+ ?\|)+$/m;
/** A pipe between cells, or one written \| inside a cell. */
const TABLE_PIPE = /\\?\|/g;

/**
 * Markdown tables read as the words of their cells: the pipes and the row of dashes under the heading turned to
 * spaces. A table the recognizer's text carries is written that way, and a quote may run across the cells of a row.
 */
function withoutTablePipes(text: string): string {
  return text.replace(TABLE_RULE_ROW, '').replace(TABLE_PIPE, ' ');
}

/** The lines the recognizer's headers, footers and stamps are written as, after a page's body. */
const TAG_LINE = /^\[(?:header|footer)\] |^\[stamp: ".*"\]$/;

/** What a tagged line says, and what kind of line it is, or null for a line of the body. */
const TAG_PARTS = /^\[(header|footer)\] (.*)$|^\[stamp: "(.*)"\]$/;

/**
 * Whether a quote runs from one part of a scanned page into the next in the order the words are laid over the page:
 * a header's words, then the body's, then a footer's. The page's text writes the body first and the tagged lines
 * after it, so such a selection is not one run of the text, but each of its parts is: the first is the end of a
 * header (or of the body), the ones between are whole lines, and the last is the start of the line (or the body)
 * it ends in. A stamp may stand before the body or after it, as it sits on the page, or not be in the quote. A quote whose parts are not
 * found like that, or in that order, is not accepted.
 */
function acrossTaggedLines(pageText: string, quote: string): boolean {
  const body: string[] = [];
  const before: string[] = [];
  const after: string[] = [];
  const stamps: string[] = [];
  for (const line of pageText.split('\n')) {
    const m = TAG_PARTS.exec(line);
    if (!m) body.push(line);
    else if (m[1] === 'header') before.push(normalizeForMatch(m[2]));
    else if (m[1] === 'footer') after.push(normalizeForMatch(m[2]));
    else stamps.push(normalizeForMatch(m[3]));
  }
  if (before.length + after.length + stamps.length === 0) return false;
  const middle = normalizeForMatch(body.join('\n'));
  // Where each stamp sits is not in the text: it is tried before the body, after it, and out of the way of the quote.
  const placed = stamps.slice(0, MAX_STAMPS);
  for (let where = 0; where < 3 ** placed.length; where++) {
    const at = (k: number) => Math.floor(where / 3 ** k) % 3;
    const first = [...before, ...placed.filter((_, k) => at(k) === 0)];
    const last = [...placed.filter((_, k) => at(k) === 1), ...after];
    if (partsInOrder([...first, middle, ...last], quote)) return true;
  }
  return false;
}

/** Stamps beyond this many on one page are not tried in every place. */
const MAX_STAMPS = 4;

/** Whether `quote` is the end of one of the `units`, whole units after it, and the start of a later one. */
function partsInOrder(units: string[], quote: string): boolean {
  for (let a = 0; a < units.length - 1; a++) {
    if (units[a] === '') continue;
    // The first part ends where its unit does, and ends a word of the quote.
    for (let at = quote.indexOf(' '); at > 0; at = quote.indexOf(' ', at + 1)) {
      if (!units[a].endsWith(quote.slice(0, at))) continue;
      let rest = quote.slice(at + 1);
      for (let b = a + 1; b < units.length && rest !== ''; b++) {
        if (units[b] !== '' && units[b].startsWith(rest)) return true;
        // Not the last part: the whole unit, then a space, then the rest.
        if (units[b] === '' || !rest.startsWith(`${units[b]} `)) break;
        rest = rest.slice(units[b].length + 1);
      }
    }
  }
  return false;
}

/** A hyphen at the end of a line, with the break after it: a word split across two lines. */
const LINE_END_HYPHEN = /[-\u00ad\u2010\u2011][ \t]*\r?\n[ \t]*/g;

/**
 * A quote is found in the text as stored, or, in a Markdown file, in the words as they read once formatted. A page
 * that was read by the recognizer is also tried without the header, footer and stamp lines written after its body,
 * and a quote running across a line that ends in a hyphen is found whether the quote joins the word, keeps the
 * hyphen or spaces it: "court mandated", "court-mandated" and "courtmandated" all match "court-" ending one line
 * and "mandated" starting the next. A quote written as a table's row, with pipes, is its words, found on a page that
 * has them as lines. A quote that runs from a header into the body, or from the body into a footer,
 * is found too: that is the order the page's words are laid down in, though the text writes them after the body. The
 * text itself is kept as printed.
 */
export function quoteAppears(pageText: string, quote: string, markdown = false, dismissed: string[] = []): boolean {
  const q = normalizeForMatch(quote);
  if (q.length === 0) return false;
  if (normalizeForMatch(pageText).includes(q)) return true;
  // A quote of a table's row, with its pipes, is the words of the row: found on a page that reads them as lines too.
  if (q.includes('|')) {
    const bare = normalizeForMatch(withoutTablePipes(quote));
    if (bare !== '' && normalizeForMatch(withoutTablePipes(pageText)).includes(bare)) return true;
  }
  // A table a person said is not one is no longer written as a table, and a quote of it as it was written still holds.
  if (dismissed.some((table) => quoteAppears(table, quote, markdown))) return true;
  if (markdown && normalizeForMatch(markdownText(pageText)).includes(q)) return true;
  // A table the recognizer's page carries is written with pipes between its cells; a quote may run across them.
  if (WRITTEN_TABLE.test(pageText) && normalizeForMatch(withoutTablePipes(pageText)).includes(q)) return true;
  const lines = pageText.split('\n');
  const body = lines.some((l) => TAG_LINE.test(l)) ? lines.filter((l) => !TAG_LINE.test(l)).join('\n') : null;
  for (const text of body === null ? [pageText] : [pageText, body]) {
    // On a court transcript page, a quote running across lines is found without the line numbers between them.
    const bare = withoutLineNumbers(text);
    for (const t of bare === null ? [text] : [text, bare]) {
      if (t !== pageText && normalizeForMatch(t).includes(q)) return true;
      for (const joined of ['', '-', ' ']) {
        const spelled = t.replace(LINE_END_HYPHEN, joined);
        if (spelled === t) break;
        if (normalizeForMatch(spelled).includes(q)) return true;
      }
    }
  }
  // A selection that began in a header, or ran on into a footer, is read in the order the words are on the page.
  return acrossTaggedLines(pageText, q);
}
