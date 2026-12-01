/** Small text helpers shared by the main process, the renderer and the audit log. */

/** The message of a thrown value, whatever was thrown. */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** "1 file", "3 files". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The first 12 characters of a hash, as shown to people. */
export const shortHash = (hash: string): string => `${hash.slice(0, 12)}…`;

/** At most `max` characters, then an ellipsis if anything was cut. */
export const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);
