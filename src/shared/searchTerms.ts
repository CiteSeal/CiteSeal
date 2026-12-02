/**
 * A search term as a pattern. Letters match as typed (case is ignored by the caller's flags), and
 * a * stands for any run of letters or digits within one word, so "admi*" finds "admission" and
 * "admitted", and "*ology" finds "sociology".
 */
export function termPattern(term: string): string {
  return term
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\p{L}\\p{N}]*');
}

/** The words of a search, without the wildcards a cloud provider would read literally. */
export const withoutWildcards = (query: string) => query.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim();
