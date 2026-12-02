import { normalizeForMatch } from '../extract';

// ---------- comparing two documents ----------

export interface Passage {
  page: number;
  text: string;
}
export interface Comparison {
  /** 0 to 1: share of passages the two documents have in common, in order. */
  similarity: number;
  onlyInA: Passage[];
  onlyInB: Passage[];
  truncated: boolean;
}

/** Sentences and lines, each remembered with the page it came from. */
export function passages(pages: string[]): Passage[] {
  const out: Passage[] = [];
  pages.forEach((page, i) => {
    for (const piece of page.split(/\n+|(?<=[.!?;:])\s+(?=[A-Z0-9"“(])/)) {
      const text = normalizeForMatch(piece);
      if (text.length >= 3) out.push({ page: i + 1, text });
    }
  });
  return out;
}

const MAX_CELLS = 6_000_000;
const MAX_LISTED = 40;

export function compareTexts(pagesA: string[], pagesB: string[]): Comparison {
  const a = passages(pagesA);
  const b = passages(pagesB);
  const keep = (list: Passage[]) => list.slice(0, MAX_LISTED);

  if (a.length * b.length > MAX_CELLS) {
    // Too large to align in order; fall back to "appears anywhere in the other document".
    const inA = new Set(a.map((p) => p.text));
    const inB = new Set(b.map((p) => p.text));
    const onlyA = a.filter((p) => !inB.has(p.text));
    const onlyB = b.filter((p) => !inA.has(p.text));
    const common = a.length - onlyA.length;
    return {
      similarity: a.length + b.length === 0 ? 1 : (2 * common) / (a.length + b.length),
      onlyInA: keep(onlyA),
      onlyInB: keep(onlyB),
      truncated: onlyA.length > MAX_LISTED || onlyB.length > MAX_LISTED,
    };
  }

  // Longest common subsequence over passages, so moved or reordered text shows up as a change.
  const w = b.length + 1;
  const table = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * w + j] =
        a[i].text === b[j].text
          ? table[(i + 1) * w + j + 1] + 1
          : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
    }
  }
  const onlyA: Passage[] = [];
  const onlyB: Passage[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i].text === b[j].text) {
      i++;
      j++;
    } else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) onlyA.push(a[i++]);
    else onlyB.push(b[j++]);
  }
  onlyA.push(...a.slice(i));
  onlyB.push(...b.slice(j));
  return {
    similarity: a.length + b.length === 0 ? 1 : (2 * table[0]) / (a.length + b.length),
    onlyInA: keep(onlyA),
    onlyInB: keep(onlyB),
    truncated: onlyA.length > MAX_LISTED || onlyB.length > MAX_LISTED,
  };
}

// ---------- pulling out dates, amounts and identifiers ----------

export const FACT_KINDS = ['date', 'amount', 'email', 'phone', 'url'] as const;
export type FactKind = (typeof FACT_KINDS)[number];
export interface Fact {
  kind: FactKind;
  value: string;
  page: number;
  context: string;
}

const MONTH =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const CURRENCY = '(?:USD|EUR|GBP|CHF|CAD|AUD|JPY|CNY|BRL|INR|US\\$|R\\$|[$€£¥])';
const PATTERNS: Record<FactKind, RegExp> = {
  date: new RegExp(
    `\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+\\d{4}\\b|\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`,
    'gi',
  ),
  amount: new RegExp(
    `${CURRENCY}\\s?\\d[\\d,.]*\\d|\\b\\d[\\d,.]*\\d\\s?(?:${CURRENCY}|dollars|euros|pounds)(?![A-Za-z])`,
    'gi',
  ),
  email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  phone: /(?<![\d-])\+?\d[\d\s().-]{8,16}\d(?![\d-])/g,
  url: /\bhttps?:\/\/[^\s<>"')\]]+/gi,
};

export function extractFacts(
  pages: string[],
  kinds: readonly FactKind[] = FACT_KINDS,
  limit = 200,
): { facts: Fact[]; truncated: boolean } {
  const facts: Fact[] = [];
  let truncated = false;
  pages.forEach((raw, i) => {
    const text = normalizeForMatch(raw);
    const taken: [number, number][] = [];
    for (const kind of kinds) {
      for (const m of text.matchAll(PATTERNS[kind])) {
        const start = m.index;
        const end = start + m[0].length;
        // A date like 03.04.2024 also looks like a phone number; the first kind to claim a span keeps it.
        if (taken.some(([s, e]) => start < e && end > s)) continue;
        if (kind === 'phone' && m[0].replace(/\D/g, '').length < 9) continue;
        taken.push([start, end]);
        if (facts.length >= limit) {
          truncated = true;
          continue;
        }
        facts.push({ kind, value: m[0], page: i + 1, context: text.slice(Math.max(0, start - 70), end + 70) });
      }
    }
  });
  return { facts, truncated };
}
