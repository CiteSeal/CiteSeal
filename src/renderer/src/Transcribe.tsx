// Transcripts made by an AI model: one document at a time, or sent as a batch.
import { useEffect, useState } from 'react';
import { type BatchJob, type EvidenceRecord, type Project } from '../../shared/types';
import { accessOf, batchOf, usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import { AccessMark, ConfirmButton, count, errorText, Field, fmtDate, Modal } from './ui';

/** Scans and photographs: what a model can look at page by page. */
export const TRANSCRIBABLE = /\.(pdf|png|jpe?g|webp|gif|bmp)$/i;

export function TranscribeDialog({
  ctx,
  project,
  record,
  from: opened = 'ocr',
  onClose,
  onDone,
}: {
  ctx: Ctx;
  project: Project;
  record: EvidenceRecord;
  /** What the copy is made from when the dialog opens; "pictures" offers only models that read pictures. */
  from?: 'ocr' | 'pictures';
  onClose(): void;
  onDone(id: string): void;
}) {
  const { modelProfiles, defaultModelProfileId, visionModels } = ctx.state.settings;
  const ready = modelProfiles.filter(usableModel);
  /** From the OCR text any model will do and only words are sent; from pictures, the model has to see. */
  const [from, setFrom] = useState<'ocr' | 'pictures'>(opened);
  // Only models that can read pictures. Ones the app has not learned about yet are offered too, marked as such.
  const sees = ready.filter((p) => seesPictures(p, visionModels) === true);
  const untested = ready.filter((p) => seesPictures(p, visionModels) === undefined);
  const usable = from === 'ocr' ? ready : [...sees, ...untested];
  const [profileId, setProfileId] = useState(
    usable.find((p) => p.id === defaultModelProfileId)?.id ?? usable[0]?.id ?? '',
  );
  const [busy, setBusy] = useState(false);
  /** Now, live at the usual price; or as a batch, answered within 24 hours for less, where the service takes one. */
  const [when, setWhen] = useState<'now' | 'batch'>('now');
  const [progress, setProgress] = useState<{ done: number; total: number; step: string } | null>(null);
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type === 'progress' && ev.chatId === `transcribe:${record.id}`)
          setProgress({ done: ev.done, total: ev.total, step: ev.step });
      }),
    [record.id],
  );
  const profile = usable.find((p) => p.id === profileId);
  const pick = (to: 'ocr' | 'pictures') => {
    setFrom(to);
    // Keep the chosen model if it can do this; otherwise take the first that can.
    const can = to === 'ocr' ? ready : [...sees, ...untested];
    if (!can.some((p) => p.id === profileId)) setProfileId(can[0]?.id ?? '');
  };
  const batch = (profile ? batchOf(profile) : null) ?? null;
  const batched = when === 'batch' && batch !== null;
  const run = async () => {
    setBusy(true);
    if (batched) {
      try {
        await api.batchTranscribe(project.id, record.id, profileId, from);
        ctx.notify(
          `The pages of ${record.name} were sent to ${profile!.name} as a batch. The copy is saved here when the answers come back, within 24 hours.`,
          'info',
        );
        onClose();
      } catch (err) {
        ctx.notify(errorText(err));
        setBusy(false);
      }
      return;
    }
    setProgress({ done: 0, total: 0, step: 'Starting' });
    try {
      onDone(await api.transcribeDocument(project.id, record.id, profileId, from));
      ctx.notify(`Copy of ${record.name} saved under it.`, 'info');
    } catch (err) {
      ctx.notify(errorText(err));
      setBusy(false);
      setProgress(null);
    }
  };
  const option = (p: (typeof ready)[number]) => (
    <option key={p.id} value={p.id}>
      {p.name} · {p.model}
    </option>
  );
  return (
    <Modal title={`Transcribe ${record.name}`} onClose={() => !busy && onClose()}>
      <div className="stack">
        <p className="muted">
          Makes a PDF copy with each page's headings, lists and tables, saved next to the original. Check anything
          important against the original.
        </p>
        <div className="choices" role="radiogroup" aria-label="Make the copy from">
          <button
            role="radio"
            aria-checked={from === 'ocr'}
            className={`choice${from === 'ocr' ? ' selected' : ''}`}
            disabled={busy}
            onClick={() => pick('ocr')}
          >
            <span className="choice-title">From the scanned text</span>
            <span className="choice-text">Any AI model. Only words are sent.</span>
          </button>
          <button
            role="radio"
            aria-checked={from === 'pictures'}
            className={`choice${from === 'pictures' ? ' selected' : ''}`}
            disabled={busy}
            onClick={() => pick('pictures')}
          >
            <span className="choice-title">From page pictures</span>
            <span className="choice-text">Best for handwriting. Needs a model that reads pictures.</span>
          </button>
        </div>
        {usable.length === 0 ? (
          <div className="banner">
            {ready.length === 0
              ? 'Set up an AI model under Settings › AI models first.'
              : 'None of your AI models can read pictures. Add one under Settings › AI models, or use the scanned text.'}
          </div>
        ) : (
          <>
            <Field label="AI model">
              <select value={profileId} disabled={busy} onChange={(e) => setProfileId(e.target.value)}>
                {from === 'ocr' ? (
                  ready.map(option)
                ) : (
                  <>
                    {sees.length > 0 && <optgroup label="Can read pictures">{sees.map(option)}</optgroup>}
                    {untested.length > 0 && <optgroup label="Not checked yet">{untested.map(option)}</optgroup>}
                  </>
                )}
              </select>
            </Field>
            {profile && (
              <div className={`banner${accessOf(profile) === 'public' ? ' bad' : ''}`}>
                <span>
                  {from === 'ocr' ? 'Page text goes to ' : 'Page pictures go to '}
                  <strong>{profile.name}</strong> <AccessMark access={accessOf(profile)} />.
                  {from === 'ocr' && ' Changed words are flagged.'}
                  {from === 'pictures' &&
                    seesPictures(profile, visionModels) === undefined &&
                    ' Not yet known if it reads pictures.'}
                </span>
              </div>
            )}
          </>
        )}
        {batch && (
          <div className="choices" role="radiogroup" aria-label="When">
            <button
              role="radio"
              aria-checked={!batched}
              className={`choice${!batched ? ' selected' : ''}`}
              disabled={busy}
              onClick={() => setWhen('now')}
            >
              <span className="choice-title">Now</span>
              <span className="choice-text">Wait for it here. Usual price.</span>
            </button>
            <button
              role="radio"
              aria-checked={batched}
              className={`choice${batched ? ' selected' : ''}`}
              disabled={busy}
              onClick={() => setWhen('batch')}
            >
              <span className="choice-title">Within 24 hours</span>
              <span className="choice-text">
                Sent as one batch, about {batch.discount} cheaper. Saved here when it's ready.
              </span>
            </button>
          </div>
        )}
        {batched && (
          <div className="banner">
            <span>
              A batch is not covered by zero data retention. The service holds the pages until the answers are
              collected; the app then deletes them there. {batch.keeps}
            </span>
          </div>
        )}
        {busy && progress && (
          <div className="progress-box" role="status" aria-live="polite">
            <div className="progress-line">
              <span>{progress.step}…</span>
              {progress.total > 0 && (
                <span className="muted">
                  {progress.done} of {progress.total} pages
                </span>
              )}
            </div>
            <progress max={progress.total || 1} value={progress.total ? progress.done : undefined} />
          </div>
        )}
        <div className="row end">
          <button disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !profile} onClick={() => void run()}>
            {busy ? 'Working…' : batched ? 'Send as a batch' : 'Transcribe'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Transcripts sent as a batch for this project: waiting for the service, or ended and not yet put away. */
export function BatchList({
  ctx,
  project,
  onSaved,
  openDocument,
}: {
  ctx: Ctx;
  project: Project;
  onSaved(): void;
  openDocument(evidenceId: string): void;
}) {
  const [jobs, setJobs] = useState<BatchJob[]>(() => ctx.state.batchJobs.filter((j) => j.projectId === project.id));
  const known = ctx.state.batchJobs.map((j) => `${j.id}:${j.stage}`).join(',');
  useEffect(() => {
    setJobs(ctx.state.batchJobs.filter((j) => j.projectId === project.id));
  }, [known, project.id]);
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type !== 'batch_job' || ev.job.projectId !== project.id) return;
        const job = ev.job;
        setJobs((list) =>
          list.some((j) => j.id === job.id) ? list.map((j) => (j.id === job.id ? job : j)) : [...list, job],
        );
        if (job.stage === 'done') {
          onSaved();
          ctx.notify(`The batch for ${job.name} is back. Its copy is saved under it.`, 'info');
        }
        if (job.stage === 'failed')
          ctx.notify(`The batch for ${job.name} ended without a copy: ${job.error ?? 'no reason given'}`);
      }),
    [project.id],
  );
  const [checking, setChecking] = useState(false);
  if (jobs.length === 0) return null;
  const dismiss = (id: string) => {
    setJobs((list) => list.filter((j) => j.id !== id));
    void api.dismissBatchJob(id);
  };
  const status = (j: BatchJob) => {
    switch (j.stage) {
      case 'waiting':
        return `Waiting for ${j.profileName}: ${j.done} of ${count(j.total, 'page', 'pages')} answered. Sent ${fmtDate(j.sentAt)}${j.checkedAt ? `, last checked ${fmtDate(j.checkedAt)}` : ''}.`;
      case 'saving':
        return 'The answers are in. Saving the copy…';
      case 'done':
        return `Saved ${j.finishedAt ? fmtDate(j.finishedAt) : ''}.`;
      case 'canceled':
        return 'Canceled. Nothing was saved.';
      case 'failed':
        return `Ended without a copy: ${j.error ?? 'no reason given'}`;
    }
  };
  return (
    <section className="stack" aria-label="Batches">
      <div className="row between">
        <strong>Sent as a batch</strong>
        {jobs.some((j) => j.stage === 'waiting') && (
          <button
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              try {
                await api.checkBatches();
              } catch (err) {
                ctx.notify(errorText(err));
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? 'Checking…' : 'Check now'}
          </button>
        )}
      </div>
      {jobs.map((j) => (
        <div
          key={j.id}
          className={`banner${j.stage === 'failed' ? ' bad' : j.stage === 'done' ? ' good' : ''}`}
          role="status"
        >
          <span>
            <strong>{j.name}</strong> · {j.from === 'ocr' ? 'from the scanned text' : 'from page pictures'} ·{' '}
            {j.profileName}
            <br />
            {status(j)}
          </span>
          <span className="row">
            {j.stage === 'waiting' && (
              <ConfirmButton
                label="Cancel"
                title="Cancel this batch?"
                confirm="Cancel the batch"
                onConfirm={() => ctx.act(() => api.cancelBatch(j.id))}
              >
                Pages the service has already answered are dropped, and nothing is saved.
              </ConfirmButton>
            )}
            {j.stage === 'done' && j.resultId && <button onClick={() => openDocument(j.resultId!)}>Open</button>}
            {['done', 'failed', 'canceled'].includes(j.stage) && <button onClick={() => dismiss(j.id)}>Dismiss</button>}
          </span>
        </div>
      ))}
    </section>
  );
}
