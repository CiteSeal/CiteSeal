import type { CiteCheckResult } from './types';

/** How a cite-check's verdicts are said, on the screen and in the printed report. */

export const VERDICT: Record<CiteCheckResult['verdict'], string> = {
  verified: 'Verified',
  'wrong-page': 'Wrong page',
  'other-document': 'In another document',
  differs: 'Not word for word',
  'not-found': 'Not found',
};

export const HOW: Record<NonNullable<CiteCheckResult['how']>, string> = {
  exact: 'Word for word',
  capitals: 'Word for word but for capital letters',
  marked: 'With the words left out or changed marked as such',
};

export const where = (l: { name: string; page: number; unit: string }) =>
  `${l.name}, ${l.unit === 'page' ? `p. ${l.page}` : `${l.unit} ${l.page}`}`;

/** What a verdict means for this quotation, in a sentence. */
export function verdictLine(r: CiteCheckResult): string {
  const at = r.found[0];
  const cited = r.citedPages
    ? r.citedPages[0] === r.citedPages[1]
      ? `p. ${r.citedPages[0]}`
      : `pp. ${r.citedPages[0]}–${r.citedPages[1]}`
    : '';
  switch (r.verdict) {
    case 'verified':
      return `Found in ${where(at)}.${r.pageUnchecked ? ` The page cited (${cited}) could not be checked: the document is read in ${at.unit}s, not in its printed pages.` : ''}`;
    case 'wrong-page':
      return `Found in ${where(at)}, not on ${cited} as cited.`;
    case 'other-document':
      return `Found in ${where(at)}, not in ${r.citedDocuments?.join(' or ') ?? 'the document cited'}.`;
    case 'differs':
      return `Not found word for word. The closest passage is in ${where(at)}, ${r.closest!.share}% of the words the same.`;
    case 'not-found':
      return 'Not found in any document the project has read.';
  }
}
