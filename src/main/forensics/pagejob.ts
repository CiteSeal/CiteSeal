import { accessOf, privacyParams, regionOf } from '../../shared/providers';
import type { EvidenceRecord, ModelProfile } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import { describeModelError } from '../models';
import type { BatchClient, BatchItem } from '../models/batch';
import type { ModelRequest, ModelResponse } from '../models/types';
import { now, sha256Hex } from '../util';
import {
  type RenderPdf,
  saveTranscript,
  type TranscribeResult,
  type TranscribeRun,
  TRANSCRIBE_PARALLEL,
  withRetry,
} from './transcribe';

/** One page of a copy the app has a model make: what is sent for it, and what goes on the page after. */
export type PagePlan =
  | { skip: string }
  | {
      req: Omit<ModelRequest, 'signal' | 'onText'>;
      /** What the audit entry says was sent, besides the document. */
      sent: Record<string, unknown>;
      /** The page as written into the copy. Throws when the answer cannot be used. */
      finish(res: ModelResponse): string;
      /** The page when the model gave nothing usable. */
      fail(why: string): string;
    };

/**
 * A copy made page by page by a model: a transcript from page pictures, or one formatted from OCR text. The
 * same plan is sent live, a few pages at a time, or as one batch answered later.
 */
export interface PageJob {
  rec: EvidenceRecord;
  /** The audit log's name for the calls, as "transcribe" or "format-ocr". */
  purpose: string;
  pages: number;
  /** Which pages of the original are wider than tall, so the copy prints them that way; absent when that is not known. */
  landscape?: boolean[];
  /** Shown while the pages are sent. */
  step: string;
  /**
   * The plan for page i (0-based). Without payload, the picture is not prepared: used when a batch's answers
   * come back, where only the page's other text is needed.
   */
  plan(i: number, payload: boolean): Promise<PagePlan>;
  /** The error when no page came out. */
  none(firstFailure: string): string;
  /** The lines put above the pages, and the engine as recorded with the copy. */
  about(engine: string, batched: boolean): string[];
  engine(engine: string): string;
}

export interface PageJobDeps {
  evidence: EvidenceStore;
  audit: AuditLog;
  render?: RenderPdf;
}

/** Who made the calls, for the audit log: the profile and the computer, and the review they belong to. */
export interface PageJobRun {
  profile: ModelProfile;
  chatId?: string;
  client?: Record<string, unknown>;
}

/** What the audit log says about a page sent to a model: the job's purpose and document, who answers, and what went. */
export const requestDetail = (
  job: Pick<PageJob, 'purpose' | 'rec'>,
  run: PageJobRun,
  page: number,
  sent: Record<string, unknown>,
  batchId?: string,
) => {
  const { profile } = run;
  return {
    ...(run.chatId ? { chatId: run.chatId } : {}),
    purpose: job.purpose,
    page,
    profile: profile.name,
    requestedModel: profile.model,
    endpoint: profile.baseUrl ?? 'api.anthropic.com',
    access: accessOf(profile),
    dataPolicy: profile.dataPolicy,
    ...(profile.zdrOnly ? { zdrOnlyRequested: true } : {}),
    ...(regionOf(profile) ? { region: regionOf(profile) } : {}),
    ...(Object.keys(privacyParams(profile)).length ? { privacyParams: privacyParams(profile) } : {}),
    evidenceSent: [job.rec.id],
    ...sent,
    ...(batchId !== undefined ? { batch: true } : {}),
    ...(run.client ?? {}),
  };
};

/** What the audit log says about a model's answer to a page. */
export const responseDetail = (
  job: Pick<PageJob, 'purpose'>,
  run: PageJobRun,
  page: number,
  res: ModelResponse,
  batchId?: string,
) => ({
  ...(run.chatId ? { chatId: run.chatId } : {}),
  purpose: job.purpose,
  page,
  profile: run.profile.name,
  kind: run.profile.kind,
  requestedModel: run.profile.model,
  servedModel: res.servedModel,
  endpoint: run.profile.baseUrl ?? 'api.anthropic.com',
  access: accessOf(run.profile),
  stop: res.stop,
  textSha256: sha256Hex(res.text),
  usage: res.usage,
  ...(batchId ? { batchId } : {}),
});

