/** Small text helpers shared by the main process, the renderer and the audit log. */

/** The message of a thrown value, whatever was thrown. */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** "1 file", "3 files". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "Pages 3–5", or "Page 161" for one page: how a part's pages are named on screen and in its default title. */
export const pageRange = (from: number, to: number): string => (from === to ? `Page ${from}` : `Pages ${from}–${to}`);

/** Page numbers in runs, as "4, 9, 301–1116": every page named, however many there are. */
export const pageSpans = (pages: readonly number[]): string => {
  const runs: string[] = [];
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    runs.push(j > i ? `${sorted[i]}–${sorted[j]}` : `${sorted[i]}`);
    i = j + 1;
  }
  return runs.join(', ');
};

/** "pages 3 to 5", or "page 161": the same range inside a sentence. */
export const pagesInWords = (from: number, to: number): string =>
  from === to ? `page ${from}` : `pages ${from} to ${to}`;

/**
 * A PDF page with less text than this, and a large picture on it, is read by OCR too. Court exhibits
 * are often scans with a short digital stamp ("DX002.0001", a case number), so a little text does
 * not mean the page has its words as text. The review screen applies the same rule.
 */
export const SCAN_TEXT_CHARS = 200;

/**
 * Below this confidence (0 to 100), text read by OCR is more likely wrong than right: handwriting, a poor scan, or a
 * picture with little writing. The assistant is told to look at such a page itself, and a page of a PDF that carries
 * its own text keeps that text when the recognizer is this unsure of its reading.
 */
export const LOW_OCR_CONFIDENCE = 60;

/** The pages text recognition was unsure of (below LOW_OCR_CONFIDENCE), in page order. */
export const lowConfidencePages = (ocr: Record<number, number> | undefined): number[] =>
  Object.entries(ocr ?? {})
    .filter(([, c]) => c < LOW_OCR_CONFIDENCE)
    .map(([page]) => Number(page))
    .sort((a, b) => a - b);

/** Line breaks and spacing differ between renderings of the same words, so none of it counts when a quote is matched. */
export const squash = (text: string): string => text.normalize('NFKC').replace(/\s+/g, '');

/** The first 12 characters of a hash, as shown to people. */
export const shortHash = (hash: string): string => `${hash.slice(0, 12)}…`;

/** At most `max` characters, then an ellipsis if anything was cut. */
export const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);
