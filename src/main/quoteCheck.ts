import type { Citation, EvidenceRecord } from '../shared/types';
import type { EvidenceStore } from './evidence';
import { isMarkdownName, quoteAppears } from './extract';

/**
 * A quotation checked word for word against the stored text of the page it names (spacing aside): the
 * citation to keep, with the document's fingerprint and version, or why it was not accepted.
 */
export async function checkQuote(
  evidence: EvidenceStore,
  rec: EvidenceRecord,
  page: number,
  quote: string,
): Promise<{ citation: Citation } | { problem: string }> {
  const { unit, pages, ocr, times } = await evidence.text(rec);
  const pageText = pages[page - 1];
  if (pageText === undefined) return { problem: `"${rec.name}" has no ${unit} ${page}; it has ${pages.length}.` };
  if (!quoteAppears(pageText, quote, isMarkdownName(rec.name)))
    return { problem: `The quote does not appear word for word on ${unit} ${page} of "${rec.name}".` };
  return {
    citation: {
      evidenceId: rec.id,
      page,
      quote,
      fileName: rec.name,
      filePath: rec.path,
      sha256: rec.sha256,
      version: rec.version,
      unit,
      ...(times ? { atSeconds: times[page - 1] } : {}),
      ...(ocr?.[page] !== undefined ? { ocr: true } : {}),
    },
  };
}
