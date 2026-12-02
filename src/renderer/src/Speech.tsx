import { useEffect, useRef, useState } from 'react';
import type { EvidenceRecord, Project, SpeechJob, SpeechModelState } from '../../shared/types';
import { SPEECH_LANGUAGES } from '../../shared/speech';
import { clock } from '../../shared/time';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import { errorText, Field, Icon, Modal, SealCheck } from './ui';

/** Sound recordings, and videos for their soundtrack. */
export const SPOKEN = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|mp4|mov|m4v|mkv|webm)$/i;

const RUNNING: SpeechJob['stage'][] = ['download', 'reading', 'starting', 'writing', 'saving'];
export const isRunning = (job: SpeechJob) => RUNNING.includes(job.stage);

/**
 * Every transcription the app is keeping, live: what it had when this screen opened, then each change as it
 * happens. A transcription keeps going wherever the window that started it went.
 */
export function useSpeechJobs(ctx: Ctx): SpeechJob[] {
  const [jobs, setJobs] = useState<Map<string, SpeechJob>>(
    () => new Map(ctx.state.speechJobs.map((j) => [j.evidenceId, j])),
  );
  const known = ctx.state.speechJobs.map((j) => `${j.evidenceId}:${j.stage}`).join(',');
  // A refresh of the whole state may know of jobs this screen missed, or no longer hold ones put away.
  useEffect(() => {
    setJobs(new Map(ctx.state.speechJobs.map((j) => [j.evidenceId, j])));
  }, [known]);
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type !== 'speech_job') return;
        setJobs((m) => new Map(m).set(ev.job.evidenceId, ev.job));
      }),
    [],
  );
  return [...jobs.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** Seconds as "4 min 12 s", "40 s", "1 h 3 min". */
function span(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  return `${Math.floor(s / 3600)} h${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} min` : ''}`;
}
const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;
const since = (iso: string | undefined, now: number) => (iso ? Math.max(0, (now - Date.parse(iso)) / 1000) : 0);

/** How long is left, from the speed measured so far; null until there is enough to measure. */
export function timeLeft(job: SpeechJob, now: number): number | null {
  if (job.stage !== 'writing' || !job.writingSince || job.toHear <= 0) return null;
  const elapsed = since(job.writingSince, now);
  if (job.heard < 20 || elapsed < 5) return null;
  return Math.max(0, (job.toHear - job.heard) / (job.heard / elapsed));
}
const leftWords = (s: number) =>
  s < 60 ? 'less than a minute left' : `about ${Math.round(s / 60)} minute${Math.round(s / 60) === 1 ? '' : 's'} left`;

/** Re-renders every second while something is running, for the clocks. */
function useTick(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** One sentence for where a transcription is, and one line of detail under it. */
export function jobWords(job: SpeechJob, now: number): { title: string; detail: string } {
  const elapsed = span(since(job.startedAt, now));
  switch (job.stage) {
    case 'download':
      return {
        title: 'Downloading the speech model',
        detail: `${mb(job.done)} of ${mb(job.total)}. This happens once on this computer.`,
      };
    case 'reading':
      return { title: 'Unpacking the sound', detail: `${elapsed} so far` };
    case 'starting':
      return { title: 'Starting the recognizer', detail: 'The first run after the app starts takes longest.' };
    case 'writing': {
      const left = timeLeft(job, now);
      return {
        title: 'Writing out the speech',
        detail: `${clock(job.done)} of ${clock(job.total)}${left !== null ? ` · ${leftWords(left)}` : ''}`,
      };
    }
    case 'saving':
      return { title: 'Saving the transcript', detail: `${job.lineCount} lines` };
    case 'done':
      return {
        title: 'Transcript saved',
        detail: `${clock(job.total)} of recording in ${span(since(job.startedAt, Date.parse(job.finishedAt ?? '') || now))} · ${job.lineCount} line${job.lineCount === 1 ? '' : 's'}`,
      };
    case 'stopped':
      return { title: 'Stopped', detail: 'Nothing was saved. Start again to make the transcript.' };
    case 'failed':
      return { title: 'Could not finish', detail: job.error ?? 'The speech recognizer stopped.' };
  }
}

/** The recording as a strip of loudness: written out, still to come, and skipped as too quiet, with where the work is. */
function SoundStrip({ job }: { job: SpeechJob }) {
  const map = job.map;
  if (!map || job.total <= 0) {
    // Nothing to draw yet: the sound is being unpacked or the model downloaded. Determinate when it can be.
    const share = job.stage === 'download' && job.total > 0 ? job.done / job.total : null;
    return (
      <div className={`sound-strip pending${share === null ? ' indeterminate' : ''}`} aria-hidden="true">
        <span style={share === null ? undefined : { width: `${Math.round(share * 100)}%` }} />
      </div>
    );
  }
  const at = Math.min(1, job.done / job.total);
  const skipped = (i: number) => {
    const t = ((i + 0.5) / map.length) * job.total;
    return (job.skipped ?? []).some(([a, b]) => t >= a && t <= b);
  };
  const finished = job.stage === 'done';
  return (
    <svg
      className={`sound-strip${finished ? ' finished' : ''}`}
      viewBox={`0 0 ${map.length} 32`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {map.map((v, i) => {
        const h = 2 + v * 28;
        const quiet = skipped(i);
        const state = quiet ? 'quiet' : finished || (i + 1) / map.length <= at ? 'heard' : 'ahead';
        return <rect key={i} className={state} x={i + 0.15} width={0.7} y={(32 - h) / 2} height={h} rx={0.35} />;
      })}
      {(job.skipped ?? []).map(([a, b]) => (
        <line
          key={a}
          className="quiet-line"
          x1={(a / job.total) * map.length}
          x2={(b / job.total) * map.length}
          y1={16}
          y2={16}
        />
      ))}
      {!finished && isRunning(job) && (
        <line
          className={`playhead${job.stage === 'starting' ? ' waiting' : ''}`}
          x1={at * map.length}
          x2={at * map.length}
          y1={0}
          y2={32}
        />
      )}
    </svg>
  );
}

/** Where a transcription is: in words, on the strip, and the latest lines it wrote. */
export function SpeechProgress({ job }: { job: SpeechJob }) {
  const now = useTick(isRunning(job));
  const { title, detail } = jobWords(job, now);
  const skippedSeconds = (job.skipped ?? []).reduce((n, [a, b]) => n + (b - a), 0);
  return (
    <div className={`speech-progress ${job.stage}`}>
      <div className="speech-head" role="status" aria-live="polite">
        {job.stage === 'done' ? (
          <SealCheck size={18} />
        ) : job.stage === 'failed' || job.stage === 'stopped' ? (
          <Icon name="alert" size={16} />
        ) : (
          <span className="speech-dot" aria-hidden="true" />
        )}
        <div>
          <div className="speech-title">{title}</div>
          <div className="speech-detail">{detail}</div>
        </div>
      </div>
      {job.stage !== 'failed' && job.stage !== 'stopped' && <SoundStrip job={job} />}
      {job.map && skippedSeconds >= 2 && job.stage !== 'done' && (
        <div className="speech-legend muted small">
          <span>
            <i className="key heard" />
            Written out
          </span>
          <span>
            <i className="key ahead" />
            Still to come
          </span>
          <span>
            <i className="key quiet" />
            Too quiet to hold speech, skipped ({clock(skippedSeconds)})
          </span>
        </div>
      )}
      {job.lines.length > 0 && (
        <ol className="speech-lines" aria-label="Latest lines written">
          {job.lines.map((l) => (
            <li key={`${l.start}-${l.text.slice(0, 12)}`}>
              <span className="mono">{clock(l.start)}</span>
              <span>{l.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * Start a transcription of one recording, and follow it. It can be closed at any time while it runs: the work goes
 * on and the sidebar keeps track of it.
 */
export function SpeechDialog({
  ctx,
  project,
  record,
  onClose,
  onDone,
}: {
  ctx: Ctx;
  project: Project;
  record: EvidenceRecord;
  onClose(): void;
  onDone(id: string): void;
}) {
  const [model, setModel] = useState<SpeechModelState | null>(null);
  const [language, setLanguage] = useState('en');
  /** '' for this computer, or the model connection whose server writes it out. */
  const [where, setWhere] = useState(() => {
    try {
      return localStorage.getItem('citeseal:speech-where') ?? '';
    } catch {
      return '';
    }
  });
  const server = model?.hosts.find((h) => h.profileId === where) ?? null;
  const jobs = useSpeechJobs(ctx);
  const job = jobs.find((j) => j.evidenceId === record.id) ?? null;
  // A finished job from an earlier run is shown only once a new one is asked for here.
  const [asked, setAsked] = useState(() => Boolean(job && isRunning(job)));
  const shown = asked ? job : null;
  const running = Boolean(shown && isRunning(shown));
  useEffect(() => {
    api.speechModel().then(setModel, (err) => ctx.notify(errorText(err)));
  }, []);
  // The transcript opens as soon as it is saved, while this window is still open.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (shown?.stage === 'done' && shown.resultId && opened.current !== shown.resultId) {
      opened.current = shown.resultId;
      void api.dismissSpeechJob(record.id);
      onDone(shown.resultId);
    }
  }, [shown?.stage, shown?.resultId]);

  const start = () => {
    setAsked(true);
    void api.dismissSpeechJob(record.id);
    // Not awaited: the job reports its own progress and how it ended, wherever it is followed from.
    try {
      localStorage.setItem('citeseal:speech-where', server ? server.profileId : '');
    } catch {
      /* not kept */
    }
    api.transcribeSpeech(project.id, record.id, language, server?.profileId).then(
      () => ctx.refresh(),
      (err) => {
        if (!jobs.some((j) => j.evidenceId === record.id && isRunning(j))) ctx.notify(errorText(err));
      },
    );
  };

  return (
    <Modal title={`Transcribe the speech in ${record.name}`} onClose={onClose}>
      <div className="stack">
        {!shown && (
          <>
            <p className="muted">
              Writes out what is said, with the time of each line, and saves it as a text document next to the original.
              It does not say who is speaking, and it can mishear. Listen to the recording before relying on it.
            </p>
            {model && !model.available && (
              <div className="banner bad">Speech cannot be written out in this session.</div>
            )}
            {model?.available && (
              <>
                <Field label="Language spoken">
                  <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                    {SPEECH_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </Field>
                {model.hosts.length > 0 && (
                  <Field label="Where it is done">
                    <select value={server ? server.profileId : ''} onChange={(e) => setWhere(e.target.value)}>
                      <option value="">On this computer ({model.label})</option>
                      {model.hosts.map((h) => (
                        <option key={h.profileId} value={h.profileId}>
                          On {h.host}: {h.label} ({h.name})
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {server ? (
                  <div className="banner warn">
                    <span>
                      The speech is sent to <strong>{server.host}</strong>, in pieces of up to half a minute, and
                      written out there by {server.label} with the access key of <strong>{server.name}</strong>. Quiet
                      stretches are skipped and never sent. {server.host}'s data policy for that connection applies;
                      every piece sent is listed in the audit log. Faster and usually more accurate than this computer.
                    </span>
                  </div>
                ) : (
                  <div className="banner">
                    <span>
                      Done on this computer by <strong>{model.label}</strong>. The recording is not sent anywhere.
                      {!model.ready &&
                        ` The speech model has to be downloaded once first: ${mb(model.bytes)} from ${model.source}. After that no connection is needed.`}
                    </span>
                  </div>
                )}
                {!server && !model.ready && (
                  <details className="muted small">
                    <summary>This computer has no internet connection?</summary>
                    On a computer that has one, download these files from {model.source} and put them, keeping the{' '}
                    <code>onnx</code> folder, in <code>{model.folder}</code>: {model.files.join(', ')}. Each file is
                    checked against its expected SHA-256 before it is used.
                  </details>
                )}
              </>
            )}
          </>
        )}
        {shown && <SpeechProgress job={shown} />}
        {running && (
          <p className="muted small">
            You can close this and keep working. It carries on, and the sidebar shows how far it has got.
          </p>
        )}
        <div className="row end">
          {running ? (
            <>
              <button onClick={() => void api.cancelSpeech(record.id)}>Stop</button>
              <button className="primary" onClick={onClose}>
                Keep working
              </button>
            </>
          ) : shown && (shown.stage === 'failed' || shown.stage === 'stopped') ? (
            <>
              <button onClick={onClose}>Close</button>
              <button className="primary" onClick={start}>
                Try again
              </button>
            </>
          ) : (
            <>
              <button onClick={onClose}>Cancel</button>
              <button className="primary" disabled={!model?.available} onClick={start}>
                {model?.ready === false && !server ? 'Download and transcribe' : 'Transcribe'}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** Follows one transcription opened from the sidebar. */
function SpeechJobDialog({ job, onClose, onOpen }: { job: SpeechJob; onClose(): void; onOpen(): void }) {
  const running = isRunning(job);
  return (
    <Modal title={`Speech in ${job.name}`} onClose={onClose}>
      <div className="stack">
        <SpeechProgress job={job} />
        {job.by === 'assistant' && (
          <p className="muted small">The assistant asked for this transcript during a session.</p>
        )}
        <div className="row end">
          {running && <button onClick={() => void api.cancelSpeech(job.evidenceId)}>Stop</button>}
          {job.stage === 'done' && job.resultId && (
            <button className="primary" onClick={onOpen}>
              Open transcript
            </button>
          )}
          <button className={running ? 'primary' : ''} onClick={onClose}>
            {running ? 'Keep working' : 'Close'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * The transcriptions under way, and those finished and not yet looked at, in the sidebar. Says when one is done,
 * with a system notification if the app is in the background.
 */
export function SpeechTray({
  ctx,
  openDocument,
}: {
  ctx: Ctx;
  openDocument(projectId: string, evidenceId: string): void;
}) {
  const jobs = useSpeechJobs(ctx);
  const [open, setOpen] = useState<string | null>(null);
  const now = useTick(jobs.some(isRunning));
  const told = useRef(
    new Set<string>(ctx.state.speechJobs.filter((j) => !isRunning(j)).map((j) => `${j.id}:${j.finishedAt}`)),
  );
  useEffect(() => {
    for (const j of jobs) {
      if (isRunning(j) || j.stage === 'stopped') continue;
      const key = `${j.id}:${j.finishedAt}`;
      if (told.current.has(key)) continue;
      told.current.add(key);
      void ctx.refresh();
      const message =
        j.stage === 'done'
          ? `Speech transcript of ${j.name} is ready.`
          : `The speech transcript of ${j.name} could not be finished.`;
      if (!document.hasFocus() && 'Notification' in window)
        new Notification(j.stage === 'done' ? 'Transcript ready' : 'Transcript not finished', {
          body: message,
          silent: true,
        });
    }
  }, [jobs]);
  if (jobs.length === 0) return null;
  const following = jobs.find((j) => j.evidenceId === open) ?? null;
  const put = (j: SpeechJob) => void api.dismissSpeechJob(j.evidenceId).then(() => ctx.refresh());
  return (
    <div className="speech-tray" aria-label="Speech transcriptions">
      {jobs.map((j) => {
        const share = j.stage === 'done' ? 1 : j.total > 0 ? Math.min(1, j.done / j.total) : null;
        const short =
          j.stage === 'writing'
            ? `${Math.round((share ?? 0) * 100)}%${timeLeft(j, now) !== null ? ` · ${span(timeLeft(j, now)!)} left` : ''}`
            : jobWords(j, now).title;
        return (
          <div key={j.id} className={`tray-job ${j.stage}`}>
            <button
              className="tray-main"
              onClick={() => setOpen(j.evidenceId)}
              title={`${jobWords(j, now).title}: ${j.name}`}
            >
              {j.stage === 'done' ? (
                <SealCheck size={14} />
              ) : j.stage === 'failed' || j.stage === 'stopped' ? (
                <Icon name="alert" size={13} />
              ) : (
                <span className="speech-dot" aria-hidden="true" />
              )}
              <span className="tray-text">
                <span className="tray-name">{j.name}</span>
                <span className="tray-state">{short}</span>
              </span>
            </button>
            {isRunning(j) ? (
              <span className={`tray-bar${share === null ? ' indeterminate' : ''}`} aria-hidden="true">
                <span style={share === null ? undefined : { width: `${share * 100}%` }} />
              </span>
            ) : (
              <button
                className="tray-dismiss"
                title="Put away"
                aria-label={`Put away ${j.name}`}
                onClick={() => put(j)}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
        );
      })}
      {following && (
        <SpeechJobDialog
          job={following}
          onClose={() => setOpen(null)}
          onOpen={() => {
            setOpen(null);
            put(following);
            openDocument(following.projectId, following.resultId!);
          }}
        />
      )}
    </div>
  );
}
