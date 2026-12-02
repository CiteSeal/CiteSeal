import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import type { SpeechRecogniser } from '../src/main/forensics/speech';
import { MemorySecretStore } from '../src/main/secrets';
import { SPEECH_MODEL } from '../src/main/speechModel';
import { Store } from '../src/main/store';
import type { AgentEvent, SpeechJob } from '../src/shared/types';
import { tempDir } from './helpers';

/** A recognizer that reports what the real one does: a minute of sound with twenty quiet seconds in the middle. */
const heard: SpeechRecogniser = async (_bytes, _name, o) => {
  o.onProgress?.(0, 0, 'Reading the sound');
  const loudness = Array.from({ length: 600 }, (_, i) => (i >= 200 && i < 400 ? 0.0005 : 0.05));
  o.onPlan?.({
    duration: 60,
    loudness,
    step: 0.1,
    pieces: [
      { start: 0, end: 20, quiet: false },
      { start: 20, end: 40, quiet: true },
      { start: 40, end: 60, quiet: false },
    ],
  });
  o.onProgress?.(0, 60, 'Starting the recognizer');
  o.onProgress?.(0, 60, 'Writing out the speech');
  const first = [{ start: 1, end: 4, text: ' The meeting starts now.' }];
  o.onSegments?.(first);
  o.onProgress?.(20, 60, 'Writing out the speech');
  o.onProgress?.(40, 60, 'Writing out the speech');
  const second = [{ start: 41, end: 45, text: 'We agreed the price.' }];
  o.onSegments?.(second);
  o.onProgress?.(60, 60, 'Saving');
  return { duration: 60, segments: [...first, ...second], quietSeconds: 20 };
};

/** One that keeps going until it is stopped. */
const endless: SpeechRecogniser = (_bytes, _name, o) =>
  new Promise((_resolve, reject) => {
    o.onProgress?.(0, 0, 'Reading the sound');
    o.signal?.addEventListener('abort', () => reject(new Error('Cancelled before the transcript was finished.')));
  });

function desktop(
  recognise: SpeechRecogniser,
  { model = true, fetch }: { model?: boolean; fetch?: typeof globalThis.fetch } = {},
) {
  const dir = tempDir();
  const docs = fs.realpathSync(tempDir());
  fs.writeFileSync(path.join(docs, 'meeting.wav'), Buffer.alloc(64));
  // The model counts as present when its files have the expected sizes.
  const modelDir = tempDir();
  for (const f of model ? SPEECH_MODEL.files : []) {
    const file = path.join(modelDir, SPEECH_MODEL.id, f.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    fs.truncateSync(file, f.size);
  }
  const store = new Store(dir);
  const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
  const events: AgentEvent[] = [];
  const api = createApi({
    store,
    audit,
    secrets: new MemorySecretStore(),
    evidence: new EvidenceStore(dir, store, audit),
    openUrl: async () => {},
    emit: (e) => events.push(e),
    chooseSavePath: async () => null,
    chooseFolder: async () => docs,
    speech: { recognise, modelDir, ...(fetch ? { fetch } : {}) },
  });
  const jobs = () =>
    events.filter((e): e is Extract<AgentEvent, { type: 'speech_job' }> => e.type === 'speech_job').map((e) => e.job);
  return { api, jobs };
}

async function recording(api: ReturnType<typeof createApi>) {
  const project = await api.createProject({ name: 'Interviews', description: '' });
  await api.addLocalFolder(project.id);
  const source = (await api.getState()).projects[0].sources[0];
  const evidenceId = await api.openSourceFile(project.id, source.id, '/meeting.wav');
  return { projectId: project.id, evidenceId };
}

describe('following a speech transcription', () => {
  it('reports each stage, the shape of the recording, the lines as they are written, and how it ended', async () => {
    const { api, jobs } = desktop(heard);
    const { projectId, evidenceId } = await recording(api);
    const id = await api.transcribeSpeech(projectId, evidenceId, 'en');

    const seen = jobs();
    expect([...new Set(seen.map((j) => j.stage))]).toEqual(['reading', 'starting', 'writing', 'saving', 'done']);
    const planned = seen.find((j) => j.map)!;
    expect(planned.map!.length).toBeLessThanOrEqual(160);
    expect(planned.skipped).toEqual([[20, 40]]);
    expect(planned.toHear).toBe(40);
    // At 40 seconds in, twenty of them were silence: twenty were heard.
    expect(seen.find((j) => j.stage === 'writing' && j.done === 40)!.heard).toBe(20);

    const done = seen[seen.length - 1];
    expect(done).toMatchObject({ stage: 'done', resultId: id, lineCount: 2, by: 'person', name: 'meeting.wav' });
    expect(done.lines.map((l) => l.text)).toEqual(['The meeting starts now.', 'We agreed the price.']);

    // The app keeps it, so a screen opened later can show it, until it is put away.
    expect((await api.getState()).speechJobs.map((j: SpeechJob) => j.stage)).toEqual(['done']);
    await api.dismissSpeechJob(evidenceId);
    expect((await api.getState()).speechJobs).toEqual([]);
  });

  it('fetches the speech model first, as a stage of the same job, when it is not on this computer', async () => {
    const asked: string[] = [];
    const { api, jobs } = desktop(heard, {
      model: false,
      fetch: async (url) => {
        asked.push(String(url));
        return new Response('no', { status: 404 });
      },
    });
    const { projectId, evidenceId } = await recording(api);
    await expect(api.transcribeSpeech(projectId, evidenceId, 'en')).rejects.toThrow(/could not be downloaded/);
    expect(asked[0]).toContain(`huggingface.co/${SPEECH_MODEL.repo}/resolve/`);
    expect(jobs().map((j) => j.stage)).toEqual(['download', 'failed']);
  });

  it('says it was stopped, and keeps nothing, when stopped', async () => {
    const { api, jobs } = desktop(endless);
    const { projectId, evidenceId } = await recording(api);
    const running = api.transcribeSpeech(projectId, evidenceId, 'en');
    await new Promise((r) => setTimeout(r, 20));
    expect(jobs().at(-1)!.stage).toBe('reading');
    await api.cancelSpeech(evidenceId);
    await expect(running).rejects.toThrow(/Cancelled/);
    expect(jobs().at(-1)).toMatchObject({ stage: 'stopped' });
    expect((await api.getState()).speechJobs[0].resultId).toBeUndefined();
  });
});
