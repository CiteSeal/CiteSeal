import { TabBar } from './TabBar';
import { useCallback, useEffect, useState } from 'react';
import { type EvidenceRecord, type Project, type TriageReport } from '../../shared/types';
import { api, onAgentEvent, onProjectChanged } from './api';
import { useLiveEffect, useLoader } from './useLoader';
import type { Ctx } from './App';
import { Busy, count, Empty, errorText, fmtDate, Icon, type IconName, SealCheck, warnFailed } from './ui';

// The Automated checks tab: every file in the project's folders read (downloaded first from cloud storage), recorded and
// kept for search, then the documents compared with one another without a model.

/** What kind of sign a note about one file is, so a long list can be read by its shape. */
function noteKind(note: string): { icon: IconName; label: string } {
  if (/incremental|earlier states/i.test(note)) return { icon: 'layers', label: 'Saved over itself' };
  if (/producer|creator|software|tool that can edit|tracked changes|renamed|file type/i.test(note))
    return { icon: 'tool', label: 'How it was made' };
  if (/\d{4}-\d{2}-\d{2}|date|created|modif/i.test(note)) return { icon: 'clock', label: 'Dates' };
  return { icon: 'alert', label: 'Note' };
}

/** A note with its dates and times set apart from the words, so they can be compared at a glance. */
function NoteText({ text }: { text: string }) {
  const parts = text.split(/(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})?)?)/);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <time key={i} className="xc-date" dateTime={p}>
            {p.replace('T', ' ')}
          </time>
        ) : (
          p
        ),
      )}
    </>
  );
}

const KIND_LABEL: Record<TriageReport['shared'][number]['kind'], string> = {
  reference: 'Number',
  iban: 'IBAN',
  amount: 'Sum',
  email: 'Email',
};

/**
 * The project's documents checked against one another without a model: copies, versions, numbers and
 * sums found in more than one file, and points about single files. Each entry opens the document it names.
 */
