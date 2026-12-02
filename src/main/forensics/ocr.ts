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
let worker: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/**
 * Reads the text in an image on this computer. The recognizer and its English
 * language data ship with the app, so the image is not sent anywhere.
 */
export const localOcr: Ocr = (image) => {
  const run = async (): Promise<OcrResult> => {
    worker ??= (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('eng', 1, { langPath: engData.langPath, gzip: engData.gzip, cacheMethod: 'none' });
    })();
    const { data } = await (await worker).recognize(image, {}, { text: true, blocks: true });
    // A transcript page's margin line numbers are put back beside the lines they number.
    const numbered = layoutNumberedLines(placedLines(data.blocks));
    return { text: (numbered ?? data.text).trim(), confidence: Math.round(data.confidence) };
  };
  // One recognition at a time: the recognizer is a single worker and pages are large.
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
};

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
export const localOcrWords: OcrWords = (image, size) => {
  const run = async (): Promise<OcrWord[][]> => {
    worker ??= (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('eng', 1, { langPath: engData.langPath, gzip: engData.gzip, cacheMethod: 'none' });
    })();
    const { data } = await (await worker).recognize(image, {}, { blocks: true });
    type Box = { x0: number; y0: number; x1: number; y1: number };
    type Line = { words: { text: string; bbox: Box }[] };
    const lines = ((data.blocks ?? []) as { paragraphs: { lines: Line[] }[] }[]).flatMap((b) =>
      b.paragraphs.flatMap((p) => p.lines),
    );
    return lines
      .map((l) =>
        l.words
          .filter((w) => w.text.trim())
          .map((w) => ({
            text: w.text.trim(),
            x0: w.bbox.x0 / size.width,
            y0: w.bbox.y0 / size.height,
            x1: w.bbox.x1 / size.width,
            y1: w.bbox.y1 / size.height,
          })),
      )
      .filter((l) => l.length > 0);
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
};

/** Start the recognizer now, so the first scanned page someone opens does not wait for it. */
export function warmOcr(): void {
  worker ??= (async () => {
    const { createWorker } = await import('tesseract.js');
    return createWorker('eng', 1, { langPath: engData.langPath, gzip: engData.gzip, cacheMethod: 'none' });
  })();
  worker.catch(() => {
    worker = null;
  });
}

export async function stopOcr(): Promise<void> {
  const w = worker;
  worker = null;
  if (w) await (await w).terminate().catch(() => undefined);
}
