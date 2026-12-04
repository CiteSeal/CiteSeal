import type { Citation, EvidenceRecord } from '../shared/types';
import type { EvidenceStore } from './evidence';
import { isMarkdownName, quoteAppears } from './extract';
import { errorText } from '../shared/text';
import { sheetCells } from './spreadsheet';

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
  const { unit, pages, ocr, times, dismissed } = await evidence.text(rec);
  const pageText = pages[page - 1];
  if (pageText === undefined) return { problem: `"${rec.name}" has no ${unit} ${page}; it has ${pages.length}.` };
  if (!quoteAppears(pageText, quote, isMarkdownName(rec.name), dismissed?.[page]))
    return { problem: `The quote does not appear word for word on ${unit} ${page} of "${rec.name}".` };
  const cells = unit === 'sheet' ? sheetCells(pageText, quote) : null;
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
      ...(cells ? { cells } : {}),
      ...(ocr?.[page] !== undefined ? { ocr: true } : {}),
    },
  };
}

/**
 * The AI assistant's citations, each document opened (and so logged) and its quote checked: the citations
 * that passed, and why each other one did not, numbered as the assistant gave them.
 */
export async function checkCitations(
  evidence: EvidenceStore,
  open: (evidenceId: string) => Promise<EvidenceRecord>,
  citations: { evidence_id: string; page: number; quote: string }[],
): Promise<{ verified: Citation[]; problems: string[] }> {
  const verified: Citation[] = [];
  const problems: string[] = [];
  for (const [i, c] of citations.entries()) {
    try {
      const checked = await checkQuote(evidence, await open(c.evidence_id), c.page, c.quote);
      if ('problem' in checked) problems.push(`Citation ${i + 1}: ${checked.problem}`);
      else verified.push(checked.citation);
    } catch (err) {
      problems.push(`Citation ${i + 1}: ${errorText(err)}`);
    }
  }
  return { verified, problems };
}

/**
 * The quotes a person typed, each opened (and so logged) as they read it and held to the same check as the AI
 * assistant's: the citations that passed, and why each other one did not.
 */
export async function checkTypedQuotes(
  evidence: EvidenceStore,
  projectId: string,
  member: { id: string; name: string },
  via: string,
  quotes: { evidenceId: string; page: number; quote: string }[],
): Promise<{ citations: Citation[]; problems: string[] }> {
  const citations: Citation[] = [];
  const problems: string[] = [];
  for (const c of quotes) {
    const quote = c.quote.trim();
    try {
      if (quote.length < 8) throw new Error('A quote needs at least 8 characters.');
      const rec = evidence.open(c.evidenceId, projectId, {
        actor: member.id,
        via,
        user: { id: member.id, name: member.name },
      });
      const checked = await checkQuote(evidence, rec, c.page, quote);
      if ('problem' in checked) problems.push(checked.problem);
      else citations.push(checked.citation);
    } catch (err) {
      problems.push(errorText(err));
    }
  }
  return { citations, problems };
}