export function CrossChecksTab({
  ctx,
  project,
  openDocument,
}: {
  ctx: Ctx;
  project: Project;
  openDocument(evidenceId: string, page?: number): void;
}) {
  const [report, setReport] = useState<TriageReport | null>(null);
  const [busy, setBusy] = useState(false);
  /** A check finished while this tab was open: its result is pressed on, once. */
  const [justRan, setJustRan] = useState(false);
  /** The long list of single-file notes shows its first few until asked for the rest. */
  const [allFlags, setAllFlags] = useState(false);
  const [allShared, setAllShared] = useState(false);
  /** How far a running check has got: documents read so far, of how many, and the one being read. */
  const [progress, setProgress] = useState<{ done: number; total: number; step: string } | null>(null);
  const [records] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  // The last check is kept with the project, so it is shown again when the tab or the app is reopened.
  useLiveEffect(
    (live) => {
      const load = (fresh: boolean) =>
        api
          .lastCrossCheck(project.id)
          .then((r) => {
            if (live()) setReport((now) => (fresh ? (r ?? now) : (now ?? r)));
          })
          .catch(warnFailed('lastCrossCheck'));
      void load(false);
      // A teammate's newer check arrives with the project's shared log.
      const off = onProjectChanged(project.id, ['project'], () => void load(true));
      return off;
    },
    [project.id],
  );
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type === 'progress' && ev.chatId === `crosscheck:${project.id}`)
          setProgress({ done: ev.done, total: ev.total, step: ev.step });
      }),
    [project.id],
  );
  const run = useCallback(async () => {
    setBusy(true);
    setProgress(null);
    // Joins a check already running for this project (one started before the tab was left) rather than starting another.
    try {
      setReport(await api.crossCheckFiles(project.id, { download: true }));
      setJustRan(true);
      setAllFlags(false);
      setAllShared(false);
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setBusy(false);
      setProgress(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- starts once per project; the helpers named inside do not change what it joins
  }, [project.id]);
  // Coming back to the tab while a check runs picks it up where it is.
  useEffect(() => {
    api
      .crossCheckProgress(project.id)
      .then((p) => {
        if (p) {
          setProgress(p.total ? p : null);
          void run();
        }
      })
      .catch(warnFailed('crossCheckProgress'));
  }, [project.id, run]);
  // Asked for as well as told, so the marks keep moving even if a notice is missed.
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => {
      api
        .crossCheckProgress(project.id)
        .then((p) => {
          if (p && p.total) setProgress(p);
        })
        .catch(warnFailed('crossCheckProgress'));
    }, 500);
    return () => window.clearInterval(t);
  }, [busy, project.id]);
  const doc = (f: { evidenceId: string; name: string }, page?: number, extra?: string) => (
    <button
      key={`${f.evidenceId}:${page ?? ''}`}
      className="doc-link"
      title={`Open ${f.name}${page ? ` at page ${page}` : ''}`}
      onClick={() => openDocument(f.evidenceId, page)}
    >
      {f.name}
      {page ? <span className="muted small"> p. {page}</span> : null}
      {extra ? <span className="muted small"> {extra}</span> : null}
    </button>
  );
  const acquired = records ? records.filter((r) => !r.derivedFrom).length : null;
  // Whether any of the project's folders is in cloud storage, whose files are downloaded; a folder on this computer is read where it is.
  const cloud = project.sources.some((s) => s.provider !== 'local');
  // One mark per file, filled in as each is read: the stack being gone through, not a bar standing in for it.
  const total = progress?.total ?? acquired ?? 0;
  const done = progress?.done ?? 0;
  // Each step says what is being done: a file downloaded from cloud storage, a file read from a folder on this
  // computer, or a document being checked against the others.
  const stage = /^(Downloading|Reading|Checking) ([\s\S]*)$/.exec(progress?.step ?? '');
  const phase = stage?.[1] === 'Downloading' ? 'download' : stage?.[1] === 'Reading' ? 'read' : stage ? 'check' : null;
  const current = stage?.[2] ?? '';
  const fetching = phase === 'download' || phase === 'read';
  const comparing = !fetching && progress !== null && total > 0 && done >= total;
  const checking = busy && (
    <div className="check-progress" role="status" aria-live="polite">
      <div className="check-progress-head">
        <span className="check-progress-what">
          {comparing
            ? `Comparing ${count(total, 'document', 'documents')} against each other`
            : phase === 'download'
              ? "Downloading and reading the files in the project's folders"
              : phase === 'read'
                ? "Reading the files in the project's folders"
                : phase === 'check'
                  ? 'Checking the documents against each other'
                  : "Listing the files in the project's folders"}
        </span>
        {total > 0 && (
          <span className="muted tabular nowrap">
            {Math.min(done, total)} of {count(total, fetching ? 'file' : 'document', fetching ? 'files' : 'documents')}
          </span>
        )}
      </div>
      {total > 0 && total <= 400 && (
        <div className="check-stack" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={i < done ? 'read' : i === done && !comparing ? 'reading' : undefined} />
          ))}
        </div>
      )}
      {total > 0 && !comparing && phase && (
        <div className="check-legend muted small">
          <span>One mark for each {fetching ? 'file' : 'document'}:</span>
          {total <= 400 && (
            <span>
              <i className="read" aria-hidden="true" /> {fetching ? 'read' : 'checked'}
            </span>
          )}
          <span className="check-legend-now">
            {total <= 400 && <i className="reading" aria-hidden="true" />} {fetching ? 'reading now' : 'checking now'}
            {current && (
              <>
                : <strong>{current}</strong>
              </>
            )}
          </span>
          {total <= 400 && (
            <span>
              <i aria-hidden="true" /> still to {fetching ? 'read' : 'check'}
            </span>
          )}
        </div>
      )}
      <span className="muted small">
        {phase === 'download'
          ? 'Each file is fingerprinted and recorded as evidence as it arrives. A file already read at its current version is not downloaded again.'
          : phase === 'read'
            ? 'Each file is read where it is, fingerprinted and recorded as evidence; nothing in the folder is changed. A file already read at its current version is not read again.'
            : 'Compared on this computer. A document checked before is not read again.'}
      </span>
    </div>
  );
  if (!report && !busy) {
    if (acquired === null) return null;
    return (
      <Empty
        icon="copy"
        title="Check every file in this project"
        action={
          <button className="primary" onClick={() => void run()}>
            {cloud ? 'Download and check all files' : 'Read and check all files'}
          </button>
        }
      >
        {cloud
          ? "Downloads each file in the project's folders, fingerprints it and records it as evidence, and reads its text so every word can be searched."
          : "Reads each file in the project's folders where it is, fingerprints it and records it as evidence, and keeps its text so every word can be searched."}{' '}
        Then it checks the files against each other: copies, versions, and numbers or sums found in more than one file,
        with points worth a second look. It runs on this computer; nothing is sent to a model.
      </Empty>
    );
  }
  const status = (
    <span className={`xc-when${justRan && !busy ? ' fresh' : ''}`}>
      {report && !busy && (
        <>
          <SealCheck size={16} pressed={justRan} />
          <span>
            {justRan ? (
              'Checked just now'
            ) : (
              <>
                Checked <span className="nowrap">{fmtDate(report.checkedAt)}</span>
              </>
            )}
            {report.checkedBy && report.checkedBy !== ctx.state.workspace.currentMemberId
              ? ` by ${ctx.state.workspace.members.find((m) => m.id === report.checkedBy)?.name ?? 'a teammate'}`
              : ''}
            <span className="muted">
              {' '}
              · {count(report.documents, 'document', 'documents')}
              {report.fetched && report.fetched.read > 0 ? `, ${report.fetched.read} read in this check` : ''}
              {report.skipped.length + (report.fetched?.failed.length ?? 0)
                ? `, ${report.skipped.length + (report.fetched?.failed.length ?? 0)} could not be read`
                : ''}
            </span>
          </span>
        </>
      )}
    </span>
  );
  const again = (
    <button
      disabled={busy}
      onClick={() => void run()}
      title={
        cloud
          ? 'Downloads and reads the files that are new or changed, then checks them all again'
          : 'Reads the files that are new or changed, then checks them all again'
      }
    >
      <Busy on={busy} label="Checking…">
        Check again
      </Busy>
    </button>
  );
  /** Files the check could not download or read, and folders it could not reach: said, not left out silently. */
  const unread = report?.fetched &&
    !busy &&
    (report.fetched.failed.length > 0 || report.fetched.unreachable.length > 0 || report.fetched.truncated) && (
      <details className="card xc-unread">
        <summary>
          {[
            report.fetched.failed.length
              ? count(report.fetched.failed.length, 'file could not be read', 'files could not be read')
              : '',
            report.fetched.unreachable.length
              ? count(report.fetched.unreachable.length, 'folder could not be reached', 'folders could not be reached')
              : '',
            report.fetched.truncated ? 'only the first 5,000 files were read' : '',
          ]
            .filter(Boolean)
            .join('; ')}
        </summary>
        <ul className="xc-unread-list">
          {report.fetched.unreachable.map((f) => (
            <li key={`folder:${f}`}>
              <strong>{f}</strong> <span className="muted">could not be reached from this computer.</span>
            </li>
          ))}
          {report.fetched.failed.map((f) => (
            <li key={f.path}>
              <strong>{f.name}</strong> <span className="muted small">{f.path}</span>
              <div className="muted small">{f.reason}</div>
            </li>
          ))}
        </ul>
      </details>
    );
  if (!report) return <div className="scroll pad-lg stack">{checking}</div>;
  const copies = report.exactCopies.length + report.sameText.length;
  const nothing = !copies && !report.versions.length && !report.shared.length && !report.flags.length;
  /** What was found, as piles to jump to: the strongest signs first. */
  const piles = [
    { id: 'xc-copies', label: 'Copies', n: copies },
    { id: 'xc-versions', label: 'Versions', n: report.versions.length },
    { id: 'xc-shared', label: 'Shared values', n: report.shared.length },
    { id: 'xc-flags', label: 'Worth a second look', n: report.flags.length },
  ];
  const go = (id: string) =>
    document.getElementById(id)?.scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  const FLAGS_SHOWN = 8;
  const SHARED_SHOWN = 10;
  const shared = allShared ? report.shared : report.shared.slice(0, SHARED_SHOWN);
  const flags = allFlags ? report.flags : report.flags.slice(0, FLAGS_SHOWN);
  return (
    <div className="tab-frame">
      <TabBar
        lead={status}
        action={again}
        panel={
          <>
            {!nothing && !busy && (
              <nav className={`xc-piles${justRan ? ' fresh' : ''}`} aria-label="What the check found">
                {piles.map((p, i) => (
                  <button
                    key={p.id}
                    className={`xc-pile ${p.id}${p.n ? '' : ' empty'}`}
                    disabled={!p.n}
                    style={{ ['--i' as string]: i }}
                    onClick={() => go(p.id)}
                  >
                    <span className="xc-pile-n">{p.n}</span>
                    <span className="xc-pile-label">{p.label}</span>
                  </button>
                ))}
              </nav>
            )}
          </>
        }
      />
      <div className={`scroll tab-scroll stack${justRan ? ' xc-fresh' : ''}`}>
        {checking}
        {unread}
        {nothing && (
          <Empty icon="check" title="Nothing stood out">
            No copies, versions, shared numbers or sums, and nothing unusual about a single file, across{' '}
            {count(report.documents, 'document', 'documents')}.
          </Empty>
        )}
        {copies > 0 && (
          <section id="xc-copies" className="card stack tight">
            <h2 className="h3">
              Copies <span className="muted small">{count(copies, 'group', 'groups')}</span>
            </h2>
            {report.exactCopies.map((g) => (
              <div key={g.sha256} className="check-row">
                <span className="muted small">Same bytes</span>
                {g.files.map((f) => doc(f, undefined, f.path))}
              </div>
            ))}
            {report.sameText.map((g, i) => (
              <div key={i} className="check-row">
                <span className="muted small">Same words</span>
                {g.files.map((f) => doc(f))}
              </div>
            ))}
          </section>
        )}
        {report.versions.length > 0 && (
          <section id="xc-versions" className="card stack tight">
            <h2 className="h3">
              Versions of one another{' '}
              <span className="muted small">
                {count(report.versions.length, 'group', 'groups')}, oldest first where dated
              </span>
            </h2>
            {report.versions.map((g, i) => (
              <div key={i} className="check-row">
                {g.files.map((f) =>
                  doc(f, undefined, `${f.date ?? 'no date'} · ${Math.round(f.similarity * 100)}% alike`),
                )}
              </div>
            ))}
          </section>
        )}
        {report.shared.length > 0 && (
          <section id="xc-shared" className="card stack tight">
            <h2 className="h3">
              In more than one file{' '}
              <span className="muted small">{count(report.shared.length, 'value', 'values')}</span>
            </h2>
            {shared.map((s) => (
              <details key={`${s.kind}:${s.value}`} className="check-shared">
                <summary>
                  <span className="muted small">
                    {KIND_LABEL[s.kind]}
                    {s.label ? ` (${s.label})` : ''}
                  </span>{' '}
                  <strong>{s.value}</strong>{' '}
                  <span className="muted small">in {count(s.files.length, 'file', 'files')}</span>
                </summary>
                {s.files.map((f) => (
                  <div key={f.evidenceId} className="check-row">
                    {doc(f, f.page)}
                    <span className="muted small">…{f.context}…</span>
                  </div>
                ))}
              </details>
            ))}
            {report.shared.length > SHARED_SHOWN && (
              <button className="xc-more" onClick={() => setAllShared((a) => !a)}>
                {allShared ? 'Show fewer' : `Show all ${report.shared.length}`}
              </button>
            )}
          </section>
        )}
        {report.flags.length > 0 && (
          <section id="xc-flags" className="card stack tight">
            <h2 className="h3">
              Worth a second look <span className="muted small">{count(report.flags.length, 'file', 'files')}</span>
            </h2>
            {flags.map((f) => (
              <div key={f.evidenceId} className="check-row xc-flag">
                <div className="xc-flag-head">
                  {doc(f)}
                  <span className="xc-kinds" aria-hidden="true">
                    {[...new Map(f.notes.map((n) => [noteKind(n).icon, noteKind(n)])).values()].map((k) => (
                      <span key={k.icon} className={`xc-kind k-${k.icon}`} title={k.label}>
                        <Icon name={k.icon} size={12} />
                      </span>
                    ))}
                  </span>
                </div>
                <ul className="xc-notes">
                  {f.notes.map((n, i) => {
                    const k = noteKind(n);
                    return (
                      <li key={i} className={`k-${k.icon}`}>
                        <span className="xc-note-icon" title={k.label}>
                          <Icon name={k.icon} size={13} />
                        </span>
                        <span>
                          <NoteText text={n} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {report.flags.length > FLAGS_SHOWN && (
              <button className="xc-more" onClick={() => setAllFlags((a) => !a)}>
                {allFlags ? 'Show fewer' : `Show all ${report.flags.length}`}
              </button>
            )}
          </section>
        )}
        {report.skipped.length > 0 && (
          <section className="card stack tight">
            <h2 className="h3">Could not be read</h2>
            {report.skipped.map((s) => (
              <div key={s.evidenceId} className="check-row">
                {doc(s)}
                <span className="muted small">{s.reason}</span>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
