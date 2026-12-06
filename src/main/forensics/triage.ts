import { sha256Hex } from '../util';
import type { IdentifierKind, TriageReport } from '../../shared/types';
import type { MetadataReport } from './metadata';

export type { IdentifierKind, TriageReport };

/**
 * Checks across every document in a project that need no model: which files hold the same words,
 * which are versions of one another, which reference numbers, amounts and addresses turn up in more
 * than one file, and what each file's own records say that is worth a second look. Everything here is
 * worked out on this computer from the acquired copies. It points at places to read; it decides nothing.
 */

/** What is kept about one document, worked out once from its verified bytes. */
export interface DocFeatures {
  v: 1;
  /** Fingerprint of the words alone, ignoring spacing, case and quote styles. Absent when there are too few words. */
  textHash?: string;
  /** MinHash signature of the document's runs of words, for finding versions. */
  minhash?: number[];
  words: number;
  identifiers: Identifier[];
  /** The latest date the text states plainly (no day/month order to guess). */
  latestStatedDate?: { value: string; page: number };
  created?: string;
  modified?: string;
  software?: string;
  author?: string;
  observations: string[];
}

export interface Identifier {
  kind: IdentifierKind;
  label?: string;
  value: string;
  page: number;
  context: string;
}

export interface TriageDoc {
  evidenceId: string;
  name: string;
  path: string;
  sha256: string;
  features: DocFeatures | null;
  /**
   * The file this one is a plain-text copy of (see `textCopies.ts`): someone else's reading of the same document,
   * not a version of it, so it is left out of the versions list. The Files tab marks it as that file's text copy.
   */
  textCopyOf?: string;
  /** Why a document could not be checked. */
  skipped?: string;
}

const SHINGLE = 5;
const PERMS = 64;
/** Estimated share of runs of words two files must have in common to be listed as versions. */
export const VERSION_SIMILARITY = 0.5;
const MIN_WORDS = 20;

const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐-―]/g, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export const words = (text: string) =>
  normalize(text)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(' ')
    .filter(Boolean);

/** 32-bit FNV-1a. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Fixed seeds, so a signature means the same thing every time it is worked out.
const SEEDS = Array.from({ length: PERMS }, (_, i) => [fnv(`a${i}`) | 1, fnv(`b${i}`)] as const);

export function minhash(list: string[]): number[] | undefined {
  if (list.length < MIN_WORDS) return undefined;
  const sig = new Array<number>(PERMS).fill(0xffffffff);
  for (let i = 0; i + SHINGLE <= list.length; i++) {
    const h = fnv(list.slice(i, i + SHINGLE).join(' '));
    for (let p = 0; p < PERMS; p++) {
      const v = (Math.imul(h, SEEDS[p][0]) + SEEDS[p][1]) >>> 0;
      if (v < sig[p]) sig[p] = v;
    }
  }
  return sig;
}

export const similarity = (a: number[], b: number[]) => a.filter((v, i) => v === b[i]).length / PERMS;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ISO = /\b((?:19|20)\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;
const MDY = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+((?:19|20)\\d\\d)\\b`, 'gi');
const DMY = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\.?,?\\s+((?:19|20)\\d\\d)\\b`, 'gi');
const pad = (n: number) => String(n).padStart(2, '0');
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** Dates written so that there is no day/month order to guess, as YYYY-MM-DD. */
export function statedDates(text: string): string[] {
  const out: string[] = [];
  const valid = (y: number, m: number, d: number) => m >= 1 && d >= 1 && d <= 31 && y >= 1900 && y <= 2100;
  for (const m of text.matchAll(ISO)) out.push(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of text.matchAll(MDY)) {
    const y = +m[3],
      mo = monthOf(m[1]),
      d = +m[2];
    if (valid(y, mo, d)) out.push(`${y}-${pad(mo)}-${pad(d)}`);
  }
  for (const m of text.matchAll(DMY)) {
    const y = +m[3],
      mo = monthOf(m[2]),
      d = +m[1];
    if (valid(y, mo, d)) out.push(`${y}-${pad(mo)}-${pad(d)}`);
  }
  return out;
}

// "Invoice No. 4471", "PO #: A-220", "Case No. 2:23-cv-01234", "Account number 0012-3345".
const REF_LABEL =
  '(invoice|inv|purchase order|po|order|case|docket|claim|policy|contract|agreement|account|acct|reference|ref|receipt|transaction|txn|loan|file|matter|exhibit|bates|tracking|serial|check|cheque)';
