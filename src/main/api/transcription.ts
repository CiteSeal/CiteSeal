import type { Api, EvidenceRecord, SpeechJob, BatchJob } from '../../shared/types';
import { accessOf, batchOf, missingKey } from '../../shared/providers';
import { createModelProvider, describeModelError, modelKeyName } from '../models';
import { type TranscribeRun } from '../forensics/transcribe';
import { downloadSpeechModel, modelBytes, SPEECH_MODEL, speechModelPresent } from '../speechModel';
import { NO_PICTURES } from '../../shared/vision';
import { formatFromOcr } from '../forensics/format';
import { submitBatch } from '../forensics/pagejob';
import { now } from '../util';
import { clientInfo, type ApiContext } from './context';

/** Transcripts: by a model page by page, as a batch, and of speech in recordings. */
export function transcriptionMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'secrets' | 'audit' | 'evidence' | 'db' | 'runs' | 'state'> & {
    models: Pick<ApiContext['models'], 'learnVision' | 'publicIpFor' | 'profileById'>;
    team: Pick<ApiContext['team'], 'share'>;
    access: Pick<ApiContext['access'], 'me' | 'projectFor'>;
    transcripts: Pick<
      ApiContext['transcripts'],
      'scanLines' | 'transcribe' | 'batchFor' | 'pageJobFor' | 'publishBatch' | 'checkBatchJobs'
    >;
    speechWork: Pick<
      ApiContext['speechWork'],
      'speechState' | 'speechRuns' | 'speechJobs' | 'publishJob' | 'failJob' | 'speech'
    >;
  },
): Pick<
  Api,
  | 'transcribeDocument'
  | 'batchTranscribe'
  | 'checkBatches'
  | 'cancelBatch'
  | 'dismissBatchJob'
  | 'speechModel'
  | 'downloadSpeechModel'
  | 'transcribeSpeech'
  | 'cancelSpeech'
  | 'dismissSpeechJob'
