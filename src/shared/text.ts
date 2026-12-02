/** Small text helpers shared by the main process, the renderer and the audit log. */

/** The message of a thrown value, whatever was thrown. */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** "1 file", "3 files". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * A PDF page with less text than this, and a large picture on it, is read by OCR too. Court exhibits
 * are often scans with a short digital stamp ("DX002.0001", a case number), so a little text does
 * not mean the page has its words as text. The review screen applies the same rule.
 */
export const SCAN_TEXT_CHARS = 200;

/** Line breaks and spacing differ between renderings of the same words, so none of it counts when a quote is matched. */
export const squash = (text: string): string => text.normalize('NFKC').replace(/\s+/g, '');

/** The first 12 characters of a hash, as shown to people. */
export const shortHash = (hash: string): string => `${hash.slice(0, 12)}…`;

/** At most `max` characters, then an ellipsis if anything was cut. */
export const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);