/** Collects the pages as they come out, then saves the copy. */
function collector(job: PageJob) {
  const out: string[] = new Array(job.pages);
  const transcribed: number[] = [],
    fromFile: number[] = [],
    failed: number[] = [];
  let firstFailure = '';
  return {
    skip(i: number, entry: string) {
      fromFile.push(i + 1);
      out[i] = entry;
    },
    settle(
      deps: PageJobDeps,
      run: PageJobRun,
      actor: string,
      i: number,
      plan: Extract<PagePlan, { req: unknown }>,
      res: ModelResponse | Error,
      batchId?: string,
    ) {
      const page = i + 1;
      if (!(res instanceof Error)) {
        deps.audit.append({
          actor,
          projectId: job.rec.projectId,
          action: 'model.response',
          detail: responseDetail(job, run, page, res, batchId),
        });
        try {
          out[i] = plan.finish(res);
          transcribed.push(page);
          return;
        } catch (err) {
          res = err instanceof Error ? err : new Error(String(err));
        }
      }
      failed.push(page);
      const why = describeModelError(res);
      firstFailure ||= why.slice(0, 300);
      out[i] = plan.fail(why.slice(0, 200));
    },
    async save(
      deps: PageJobDeps,
      run: PageJobRun,
      actor: string,
      batched: boolean,
      onProgress?: TranscribeRun['onProgress'],
    ): Promise<TranscribeResult> {
      for (const list of [transcribed, fromFile, failed]) list.sort((a, b) => a - b);
      if (transcribed.length === 0) throw new Error(job.none(firstFailure));
      onProgress?.(job.pages, job.pages, deps.render ? 'Making the PDF' : 'Saving');
      const engine = `${run.profile.name} · ${run.profile.model}`;
      const record = await saveTranscript(
        deps.evidence,
        job.rec,
        actor,
        job.engine(engine),
        job.about(engine, batched),
        out,
        deps.render,
        job.landscape,
      );
      return { record, transcribed, fromFile, failed };
    },
  };
}

/** Sends the pages now, a few at a time, and saves the copy. */
export async function runLive(
  deps: PageJobDeps,
  job: PageJob,
  actor: string,
  run: TranscribeRun,
): Promise<TranscribeResult> {
  const pages = collector(job);
  const doPage = async (i: number) => {
    if (run.signal.aborted) throw new Error('Canceled before the transcript was finished.');
    const plan = await job.plan(i, true);
    if ('skip' in plan) {
      pages.skip(i, plan.skip);
      return;
    }
    deps.audit.append({
      actor,
      projectId: job.rec.projectId,
      action: 'model.request',
      detail: requestDetail(job, run, i + 1, plan.sent),
    });
    let res: ModelResponse | Error;
    try {
      res = await withRetry(() => run.provider.run({ ...plan.req, signal: run.signal, onText: () => {} }), run.signal);
    } catch (err) {
      if (run.signal.aborted) throw err;
      res = err instanceof Error ? err : new Error(String(err));
    }
    pages.settle(deps, run, actor, i, plan, res);
  };
  // A few pages at a time: much faster than one by one, and gentle enough that providers rarely throttle it.
  let next = 0,
    finished = 0;
  run.onProgress?.(0, job.pages, job.step);
  await Promise.all(
    Array.from({ length: Math.min(TRANSCRIBE_PARALLEL, job.pages) }, async () => {
      while (next < job.pages) {
        await doPage(next++);
        finished += 1;
        run.onProgress?.(finished, job.pages, job.step);
      }
    }),
  );
  return pages.save(deps, run, actor, false, run.onProgress);
}

/** The id each page's request carries in a batch. */
const itemId = (page: number) => `page-${page}`;

/**
 * Sends every page that needs the model as one batch, to be answered within 24 hours. Each page is logged as
 * sent now, with the batch's id, since that is when it leaves the computer.
 */
export async function submitBatch(
  deps: PageJobDeps,
  job: PageJob,
  actor: string,
  run: PageJobRun,
  batch: BatchClient,
): Promise<{ batchId: string; pages: number[] }> {
  const items: BatchItem[] = [];
  const sent: { page: number; detail: Record<string, unknown> }[] = [];
  for (let i = 0; i < job.pages; i++) {
    const plan = await job.plan(i, true);
    if ('skip' in plan) continue;
    items.push({ id: itemId(i + 1), req: plan.req });
    sent.push({ page: i + 1, detail: plan.sent });
  }
  if (items.length === 0) throw new Error(job.none(''));
  const batchId = await batch.submit(items);
  for (const s of sent) {
    deps.audit.append({
      actor,
      projectId: job.rec.projectId,
      action: 'model.request',
      detail: { ...requestDetail(job, run, s.page, s.detail, batchId), batchId },
    });
  }
  return { batchId, pages: sent.map((s) => s.page) };
}

/** Puts a finished batch's answers on their pages and saves the copy. */
export async function finishBatch(
  deps: PageJobDeps,
  job: PageJob,
  actor: string,
  run: PageJobRun,
  batchId: string,
  answers: Map<string, ModelResponse | Error>,
  missing: string,
): Promise<TranscribeResult> {
  const pages = collector(job);
  for (let i = 0; i < job.pages; i++) {
    const plan = await job.plan(i, false);
    if ('skip' in plan) {
      pages.skip(i, plan.skip);
      continue;
    }
    pages.settle(deps, run, actor, i, plan, answers.get(itemId(i + 1)) ?? new Error(missing), batchId);
  }
  return pages.save(deps, run, actor, true);
}

/** The line about when and how the copy was made. */
export const madeWhen = (batched: boolean) => (batched ? `${now()}, sent as a batch` : now());
