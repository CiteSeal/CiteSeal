import os from 'node:os';
import path from 'node:path';
import engData from '@tesseract.js-data/eng';
import type { ScanWord } from '../../shared/types';
import { layoutNumberedLines, type PlacedLine } from './transcript';

type Box = { x0: number; y0: number; x1: number; y1: number };
type BlockLine = { words: { text: string; confidence: number; bbox: Box }[] };
/** A line as read, in the picture's own pixels: the words in order, each with its box and how sure the recognizer was of it. */
type PixelLine = { words: (PlacedLine['words'][number] & { confidence: number })[] };

/** The recognizer's lines, each with its non-empty words and their boxes in pixels. */
function placedLines(blocks: unknown): PixelLine[] {
  const lines = ((blocks ?? []) as { paragraphs: { lines: BlockLine[] }[] }[]).flatMap((b) =>
    b.paragraphs.flatMap((p) => p.lines),
  );
  return lines
    .map((l) => ({
      words: l.words
        .filter((w) => w.text.trim())
        .map((w) => ({ text: w.text.trim(), confidence: Math.round(w.confidence), ...w.bbox })),
    }))
    .filter((l) => l.words.length > 0);
}

/** A box edge as a fraction of the picture, to four places: a few hundredths of a pixel on a large scan. */
const fraction = (pixels: number, of: number) => Math.round((pixels / of) * 10_000) / 10_000;

/** The lines with each word's box as fractions of the picture's width and height, as the review screen places them. */
function scanLines(lines: PixelLine[], size: { width: number; height: number }): ScanWord[][] {
  return lines.map((l) =>
    l.words.map((w) => ({
      text: w.text,
      x0: fraction(w.x0, size.width),
      y0: fraction(w.y0, size.height),
      x1: fraction(w.x1, size.width),
      y1: fraction(w.y1, size.height),
      confidence: w.confidence,
    })),
  );
}

/**
 * How the recognizer is set up: the English model, how it splits a page into text, and the resolution it is told the
 * picture has. These were chosen by measuring, on scanned court exhibits and a laboratory report, against the
 * library's defaults (which split the page as one block of text and guess the resolution):
 * - automatic page segmentation finds columns and tables where the one-block default runs them together;
 * - telling it the picture is 300 dpi, whatever the file says, is what makes it find the cells of a table at all;
 * - the picture is read at its own pixels, never enlarged;
 * - the "best_int" model reads as accurately as the library's standard one at a third of the size.
 * They are set once for each recognizer when it starts, and are part of the engine's name below, so text read under
 * other settings is told apart on record. So is how a page's text is put together from the recognizer's words, since
 * that changes the text a page comes to: "page layout 2" was the second set of rules (see readpage.ts and tables.ts),
 * which writes short lines set across from each other, as in a caption, row by row, and does not make a grid of words
 * read with little confidence (a figure or a screenshot); "page layout 3" also writes a screenshot of a message
 * thread message by message, each under the side of the screen it is on (messageThread.ts).
 */
const MODEL_FOLDER = '4.0.0_best_int';
const READ_AS_DPI = 300;

/** The name of the recognizer and its settings, as written into evidence records and text versions. Never reworded. */
export const OCR_ENGINE = `tesseract.js 7, English (best_int), automatic segmentation, ${READ_AS_DPI} dpi, page layout 3`;

export interface OcrResult {
  text: string;
  /** 0 to 100, as reported by the recognizer. */ confidence: number;
  /** The words, line by line, with their boxes as fractions of the picture. Empty when the picture's size was not given. */
  lines: ScanWord[][];
}
/**
 * Reads one picture. `size` is the picture's width and height in pixels; with it, the words come back placed as
 * fractions of the picture, and without it only the text is returned.
 */
type Ocr = (image: Buffer, size?: { width: number; height: number }) => Promise<OcrResult>;

type Worker = Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>;

/**
 * Workers that each read one picture at a time, as many at once as there are workers. A worker is started when there
 * is work and none is free, up to `size`; the first stays, the others stop after `idleMs` with nothing to do, so the
 * memory each holds (a few hundred MB for the recognizer) comes back between jobs.
 */
