/** The most tags a highlight keeps. */
export const MAX_TAGS = 20;

/** A tag as it is kept: trimmed, in lower case, its spaces single, and not over 60 characters (as a file's tags are). */
export const cleanTag = (tag: string) => tag.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);

/** Tags as they are kept: each cleaned, none empty or given twice, in order, and no more than `MAX_TAGS`. */
export function cleanTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map(cleanTag).filter(Boolean))].sort().slice(0, MAX_TAGS);
}