const REFERENCE = new RegExp(
  `\\b${REF_LABEL}\\.?\\s*(?:no\\.?|number|num\\.?|#|id)?\\s*[:#]?\\s*([A-Z0-9][A-Z0-9:/._-]{2,30}[A-Z0-9])`,
  'gi',
);
const IBAN = /\b([A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?)\b/g;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CURRENCY = '(?:USD|EUR|GBP|CHF|CAD|AUD|US\\$|R\\$|[$€£¥])';
const AMOUNT = new RegExp(`${CURRENCY}\\s?(\\d{1,3}(?:[,.\\s]\\d{3})+(?:[.,]\\d{2})?|\\d{4,}(?:[.,]\\d{2})?)`, 'gi');

/** An amount as a number of cents, read with either decimal mark. Small sums are left out: they match by chance. */
function cents(raw: string): number | null {
  const s = raw.replace(/\s/g, '');
  const dec = /[.,](\d{2})$/.exec(s);
  const whole = (dec ? s.slice(0, -3) : s).replace(/[.,]/g, '');
  if (!/^\d+$/.test(whole)) return null;
  const value = Number(whole) * 100 + (dec ? Number(dec[1]) : 0);
  return value >= 100_000 ? value : null; // 1,000.00 or more
}

const context = (text: string, start: number, end: number) =>
  text
    .slice(Math.max(0, start - 60), end + 60)
    .replace(/\s+/g, ' ')
    .trim();

export function identifiersIn(pages: string[], limit = 400): Identifier[] {
  const found: Identifier[] = [];
  const seen = new Set<string>();
  const add = (id: Identifier) => {
    const key = `${id.kind}:${id.value}`;
    if (seen.has(key) || found.length >= limit) return;
    seen.add(key);
    found.push(id);
  };
  pages.forEach((text, i) => {
    const page = i + 1;
    for (const m of text.matchAll(REFERENCE)) {
      const value = m[2].toUpperCase();
      // A number with no digit is a word that followed the label ("Order of the court").
      if (!/\d/.test(value) || /^(19|20)\d\d$/.test(value)) continue;
      add({
        kind: 'reference',
        label: m[1].toLowerCase(),
        value,
        page,
        context: context(text, m.index, m.index + m[0].length),
      });
    }
    for (const m of text.matchAll(IBAN)) {
      const value = m[1].replace(/ /g, '');
      if (value.length >= 15 && /\d{6}/.test(value.slice(4).replace(/[A-Z]/g, '')))
        add({ kind: 'iban', value, page, context: context(text, m.index, m.index + m[0].length) });
    }
    for (const m of text.matchAll(EMAIL))
      add({ kind: 'email', value: m[0].toLowerCase(), page, context: context(text, m.index, m.index + m[0].length) });
    for (const m of text.matchAll(AMOUNT)) {
      const c = cents(m[1]);
      if (c !== null)
        add({
          kind: 'amount',
          value: (c / 100).toFixed(2),
          page,
          context: context(text, m.index, m.index + m[0].length),
        });
    }
  });
  return found;
}

const isoDay = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : undefined);

export function docFeatures(pages: string[] | null, meta: MetadataReport | null): DocFeatures {
  const f: DocFeatures = { v: 1, words: 0, identifiers: [], observations: meta?.observations ?? [] };
  if (pages) {
    const list = words(pages.join('\n'));
    f.words = list.length;
    if (list.length >= MIN_WORDS) {
      f.textHash = sha256Hex(list.join(' '));
      f.minhash = minhash(list);
    }
    f.identifiers = identifiersIn(pages);
    pages.forEach((text, i) => {
      for (const d of statedDates(text))
        if (!f.latestStatedDate || d > f.latestStatedDate.value) f.latestStatedDate = { value: d, page: i + 1 };
    });
  }
  const fields = meta?.fields ?? {};
  const str = (k: string) => (typeof fields[k] === 'string' ? (fields[k] as string) : undefined);
  f.created = str('Created') ?? str('Taken') ?? str('Digitized');
  f.modified = str('Modified');
  f.software = str('Producer') ?? str('Application') ?? str('Software') ?? str('Creator') ?? str('Encoder');
  f.author = str('Author') ?? str('Artist');
  return f;
}

