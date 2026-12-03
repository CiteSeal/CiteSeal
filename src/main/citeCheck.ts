import { withoutLineNumbers } from './forensics/transcript';
import type { CiteCheckResult, CiteLocation } from '../shared/types';

/**
 * Cite-checking a draft (a memo, a brief, a report): every quotation in it looked for in the documents the project
 * has read, and checked against the citation written beside it.
 *
 * A quotation is found word for word (spacing, curly quotes and dashes aside), or with the marks a writer uses to
 * shorten or fit one ("…" and "[…]" for words left out, "[t]he" for a letter changed, "[sic]"), each piece in order
 * on the page. One not found so is compared with its closest passage, and the words that differ are listed. Its
 * citation (the page, "pp. 4–5", "at 6", a transcript's "45:3-7", and the document when it names one the project
 * holds: by its name, its title, or an exhibit number) is then checked against where the words are.
 */

export interface SourceText {
  evidenceId: string;
  name: string;
  /** Names a citation may give it by: its title, if it has one. */
  aliases: string[];
  unit: string;
  pages: string[];
}

/** Quotes, apostrophes and dashes written as a keyboard writes them, and spacing as one space. */
export function plain(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\xad/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const words = (text: string) =>
  plain(text)
    .toLowerCase()
    .match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu) ?? [];

// ---------- The quotations in a draft ----------

export interface DraftQuote {
  quote: string;
  /** The draft's page or section the quotation is on. */
  page: number;
  /** The citation beside it, as written. */
  citedAs: string;
}

