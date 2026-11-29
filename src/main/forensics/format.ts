import { accessOf, privacyParams, regionOf } from '../../shared/providers';
import type { EvidenceRecord, ScanWord, Turn } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import { describeModelError } from '../models';
import { now, sha256Hex } from '../util';
import { pageHeading, type RenderPdf, saveTranscript, stripFences, type TranscribeResult, type TranscribeRun, TRANSCRIBE_PARALLEL, withRetry } from './transcribe';

/**
 * Asks a model to add Markdown structure to text OCR already read, without touching the words. It
 * sees only text: each line placed where it sits on the page, so it can tell headings, lists,
 * columns and tables apart.
 */
export const FORMAT_PROMPT = `You format one page of a document for a forensic review. Its words were read from a scan by OCR on the reviewer's computer. You are given each line of the page in reading order, placed as it sits on the page:
- leading spaces show how far the line is indented;
- a run of spaces inside a line shows a gap, as between table columns or a label and its value;
- [large] at the start of a line means its text is bigger than the body text, as in a heading;
- a blank line shows extra space above the next line.
There may also be a few lines of digital text that sits on top of the scan, such as an exhibit stamp or a page number.

Write the page out in Markdown, using that layout to restore its structure:
- Headings as Markdown headings at the level their size and position suggest.
- Paragraphs as paragraphs: join lines that were only wrapped by the page width. Keep line breaks where they carry meaning: addresses, letterheads, signature blocks, forms.
- Bulleted and numbered lists as Markdown lists, keeping the document's own numbering ("1.", "(a)", "iv.").
- Text in columns as a Markdown table with the same rows and columns. Leave an empty cell empty.
- Form fields as "Label: value".
- Digital text on top of the scan, such as an exhibit stamp, at the end, as [stamp: "..."].

Rules:
- Use every word you are given, exactly as given, in the same order, including what look like OCR mistakes, odd capitalisation and punctuation. Do not correct, add, drop, summarise, translate or complete any word. The reviewer's check compares your words with the OCR text and flags every difference.
- You may only add Markdown symbols, line breaks and the [stamp: "..."] marking.
- Write nothing but the page: no introduction, no notes, no code fences. Do not indent lines with spaces.

Example. Given:
[large] QUARTERLY REPORT

       Prepared by: J. Smith
       The board met twice in the quarter and
       approved the budget for the new site.

       Item          Cost
       Roof          $4,000
       Windows       $1,200

Digital text on top of the scan:
EX 12

You write:
# QUARTERLY REPORT

Prepared by: J. Smith

The board met twice in the quarter and approved the budget for the new site.

| Item | Cost |
| --- | --- |
| Roof | $4,000 |
| Windows | $1,200 |

[stamp: "EX 12"]`;

