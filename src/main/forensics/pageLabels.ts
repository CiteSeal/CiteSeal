import type { EvidenceRecord, PageLabel } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import { describeModelError } from '../models';
import type { ModelResponse, ModelTurn, ToolSpec } from '../models/types';
import { now } from '../util';
import { evidenceImage, imageKey, type PrepareImage } from './images';
import { requestDetail, responseDetail } from './pagejob';
import { TRANSCRIBE_PARALLEL, type TranscribeRun, withRetry } from './transcribe';

/** The audit log's name for these calls. */
export const LABEL_PURPOSE = 'read-label';

/**
 * Asks a model to read the exhibit label off one page picture: what a sticker or stamp says, as it says it. The
 * answer is only a suggestion for a person to accept, so the prompt asks for what is on the page and nothing more,
 * and for an empty label whenever the model is not sure.
 */
export const LABEL_PROMPT = `You read one thing from a picture of a page of a court record or case file, for a forensic review: the exhibit label on it.

An exhibit label is the sticker, stamp or handwritten mark that names the page's exhibit, such as "State's Exhibit 302", "Defendant's Exhibit B", "Plaintiff's Exhibit 12" or "Exhibit 7". It is often a sticker in a corner, in a margin or at the foot of the page, and its number is often handwritten.

Rules:
- Copy the label exactly as it is stamped or written: the same words, the same capitalization and the same number. Do not tidy it, correct it or complete it.
- Only a label that is on this page counts. Do not take a number from the text of the page, a page number, a case number, a date or a Bates number.
- If the page shows no exhibit label, or you are not sure of a word or a digit in it, answer with an empty label. Never guess.
- Answer with JSON and nothing else, in this form: {"label": "State's Exhibit 302"}. For no label: {"label": ""}.`;

/** The one tool the conversation refers to; it is never run, it only carries the picture. */
const VIEW_PAGE: ToolSpec = {
  name: 'view_page',
  description: 'Shows a page of the document.',
  inputSchema: { type: 'object', properties: { page: { type: 'number' } }, required: ['page'] },
};

/** What a model said that means "there is no label here", whatever words it used. */
const NO_LABEL =
  /^(none|n\/a|na|null|nil|no|no label|no exhibit|unknown|not visible|not sure|unsure|unclear|illegible)\b/i;

/** The longest label taken: an exhibit label is a few words, and anything longer is a sentence the model wrote. */
const LABEL_MAX = 80;

/**
 * The label in a model's answer, or an empty string when it saw none. Looks for the JSON asked for, with or without a
 * code fence or words around it, and then for a `label:` line. Returns null when the answer says nothing usable, so the
 * page is shown as not read rather than as having no label.
 */
export function parseLabel(answer: string): string | null {
  const text = answer.trim();
  if (!text) return null;
  let raw: string | undefined;
  const json = /\{[\s\S]*\}/.exec(text);
  if (json) {
    try {
      const value = (JSON.parse(json[0]) as { label?: unknown }).label;
      if (typeof value === 'string') raw = value;
      else if (value === null) raw = '';
    } catch {
      // Not valid JSON: the patterns below try what is in it.
    }
  }
  if (raw === undefined) {
    const quoted = /["']?label["']?\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(null))/i.exec(text);
    if (quoted) raw = quoted[3] ? '' : (quoted[1] ?? quoted[2] ?? '').replace(/\\(["'\\])/g, '$1');
  }
  if (raw === undefined) {
    const line = /^label\s*:\s*(.*)$/im.exec(text);
    if (line) raw = line[1];
  }
  if (raw === undefined) return null;
  const label = raw
    .replace(/\s+/g, ' ')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .trim();
  if (label === '' || NO_LABEL.test(label) || !/[a-z0-9]/i.test(label)) return '';
  // A sentence is not a label.
  return label.length > LABEL_MAX ? '' : label;
}

export interface PageLabelsRun extends TranscribeRun {
  /** The pages are told as they are read, so a screen can say where it is. */
  onPage?(page: number, done: number, total: number): void;
}

/**
 * Sends a picture of each page asked for to a model, a few at a time, and returns what it read of each. One page
 * that fails (a refusal, a page with no picture, an answer that says nothing) does not lose the others. Every picture
 * sent is a model call logged as such, with the picture it carried, the same as a transcript's pages are.
 */
export async function readPageLabels(
  deps: { evidence: EvidenceStore; audit: AuditLog; prepareImage?: PrepareImage },
  rec: EvidenceRecord,
  actor: string,
  pages: number[],
  run: PageLabelsRun,
): Promise<PageLabel[]> {
  const out: PageLabel[] = [];
  const job = { purpose: LABEL_PURPOSE, rec };
  let next = 0;
  let finished = 0;
  run.onPage?.(pages[0] ?? 0, 0, pages.length);
  const doPage = async (page: number): Promise<PageLabel | null> => {
    const ref = { evidenceId: rec.id, page };
    let image;
    try {
      image = await evidenceImage(deps.evidence, rec, ref, deps.prepareImage);
    } catch (err) {
      return { page, label: '', failed: describeModelError(err).slice(0, 200) };
    }
    const at = now();
    const label = `page ${page} of "${rec.name}"`;
    const turns: ModelTurn[] = [
      { role: 'user', text: `Read the exhibit label on ${label}.`, by: actor, at },
      {
        role: 'assistant',
        text: '',
        toolCalls: [{ id: 'page', name: VIEW_PAGE.name, input: { page } }],
        profileId: '',
        model: '',
        at,
      },
      {
        role: 'tool',
        results: [{ id: 'page', name: VIEW_PAGE.name, content: `${label} follows.`, isError: false, images: [ref] }],
      },
    ];
    deps.audit.append({
      actor,
      projectId: rec.projectId,
      action: 'model.request',
      detail: requestDetail(job, run, page, { picturesSent: [rec.id] }),
    });
    let res: ModelResponse;
    try {
      res = await withRetry(
        () =>
          run.provider.run({
            system: LABEL_PROMPT,
            turns,
            tools: [VIEW_PAGE],
            images: new Map([[imageKey(ref), image]]),
            signal: run.signal,
            onText: () => {},
            thinking: 'off',
          }),
        run.signal,
      );
    } catch (err) {
      // Stopped by the person: what was read before is kept, and this page is simply not read.
      if (run.signal.aborted) return null;
      return { page, label: '', failed: describeModelError(err).slice(0, 200) };
    }
    deps.audit.append({
      actor,
      projectId: rec.projectId,
      action: 'model.response',
      detail: responseDetail(job, run, page, res),
    });
    const read = res.stop === 'refusal' ? null : parseLabel(res.text);
    if (read === null)
      return {
        page,
        label: '',
        failed: res.stop === 'refusal' ? 'The model declined to answer.' : 'The model’s answer could not be read.',
      };
    return { page, label: read };
  };
  await Promise.all(
    Array.from({ length: Math.min(TRANSCRIBE_PARALLEL, pages.length) }, async () => {
      while (next < pages.length) {
        if (run.signal.aborted) return;
        const page = pages[next++];
        const read = await doPage(page);
        if (read) out.push(read);
        finished += 1;
        run.onPage?.(pages[next] ?? page, finished, pages.length);
      }
    }),
  );
  return out.sort((a, b) => a.page - b.page);
}
