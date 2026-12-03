import os from 'node:os';
import engData from '@tesseract.js-data/eng';
import { layoutNumberedLines, type PlacedLine } from './transcript';

type Box = { x0: number; y0: number; x1: number; y1: number };
type BlockLine = { words: { text: string; bbox: Box }[] };

/** The recognizer's lines, each with its non-empty words and their boxes in pixels. */
function placedLines(blocks: unknown): PlacedLine[] {
  const lines = ((blocks ?? []) as { paragraphs: { lines: BlockLine[] }[] }[]).flatMap((b) =>
    b.paragraphs.flatMap((p) => p.lines),
  );
  return lines
    .map((l) => ({
      words: l.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), ...w.bbox })),
    }))
    .filter((l) => l.words.length > 0);
}

export interface OcrResult {
  text: string;
  /** 0 to 100, as reported by the recognizer. */ confidence: number;
}
export type Ocr = (image: Buffer) => Promise<OcrResult>;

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
    const { createWorker } = await import('tesseract.js');
    return createWorker('eng', 1, { langPath: engData.langPath, gzip: engData.gzip, cacheMethod: 'none' });
  },
  async (w) => {
    await w.terminate();
  },
  OCR_WORKERS,
);

/**
 * Reads the text in an image on this computer. The recognizer and its English
 * language data ship with the app, so the image is not sent anywhere.
 */
export const localOcr: Ocr = (image) =>
  pool.run(async (w) => {
    const { data } = await w.recognize(image, {}, { text: true, blocks: true });
    // A transcript page's margin line numbers are put back beside the lines they number.
    const numbered = layoutNumberedLines(placedLines(data.blocks));
    return { text: (numbered ?? data.text).trim(), confidence: Math.round(data.confidence) };
  });

/** A word read from a scan, with its box as fractions of the picture's width and height. */
export interface OcrWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export type OcrWords = (image: Buffer, size: { width: number; height: number }) => Promise<OcrWord[][]>;

/**
 * Reads a scan word by word, keeping where each word sits, so the page can carry selectable text.
 * Lines are kept apart. The same recognizer and picture as the page's text, so the words match it.
 */
export const localOcrWords: OcrWords = (image, size) =>
  pool.run(async (w) => {
    const { data } = await w.recognize(image, {}, { blocks: true });
    type Line = { words: { text: string; bbox: Box }[] };
    const lines = ((data.blocks ?? []) as { paragraphs: { lines: Line[] }[] }[]).flatMap((b) =>
      b.paragraphs.flatMap((p) => p.lines),
    );
    return lines
      .map((l) =>
        l.words
          .filter((w2) => w2.text.trim())
          .map((w2) => ({
            text: w2.text.trim(),
            x0: w2.bbox.x0 / size.width,
            y0: w2.bbox.y0 / size.height,
            x1: w2.bbox.x1 / size.width,
            y1: w2.bbox.y1 / size.height,
          })),
      )
      .filter((l) => l.length > 0);
  });

/** Start the recognizer now, so the first scanned page someone opens does not wait for it. */
export function warmOcr(): void {
  pool.warm();
}

export async function stopOcr(): Promise<void> {
  await pool.close();
}