/** Put the documents' features side by side. */
export function triage(docs: TriageDoc[], checkedAt = new Date().toISOString()): TriageReport {
  const ref = (d: TriageDoc) => ({ evidenceId: d.evidenceId, name: d.name, path: d.path });
  const report: TriageReport = {
    checkedAt,
    documents: docs.length,
    exactCopies: [],
    sameText: [],
    versions: [],
    shared: [],
    flags: [],
    skipped: docs.filter((d) => d.skipped).map((d) => ({ evidenceId: d.evidenceId, name: d.name, reason: d.skipped! })),
  };

  // Exact copies: one entry per set of bytes; the rest of the checks look at each set once.
  const bySha = new Map<string, TriageDoc[]>();
  for (const d of docs) bySha.set(d.sha256, [...(bySha.get(d.sha256) ?? []), d]);
  for (const [sha256, list] of bySha)
    if (new Set(list.map((d) => d.path)).size > 1) report.exactCopies.push({ sha256, files: list.map(ref) });
  const unique = [...bySha.values()].map((l) => l[0]).filter((d) => d.features);

  const byText = new Map<string, TriageDoc[]>();
  for (const d of unique)
    if (d.features!.textHash) byText.set(d.features!.textHash, [...(byText.get(d.features!.textHash) ?? []), d]);
  for (const list of byText.values()) if (list.length > 1) report.sameText.push({ files: list.map(ref) });

  // Versions: files that share most runs of words, joined into groups; files already listed as holding the same text
  // are left out, and so is a plain-text copy of another file: it is a reading of that document, not a draft of it.
  const textRep = new Map<string, TriageDoc>();
  for (const list of byText.values()) textRep.set(list[0].evidenceId, list[0]);
  const candidates = unique.filter((d) => d.features!.minhash && textRep.has(d.evidenceId) && !d.textCopyOf);
  const parent = candidates.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const best = new Map<number, number>();
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const s = similarity(candidates[i].features!.minhash!, candidates[j].features!.minhash!);
      if (s < VERSION_SIMILARITY) continue;
      parent[find(i)] = find(j);
      best.set(i, Math.max(best.get(i) ?? 0, s));
      best.set(j, Math.max(best.get(j) ?? 0, s));
    }
  }
  const groups = new Map<number, number[]>();
  candidates.forEach((_, i) => {
    if (best.has(i)) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  });
  const versionFlags = new Map<string, string[]>();
  for (const members of groups.values()) {
    const files = members
      .map((i) => {
        const d = candidates[i];
        const date = isoDay(d.features!.created) ?? isoDay(d.features!.modified);
        return { ...ref(d), ...(date ? { date } : {}), similarity: Math.round(best.get(i)! * 100) / 100 };
      })
      .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.name.localeCompare(b.name));
    report.versions.push({ files });
    const soft = new Set(members.map((i) => candidates[i].features!.software).filter(Boolean));
    if (soft.size > 1) {
      for (const i of members) {
        const d = candidates[i];
        versionFlags.set(d.evidenceId, [
          ...(versionFlags.get(d.evidenceId) ?? []),
          `Its versions were made with different software (${[...soft].join('; ')}); this one says "${d.features!.software ?? 'nothing'}".`,
        ]);
      }
    }
  }

  // Values found in more than one file. An address or sum in every file (a letterhead) says little, so those go last.
  const byValue = new Map<
    string,
    {
      kind: IdentifierKind;
      label?: string;
      value: string;
      files: Map<string, { evidenceId: string; name: string; page: number; context: string }>;
    }
  >();
  for (const d of unique) {
    for (const id of d.features!.identifiers) {
      const key = `${id.kind}:${id.value}`;
      let entry = byValue.get(key);
      if (!entry)
        byValue.set(
          key,
          (entry = { kind: id.kind, ...(id.label ? { label: id.label } : {}), value: id.value, files: new Map() }),
        );
      if (!entry.files.has(d.evidenceId))
        entry.files.set(d.evidenceId, { evidenceId: d.evidenceId, name: d.name, page: id.page, context: id.context });
    }
  }
  const rank: Record<IdentifierKind, number> = { reference: 0, iban: 1, amount: 2, email: 3 };
  report.shared = [...byValue.values()]
    .filter((e) => e.files.size > 1)
    .map((e) => ({
      kind: e.kind,
      ...(e.label ? { label: e.label } : {}),
      value: e.value,
      files: [...e.files.values()],
    }))
    .sort((a, b) => {
      const everywhere = (n: number) => (unique.length > 3 && n >= unique.length * 0.8 ? 1 : 0);
      return (
        everywhere(a.files.length) - everywhere(b.files.length) ||
        rank[a.kind] - rank[b.kind] ||
        b.files.length - a.files.length
      );
    })
    .slice(0, 200);

  for (const d of unique) {
    const f = d.features!;
    const notes = [...f.observations, ...(versionFlags.get(d.evidenceId) ?? [])];
    const created = isoDay(f.created);
    if (created && f.latestStatedDate && f.latestStatedDate.value > created) {
      notes.push(
        `The text states ${f.latestStatedDate.value} (page ${f.latestStatedDate.page}), after the file records being created (${created}). The file was changed after it was made, its date is wrong, or the date in the text is a future one.`,
      );
    }
    const modified = isoDay(f.modified);
    if (created && modified && modified < created)
      notes.push(`The file records being modified (${modified}) before it was created (${created}).`);
    if (notes.length) report.flags.push({ evidenceId: d.evidenceId, name: d.name, notes });
  }
  return report;
}
