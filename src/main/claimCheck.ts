import type { ClaimCheck, Finding } from '../shared/types';
import { normalizeForMatch } from './extract';

/**
 * A second check on a finding: a model asked whether the quotations behind it support what it says, and for the
 * strongest reading against it. The check on every quotation (that its words are on the page) shows only that the
 * words are there; this asks the other question, whether they bear the finding out. What comes back is the model's
 * reading, kept beside the finding as a proposal for a person to weigh, never as a verification.
 */

export const CLAIM_CHECK_SYSTEM = `You are checking another reviewer's finding against the evidence it quotes, for a forensic or legal review.

You are given the finding (its title and what it says) and each passage it quotes, with the words around the passage on the same page. The quotations have already been checked word for word against the documents: do not question whether the words are there. Judge only whether they support what the finding says.

Answer with a JSON object and nothing else:
{"verdict": "supports" | "partly" | "does-not-support" | "contradicts", "reasons": "...", "against": "..."}

- "supports": the quotations, read in their context, bear out everything the finding says.
- "partly": they bear out some of it; say which part goes beyond them.
- "does-not-support": they do not bear it out, though they do not say the opposite.
- "contradicts": read in context, they say something the finding denies.
- "reasons": two to five sentences on why, naming the quotation (by its number) each point rests on. Do not repeat the finding.
- "against": the strongest honest reading against the finding: what someone on the other side would point to in these passages or their context, or what the finding assumes that the quotations do not show. If there is nothing of weight, say so in one sentence.

Be exact and fair. Do not invent facts that are not in the passages.`;

/** About this many characters on each side of a quotation are sent with it, so it is read in its context. */
const CONTEXT_CHARS = 600;

/** A quotation's page with the quoted words marked, cut down to the words around them. */
export function inContext(pageText: string, quote: string): string {
  const page = normalizeForMatch(pageText);
  const q = normalizeForMatch(quote);
  const at = page.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return page.length <= CONTEXT_CHARS * 2 ? page : `${page.slice(0, CONTEXT_CHARS * 2)}…`;
  const from = Math.max(0, at - CONTEXT_CHARS);
  const to = Math.min(page.length, at + q.length + CONTEXT_CHARS);
  return `${from > 0 ? '…' : ''}${page.slice(from, at)}⟪${page.slice(at, at + q.length)}⟫${page.slice(at + q.length, to)}${to < page.length ? '…' : ''}`;
}

/** What is sent: the finding, and each quotation in its context. */
export function claimCheckMessage(
  finding: Pick<Finding, 'title' | 'summary' | 'citations'>,
  contexts: string[],
): string {
  const quotes = finding.citations
    .map(
      (c, i) =>
        `Quotation ${i + 1}, from "${c.fileName}", ${c.unit === 'page' ? `page ${c.page}` : `${c.unit} ${c.page}`}${c.ocr ? ' (read by OCR)' : ''}:\n"${c.quote}"\nIn context (the quoted words between ⟪ and ⟫):\n${contexts[i]}`,
    )
    .join('\n\n');
  return `Finding: ${finding.title}\n\nWhat it says: ${finding.summary}\n\n${quotes}`;
}

const VERDICTS = ['supports', 'partly', 'does-not-support', 'contradicts'] as const;

/** The model's answer, read; null when it is not the object asked for. */
export function parseClaimCheck(text: string): Pick<ClaimCheck, 'verdict' | 'reasons' | 'against'> | null {
  const json = /\{[^]*\}/.exec(text)?.[0];
  if (!json) return null;
  try {
    const o = JSON.parse(json) as { verdict?: unknown; reasons?: unknown; against?: unknown };
    const verdict = VERDICTS.find((v) => v === String(o.verdict).trim().toLowerCase());
    if (!verdict || typeof o.reasons !== 'string' || !o.reasons.trim()) return null;
    return {
      verdict,
      reasons: o.reasons.trim().slice(0, 4000),
      against: typeof o.against === 'string' ? o.against.trim().slice(0, 4000) : '',
    };
  } catch {
    return null;
  }
}
