import { useEffect, useState } from 'react';
import type { OcrJob } from '../../shared/types';
import { onAgentEvent } from './api';
import type { Ctx } from './App';
import { useNow } from './ui';

/** Seconds as "40 s" or "3 min", the number and its unit joined by a space that does not break. */
function took(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s}\u00a0s` : `${Math.floor(s / 60)}\u00a0min`;
}

/**
 * "Reading text · 3 of 12 pages · 1 min", or for a single picture "Reading text · 40 s"; an Outlook data file's
 * "Reading messages · 120 of 4,000 messages · 2 min". In a narrow card a line breaks only before a dot: the count of
 * pages and the time each stay whole.
 */
export function ocrWords(job: OcrJob, now: number): string {
  const counted = job.counting ?? 'pages';
  const pages =
    job.total > 1
      ? ` ·\u00a0${job.done.toLocaleString('en-US')}\u00a0of\u00a0${job.total.toLocaleString('en-US')}\u00a0${counted}`
      : '';
  const doing =
    job.kind === 'transcribe'
      ? job.step === 'Transcribing pages'
        ? 'Transcribing'
        : (job.step ?? 'Transcribing')
      : job.counting === 'messages'
        ? 'Reading messages'
        : 'Reading text';
  return `${doing}${pages} ·\u00a0${took((now - Date.parse(job.startedAt)) / 1000)}`;
}

/**
 * The documents being read by text recognition now, in the sidebar beside the transcriptions: what each is, how many
 * of its pages are read, and for how long. Each goes when its reading ends; opening one shows the document.
 */
export function OcrTray({
  ctx,
  openDocument,
}: {
  ctx: Ctx;
  openDocument(projectId: string, evidenceId: string): void;
}) {
  // By the job's own id: a document can be read and have its transcript written at the same time.
  const [jobs, setJobs] = useState<Map<string, OcrJob>>(() => new Map(ctx.state.ocrJobs.map((j) => [j.id, j])));
  const known = ctx.state.ocrJobs.map((j) => j.id).join(',');
  // A refresh of the whole state may know of readings this screen missed, or no longer hold ones that ended.
  useEffect(() => {
    setJobs(new Map(ctx.state.ocrJobs.map((j) => [j.id, j])));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the set of known jobs changes, read from the state at that moment
  }, [known]);
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type !== 'ocr_job') return;
        setJobs((m) => {
          const next = new Map(m);
          if (ev.job.stage === 'reading') next.set(ev.job.id, ev.job);
          else next.delete(ev.job.id);
          return next;
        });
      }),
    [],
  );
  const list = [...jobs.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const now = useNow(list.length > 0);
  if (list.length === 0) return null;
  return (
    <div className="speech-tray" aria-label="Text recognition and transcripts">
      {list.map((j) => {
        const share = j.total > 1 ? Math.min(1, j.done / j.total) : null;
        return (
          <div key={j.id} className="tray-job reading">
            <button
              className="tray-main"
              onClick={() => openDocument(j.projectId, j.evidenceId)}
              title={`${ocrWords(j, now)}: ${j.name}${j.by ? `, by ${j.by}` : ''}`}
            >
              <span className="speech-dot" aria-hidden="true" />
              <span className="tray-text">
                <span className="tray-name">{j.name}</span>
                <span className="tray-state">{ocrWords(j, now)}</span>
              </span>
            </button>
            <span className={`tray-bar${share === null ? ' indeterminate' : ''}`} aria-hidden="true">
              <span style={share === null ? undefined : { width: `${share * 100}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}
