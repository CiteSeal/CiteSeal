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

/** Copies that are a reading of another document's pages, page for page: a formatted transcript, an OCR text version. */
const READINGS = new Set(['model-transcript', 'ocr-text']);

/** The document a reading was made from, when `rec` is one; null for a document of its own (a speech transcript too). */
export function originalOf(evidence: EvidenceStore, rec: EvidenceRecord): EvidenceRecord | null {
  const d = rec.derivedFrom;
  if (!d || !READINGS.has(d.method)) return null;
  return evidence.get(d.evidenceId, rec.projectId);
}

/**
 * A finding's quotation, checked on the original: a quote from a transcript or text version is held to the same page
 * of the document it was made from, and cited there. A finding rests on the evidence, not on someone's reading of it.
 * `open` opens the original as the person or assistant asking (and so logs it).
 */
export async function checkOnOriginal(
  evidence: EvidenceStore,
  rec: EvidenceRecord,
  page: number,
  quote: string,
  open: (evidenceId: string) => EvidenceRecord | Promise<EvidenceRecord>,
): Promise<{ citation: Citation } | { problem: string }> {
  const parent = originalOf(evidence, rec);
  if (!parent) return checkQuote(evidence, rec, page, quote);
  const original = await open(parent.id);
  const checked = await checkQuote(evidence, original, page, quote);
  if ('problem' in checked) {
    const kind = rec.derivedFrom!.method === 'ocr-text' ? 'a text version' : 'a transcript';
    return {
      problem:
        `Findings are recorded on the original, and "${rec.name}" is ${kind} of "${original.name}". ` +
        `The quote does not appear word for word on page ${page} of "${original.name}" (evidence_id ${original.id}): ` +
        'read that page of the original and quote it as it reads there.',
    };
  }
  return checked;
}

/**
 * The AI assistant's citations, each document opened (and so logged) and its quote checked: the citations
 * that passed, and why each other one did not, numbered as the assistant gave them. A finding's citations pass
 * `onOriginal`, so a quote from a transcript or text version is checked on, and cited from, the original.
 */
export async function checkCitations(
  evidence: EvidenceStore,
  open: (evidenceId: string) => Promise<EvidenceRecord>,
  citations: { evidence_id: string; page: number; quote: string }[],
  onOriginal = false,
): Promise<{ verified: Citation[]; problems: string[] }> {
  const verified: Citation[] = [];
  const problems: string[] = [];
  for (const [i, c] of citations.entries()) {
    try {
      const rec = await open(c.evidence_id);
      const checked = onOriginal
        ? await checkOnOriginal(evidence, rec, c.page, c.quote, open)
        : await checkQuote(evidence, rec, c.page, c.quote);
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
  /** A finding's quotes: one from a transcript or text version is checked on, and cited from, the original. */
  onOriginal = false,
): Promise<{ citations: Citation[]; problems: string[] }> {
  const citations: Citation[] = [];
  const problems: string[] = [];
  for (const c of quotes) {
    const quote = c.quote.trim();
    try {
      if (quote.length < 8) throw new Error('A quote needs at least 8 characters.');
      const opened = (id: string) =>
        evidence.open(id, projectId, { actor: member.id, via, user: { id: member.id, name: member.name } });
      const rec = opened(c.evidenceId);
      const checked = onOriginal
        ? await checkOnOriginal(evidence, rec, c.page, quote, opened)
        : await checkQuote(evidence, rec, c.page, quote);
      if ('problem' in checked) problems.push(checked.problem);
      else citations.push(checked.citation);
    } catch (err) {
      problems.push(errorText(err));
    }
  }
  return { citations, problems };
}
