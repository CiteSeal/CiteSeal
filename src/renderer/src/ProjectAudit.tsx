import { Fragment, type KeyboardEvent, type MouseEvent, useMemo, useRef, useState } from 'react';
import { type AuditEntry, type AuditVerification, type EvidenceRecord, type Project } from '../../shared/types';
import {
  AUDIT_STATUS_LABEL,
  type AuditNames,
  type AuditStatus,
  auditFiles,
  auditStatus,
  describeAudit,
} from '../../shared/auditText';
import { api } from './api';
import { useLoader } from './useLoader';
import type { Ctx } from './App';
import { CopyValue, count, fmtDate, Icon, Loading, Modal, SealCheck, useSort, warnFailed } from './ui';

// The Audit log tab.

/** Entries read at first, and how many more each press of "Load older entries" reads. */
const FIRST = 500;
const MORE = 2000;

const STATUSES: AuditStatus[] = ['problem', 'warning', 'ok'];

export function AuditTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  // useLoader keeps its first loader, so the number to read lives where that loader can see it change.
  const limit = useRef(FIRST);
  const [entries, reload] = useLoader<AuditEntry[]>(
    project.id,
    () => api.listAudit(project.id, limit.current),
    ctx.notify,
  );
  const [result, setResult] = useState<AuditVerification | null>(null);
  const [docs] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [showJson, setShowJson] = useState(false);
  const [status, setStatus] = useState<AuditStatus | ''>('');
  const [person, setPerson] = useState('');
  const [file, setFile] = useState('');
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const memberName = (id: string) => ctx.state.workspace.members.find((m) => m.id === id)?.name;
  const names: AuditNames = {
    evidence: (id) => docs?.find((r) => r.id === id)?.name,
    member: memberName,
  };
  const actorName = (actor: string) => {
    if (actor === 'system') return 'The app';
    const id = actor.replace(/^agent:/, '');
    const name = memberName(id);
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

  // Worked out once per load: each entry's status and files, and the choices for the three menus.
  const index = useMemo(() => {
    const status = new Map<number, AuditStatus>();
    const files = new Map<number, { id: string; name?: string }[]>();
    const statusCount: Record<AuditStatus, number> = { ok: 0, warning: 0, problem: 0 };
    const people = new Set<string>();
    const assistants = new Set<string>();
    let system = false;
    const fileCount = new Map<string, { name?: string; n: number }>();
    for (const e of entries ?? []) {
      const s = auditStatus(e);
      status.set(e.seq, s);
      statusCount[s] += 1;
      if (e.actor === 'system') system = true;
      else if (e.actor.startsWith('agent:')) {
        assistants.add(e.actor.slice(6));
        people.add(e.actor.slice(6));
      } else people.add(e.actor);
      const fs = auditFiles(e);
      files.set(e.seq, fs);
      for (const f of fs) {
        const was = fileCount.get(f.id);
        fileCount.set(f.id, { name: was?.name ?? f.name, n: (was?.n ?? 0) + 1 });
      }
    }
    return { status, files, statusCount, people, assistants, system, fileCount };
  }, [entries]);

  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  const personLabel = (id: string) => memberName(id) ?? id;
  const people = [...index.people].sort((a, b) => byName(personLabel(a), personLabel(b)));
  const assistants = [...index.assistants].sort((a, b) => byName(personLabel(a), personLabel(b)));
  const fileLabel = (id: string) => names.evidence(id) ?? index.fileCount.get(id)?.name ?? id;
  const files = [...index.fileCount.keys()].sort((a, b) => byName(fileLabel(a), fileLabel(b)));

  const narrowed = [status, person, file].filter(Boolean).length;
  const matchesPerson = (actor: string) => {
    if (!person) return true;
    if (person === 'system') return actor === 'system';
    if (person.startsWith('agent:')) return actor === person;
    return actor === person || actor === `agent:${person}`;
  };
  const shown = sort
    .sorted(entries ?? [])
    .filter(
      (e) =>
        (!status || index.status.get(e.seq) === status) &&
        matchesPerson(e.actor) &&
        (!file || index.files.get(e.seq)?.some((f) => f.id === file)),
    );

  if (!entries) return <Loading label="Loading the audit log…" />;
  const more = entries.length >= limit.current;
  const at = openSeq === null ? -1 : shown.findIndex((e) => e.seq === openSeq);
  const open = at >= 0 ? shown[at] : (entries.find((e) => e.seq === openSeq) ?? null);

  // A click anywhere on a row opens its details, except on a control inside it or after selecting text.
  const rowClick = (e: MouseEvent<HTMLTableRowElement>, seq: number) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, details')) return;
    if (window.getSelection()?.toString()) return;
    setOpenSeq(seq);
  };

  return (
    <div className="scroll pad-lg stack">
      <div className="audit-bar">
        <select
          className="fit"
          aria-label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as AuditStatus | '')}
        >
          <option value="">Every status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s} disabled={index.statusCount[s] === 0}>
              {AUDIT_STATUS_LABEL[s]} ({index.statusCount[s]})
            </option>
          ))}
        </select>
        <select className="fit" aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Everyone</option>
          {people.length > 0 && (
            <optgroup label="People, with the assistant's steps for them">
              {people.map((id) => (
                <option key={id} value={id}>
                  {personLabel(id)}
                </option>
              ))}
            </optgroup>
          )}
          {assistants.length > 0 && (
            <optgroup label="The AI assistant only">
              {assistants.map((id) => (
                <option key={id} value={`agent:${id}`}>
                  AI assistant (for {personLabel(id)})
                </option>
              ))}
            </optgroup>
          )}
          {index.system && <option value="system">The app</option>}
        </select>
        <select className="fit audit-file" aria-label="File" value={file} onChange={(e) => setFile(e.target.value)}>
          <option value="">Every file</option>
          {files.map((id) => (
            <option key={id} value={id}>
              {fileLabel(id)} ({index.fileCount.get(id)?.n ?? 0})
            </option>
          ))}
        </select>
        {narrowed > 0 && (
          <button
            className="link"
            onClick={() => {
              setStatus('');
              setPerson('');
              setFile('');
            }}
          >
            Clear filters
          </button>
        )}
        <span className="grow" />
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
      <div className="audit-count muted small">
        <span role="status">
          {narrowed > 0
            ? `${count(shown.length, 'entry', 'entries')} of ${entries.length} match.`
            : `${count(entries.length, 'entry', 'entries')}.`}
          {more &&
            ` These are the latest ${entries.length}; older entries are not loaded${narrowed ? ' or filtered' : ''}.`}
        </span>
        {more && (
          <button
            className="link"
            onClick={() => {
              limit.current += MORE;
              reload();
            }}
          >
            Load older entries
          </button>
        )}
        <span className="grow" />
        <label className="row small">
          <input type="checkbox" checked={showJson} onChange={(e) => setShowJson(e.target.checked)} /> Show the recorded
          JSON
        </label>
      </div>
      {shown.length === 0 ? (
        <div className="filter-none">No entry matches these filters.</div>
      ) : (
        <div className="table-scroll">
          <table className="audit-table">
            <thead>
              <tr>
                {sort.th('seq', '#')}
                {sort.th('time', 'Time')}
                {sort.th('actor', 'Actor')}
                {sort.th('action', 'Action')}
                {sort.th('detail', 'What happened')}
                <th>
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const s = index.status.get(e.seq) ?? 'ok';
                return (
                  <tr key={e.seq} className="audit-row" onClick={(ev) => rowClick(ev, e.seq)}>
                    <td className="mono small">{e.seq}</td>
                    <td className="small nowrap">{fmtDate(e.ts)}</td>
                    <td className="small">{actorName(e.actor)}</td>
                    <td className="small">
                      <span className="mono">{e.action}</span>
                      {s !== 'ok' && (
                        <div>
                          <StatusBadge status={s} />
                        </div>
                      )}
                    </td>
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
                    <td className="audit-open">
                      <button
                        className="ghost icon-btn"
                        aria-label={`Details of entry ${e.seq}`}
                        title="Details"
                        onClick={() => setOpenSeq(e.seq)}
                      >
                        <Icon name="chevron" size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <AuditEntryDetails
          entry={open}
          project={project}
          names={names}
          actorName={actorName}
          status={index.status.get(open.seq) ?? auditStatus(open)}
          files={index.files.get(open.seq) ?? auditFiles(open)}
          newer={at > 0 ? () => setOpenSeq(shown[at - 1].seq) : undefined}
          older={at >= 0 && at < shown.length - 1 ? () => setOpenSeq(shown[at + 1].seq) : undefined}
          position={at >= 0 ? { at: at + 1, of: shown.length } : undefined}
          onClose={() => setOpenSeq(null)}
        />
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: AuditStatus }) {
  return (
    <span className={`badge audit-status ${status}`}>
      {status === 'problem' ? 'failed or refused' : status === 'warning' ? 'cut short or retried' : 'completed'}
    </span>
  );
}

/** One recorded value, as the entry holds it: text as text, anything with parts as indented JSON. */
function RecordedValue({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="muted">none</span>;
  if (typeof value === 'string') return <span className="audit-value">{value}</span>;
  if (typeof value === 'number' || typeof value === 'boolean') return <span className="mono">{String(value)}</span>;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number'))
    return value.length ? <span className="mono">{value.join(', ')}</span> : <span className="muted">none</span>;
  return <pre className="mono audit-json-block">{JSON.stringify(value, null, 2)}</pre>;
}

/** Everything recorded in one audit entry, with its place in the chain. */
function AuditEntryDetails(props: {
  entry: AuditEntry;
  project: Project;
  names: AuditNames;
  actorName(actor: string): string;
  status: AuditStatus;
  files: { id: string; name?: string }[];
  newer?: () => void;
  older?: () => void;
  position?: { at: number; of: number };
  onClose(): void;
}) {
  const { entry: e, names, status, files } = props;
  const detail = Object.entries(e.detail);
  const json = JSON.stringify(e, null, 2);
  const keys = (ev: KeyboardEvent) => {
    if ((ev.target as HTMLElement).closest('input, select, textarea')) return;
    if (ev.key === 'ArrowLeft' && props.newer) props.newer();
    else if (ev.key === 'ArrowRight' && props.older) props.older();
  };
  return (
    <Modal title={`Audit entry ${e.seq}`} onClose={props.onClose} wide>
      <div className="stack audit-entry" onKeyDown={keys}>
        {status !== 'ok' && (
          <div className={`banner ${status === 'problem' ? 'bad' : 'warn'}`}>{AUDIT_STATUS_LABEL[status]}</div>
        )}
        <p className="audit-entry-sentence">{describeAudit(e, names)}</p>
        <dl className="doc-details">
          <dt>When</dt>
          <dd>
            {fmtDate(e.ts)} <span className="muted mono small">{e.ts}</span>
          </dd>
          <dt>Who</dt>
          <dd>
            {props.actorName(e.actor)} <span className="muted mono small">{e.actor}</span>
          </dd>
          <dt>Action</dt>
          <dd className="mono">{e.action}</dd>
          <dt>Status</dt>
          <dd>{AUDIT_STATUS_LABEL[status]}</dd>
          <dt>Project</dt>
          <dd>{e.projectId === props.project.id ? props.project.name : (e.projectId ?? 'The whole workspace')}</dd>
          {files.length > 0 && (
            <>
              <dt>{files.length === 1 ? 'File' : 'Files'}</dt>
              <dd>
                <ul className="audit-files">
                  {files.map((f) => (
                    <li key={f.id}>
                      {names.evidence(f.id) ?? f.name ?? 'Unknown document'}{' '}
                      <span className="muted mono small">{f.id}</span>
                    </li>
                  ))}
                </ul>
              </dd>
            </>
          )}
          <dt>Fingerprint</dt>
          <dd>
            <CopyValue value={e.hash} />
          </dd>
          <dt>Previous entry</dt>
          <dd>
            <span className="mono small">{e.prevHash}</span>
          </dd>
        </dl>
        <section className="stack">
          <h3>What was recorded</h3>
          {detail.length === 0 ? (
            <p className="muted small">The entry records nothing beyond its action.</p>
          ) : (
            <dl className="doc-details">
              {detail.map(([k, v]) => (
                <Fragment key={k}>
                  <dt className="mono small">{k}</dt>
                  <dd>
                    <RecordedValue value={v} />
                  </dd>
                </Fragment>
              ))}
            </dl>
          )}
        </section>
        <details className="audit-json-toggle">
          <summary className="muted">The whole entry as JSON</summary>
          <div className="stack">
            <pre className="mono audit-json-block">{json}</pre>
            <CopyJson json={json} />
          </div>
        </details>
        {props.position && (
          <div className="row audit-entry-nav">
            <button onClick={props.newer} disabled={!props.newer}>
              Previous
            </button>
            <span className="muted small">
              {props.position.at} of {props.position.of}
            </span>
            <button onClick={props.older} disabled={!props.older}>
              Next
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

function CopyJson({ json }: { json: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={`small fit${copied ? ' copied' : ''}`}
      onClick={() =>
        void navigator.clipboard.writeText(json).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? 'Copied' : 'Copy the JSON'}
    </button>
  );
}
