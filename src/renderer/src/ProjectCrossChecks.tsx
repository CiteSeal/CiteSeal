import { useCallback, useEffect, useState } from 'react';
import { type EvidenceRecord, type Project, type TriageReport } from '../../shared/types';
import { api, onAgentEvent, onProjectChanged } from './api';
import { useLoader } from './useLoader';
import type { Ctx } from './App';
import { count, Empty, errorText, fmtDate, warnFailed } from './ui';

// The Cross-checks tab: the project's documents compared with one another without a model.

const KIND_LABEL: Record<TriageReport['shared'][number]['kind'], string> = { reference: 'Number', iban: 'IBAN', amount: 'Sum', email: 'Email' };

/**
 * The project's documents checked against one another without a model: copies, versions, numbers and
 * sums found in more than one file, and points about single files. Each entry opens the document it names.
 */
export function CrossChecksTab({ ctx, project, openDocument, goSessions }: { ctx: Ctx; project: Project; openDocument(evidenceId: string, page?: number): void; goSessions(): void }) {
  const [report, setReport] = useState<TriageReport | null>(null);
  const [busy, setBusy] = useState(false);
  /** How far a running check has got: documents read so far, of how many, and the one being read. */
  const [progress, setProgress] = useState<{ done: number; total: number; step: string } | null>(null);
  const [records] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  // The last check is kept with the project, so it is shown again when the tab or the app is reopened.
  useEffect(() => {
    let live = true;
    const load = (fresh: boolean) => api.lastCrossCheck(project.id)
      .then((r) => { if (live) setReport((now) => (fresh ? r ?? now : now ?? r)); })
      .catch(warnFailed('lastCrossCheck'));
    void load(false);
    // A teammate's newer check arrives with the project's shared log.
    const off = onProjectChanged(project.id, ['project'], () => void load(true));
    return () => { live = false; off(); };
  }, [project.id]);
  useEffect(() => onAgentEvent((ev) => {
    if (ev.type === 'progress' && ev.chatId === `crosscheck:${project.id}`) setProgress({ done: ev.done, total: ev.total, step: ev.step });
  }), [project.id]);
  const run = useCallback(async () => {
    setBusy(true);
    setProgress(null);
    // Joins a check already running for this project (one started before the tab was left) rather than starting another.
    try { setReport(await api.crossCheckFiles(project.id)); } catch (err) { ctx.notify(errorText(err)); } finally { setBusy(false); setProgress(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);
  // Coming back to the tab while a check runs picks it up where it is.
  useEffect(() => {
    api.crossCheckProgress(project.id).then((p) => { if (p) { setProgress(p.total ? p : null); void run(); } }).catch(warnFailed('crossCheckProgress'));
  }, [project.id, run]);
  // Asked for as well as told, so the marks keep moving even if a notice is missed.
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => {
      api.crossCheckProgress(project.id).then((p) => { if (p && p.total) setProgress(p); }).catch(warnFailed('crossCheckProgress'));
    }, 500);
    return () => window.clearInterval(t);
  }, [busy, project.id]);
  const doc = (f: { evidenceId: string; name: string }, page?: number, extra?: string) => (
    <button key={`${f.evidenceId}:${page ?? ''}`} className="doc-link" title={`Open ${f.name}${page ? ` at page ${page}` : ''}`} onClick={() => openDocument(f.evidenceId, page)}>
      {f.name}{page ? <span className="muted small"> p. {page}</span> : null}{extra ? <span className="muted small"> {extra}</span> : null}
    </button>
  );
  const acquired = records ? records.filter((r) => !r.derivedFrom).length : null;
  // One mark per document, filled in as each is read: the stack being gone through, not a bar standing in for it.
  const total = progress?.total ?? acquired ?? 0;
  const done = progress?.done ?? 0;
  const comparing = progress !== null && total > 0 && done >= total;
  const checking = busy && (
    <div className="check-progress" role="status" aria-live="polite">
      <div className="check-progress-head">
        <span className="check-progress-what">
          {comparing ? `Comparing ${count(total, 'document', 'documents')} against each other`
            : progress?.step ? <>Reading <strong>{progress.step}</strong></> : 'Getting the documents ready'}
        </span>
        {total > 0 && <span className="muted tabular">{Math.min(done, total)} of {total}</span>}
      </div>
      {total > 0 && (
        <div className="check-stack" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={i < done ? 'read' : i === done && !comparing ? 'reading' : undefined} />
          ))}
        </div>
      )}
      <span className="muted small">Read on this computer from the stored copies. A document checked before is not read again.</span>
    </div>
  );
  if (!report && !busy) {
    if (acquired === null) return null;
    if (acquired === 0) {
      return (
        <Empty icon="copy" title="Nothing to compare yet" action={<button className="primary" onClick={goSessions}>Go to Sessions</button>}>
          Cross-checks compare the documents this project has already opened. Start a session and let the assistant read
          the folder, then come back here.
        </Empty>
      );
    }
    return (
      <Empty icon="copy" title="Check the documents against each other" action={<button className="primary" onClick={() => void run()}>Check {count(acquired, 'document', 'documents')}</button>}>
        Finds copies, versions of one another, and reference numbers, account numbers and sums that appear in more than
        one file, with points worth a second look. It runs on this computer; nothing is sent to a model.
      </Empty>
    );
  }
  const head = (
    <div className="row between">
      <span className="muted small">
        {report && !busy && `${count(report.documents, 'document', 'documents')} checked ${fmtDate(report.checkedAt)}${report.checkedBy && report.checkedBy !== ctx.state.workspace.currentMemberId ? ` by ${ctx.state.workspace.members.find((m) => m.id === report.checkedBy)?.name ?? 'a teammate'}` : ''}${report.skipped.length ? `, ${report.skipped.length} could not be read` : ''}.`}
      </span>
      <button className="primary" disabled={busy} onClick={() => void run()}>{busy ? 'Checking…' : 'Check again'}</button>
    </div>
  );
  if (!report) return <div className="scroll pad-lg stack">{checking}</div>;
  const nothing = !report.exactCopies.length && !report.sameText.length && !report.versions.length && !report.shared.length && !report.flags.length;
  return (
    <div className="scroll pad-lg stack">
      {head}
      {checking}
      {nothing && <Empty icon="check" title="Nothing stood out">No copies, versions, shared numbers or sums, and nothing unusual about a single file, across {count(report.documents, 'document', 'documents')}.</Empty>}
      {report.flags.length > 0 && (
        <section className="card stack tight">
          <h2 className="h3">Worth a second look <span className="muted small">{count(report.flags.length, 'file', 'files')}</span></h2>
          {report.flags.map((f) => (
            <div key={f.evidenceId} className="check-row">
              {doc(f)}
              <ul className="check-notes">{f.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
          ))}
        </section>
      )}
      {report.versions.length > 0 && (
        <section className="card stack tight">
          <h2 className="h3">Versions of one another <span className="muted small">{count(report.versions.length, 'group', 'groups')}, oldest first where dated</span></h2>
          {report.versions.map((g, i) => (
            <div key={i} className="check-row">
              {g.files.map((f) => doc(f, undefined, `${f.date ?? 'no date'} · ${Math.round(f.similarity * 100)}% alike`))}
            </div>
          ))}
        </section>
      )}
      {(report.exactCopies.length > 0 || report.sameText.length > 0) && (
        <section className="card stack tight">
          <h2 className="h3">Copies</h2>
          {report.exactCopies.map((g) => <div key={g.sha256} className="check-row"><span className="muted small">Same bytes</span>{g.files.map((f) => doc(f, undefined, f.path))}</div>)}
          {report.sameText.map((g, i) => <div key={i} className="check-row"><span className="muted small">Same words</span>{g.files.map((f) => doc(f))}</div>)}
        </section>
      )}
      {report.shared.length > 0 && (
        <section className="card stack tight">
          <h2 className="h3">In more than one file <span className="muted small">{count(report.shared.length, 'value', 'values')}</span></h2>
          {report.shared.map((s) => (
            <details key={`${s.kind}:${s.value}`} className="check-shared">
              <summary>
                <span className="muted small">{KIND_LABEL[s.kind]}{s.label ? ` (${s.label})` : ''}</span> <strong>{s.value}</strong> <span className="muted small">in {count(s.files.length, 'file', 'files')}</span>
              </summary>
              {s.files.map((f) => (
                <div key={f.evidenceId} className="check-row">
                  {doc(f, f.page)}
                  <span className="muted small">…{f.context}…</span>
                </div>
              ))}
            </details>
          ))}
        </section>
      )}
      {report.skipped.length > 0 && (
        <section className="card stack tight">
          <h2 className="h3">Could not be read</h2>
          {report.skipped.map((s) => <div key={s.evidenceId} className="check-row">{doc(s)}<span className="muted small">{s.reason}</span></div>)}
        </section>
      )}
    </div>
  );
}