export class WorkerPool<W> {
  private idle: W[] = [];
  private starting = 0;
  private waiting: { resolve(w: W): void; reject(err: unknown): void }[] = [];
  private timers = new Map<W, ReturnType<typeof setTimeout>>();
  private all = new Set<W>();
  constructor(
    private readonly create: () => Promise<W>,
    private readonly stop: (w: W) => Promise<void>,
    readonly size: number,
    private readonly idleMs = 60_000,
  ) {}

  /** How many workers are running now. */
  get workers(): number {
    return this.all.size;
  }

  /** Runs `job` on a free worker, starting one if none is and there is room. */
  async run<T>(job: (w: W) => Promise<T>): Promise<T> {
    const w = await this.take();
    try {
      return await job(w);
    } finally {
      this.give(w);
    }
  }

  private take(): Promise<W> {
    const free = this.idle.pop();
    if (free) {
      clearTimeout(this.timers.get(free));
      this.timers.delete(free);
      return Promise.resolve(free);
    }
    const got = new Promise<W>((resolve, reject) => this.waiting.push({ resolve, reject }));
    if (this.all.size + this.starting < this.size) this.start(true);
    return got;
  }

  /** Start a worker; one that cannot be started fails the oldest job waiting, if `failing`, rather than leave it waiting. */
  private start(failing: boolean): void {
    this.starting += 1;
    this.create().then(
      (w) => {
        this.starting -= 1;
        this.all.add(w);
        this.give(w);
      },
      (err) => {
        this.starting -= 1;
        if (failing) this.waiting.shift()?.reject(err);
      },
    );
  }

  private give(w: W): void {
    const next = this.waiting.shift();
    if (next) {
      next.resolve(w);
      return;
    }
    this.idle.push(w);
    // The first worker stays ready; the others stop when nothing has come for them in a while.
    if (this.all.size > 1)
      this.timers.set(
        w,
        setTimeout(() => {
          const at = this.idle.indexOf(w);
          if (at < 0 || this.all.size <= 1) return;
          this.idle.splice(at, 1);
          this.all.delete(w);
          this.timers.delete(w);
          void this.stop(w).catch(() => undefined);
        }, this.idleMs),
      );
  }

  /** Start one worker ahead of need, if none is. */
  warm(): void {
    if (!this.all.size && !this.starting) this.start(false);
  }

  async close(): Promise<void> {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    const all = [...this.all];
    this.all.clear();
    this.idle = [];
    await Promise.all(all.map((w) => this.stop(w).catch(() => undefined)));
  }
}

/**
 * How many pages are read at once: one worker a core beyond the first two, up to four. Each worker holds its own copy
 * of the recognizer, so this many pages are read side by side, across documents and within one.
 */
export const OCR_WORKERS = Math.max(1, Math.min(4, os.cpus().length - 2));

const pool = new WorkerPool<Worker>(
  async () => {
    const { createWorker, PSM } = await import('tesseract.js');
    const worker = await createWorker('eng', 1, {
      // The model folders sit side by side in the language package; the package's own path names the larger one.
      langPath: path.join(path.dirname(engData.langPath), MODEL_FOLDER),
      gzip: engData.gzip,
      cacheMethod: 'none',
    });
    // Once, as the worker starts: an empty value does not put a setting back, so none is ever changed later.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, user_defined_dpi: String(READ_AS_DPI) });
    return worker;
  },
  async (w) => {
    await w.terminate();
  },
  OCR_WORKERS,
);

/**
 * Reads the text in an image on this computer, once, with where each word sits. The recognizer and its English
 * language data ship with the app, so the image is not sent anywhere.
 */
export const localOcr: Ocr = (image, size) =>
  pool.run(async (w) => {
    const { data } = await w.recognize(image, {}, { text: true, blocks: true });
    const lines = placedLines(data.blocks);
    // A transcript page's margin line numbers are put back beside the lines they number.
    const numbered = layoutNumberedLines(lines);
    return {
      text: (numbered ?? data.text).trim(),
      confidence: Math.round(data.confidence),
      lines: size ? scanLines(lines, size) : [],
    };
  });

/** Start the recognizer now, so the first scanned page someone opens does not wait for it. */
export function warmOcr(): void {
  pool.warm();
}

export async function stopOcr(): Promise<void> {
  await pool.close();
}
