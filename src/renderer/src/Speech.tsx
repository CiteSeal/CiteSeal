import { useEffect, useState } from 'react';
import type { EvidenceRecord, Project, SpeechModelState } from '../../shared/types';
import { SPEECH_LANGUAGES } from '../../shared/speech';
import { clock } from '../../shared/time';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import { errorText, Field, Modal } from './ui';

/** Sound recordings, and videos for their soundtrack. */
export const SPOKEN = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|mp4|mov|m4v|mkv|webm)$/i;

export function SpeechDialog({ ctx, project, record, onClose, onDone }: { ctx: Ctx; project: Project; record: EvidenceRecord; onClose(): void; onDone(id: string): void }) {
  const [model, setModel] = useState<SpeechModelState | null>(null);
  const [language, setLanguage] = useState('en');
  const [busy, setBusy] = useState<'download' | 'speech' | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; step: string } | null>(null);
  useEffect(() => { api.speechModel().then(setModel, (err) => ctx.notify(errorText(err))); }, []);
  useEffect(() => onAgentEvent((ev) => {
    if (ev.type === 'progress' && (ev.chatId === `speech:${record.id}` || ev.chatId === 'speech-model')) setProgress({ done: ev.done, total: ev.total, step: ev.step });
  }), [record.id]);
  const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;
  const run = async () => {
    try {
      if (!model?.ready) {
        setBusy('download');
        setProgress({ done: 0, total: model?.bytes ?? 0, step: 'Downloading the speech model' });
        setModel(await api.downloadSpeechModel());
      }
      setBusy('speech');
      setProgress({ done: 0, total: 0, step: 'Reading the sound' });
      const id = await api.transcribeSpeech(project.id, record.id, language);
      ctx.notify(`Speech transcript of ${record.name} saved under it.`, 'info');
      onDone(id);
    } catch (err) {
      ctx.notify(errorText(err));
      setBusy(null);
      setProgress(null);
    }
  };
  const cancel = () => {
    if (busy === 'speech') void api.cancelSpeech(record.id);
    else if (!busy) onClose();
  };
  return (
    <Modal title={`Transcribe the speech in ${record.name}`} onClose={() => !busy && onClose()}>
      <div className="stack">
        <p className="muted">
          Writes out what is said, with the time of each line, and saves it as a text document next to the original.
          It does not say who is speaking, and it can mishear. Listen to the recording before relying on it.
        </p>
        {model && !model.available && <div className="banner bad">Speech cannot be written out in this session.</div>}
        {model?.available && (
          <>
            <Field label="Language spoken">
              <select value={language} disabled={busy !== null} onChange={(e) => setLanguage(e.target.value)}>
                {SPEECH_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
            </Field>
            <div className="banner">
              <span>
                Done on this computer by <strong>{model.label}</strong>. The recording is not sent anywhere.
                {!model.ready && ` The speech model has to be downloaded once first: ${mb(model.bytes)} from ${model.source}. After that no connection is needed.`}
              </span>
            </div>
            {!model.ready && !busy && (
              <details className="muted small">
                <summary>This computer has no internet connection?</summary>
                On a computer that has one, download these files from {model.source} and put them, keeping the <code>onnx</code> folder,
                in <code>{model.folder}</code>: {model.files.join(', ')}. Each file is checked against its expected SHA-256 before it is used.
              </details>
            )}
          </>
        )}
        {busy && progress && (
          <div className="progress-box" role="status" aria-live="polite">
            <div className="progress-line">
              <span>{progress.step}…</span>
              {progress.total > 0 && (
                <span className="muted">{busy === 'download' ? `${mb(progress.done)} of ${mb(progress.total)}` : `${clock(progress.done)} of ${clock(progress.total)}`}</span>
              )}
            </div>
            <progress max={progress.total || 1} value={progress.total ? progress.done : undefined} />
          </div>
        )}
        <div className="row end">
          <button disabled={busy === 'download'} onClick={cancel}>{busy === 'speech' ? 'Stop' : 'Cancel'}</button>
          <button className="primary" disabled={busy !== null || !model?.available} onClick={() => void run()}>
            {busy ? 'Working…' : model?.ready === false ? 'Download and transcribe' : 'Transcribe'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
