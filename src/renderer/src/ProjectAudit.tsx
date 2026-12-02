import { useState } from 'react';
import { type AuditEntry, type AuditVerification, type EvidenceRecord, type Project } from '../../shared/types';
import { type AuditNames, describeAudit } from '../../shared/auditText';
import { api } from './api';
import { useLoader } from './useLoader';
import type { Ctx } from './App';
import { fmtDate, Loading, SealCheck, useSort, warnFailed } from './ui';

// The Audit log tab.

export function AuditTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const [entries] = useLoader<AuditEntry[]>(project.id, () => api.listAudit(project.id, 500), ctx.notify);
  const [result, setResult] = useState<AuditVerification | null>(null);
  const [docs] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [showJson, setShowJson] = useState(false);
  const names: AuditNames = {
    evidence: (id) => docs?.find((r) => r.id === id)?.name,
    member: (id) => ctx.state.workspace.members.find((m) => m.id === id)?.name,
  };
  const actorName = (actor: string) => {
    const id = actor.replace(/^agent:/, '');
    const name = ctx.state.workspace.members.find((m) => m.id === id)?.name;
    if (actor.startsWith('agent:')) return `AI assistant (for ${name ?? 'unknown'})`;
    return name ?? actor;
  };
  const sort = useSort<AuditEntry>({
    seq: (e) => e.seq,
    time: (e) => e.ts,
    actor: (e) => actorName(e.actor),
    action: (e) => e.action,
    detail: (e) => describeAudit(e, names),
  });
  if (!entries) return <Loading label="Loading the audit log…" />;
  return (
    <div className="scroll pad-lg stack">
      <div className="row end">
        <div className="row">
          <label className="row small">
            <input type="checkbox" checked={showJson} onChange={(e) => setShowJson(e.target.checked)} /> Show the
            recorded JSON
          </label>
          <button
            title="Each entry carries a fingerprint of the one before it, so a changed or removed entry shows"
            onClick={async () => {
              setResult(null);
              setResult(await api.verifyAudit().catch(warnFailed('verifyAudit', null)));
            }}
          >
            Verify the audit log
          </button>
        </div>
      </div>
      {result && (
        <div className={`banner ${result.ok ? 'good' : 'bad'}`} role="status">
          {result.ok && <SealCheck size={20} pressed />}
          {result.ok ? (
            <span>
              Chain intact: all {result.count} entries in the workspace log verify.
              {result.forks?.map((f, i) => (
                <span key={i} className="audit-fork">
                  {' '}
                  On {fmtDate(f.from)}
                  {f.to !== f.from ? ` to ${new Date(f.to).toLocaleTimeString(undefined, { timeStyle: 'short' })}` : ''}
                  , two copies of the app wrote to the log at once, so{' '}
                  {f.entries === 1 ? '1 entry sits' : `${f.entries} entries sit`} on a side branch.
                  {i === result.forks!.length - 1 &&
                    ' Every entry links to an earlier one; none is missing. The app now continues one chain.'}
                </span>
              ))}
            </span>
          ) : (
            `Chain broken at entry ${result.brokenAtSeq ?? '?'}${result.brokenAt ? `, written ${fmtDate(result.brokenAt)}` : ''}: ${result.reason}`
          )}
        </div>
      )}
      <div className="table-scroll">
        <table className="audit-table">
          <thead>
            <tr>
              {sort.th('seq', '#')}
              {sort.th('time', 'Time')}
              {sort.th('actor', 'Actor')}
              {sort.th('action', 'Action')}
              {sort.th('detail', 'What happened')}
            </tr>
          </thead>
          <tbody>
            {sort.sorted(entries).map((e) => (
              <tr key={e.seq}>
                <td className="mono small">{e.seq}</td>
                <td className="small nowrap">{fmtDate(e.ts)}</td>
                <td className="small">{actorName(e.actor)}</td>
                <td className="mono small">{e.action}</td>
                <td className="small">
                  <div className="audit-detail">{describeAudit(e, names)}</div>
                  {showJson ? (
                    <div className="mono detail audit-json">{JSON.stringify(e.detail)}</div>
                  ) : (
                    <details className="audit-json-toggle">
                      <summary className="muted">Recorded JSON</summary>
                      <div className="mono detail audit-json">{JSON.stringify(e.detail)}</div>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
