import { SCAN_TEXT_CHARS } from '../../shared/text';

/**
 * Which pages of a PDF are read by the recognizer, and why. A page with a picture on it is read when any of three
 * things holds, and the reason is kept so a reviewer can be told why the file's own text was not the one used.
 */

/** A picture this much of the page or more covers it, for the purpose of calling the page a scan. */
export const COVERS_PAGE = 0.8;

/** What a page's reading needs to know: plain facts, worked out from the PDF elsewhere. */
export interface PageFacts {
  /** How many characters of text the page has of its own. */
  chars: number;
  /** The page has a picture the recognizer can read (see `pdfPageScan`). */
  hasPicture: boolean;
  /** How much of the page the largest picture covers, 0 to 1. */
  coverage: number;
  /** Most of the page's text is invisible, or is drawn first and then covered by the picture. */
  hiddenText: boolean;
  /** How the page's own text scored for signs of a poor earlier reading; null where it was not scored. */
  score: { suspect: boolean; reasons: string[] } | null;
}

/**
 * - short: the page has little text of its own, which is how a scan with a stamp or a Bates number looks;
 * - hidden: the picture covers the page and the text under it cannot be seen, which is a scan that carries someone
 *   else's OCR layer. A digital page with visible text over a background picture is not this;
 * - suspect: the page's own text shows the marks of a poor earlier reading.
 */
export type ReadRule = 'short' | 'hidden' | 'suspect';

export interface PageReading {
  rule: ReadRule;
  /** Why the file's own text is not trusted, for the rules that set it aside; empty for "short". */
  reasons: string[];
}

export const HIDDEN_LAYER_REASON = 'the page is a scan with a hidden text layer';

/** Whether a page is read by the recognizer, and by which rule; null when its own text is kept as it is. */
export function readingRule(f: PageFacts): PageReading | null {
  if (!f.hasPicture) return null;
  if (f.chars < SCAN_TEXT_CHARS) return { rule: 'short', reasons: [] };
  const hidden = f.coverage >= COVERS_PAGE && f.hiddenText;
  const suspect = f.score?.suspect === true;
  if (!hidden && !suspect) return null;
  return {
    rule: hidden ? 'hidden' : 'suspect',
    reasons: [...(hidden ? [HIDDEN_LAYER_REASON] : []), ...(suspect ? f.score!.reasons : [])],
  };
}
