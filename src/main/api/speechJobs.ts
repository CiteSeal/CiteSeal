import { errorText } from '../../shared/text';
import path from 'node:path';
import type { EvidenceRecord, ModelProfile, SpeechJob } from '../../shared/types';
import type { AuditLog } from '../audit';
import type { EvidenceStore } from '../evidence';
import { modelKeyName } from '../models';
import { SPEECH_LANGUAGES, transcribeSpeech } from '../forensics/speech';
import { remoteHearing, type SentPiece, speechHostOf } from '../speechHosts';
import { downloadSpeechModel, modelBytes, SPEECH_MODEL, speechModelPresent } from '../speechModel';
import type { SecretStore } from '../secrets';
import type { Store } from '../store';
import { now } from '../util';
import type { ApiDeps } from '../api';

/** Speech transcriptions on this computer or a model server, followed from anywhere in the app. */
export function createSpeechJobs({
  deps,
  store,
  secrets,
  evidence,
  audit,
  profileById,
}: {
  deps: ApiDeps;
  store: Store;
  secrets: SecretStore;
  evidence: EvidenceStore;
  audit: AuditLog;
  profileById(id: string): ModelProfile;
}) {
  const db = store.db;
  const speechEngine = `${SPEECH_MODEL.label}, on this computer`;
  const speechState = () => ({
    available: Boolean(deps.speech),
    ready: Boolean(deps.speech) && speechModelPresent(deps.speech!.modelDir),
    label: SPEECH_MODEL.label,
    bytes: modelBytes(SPEECH_MODEL),
    source: `huggingface.co/${SPEECH_MODEL.repo}`,
    folder: deps.speech ? path.join(deps.speech.modelDir, SPEECH_MODEL.id) : '',
    files: SPEECH_MODEL.files.map((f) => f.path),
    hosts: db.settings.modelProfiles
      .filter((p) => secrets.has(modelKeyName(p.id)))
      .map(speechHostOf)
      .filter((h) => h !== null)
      .map(({ profileId, name, host, label }) => ({ profileId, name, host, label })),
  });
  /** The model server a transcription is sent to, with its key, or null for this computer. */
  const speechServer = (profileId: string | undefined) => {
    if (!profileId) return null;
    const host = speechHostOf(profileById(profileId));
    const key = secrets.get(modelKeyName(profileId));
    if (!host || !key)
      throw new Error('That model connection cannot write out speech, or has no access key on this computer.');
    return { host, key };
  };
  const speechRuns = new Map<string, AbortController>();

  // ---------- speech transcriptions, followed from anywhere ----------
  /** Every transcription since the app started that has not been put away, by evidence id. */
  const speechJobs = new Map<string, SpeechJob>();
  const publishJob = (job: SpeechJob): void => {
    speechJobs.set(job.evidenceId, job);
    deps.emit({ chatId: job.id, type: 'speech_job', job: { ...job, lines: [...job.lines] } });
  };
  /** Marks a job stopped (if it was cancelled) or failed, with the reason, and publishes it. */
  const failJob = (job: SpeechJob, signal: AbortSignal, err: unknown): void => {
    Object.assign(job, { stage: signal.aborted ? 'stopped' : 'failed', finishedAt: now(), error: errorText(err) });
    publishJob(job);
  };
  const LINES_KEPT = 4;
  const MAP_STEPS = 160;
  /** Loudness along the recording, in at most 160 steps, on a scale from silence (0) to loud (1). */
  const loudnessMap = (loudness: number[]): number[] => {
    const steps = Math.min(MAP_STEPS, loudness.length);
    const out: number[] = [];
    for (let i = 0; i < steps; i++) {
      const from = Math.floor((i * loudness.length) / steps);
      const to = Math.max(from + 1, Math.floor(((i + 1) * loudness.length) / steps));
      let peak = 0;
      for (let k = from; k < to; k++) peak = Math.max(peak, loudness[k]);
      // -60 dB and below is silence; 0 dB is as loud as it gets.
      out.push(peak > 0 ? Math.max(0, Math.min(1, (20 * Math.log10(peak) + 60) / 60)) : 0);
    }
    return out.map((v) => Math.round(v * 100) / 100);
  };

  /** Records that the speech model was fetched, with the fingerprint of every file. */
  const recordModelDownload = (actor: string): void => {
    audit.append({
      actor,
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
  };

  /**
   * Writes out a recording's speech for a person or for the assistant acting for one: on a model server
   * when profileId names one, else on this computer. With download, a missing speech model is fetched
   * first as part of the same job, so it can be followed and stopped too.
   */
  const speech = async (
    rec: EvidenceRecord,
    actor: string,
    language: string,
    signal: AbortSignal,
    { job, profileId, download = false }: { job?: string; profileId?: string; download?: boolean } = {},
  ) => {
    if (!deps.speech) throw new Error('Speech cannot be written out in this session.');
    if (!SPEECH_LANGUAGES.some((l) => l.code === language))
      throw new Error('That is not a language the speech recognizer is offered in.');
    const server = speechServer(profileId);
    const needsModel = !server && !speechModelPresent(deps.speech.modelDir);
    if (needsModel && !download) {
      throw new Error(
        'The speech model is not on this computer yet. Open a recording and press Transcribe speech… to download it once.',
      );
    }
    const state: SpeechJob = {
      id: `speech:${rec.id}`,
      projectId: rec.projectId,
      evidenceId: rec.id,
      name: rec.name,
      language,
      by: actor.startsWith('agent:') ? 'assistant' : 'person',
      stage: 'reading',
      done: 0,
      total: 0,
      heard: 0,
      toHear: 0,
      startedAt: now(),
      lines: [],
      lineCount: 0,
    };
    if (needsModel) {
      Object.assign(state, { stage: 'download', total: modelBytes(SPEECH_MODEL) });
      publishJob(state);
      try {
        await downloadSpeechModel(deps.speech.modelDir, {
          fetch: deps.speech.fetch ?? ((url, init) => fetch(url, init)),
          signal,
          onProgress: (done, total) => {
            Object.assign(state, { done, total });
            publishJob(state);
          },
        });
      } catch (err) {
        failJob(state, signal, err);
        throw err;
      }
      recordModelDownload(actor);
    }
    state.stage = 'reading';
    state.done = 0;
    state.total = 0;
    publishJob(state);
    let quiet: { start: number; end: number }[] = [];
    const sent: SentPiece[] = [];
    // Every piece that left this computer is on record, whether the transcript was finished or not.
    const logSent = (finished: boolean) => {
      if (!server) return;
      audit.append({
        actor,
        projectId: rec.projectId,
        action: 'speech.remote',
        detail: {
          evidenceId: rec.id,
          name: rec.name,
          sha256: rec.sha256,
          profileId: server.host.profileId,
          host: server.host.host,
          endpoint: server.host.url,
          model: server.host.model,
          language,
          finished,
          pieces: sent,
          secondsSent: Number(sent.reduce((n, p) => n + p.end - p.start, 0).toFixed(2)),
        },
      });
    };
    try {
      const out = await transcribeSpeech({ evidence, recognise: deps.speech.recognise }, rec, actor, {
        engine: server ? `${server.host.label}, on ${server.host.host}` : speechEngine,
        madeOn: server ? `on ${server.host.host}'s servers, from pieces of the recording sent there` : undefined,
        remote: server ? remoteHearing(server.host, server.key, (p) => sent.push(p)) : undefined,
        language,
        signal,
        onProgress: (done: number, total: number, step: string) => {
          if (job) deps.emit({ chatId: job, type: 'progress', done: Math.round(done), total: Math.round(total), step });
          const stage: SpeechJob['stage'] =
            step === 'Starting the recognizer'
              ? 'starting'
              : step === 'Saving'
                ? 'saving'
                : step === 'Writing out the speech'
                  ? 'writing'
                  : 'reading';
          if (stage === 'writing' && !state.writingSince) state.writingSince = now();
          // What has been heard: everything before this point that was not skipped as quiet.
          const skippedBefore = quiet.reduce((n, q) => n + Math.max(0, Math.min(done, q.end) - q.start), 0);
          Object.assign(state, { stage, done, total, heard: Math.max(0, done - skippedBefore) });
          publishJob(state);
        },
        onPlan: ({ duration, loudness, pieces }) => {
          quiet = pieces.filter((p) => p.quiet);
          const skipped = quiet.reduce((n, q) => n + (q.end - q.start), 0);
          Object.assign(state, {
            total: duration,
            toHear: Math.max(0, duration - skipped),
            map: loudnessMap(loudness),
            skipped: quiet.map((q) => [q.start, q.end] as [number, number]),
          });
          publishJob(state);
        },
        onSegments: (segments) => {
          state.lineCount += segments.length;
          state.lines = [
            ...state.lines,
            ...segments.filter((s) => s.text.trim()).map((s) => ({ start: s.start, text: s.text.trim() })),
          ].slice(-LINES_KEPT);
          publishJob(state);
        },
      });
      logSent(true);
      Object.assign(state, {
        stage: 'done',
        done: state.total,
        heard: state.toHear,
        finishedAt: now(),
        resultId: out.record.id,
      });
      publishJob(state);
      return out;
    } catch (err) {
      logSent(false);
      failJob(state, signal, err);
      throw err;
    }
  };
  return {
    speechEngine,
    speechState,
    speechServer,
    speechRuns,
    speechJobs,
    publishJob,
    failJob,
    loudnessMap,
    recordModelDownload,
    speech,
  };
}