/** One line of layout text per OCR line. Columns are 1/100 of the page's width. */
export function layoutText(lines: ScanWord[][]): string {
  if (lines.length === 0) return '';
  const heights = lines.map((l) => median(l.map((w) => w.y1 - w.y0))).filter((h) => h > 0);
  const body = median(heights);
  // The width of one character, from the words themselves, to turn gaps into spaces.
  let chars = 0, width = 0;
  for (const l of lines) for (const w of l) { chars += w.text.length; width += w.x1 - w.x0; }
  const charW = chars > 0 ? width / chars : 0.01;
  // Space between lines, against the page's usual spacing, so a double-spaced page is not all blank lines.
  const tops = lines.map((l) => Math.min(...l.map((w) => w.y0)));
  const bottoms = lines.map((l) => Math.max(...l.map((w) => w.y1)));
  const gaps = tops.slice(1).map((t, i) => t - bottoms[i]);
  const usual = Math.max(median(gaps.filter((g) => g > 0)), body * 0.3);
  const out: string[] = [];
  lines.forEach((line, n) => {
    const height = median(line.map((w) => w.y1 - w.y0));
    if (n > 0 && gaps[n - 1] > usual * 1.6) out.push('');
    let text = ' '.repeat(Math.max(0, Math.round(line[0].x0 / charW / 1.2)));
    if (height > body * 1.3) text = `[large] ${text.trimStart()}`;
    line.forEach((w, i) => {
      if (i > 0) {
        const gap = w.x0 - line[i - 1].x1;
        text += gap > charW * 2.5 ? ' '.repeat(Math.max(3, Math.round(gap / charW))) : ' ';
      }
      text += w.text;
    });
    out.push(text.trimEnd());
  });
  return out.join('\n');
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** The words of a text, for comparing: letters and digits only, capitals kept. Markdown and checkboxes are left out. */
export function wordsOf(text: string, markdown: boolean): string[] {
  let t = text.normalize('NFKC');
  if (markdown) {
    t = t
      .replace(/\[stamp:\s*"([^"]*)"\]/gi, ' $1 ')
      .replace(/\[(?:x| )\]/gi, ' ')
      .replace(/<\/?u>/gi, ' ')
      .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, ' ');
  }
  return t.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Words the model added, and words of the OCR text it left out, in order. */
export function compareWords(source: string[], made: string[]): { added: string[]; missing: string[] } {
  // Longest common subsequence: a page is a few hundred words, so the table stays small.
  const n = source.length, m = made.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[i][j] = source[i] === made[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const added: string[] = [], missing: string[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (source[i] === made[j]) { i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) missing.push(source[i++]); else added.push(made[j++]);
  }
  while (i < n) missing.push(source[i++]);
  while (j < m) added.push(made[j++]);
  return { added, missing };
}

/** The note put under a page whose formatted words differ from the OCR text. */
export function differenceNote(diff: { added: string[]; missing: string[] }): string {
  const list = (xs: string[]) => xs.slice(0, 12).map((x) => `"${x}"`).join(', ') + (xs.length > 12 ? ` and ${xs.length - 12} more` : '');
  const parts = [
    diff.added.length ? `added ${list(diff.added)}` : '',
    diff.missing.length ? `left out ${list(diff.missing)}` : '',
  ].filter(Boolean);
  return `[Check: the model's version of this page differs from the OCR text. It ${parts.join(' and ')}.]`;
}

/**
 * Format a document from its OCR text: no picture leaves the computer, only the words and where
 * they sit, so any model can do it. Each page is a model call of its own, logged like any other.
 * The words that come back are compared with the OCR text and every difference is noted on the page.
 */
export async function formatFromOcr(
  deps: { evidence: EvidenceStore; audit: AuditLog; scanLines(rec: EvidenceRecord, page: number): Promise<ScanWord[][] | null>; render?: RenderPdf },
  rec: EvidenceRecord, actor: string, run: TranscribeRun,
): Promise<TranscribeResult> {
  const { evidence, audit } = deps;
  if (rec.derivedFrom) throw new Error(`"${rec.name}" is itself a copy made by the app. Format the original instead.`);
  // Reading a long scan for the first time takes a while: say so before it starts.
  run.onProgress?.(0, 0, 'Reading the scan');
  const text = await evidence.text(rec);
  if (text.unit !== 'page' || text.times) throw new Error(`Only scans, photographs and PDFs can be formatted this way; "${rec.name}" is not one.`);
  const { profile, provider } = run;
  const endpoint = profile.baseUrl ?? 'api.anthropic.com';
  const engine = `${profile.name} · ${profile.model}`;
  const out: string[] = new Array(text.pages.length);
  const transcribed: number[] = [], fromFile: number[] = [], failed: number[] = [];
  let firstFailure = '';

  const doPage = async (i: number) => {
    const page = i + 1;
    if (run.signal.aborted) throw new Error('Cancelled before the transcript was finished.');
    const pageText = text.pages[i].trim();
    if (!pageText) { fromFile.push(page); out[i] = `${pageHeading(page, 'no text on this page')}\n\n`; return; }
    // A scanned page is sent with its layout; a page with its own text is sent as the file has it.
    const lines = text.ocr?.[page] !== undefined ? await deps.scanLines(rec, page).catch(() => null) : null;
    let source = pageText;
    if (lines && lines.length > 0) {
      const layout = layoutText(lines);
      const onScan = new Set(wordsOf(layout, false));
      // Text such as an exhibit stamp is in the PDF itself, not in the scan's picture.
      const digital = pageText.split('\n').filter((l) => { const w = wordsOf(l, false); return w.length > 0 && w.every((x) => !onScan.has(x)); });
      source = digital.length ? `${layout}\n\nDigital text on top of the scan:\n${digital.join('\n')}` : layout;
    }
    audit.append({
      actor, projectId: rec.projectId, action: 'model.request',
      detail: {
        ...(run.chatId ? { chatId: run.chatId } : {}), purpose: 'format-ocr', page, profile: profile.name, requestedModel: profile.model, endpoint,
        access: accessOf(profile), dataPolicy: profile.dataPolicy, ...(profile.zdrOnly ? { zdrOnlyRequested: true } : {}),
        ...(regionOf(profile) ? { region: regionOf(profile) } : {}), ...(Object.keys(privacyParams(profile)).length ? { privacyParams: privacyParams(profile) } : {}),
        evidenceSent: [rec.id], textSha256: sha256Hex(source), ...(run.client ?? {}),
      },
    });
    try {
      const turns: Turn[] = [{ role: 'user', text: `Page ${page} of "${rec.name}":\n\n${source}`, by: actor, at: now() }];
      const res = await withRetry(() => provider.run({ system: FORMAT_PROMPT, turns, tools: [], signal: run.signal, onText: () => {}, thinking: 'off' }), run.signal);
      audit.append({
        actor, projectId: rec.projectId, action: 'model.response',
        detail: {
          ...(run.chatId ? { chatId: run.chatId } : {}), purpose: 'format-ocr', page, profile: profile.name, kind: profile.kind, requestedModel: profile.model,
          servedModel: res.servedModel, endpoint, access: accessOf(profile), stop: res.stop, textSha256: sha256Hex(res.text), usage: res.usage,
        },
      });
      // A scan never holds code, so indentation that Markdown would print as a code block is taken off.
      const md = stripFences(res.text.trim()).split('\n').map((l) => (/^\s*([-*+]|\d+[.)])\s/.test(l) ? l : l.trimStart())).join('\n');
      if (res.stop === 'refusal' || !md) throw new Error('no formatted page came back');
      const diff = compareWords(wordsOf(source.replace(/^Digital text on top of the scan:$/m, '').replace(/\[large\]/g, ''), false), wordsOf(md, true));
      const notes = [
        res.stop === 'max_tokens' ? '[The model stopped at its output limit; the end of this page may be missing.]' : '',
        diff.added.length || diff.missing.length ? differenceNote(diff) : '',
      ].filter(Boolean).join('\n\n');
      transcribed.push(page);
      out[i] = `${pageHeading(page, `formatted by ${res.servedModel} from the OCR text`)}\n\n${md}${notes ? `\n\n${notes}` : ''}`;
    } catch (err) {
      if (run.signal.aborted) throw err;
      failed.push(page);
      firstFailure ||= describeModelError(err).slice(0, 300);
      out[i] = `${pageHeading(page, 'not formatted; OCR text as read')}\n\n[The model could not format this page: ${describeModelError(err).slice(0, 200)}]\n\n${pageText}`;
    }
  };

  let next = 0, finished = 0;
  run.onProgress?.(0, text.pages.length, 'Formatting pages');
  await Promise.all(Array.from({ length: Math.min(TRANSCRIBE_PARALLEL, text.pages.length) }, async () => {
    while (next < text.pages.length) {
      await doPage(next++);
      finished += 1;
      run.onProgress?.(finished, text.pages.length, 'Formatting pages');
    }
  }));
  for (const list of [transcribed, fromFile, failed]) list.sort((a, b) => a - b);
  if (transcribed.length === 0) throw new Error(`No page of "${rec.name}" could be formatted${firstFailure ? `: ${firstFailure}` : ': it has no text'}.`);
  run.onProgress?.(text.pages.length, text.pages.length, deps.render ? 'Making the PDF' : 'Saving');
  const about = [
    `Made from the file with SHA-256 ${rec.sha256}.`,
    `Formatted by ${engine}, ${now()}, from the text read by OCR on this computer. No picture of the pages was sent.`,
    'Its words were compared with the OCR text, and any difference is noted on the page. OCR can misread words. The original is the evidence: check anything that matters against it.',
  ];
  const record = await saveTranscript(evidence, rec, actor, `${engine} (from OCR text)`, about, out, deps.render);
  return { record, transcribed, fromFile, failed };
}
