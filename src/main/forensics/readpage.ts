import type { ScanWord } from '../../shared/types';
import { stampOf, tagText, type PageLayout } from './layout';
import { layoutNumberedLines } from './transcript';

/** What a page's text is made of once the recognizer has read it. */
export interface ReadPageInput {
  /** What the recognizer returned for the page, as it wrote it (with a transcript's line numbers put back in place). */
  reading: string;
  /** The page's lines after headers, footers and stamps were taken out; null when the reading came without words. */
  layout: PageLayout | null;
  /** The picture's size in pixels, which a transcript's line numbers are worked out in; unknown for some callers. */
  size?: { width: number; height: number } | null;
  /**
   * The file's own text for the page, when it is kept beside the reading: a short stamp or number on a scan. A page
   * whose own text is set aside is given an empty string here.
   */
  keptOwn: string;
}

/** A line of words as one line of text: the words joined by single spaces. */
const lineText = (line: ScanWord[]) => line.map((w) => w.text).join(' ');

/** Letters and digits only, lower case: enough to tell that two stamps say the same. */
const sameStamp = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * The text of a page that was read by the recognizer. Where nothing on the page is a header, footer or stamp, it is
 * the reading as the recognizer wrote it. Where something is, the body lines come first and the tagged lines follow
 * them, each marked as what it is, so a sticker in a corner no longer runs into the sentence it was stuck over. A
 * short stamp the file carries as text (a Bates number) is written the same way, after the body, rather than before it.
 */
export function readPageText(input: ReadPageInput): string {
  const { reading, layout, size, keptOwn } = input;
  const tagged = layout?.tagged ?? [];
  let body = reading;
  if (layout && tagged.length > 0) {
    // Transcript line numbers are worked out in pixels; fractions of a page would put every number in one column.
    const [w, h] = [size?.width ?? 1000, size?.height ?? 1000];
    const placed = layout.body.map((l) => ({
      words: l.map((x) => ({ text: x.text, x0: x.x0 * w, y0: x.y0 * h, x1: x.x1 * w, y1: x.y1 * h })),
    }));
    body = (layoutNumberedLines(placed) ?? layout.body.map(lineText).join('\n')).trim();
  }
  const ownStamp = keptOwn ? stampOf(keptOwn) : null;
  // The file's own stamp is exact; the same words read from the picture are not written twice.
  const dropped = ownStamp ? sameStamp(ownStamp.replace(/^\[stamp: "|"\]$/g, '')) : null;
  const lines = tagged.filter((t) => !(t.kind === 'stamp' && dropped !== null && sameStamp(t.text) === dropped));
  const after = lines.length > 0 ? tagText(lines) : '';
  const own = keptOwn.trim();
  const parts = ownStamp ? [body, ownStamp, after] : own ? [own, body, after] : [body, after];
  return parts.filter((p) => p !== '').join('\n');
}
