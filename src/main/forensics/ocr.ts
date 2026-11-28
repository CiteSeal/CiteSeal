import engData from '@tesseract.js-data/eng';

export interface OcrResult { text: string; /** 0 to 100, as reported by the recogniser. */ confidence: number }
export type Ocr = (image: Buffer) => Promise<OcrResult>;

type Worker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
let worker: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/**
 * Reads the text in an image on this computer. The recogniser and its English
 * language data ship with the app, so the image is not sent anywhere.
 */
export const localOcr: Ocr = (image) => {
  const run = async (): Promise<OcrResult> => {
    worker ??= (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('eng', 1, { langPath: engData.langPath, gzip: engData.gzip, cacheMethod: 'none' });
    })();
    const { data } = await (await worker).recognize(image);
    return { text: data.text.trim(), confidence: Math.round(data.confidence) };
  };
  // One recognition at a time: the recogniser is a single worker and pages are large.
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
};

export async function stopOcr(): Promise<void> {
  const w = worker;
  worker = null;
  if (w) await (await w).terminate().catch(() => undefined);
}