/** The text after a quotation that is its citation: a parenthesis, or the rest of the clause. */
function citationAfter(after: string): string {
  const t = after.replace(/^[\s,.;:]*/, '');
  if (t.startsWith('(')) {
    let depth = 0;
    for (let i = 0; i < Math.min(t.length, 240); i++) {
      if (t[i] === '(') depth++;
      if (t[i] === ')' && --depth === 0) return t.slice(1, i).trim();
    }
  }
  // A footnote-style or inline citation: up to the end of the sentence.
  const m = /^([^\n"“”]{0,160}?)(?:\.\s|\.$|;|\n|$)/.exec(t);
  return (m?.[1] ?? '').trim();
}

/** The quotations in a draft: words in quotation marks, three or more of them, with the citation after each. */
export function draftQuotes(pages: string[]): DraftQuote[] {
  const out: DraftQuote[] = [];
  for (const [p, page] of pages.entries()) {
    // Every pair of quotation marks in order, so a quoted word ("key") is not mistaken for the space between two.
    const re = /[“"]([^“”"]{0,1200})[”"]/g;
    for (const m of page.matchAll(re)) {
      const quote = m[1].replace(/\s+/g, ' ').trim();
      // Three words or more: a single word or a phrase in quotation marks is a term, not a quotation to check.
      if (words(quote).length < 3) continue;
      const after = page.slice(m.index + m[0].length, m.index + m[0].length + 260);
      out.push({ quote, page: p + 1, citedAs: citationAfter(after) });
    }
  }
  return out;
}

// ---------- What a citation says ----------

export interface Cited {
  /** Pages, first and last, when the citation gives them. */
  pages?: [number, number];
  /** The documents it names, as the project holds them. */
  documents: string[];
  /** "Id.": the same document as the citation before. */
  same?: boolean;
}

export function parseCitation(citedAs: string, sources: SourceText[]): Cited {
  const text = plain(citedAs);
  const out: Cited = { documents: [] };
  if (/^(id|ibid)\.?(\s|,|$)/i.test(text)) out.same = true;
  // A transcript's page and lines, "45:3-7" or "45:3–46:2".
  const transcript = /\b(\d{1,4}):(\d{1,2})(?:\s*-\s*(?:(\d{1,4}):)?\d{1,2})?\b/.exec(text);
  const page = /\b(?:p{1,2}|pg|pgs|page|pages|at)\.?\s*(\d{1,5})(?:\s*-\s*(\d{1,5}))?/i.exec(text);
  if (page) out.pages = [Number(page[1]), Number(page[2] ?? page[1])];
  else if (transcript) out.pages = [Number(transcript[1]), Number(transcript[3] ?? transcript[1])];
  const lower = text.toLowerCase();
  const exhibit = /\b(?:ex(?:hibit)?|px|dx|annex|appendix|schedule)\.?\s*[-#]?\s*([a-z]?\d+[a-z]?)\b/i.exec(text);
  for (const s of sources) {
    const base = s.name.replace(/\.[^.]+$/, '').toLowerCase();
    const named =
      (base.length >= 4 && lower.includes(base)) ||
      s.aliases.some((a) => a.length >= 4 && lower.includes(a.toLowerCase())) ||
      (exhibit &&
        new RegExp(
          `(^|[^a-z0-9])(ex(hibit)?|px|dx|annex|appendix|schedule)[\\s._-]*0*${exhibit[1]}([^a-z0-9]|$)`,
          'i',
        ).test(s.name.replace(/\.[^.]+$/, '')));
    if (named) out.documents.push(s.evidenceId);
  }
  return out;
}

// ---------- Finding a quotation ----------

/** A quotation's pieces as written to be found in order: split at its ellipses, its brackets opened. */
function pieces(quote: string): { parts: string[]; marked: boolean } {
  let marked = false;
  const parts = plain(quote)
    .split(/\s*(?:\[\s*(?:\.\s?){3}\s*\]|\[\s*…\s*\]|(?:\.\s?){3}|…)\s*/)
    .map((p) =>
      p
        .replace(/\[sic\]/gi, () => {
          marked = true;
          return '';
        })
        .replace(/\[([^\]]{1,20})\]/g, (_m, inner: string) => {
          marked = true;
          return inner;
        })
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((p) => words(p).length > 0);
  return { parts, marked: marked || parts.length > 1 };
}

/** The page's text as a quotation is looked for in it: plain, and for a transcript without its line numbers too. */
function readings(page: string): string[] {
  const bare = withoutLineNumbers(page);
  return bare === null ? [plain(page)] : [plain(page), plain(bare)];
}

type How = 'exact' | 'capitals' | 'marked';

function findOnPage(page: string, quote: string): How | null {
  const { parts, marked } = pieces(quote);
  if (!parts.length) return null;
  for (const text of readings(page)) {
    if (!marked && text.includes(parts[0])) return 'exact';
    const lower = text.toLowerCase();
    let from = 0;
    let all = true;
    for (const part of parts) {
      const at = lower.indexOf(part.toLowerCase(), from);
      if (at < 0) {
        all = false;
        break;
      }
      from = at + part.length;
    }
    if (all) return marked ? 'marked' : 'capitals';
  }
  return null;
}

/** The passage most like a quotation that was not found, and the words that differ. */
function closest(
  quote: string,
  sources: SourceText[],
): { at: CiteLocation; score: number; passage: string; changes: { draft: string; document: string }[] } | null {
  const q = words(quote.replace(/\[|\]|…|\.\.\./g, ' '));
  if (q.length < 3) return null;
  // The quotation's longest words, which the passage it came from is most likely to share.
  const anchors = [...new Set(q)].sort((a, b) => b.length - a.length).slice(0, 4);
  let best: ReturnType<typeof closest> = null;
  for (const s of sources)
    for (const [p, page] of s.pages.entries()) {
      const lower = page.toLowerCase();
      if (anchors.filter((a) => lower.includes(a)).length < Math.min(2, anchors.length)) continue;
      const w = words(page);
      const starts = new Set<number>();
      w.forEach((x, i) => anchors.includes(x) && starts.add(Math.max(0, i - q.length)));
      for (const start of starts) {
        const win = w.slice(start, start + q.length * 2 + 4);
        // Every word of the quotation aligned with the document, which may start and end anywhere in this stretch:
        // a word the same scores 2, a word left out or added costs 1, a word changed 1.5.
        const n = q.length;
        const m = win.length;
        const D = Array.from({ length: n + 1 }, (_, i) => new Array<number>(m + 1).fill(i === 0 ? 0 : -Infinity));
        for (let i = 1; i <= n; i++) D[i][0] = -i;
        for (let i = 1; i <= n; i++)
          for (let j = 1; j <= m; j++)
            D[i][j] = Math.max(
              D[i - 1][j - 1] + (q[i - 1] === win[j - 1] ? 2 : -1.5),
              D[i - 1][j] - 1,
              D[i][j - 1] - 1,
            );
        let end = 0;
        for (let j = 1; j <= m; j++) if (D[n][j] > D[n][end]) end = j;
        // Back from there: what matched, what the draft has that the document does not, and the other way round.
        const ops: { draft?: string; document?: string; same: boolean }[] = [];
        let i = n;
        let j = end;
        while (i > 0) {
          if (j > 0 && D[i][j] === D[i - 1][j - 1] + (q[i - 1] === win[j - 1] ? 2 : -1.5)) {
            ops.push({ draft: q[i - 1], document: win[j - 1], same: q[i - 1] === win[j - 1] });
            i--;
            j--;
          } else if (D[i][j] === D[i - 1][j] - 1) {
            ops.push({ draft: q[i - 1], same: false });
            i--;
          } else {
            ops.push({ document: win[j - 1], same: false });
            j--;
          }
        }
        ops.reverse();
        const matched = ops.filter((o) => o.same).length;
        const score = matched / n;
        if (score < 0.6 || (best && score <= best.score)) continue;
        const changes: { draft: string; document: string }[] = [];
        let run = { draft: [] as string[], document: [] as string[] };
        const flush = () => {
          if (run.draft.length || run.document.length)
            changes.push({ draft: run.draft.join(' '), document: run.document.join(' ') });
          run = { draft: [], document: [] };
        };
        for (const o of ops) {
          if (o.same) flush();
          else {
            if (o.draft) run.draft.push(o.draft);
            if (o.document) run.document.push(o.document);
          }
        }
        flush();
        const passage = ops
          .filter((o) => o.document)
          .map((o) => o.document)
          .join(' ');
        best = { at: { evidenceId: s.evidenceId, name: s.name, page: p + 1, unit: s.unit }, score, passage, changes };
      }
    }
  return best;
}

// ---------- The check ----------

/** Every quotation of a draft checked against the documents, in the order the draft gives them. */
export function citeCheck(draft: string[], sources: SourceText[]): CiteCheckResult[] {
  const results: CiteCheckResult[] = [];
  let previous: string[] = [];
  for (const dq of draftQuotes(draft)) {
    const cited = parseCitation(dq.citedAs, sources);
    const docs = cited.same && !cited.documents.length ? previous : cited.documents;
    if (cited.documents.length) previous = cited.documents;
    const found: (CiteLocation & { how: How })[] = [];
    for (const s of sources)
      for (const [p, page] of s.pages.entries()) {
        const how = findOnPage(page, dq.quote);
        if (how) found.push({ evidenceId: s.evidenceId, name: s.name, page: p + 1, unit: s.unit, how });
      }
    const citedNames = docs.map((id) => sources.find((s) => s.evidenceId === id)!.name);
    const base = {
      quote: dq.quote,
      draftPage: dq.page,
      citedAs: dq.citedAs,
      ...(citedNames.length ? { citedDocuments: citedNames } : {}),
      ...(cited.pages ? { citedPages: cited.pages } : {}),
    };
    if (found.length) {
      // Where it is in the document cited, when the citation names one; otherwise wherever it is.
      const inCited = docs.length ? found.filter((f) => docs.includes(f.evidenceId)) : found;
      const onPage = cited.pages
        ? inCited.filter((f) => f.unit === 'page' && f.page >= cited.pages![0] && f.page <= cited.pages![1])
        : [];
      const at = onPage[0] ?? inCited[0] ?? found[0];
      const how = at.how;
      const where = found.slice(0, 8).map(({ how: _h, ...l }) => l);
      if (docs.length && !inCited.length) results.push({ ...base, verdict: 'other-document', how, found: where });
      else if (cited.pages && at.unit === 'page' && !onPage.length)
        results.push({
          ...base,
          verdict: 'wrong-page',
          how,
          found: [at, ...where.filter((w) => w !== at)].slice(0, 8),
        });
      else
        results.push({
          ...base,
          verdict: 'verified',
          how,
          found: [at, ...where.filter((w) => w.evidenceId !== at.evidenceId || w.page !== at.page)].slice(0, 8),
          ...(cited.pages && at.unit !== 'page' ? { pageUnchecked: true } : {}),
        });
      continue;
    }
    const near =
      closest(dq.quote, docs.length ? sources.filter((s) => docs.includes(s.evidenceId)) : sources) ??
      (docs.length ? closest(dq.quote, sources) : null);
    if (near)
      results.push({
        ...base,
        verdict: 'differs',
        found: [near.at],
        closest: { passage: near.passage, changes: near.changes, share: Math.round(near.score * 100) },
      });
    else results.push({ ...base, verdict: 'not-found', found: [] });
  }
  return results;
}
