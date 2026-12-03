import path from 'node:path';
import { spreadTimes, type VideoOpener, withVideo } from './forensics/video';
import { withoutLineNumbers } from './forensics/transcript';
import { SCAN_TEXT_CHARS, errorText } from '../shared/text';
import { openProtected, PasswordProtected } from './offcrypto';
import { compoundStreams, isCompoundFile, type OfficeFile } from './cfb';

export type TextUnit = 'page' | 'section' | 'frame' | 'sheet' | 'message';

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
  /** Videos only: times[i] is the moment, in seconds, that pages[i] was sampled at. */
  times?: number[];
}

export interface ExtractOptions {
  /** Reads the text in a PNG or JPEG. Without it, images and scanned pages are not readable. */
  ocr?(image: Buffer): Promise<{ text: string; confidence: number }>;
  /** How many scanned pages of one document `ocr` may be given at once: as many as it reads side by side. */
  parallel?: number;
  /** Told how many scanned pages or pictures `ocr` will read, and again as each is read. */
  onOcr?(done: number, total: number): void;
  /** Decodes videos into still pictures. Without it, the text shown in a video is not readable. */
  video?: VideoOpener;
  /**
   * Passwords that may open a Word document or workbook saved with a password to open, tried in turn. Without the
   * one that opens it, nothing in such a document is read.
   */
  passwords?: readonly string[];
}

export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']);
/** Sound recordings: read only once their speech has been written out (see forensics/speech.ts). */
export const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.weba']);
export const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi']);
const MAX_OCR_PAGES = 300;
/** Videos are sampled for on-screen text at most this often and this many times. */
const VIDEO_TEXT_GAP_SECONDS = 1;
const VIDEO_TEXT_FRAMES = 40;
/** Footage with no writing in it still yields a few stray characters; below this confidence they are dropped. */
const VIDEO_TEXT_MIN_CONFIDENCE = 35;

/** The largest picture painted on a PDF page: for a scanned document, the scan itself. */
export async function pdfPageImage(bytes: Buffer, page: number): Promise<Buffer | null> {
  return (await pdfPageScan(bytes, page))?.image ?? null;
}

/** The picture a scanned page is made of, with its size in pixels. The same picture OCR reads. */
export async function pdfPageScan(
  bytes: Buffer,
  page: number,
): Promise<{ image: Buffer; width: number; height: number } | null> {
  const { extractImages } = await import('unpdf');
  const images = await extractImages(new Uint8Array(bytes), page, { format: 'png' } as never);
  const best = images.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  return best && best.width * best.height >= 200 * 200
    ? { image: Buffer.from(best.data), width: best.width, height: best.height }
    : null;
}

export class UnsupportedDocument extends Error {
  /** The document is protected with a password to open: nothing in it can be read until that password is given. */
  readonly password: boolean;

  constructor(message: string, options?: { cause?: unknown; password?: boolean }) {
    super(message, options);
    this.password = options?.password === true;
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

export async function extractPages(
  bytes: Buffer,
  fileName: string,
  options: ExtractOptions = {},
): Promise<ExtractedText> {
  const ext = path.extname(fileName).toLowerCase();

  if (ext === '.pdf') {
    const { extractText } = await import('unpdf');
    const { text } = await extractText(new Uint8Array(bytes), { mergePages: false });
    const ocr: Record<number, number> = {};
    if (options.ocr) {
      const read = options.ocr;
      // Scanned pages, in order, up to the first MAX_OCR_PAGES with a picture: read several at once, as many as
      // there are recognizers to read them, each put back on its own page.
      const scanned = text.map((t, i) => i).filter((i) => text[i].trim().length < SCAN_TEXT_CHARS);
      let next = 0;
      let taken = 0;
      let readSoFar = 0;
      const total = Math.min(scanned.length, MAX_OCR_PAGES);
      if (total > 0) options.onOcr?.(0, total);
      const worker = async () => {
        while (next < scanned.length && taken < MAX_OCR_PAGES) {
          const i = scanned[next++];
          const image = await pdfPageImage(bytes, i + 1).catch(() => null);
          if (!image) continue;
          if (taken >= MAX_OCR_PAGES) return;
          taken += 1;
          const got = await read(image);
          options.onOcr?.((readSoFar += 1), total);
          if (got.text.trim()) {
            // The page's own text (a stamp, a Bates number) stays, and the words on the picture follow it.
            const own = text[i].trim();
            text[i] = own ? `${own}\n${got.text}` : got.text;
            ocr[i + 1] = got.confidence;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, options.parallel ?? 1) }, worker));
    }
    return { unit: 'page', pages: text, ...(Object.keys(ocr).length > 0 ? { ocr } : {}) };
  }

  if (IMAGE_EXT.has(ext)) {
    if (!options.ocr) throw new UnsupportedDocument('Reading text from images is not available here.');
    let read: { text: string; confidence: number };
    try {
      options.onOcr?.(0, 1);
      read = await options.ocr(bytes);
      options.onOcr?.(1, 1);
    } catch (err) {
      throw new UnsupportedDocument(
        `The image could not be read for text (${errorText(err)}). Use inspect_metadata or view_image instead.`,
      );
    }
    return { unit: 'page', pages: [read.text], ocr: { 1: read.confidence } };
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

  // A Word 97–2003 document; a ".doc" that is really text (HTML or RTF saved under that name) is read as text below.
  if (ext === '.doc' && isCompoundFile(bytes)) {
    const { readDoc } = await import('./doc');
    try {
      return { unit: 'section', pages: splitSections(readDoc(office(bytes, options.passwords))) };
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
    return { unit: 'section', pages: splitSections(bytes.toString('utf8')) };
  }

  if (AUDIO_EXT.has(ext)) {
    throw new UnsupportedDocument(
      'This is a sound recording. It was acquired and hashed. Its speech is not text until it is written out: use transcribe_speech, then read the transcript it makes.',
    );
  }

  throw new UnsupportedDocument(
    `Text extraction is not supported for "${ext || 'files without an extension'}". ` +
      'Supported: PDF (including scans), Word (DOCX, DOC), Excel and OpenDocument workbooks (XLSX, XLS, ODS), images, videos, and any plain-text file such as source code, scripts and logs. The file was still acquired and hashed; inspect_metadata still works on it.',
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
    .replace(/^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|`+)(?=\S)([^]*?\S)\1/g, '$2')
    .replace(/\|/g, ' ');
}

/** A quote is found in the text as stored, or, in a Markdown file, in the words as they read once formatted. */
export function quoteAppears(pageText: string, quote: string, markdown = false): boolean {
  const q = normalizeForMatch(quote);
  if (q.length === 0) return false;
  if (normalizeForMatch(pageText).includes(q)) return true;
  if (markdown && normalizeForMatch(markdownText(pageText)).includes(q)) return true;
  // On a court transcript page, a quote running across lines is found without the line numbers between them.
  const bare = withoutLineNumbers(pageText);
  return bare !== null && normalizeForMatch(bare).includes(q);
}
