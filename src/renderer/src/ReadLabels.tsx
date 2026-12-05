// Sending page pictures of a file to a model that reads pictures, to read the exhibit label on each: the model is chosen
// and told where the pictures go as in the Transcribe dialog, the number sent is said before anything is, and the
// answer is only handed back as a suggestion.
import { useEffect, useState } from 'react';
import type { PageLabelsRead, Project } from '../../shared/types';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import { firstModel, ModelChoice, modelsFor } from './ModelChoice';
import { Busy, count, errorText, Modal } from './ui';

export function ReadLabelsDialog({
  ctx,
  project,
  evidenceId,
  title,
  about,
  pages,
  onClose,
  onRead,
}: {
  ctx: Ctx;
  project: Project;
  evidenceId: string;
  /** What the dialog is for, as its heading. */
  title: string;
  /** One sentence on which pages these are. */
  about: string;
  /** The pages whose pictures are sent, from 1. */
  pages: number[];
  onClose(): void;
  onRead(result: PageLabelsRead): void;
}) {
  const { settings } = ctx.state;
  const [pick, setPick] = useState(firstModel(settings, 'pictures', project.id));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; step: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type === 'progress' && ev.chatId === `read-labels:${evidenceId}`)
          setProgress({ done: ev.done, total: ev.total, step: ev.step });
      }),
    [evidenceId],
  );
  const profile = modelsFor(settings, 'pictures').usable.find((p) => p.id === pick?.profileId);
  const run = async () => {
    setBusy(true);
    setError(null);
    setProgress({ done: 0, total: pages.length, step: 'Starting' });
    try {
      onRead(await api.readPartLabels(project.id, evidenceId, pick!.profileId, pages, pick!.model));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
      setProgress(null);
    }
  };
  // Stopping keeps what was read: the call returns with the pages done so far.
  const stop = () => void api.cancelReadingLabels(evidenceId);
  return (
    <Modal title={title} onClose={() => !busy && onClose()}>
      <div className="stack">
        <p className="muted">
          {about} A model reads the exhibit label on each, as it is stamped or written. What it reads is only a
          suggestion: nothing changes until you use it. Check anything important against the page.
        </p>
        <ModelChoice settings={settings} from="pictures" value={pick} disabled={busy} onChange={setPick} />
        <p className="small" aria-live="polite">
          {profile
            ? `${count(pages.length, 'page picture', 'page pictures')} will be sent to ${profile.name} · ${pick!.model}.`
            : 'No page picture will be sent until a model is chosen.'}
        </p>
        {busy && progress && (
          <div className="progress-box" role="status" aria-live="polite">
            <div className="progress-line">
              <span>{progress.step}…</span>
              <span className="muted">
                {progress.done} of {count(progress.total, 'picture', 'pictures')}
              </span>
            </div>
            <progress max={progress.total || 1} value={progress.total ? progress.done : undefined} />
          </div>
        )}
        {error && (
          <div className="banner bad" role="alert">
            {error}
          </div>
        )}
        <div className="row end">
          {busy ? <button onClick={stop}>Stop</button> : <button onClick={onClose}>Cancel</button>}
          <button className="primary" disabled={busy || !profile || pages.length === 0} onClick={() => void run()}>
            <Busy on={busy} label="Reading…">
              {`Send ${count(pages.length, 'picture', 'pictures')}`}
            </Busy>
          </button>
        </div>
      </div>
    </Modal>
  );
}
