import type { EvidenceRecord, ModelProfile, ScanWord, BatchJob } from '../../shared/types';
import { accessOf } from '../../shared/providers';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import { describeModelError } from '../models';
import { transcribeJob } from '../forensics/transcribe';
import { formatJob } from '../forensics/format';
import { finishBatch, type PageJob } from '../forensics/pagejob';
import { type BatchClient, batchClientFor } from '../models/batch';
import type { SecretStore } from '../secrets';
import type { Store } from '../store';
import { now } from '../util';
import type { ApiDeps } from '../api';

/** Transcripts sent as a batch: submitted elsewhere, polled here, and finished when the batch ends. */
export function createBatchJobs({
  deps,
  store,
  secrets,
  evidence,
  audit,
  runs,
  scanLines,
}: {
  deps: ApiDeps;
  store: Store;
  secrets: SecretStore;
  evidence: EvidenceStore;
  audit: AuditLog;
  runs: Map<string, AbortController>;
  scanLines(record: EvidenceRecord, page: number): Promise<ScanWord[][] | null>;
}) {
  const db = store.db;
  // ---------- transcripts sent as a batch ----------
  // The batch's id is kept on disk; every few minutes the services are asked how far each has got, and when
  // one has ended its answers are put on their pages and the copy is saved, as a live transcript would be.
  const batchFor = (profile: ModelProfile): BatchClient | null =>
    deps.batchClientFor ? deps.batchClientFor(profile) : batchClientFor(profile, secrets);
  const pageJobFor = (from: 'pictures' | 'ocr', rec: EvidenceRecord, actor: string): Promise<PageJob> =>
    from === 'ocr'
      ? formatJob({ evidence, scanLines }, rec, actor)
      : transcribeJob({ evidence, prepareImage: deps.prepareImage }, rec, actor);
  const publishBatch = (job: BatchJob): void => {
    store.save();
    deps.emit({ chatId: job.id, type: 'batch_job', job: { ...job } });
  };
  /** The answers of an ended batch, put on their pages and saved as the copy. */
  const finishBatchJob = async (job: BatchJob, batch: BatchClient): Promise<void> => {
    const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId) ?? null;
    job.stage = 'saving';
    publishBatch(job);
    try {
      if (!profile)
        throw new Error(`The AI model "${job.profileName}" was removed, so its answers cannot be collected.`);
      const member = db.workspace.members.find((m) => m.id === job.by);
      const rec = evidence.open(job.evidenceId, job.projectId, {
        actor: job.by,
        via: 'transcribe',
        ...(member ? { user: { id: member.id, name: member.name } } : {}),
        model: {
          profile: profile.name,
          model: profile.model,
          endpoint: profile.baseUrl ?? 'api.anthropic.com',
          access: accessOf(profile),
        },
      });
      const answers = await batch.results(job.batchId);
      const plan = await pageJobFor(job.from, rec, job.by);
      const missing =
        answers.size === 0
          ? 'the batch ended with no answers'
          : 'no answer came back for this page before the batch ended';
      const { record } = await finishBatch(
        { evidence, audit, render: deps.freeze },
        plan,
        job.by,
        { profile, client: job.client },
        job.batchId,
        answers,
        missing,
      );
      job.resultId = record.id;
      job.stage = 'done';
      // The pages and answers are no longer needed at the service.
      await batch.remove(job.batchId).catch(() => undefined);
    } catch (err) {
      job.stage = 'failed';
      job.error = describeModelError(err);
    } finally {
      job.finishedAt = now();
      if (runs.size === 0) evidence.releaseWorkingCopies();
      publishBatch(job);
    }
  };
  let checkingBatches: Promise<void> | null = null;
  const checkBatchJobs = (): Promise<void> => {
    checkingBatches ??= (async () => {
      for (const job of db.batchJobs.filter((j) => j.stage === 'waiting')) {
        const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId);
        const batch = profile ? batchFor(profile) : null;
        if (!profile || !batch) {
          job.stage = 'failed';
          job.error = `The AI model "${job.profileName}" was removed or no longer takes batches, so its answers cannot be collected.`;
          job.finishedAt = now();
          publishBatch(job);
          continue;
        }
        try {
          const state = await batch.check(job.batchId);
          job.checkedAt = now();
          job.done = state.done;
          job.total = state.total || job.total;
          if (state.status === 'failed') {
            job.stage = 'failed';
            job.error = `${profile.name} could not run the batch: ${state.error ?? 'no reason given'}.`;
            job.finishedAt = now();
          }
          publishBatch(job);
          if (state.status === 'ended') await finishBatchJob(job, batch);
        } catch {
          // Offline or the service is busy: the next check tries again.
        }
      }
    })().finally(() => {
      checkingBatches = null;
    });
    return checkingBatches;
  };
  const batchPollMs = deps.batchPollMs ?? 120_000;
  if (batchPollMs > 0) {
    setTimeout(() => void checkBatchJobs(), 5_000).unref?.();
    setInterval(() => {
      if (db.batchJobs.some((j) => j.stage === 'waiting')) void checkBatchJobs();
    }, batchPollMs).unref?.();
  }
  return { batchFor, pageJobFor, publishBatch, finishBatchJob, checkBatchJobs };
}