> {
  const { deps, store, secrets, audit, evidence, db, runs } = ctx;
  const { me, projectFor } = ctx.access;
  const { learnVision, publicIpFor, profileById } = ctx.models;
  const { scanLines, transcribe, batchFor, pageJobFor, publishBatch, checkBatchJobs } = ctx.transcripts;
  const { speechState, speechRuns, speechJobs, publishJob, failJob, speech } = ctx.speechWork;
  return {
    async transcribeDocument(projectId, evidenceId, profileId, from = 'pictures') {
      const { project, member } = projectFor(projectId, true);
      const profile = profileById(profileId);
      if (!deps.modelProviderFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })) {
        throw new Error(
          `${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then try again.`,
        );
      }
      const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
      const client = (deps.clientInfo ?? clientInfo)();
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'transcribe',
        user: { id: member.id, name: member.name },
        client,
        model: {
          profile: profile.name,
          model: profile.model,
          endpoint: profile.baseUrl ?? 'api.anthropic.com',
          access: accessOf(profile),
        },
      });
      try {
        const runWith =
          from === 'ocr'
            ? (rec: EvidenceRecord, actor: string, run: TranscribeRun) =>
                formatFromOcr({ evidence, audit, scanLines, render: deps.freeze }, rec, actor, run)
            : transcribe;
        const job = `transcribe:${evidenceId}`;
        const onProgress = (done: number, total: number, step: string) =>
          deps.emit({ chatId: job, type: 'progress', done, total, step });
        const { record: made } = await runWith(record, member.id, {
          onProgress,
          profile,
          provider,
          signal: new AbortController().signal,
          client: { clientIp: client.ip, clientHost: client.host, clientPublicIp: await publicIpFor(profile, project) },
        });
        if (from === 'pictures') learnVision(profile, true);
        return made.id;
      } catch (err) {
        const text = describeModelError(err);
        if (NO_PICTURES.test(text)) learnVision(profile, false);
        throw new Error(text, { cause: err });
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async batchTranscribe(projectId, evidenceId, profileId, from) {
      const { project, member } = projectFor(projectId, true);
      const profile = profileById(profileId);
      if (!batchOf(profile)) throw new Error(`${profile.name} does not take batches. Transcribe it now instead.`);
      if (!deps.batchClientFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })) {
        throw new Error(
          `${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then try again.`,
        );
      }
      const batch = batchFor(profile);
      if (!batch) throw new Error(`${profile.name} does not take batches. Transcribe it now instead.`);
      if (db.batchJobs.some((j) => j.evidenceId === evidenceId && (j.stage === 'waiting' || j.stage === 'saving'))) {
        throw new Error('A batch for this document is already waiting for its answers.');
      }
      const client = (deps.clientInfo ?? clientInfo)();
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'transcribe',
        user: { id: member.id, name: member.name },
        client,
        model: {
          profile: profile.name,
          model: profile.model,
          endpoint: profile.baseUrl ?? 'api.anthropic.com',
          access: accessOf(profile),
        },
      });
      const runInfo = {
        profile,
        client: { clientIp: client.ip, clientHost: client.host, clientPublicIp: await publicIpFor(profile, project) },
      };
      try {
        const plan = await pageJobFor(from, record, member.id);
        const { batchId, pages } = await submitBatch({ evidence, audit }, plan, member.id, runInfo, batch);
        const job: BatchJob = {
          id: `batch:${evidenceId}:${Date.now()}`,
          projectId,
          evidenceId,
          name: record.name,
          from,
          profileId,
          profileName: profile.name,
          model: profile.model,
          batchId,
          by: member.id,
          stage: 'waiting',
          done: 0,
          total: pages.length,
          sentAt: now(),
          client: runInfo.client,
        };
        db.batchJobs.push(job);
        publishBatch(job);
        return { ...job };
      } catch (err) {
        throw new Error(describeModelError(err), { cause: err });
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async checkBatches() {
      await checkBatchJobs();
    },

    async cancelBatch(jobId) {
      const job = db.batchJobs.find((j) => j.id === jobId);
      if (!job) return;
      projectFor(job.projectId, true);
      if (job.stage !== 'waiting') return;
      const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId);
      const batch = profile ? batchFor(profile) : null;
      if (batch) {
        await batch.cancel(job.batchId).catch(() => undefined);
        await batch.remove(job.batchId).catch(() => undefined);
      }
      job.stage = 'canceled';
      job.finishedAt = now();
      audit.append({
        actor: me().id,
        projectId: job.projectId,
        action: 'model.batch_cancel',
        detail: { batchId: job.batchId, evidenceId: job.evidenceId, profile: job.profileName },
      });
      publishBatch(job);
    },

    async dismissBatchJob(jobId) {
      const i = db.batchJobs.findIndex((j) => j.id === jobId && !['waiting', 'saving'].includes(j.stage));
      if (i >= 0) {
        db.batchJobs.splice(i, 1);
        store.save();
      }
    },

    async speechModel() {
      return speechState();
    },

    async downloadSpeechModel() {
      const member = me();
      if (member.role === 'viewer') throw new Error('Viewers cannot make transcripts.');
      if (!deps.speech) throw new Error('Speech cannot be written out in this session.');
      const { modelDir, fetch: get } = deps.speech;
      if (speechModelPresent(modelDir)) return speechState();
      // Two screens asking at once share the one download.
      ctx.state.speechDownload ??= downloadSpeechModel(modelDir, {
        fetch: get ?? ((url, init) => fetch(url, init)),
        onProgress: (done, total) =>
          deps.emit({ chatId: 'speech-model', type: 'progress', done, total, step: 'Downloading the speech model' }),
      })
        .then(() => {
          audit.append({
            actor: member.id,
            projectId: null,
            action: 'speech.model_download',
            detail: {
              model: SPEECH_MODEL.label,
              source: `huggingface.co/${SPEECH_MODEL.repo}`,
              revision: SPEECH_MODEL.revision,
              bytes: modelBytes(SPEECH_MODEL),
              files: SPEECH_MODEL.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
            },
          });
        })
        .finally(() => {
          ctx.state.speechDownload = null;
        });
      await ctx.state.speechDownload;
      return speechState();
    },

    async transcribeSpeech(projectId, evidenceId, language, profileId) {
      const { member } = projectFor(projectId, true);
      if (speechRuns.has(evidenceId)) throw new Error('A transcript of this recording is already being made.');
      if (!deps.speech) throw new Error('Speech cannot be written out in this session.');
      const controller = new AbortController();
      speechRuns.set(evidenceId, controller);
      try {
        // The first time, the speech model is downloaded as part of the same job, so it can be followed and stopped too.
        if (!profileId && !speechModelPresent(deps.speech.modelDir)) {
          const name = evidence.get(evidenceId, projectId).name;
          const job: SpeechJob = {
            id: `speech:${evidenceId}`,
            projectId,
            evidenceId,
            name,
            language,
            by: 'person',
            stage: 'download',
            done: 0,
            total: modelBytes(SPEECH_MODEL),
            heard: 0,
            toHear: 0,
            startedAt: now(),
            lines: [],
            lineCount: 0,
          };
          publishJob(job);
          try {
            await downloadSpeechModel(deps.speech.modelDir, {
              fetch: deps.speech.fetch ?? ((url, init) => fetch(url, init)),
              signal: controller.signal,
              onProgress: (done, total) => {
                Object.assign(job, { done, total });
                publishJob(job);
              },
            });
          } catch (err) {
            failJob(job, controller.signal, err);
            throw err;
          }
          audit.append({
            actor: member.id,
            projectId: null,
            action: 'speech.model_download',
            detail: {
              model: SPEECH_MODEL.label,
              source: `huggingface.co/${SPEECH_MODEL.repo}`,
              revision: SPEECH_MODEL.revision,
              bytes: modelBytes(SPEECH_MODEL),
              files: SPEECH_MODEL.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
            },
          });
        }
        const record = evidence.open(evidenceId, projectId, {
          actor: member.id,
          via: 'speech',
          user: { id: member.id, name: member.name },
          client: (deps.clientInfo ?? clientInfo)(),
        });
        return (await speech(record, member.id, language, controller.signal, `speech:${evidenceId}`, profileId)).record
          .id;
      } finally {
        speechRuns.delete(evidenceId);
        if (runs.size === 0 && speechRuns.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async cancelSpeech(evidenceId) {
      speechRuns.get(evidenceId)?.abort();
    },

    async dismissSpeechJob(evidenceId) {
      const job = speechJobs.get(evidenceId);
      if (job && ['done', 'failed', 'stopped'].includes(job.stage)) speechJobs.delete(evidenceId);
    },
  };
}
