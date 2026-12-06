import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type AuditEntry, type AuditVerification, type EvidenceRecord, type Project } from '../../shared/types';
import {
  AUDIT_GENESIS,
  AUDIT_STATUS_LABEL,
  type AuditNames,
  type AuditStatus,
  auditFiles,
  auditStatus,
  describeAudit,
} from '../../shared/auditText';
import { auditActionLabel } from '../../shared/auditActions';
import { api } from './api';
import { FileFilter } from './FileFilter';
import { useLoader } from './useLoader';
import type { Ctx } from './App';
import {
  Busy,
  CopyButton,
  CopyValue,
  count,
  fmtDate,
  Icon,
  Loading,
  Modal,
  SealCheck,
  useSort,
  warnFailed,
} from './ui';
import { Picker } from './Picker';

// Project settings › Audit log: the project's audit log.

/** Entries read at first, and how many more each press of "Load older entries" reads. */
const FIRST = 500;
const MORE = 500;

const STATUSES: AuditStatus[] = ['problem', 'warning', 'ok'];

/** A shared project's entry that this computer has not yet sent: the server numbers the team's entries as it takes them. */
const WAITING_TITLE = 'Waiting to be sent to the workspace server, which numbers it when it takes it';
const entryName = (e: AuditEntry) => (e.seq ? `entry ${e.seq}` : 'the entry waiting to be sent');

export function AuditTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  // useLoader keeps its first loader, so the number to read lives where that loader can see it change.
  const limit = useRef(FIRST);
  const [loadingMore, setLoadingMore] = useState(false);
  const [entries, reload] = useLoader<AuditEntry[]>(
    project.id,
    () => api.listAudit(project.id, limit.current),
    ctx.notify,
  );
  /** The entry the dialog was on when its Next asked for older entries: it moves on from there once they arrive. */
  const advanceFrom = useRef<string | null>(null);
  const [result, setResult] = useState<AuditVerification | null>(null);
  const [docs] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [status, setStatus] = useState<AuditStatus | ''>('');
  const [person, setPerson] = useState('');
  const [file, setFile] = useState('');
  // Entries are told apart by their hash: an entry still waiting to be sent to the server has no number yet.
  const [openHash, setOpenHash] = useState<string | null>(null);
  const members = ctx.state.workspace.members;
  // Looked up by id, and rebuilt only when the documents or the people change, so the sentences below can be kept.
  const names = useMemo<AuditNames>(() => {
    const docName = new Map((docs ?? []).map((r) => [r.id, r.name]));
    const memberById = new Map(members.map((m) => [m.id, m.name]));
    return { evidence: (id) => docName.get(id), member: (id) => memberById.get(id) };
  }, [docs, members]);
  const memberName = names.member;
  const actorName = (actor: string, detail?: AuditEntry['detail']) => {
    // What the app did by itself for someone, such as reading a folder for the automated checks, names them.
    const forWhom = (detail as { userName?: unknown } | undefined)?.userName;
    if (actor === 'system') return typeof forWhom === 'string' && forWhom ? `The app (for ${forWhom})` : 'The app';
    const id = actor.replace(/^agent:/, '');
    const name = memberName(id);
    if (actor.startsWith('agent:')) return `AI assistant (for ${name ?? 'unknown'})`;
    return name ?? actor;
  };
  const sort = useSort<AuditEntry>(
    {
      seq: (e) => e.seq || Infinity,
      time: (e) => e.ts,
      actor: (e) => actorName(e.actor, e.detail),
      action: (e) => auditActionLabel(e.action),
      detail: (e) => described.get(e.hash) ?? '',
    },
    `citeseal:columns:audit:${project.id}`,
  );

  // Each entry's sentence, written once per load rather than on every render and every comparison of a sort.
  const described = useMemo(
    () => new Map((entries ?? []).map((e) => [e.hash, describeAudit(e, names)])),
    [entries, names],
  );

  // Worked out once per load: each entry's status and files, and the choices for the three menus.
  const index = useMemo(() => {
    const status = new Map<string, AuditStatus>();
    const files = new Map<string, { id: string; name?: string }[]>();
    const statusCount: Record<AuditStatus, number> = { ok: 0, warning: 0, problem: 0 };
    const people = new Set<string>();
    const assistants = new Set<string>();
    let system = false;
    const fileCount = new Map<string, { name?: string; n: number }>();
    for (const e of entries ?? []) {
      const s = auditStatus(e);
      status.set(e.hash, s);
      statusCount[s] += 1;
      if (e.actor === 'system') system = true;
      else if (e.actor.startsWith('agent:')) {
        assistants.add(e.actor.slice(6));
        people.add(e.actor.slice(6));
      } else people.add(e.actor);
      const fs = auditFiles(e);
      files.set(e.hash, fs);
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
  const clear = () => {
    setStatus('');
    setPerson('');
    setFile('');
  };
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
        (!status || index.status.get(e.hash) === status) &&
        matchesPerson(e.actor) &&
        (!file || index.files.get(e.hash)?.some((f) => f.id === file)),
    );

  // Older entries have arrived: a dialog that asked for them steps on to the next one shown.
  useEffect(() => {
    const from = advanceFrom.current;
    advanceFrom.current = null;
    if (from === null) return;
    const i = shown.findIndex((e) => e.hash === from);
    if (i >= 0 && i < shown.length - 1) setOpenHash(shown[i + 1].hash);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- steps on only when older entries arrive; shown is read as of then
  }, [entries]);

  if (!entries) return <Loading label="Loading the audit log…" />;
  const more = entries.length >= limit.current;
  const loadMore = (advance?: string) => {
    if (loadingMore) return;
    limit.current = entries.length + MORE;
    advanceFrom.current = advance ?? null;
    setLoadingMore(true);
    void reload().finally(() => setLoadingMore(false));
  };
  const loadButton = (label: string, className?: string) => (
    <LoadOlder className={className} onClick={() => loadMore()} loading={loadingMore}>
      {label}
    </LoadOlder>
  );
  const at = openHash === null ? -1 : shown.findIndex((e) => e.hash === openHash);
  const open = at >= 0 ? shown[at] : (entries.find((e) => e.hash === openHash) ?? null);

  // A click anywhere on a row opens its details, except on a control inside it or after selecting text.
  const rowClick = (e: MouseEvent<HTMLTableRowElement>, hash: string) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, details')) return;
    if (window.getSelection()?.toString()) return;
    setOpenHash(hash);
  };

  return (
    <div className="scroll pad-lg stack">
      <div className="filter-bar audit-bar">
        <Picker
          className={`fit${status ? ' set' : ''}`}
          aria-label="Status"
          value={status}
          onChange={(v) => setStatus(v as AuditStatus | '')}
        >
          <option value="">Every status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s} disabled={index.statusCount[s] === 0}>
              {AUDIT_STATUS_LABEL[s]} ({index.statusCount[s]})
            </option>
          ))}
        </Picker>
        <Picker
          className={`fit${person ? ' set' : ''}`}
          aria-label="Person"
          value={person}
          onChange={(v) => setPerson(v)}
        >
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
        </Picker>
        <FileFilter
          unit={['entry', 'entries']}
          listLabel="Files named in this log"
          noMatch="No file named in the loaded entries has that in its name."
          files={files.map((id) => ({ id, name: fileLabel(id), n: index.fileCount.get(id)?.n ?? 0 }))}
          value={file}
          onChange={setFile}
        />
        {narrowed > 0 && (
          <button className="link" onClick={clear}>
            Clear filters
          </button>
        )}
        <span className="grow" />
        <button
          title="Each of this project's entries carries a fingerprint of the project's entry before it, so a changed or removed entry shows"
          onClick={async () => {
            setResult(null);
            setResult(await api.verifyAudit(project.id).catch(warnFailed('verifyAudit', null)));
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
              Chain intact: all {count(result.count, 'entry', 'entries')} of this project verify.
              {result.unlinked ? (
                <span className="muted">
                  {' '}
                  {result.unlinked === result.count ? 'All of them were' : `${result.unlinked} of them were`} written
                  before projects had chains of their own: each was checked against its fingerprint and counted, so one
                  changed or removed shows, but their order among themselves is not checked.
                </span>
              ) : null}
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
        {more && loadButton(`Load ${MORE} older entries`, 'link')}
      </div>
      {shown.length === 0 ? (
        <div className="filter-none stack">
          <span>No entry {more ? 'among those loaded ' : ''}matches these filters.</span>
          <span className="row audit-none-actions">
            <button className="link" onClick={clear}>
              Clear filters
            </button>
            {more && loadButton('Look in older entries')}
          </span>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="audit-table" ref={sort.table}>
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
                const s = index.status.get(e.hash) ?? 'ok';
                return (
                  <tr key={e.hash} className="audit-row" onClick={(ev) => rowClick(ev, e.hash)}>
                    <td className="mono small">
                      {e.seq || (
                        <span title={WAITING_TITLE}>
                          <span aria-hidden="true">–</span>
                          <span className="sr-only">waiting to be sent</span>
                        </span>
                      )}
                    </td>
                    <td className="small nowrap">{fmtDate(e.ts)}</td>
                    <td className="small">{actorName(e.actor, e.detail)}</td>
                    <td className="small">
                      <span title={e.action}>{auditActionLabel(e.action)}</span>
                      {s !== 'ok' && (
                        <div>
                          <StatusBadge status={s} />
                        </div>
                      )}
                    </td>
                    <td className="small">
                      <div className="audit-detail">{described.get(e.hash)}</div>
                    </td>
                    <td className="audit-open">
                      <button
                        className="ghost icon-btn"
                        aria-label={`Details of ${entryName(e)}`}
                        title="Details"
                        onClick={() => setOpenHash(e.hash)}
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
      {shown.length > 0 && (
        <div className="audit-end muted small">
          {more ? (
            <>
              <span>
                That is the latest {count(entries.length, 'entry', 'entries')}; older ones are not loaded yet.
              </span>
              {loadButton(`Load ${MORE} older entries`)}
            </>
          ) : (
            <span>{entries.length > 0 && 'That is the whole log of this project, back to its first entry.'}</span>
          )}
        </div>
      )}
      {open && (
        <AuditEntryDetails
          entry={open}
          project={project}
          names={names}
          actorName={actorName}
          status={index.status.get(open.hash) ?? auditStatus(open)}
          entries={entries}
          verified={result?.ok === true}
          onJump={setOpenHash}
          onOnlyFile={(id) => {
            setFile(id);
            setOpenHash(null);
          }}
          onOnlyPerson={(actor) => {
            setPerson(actor);
            setOpenHash(null);
          }}
          files={index.files.get(open.hash) ?? auditFiles(open)}
          newer={at > 0 ? () => setOpenHash(shown[at - 1].hash) : undefined}
          older={at >= 0 && at < shown.length - 1 ? () => setOpenHash(shown[at + 1].hash) : undefined}
          loadOlder={more ? () => loadMore(at >= 0 ? open.hash : undefined) : undefined}
          loadingOlder={loadingMore}
          position={at >= 0 ? { at: at + 1, of: shown.length } : undefined}
          onClose={() => setOpenHash(null)}
        />
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: AuditStatus }) {
  return <span className={`badge audit-status ${status}`}>{AUDIT_STATUS_LABEL[status].toLowerCase()}</span>;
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

/**
 * Everything recorded in one audit entry, with its place in the chain: the entry it links back to and the one
 * that links to it, each a click away, so the chain can be walked by hand the way Verify walks it.
 */
function AuditEntryDetails(props: {
  entry: AuditEntry;
  entries: AuditEntry[];
  project: Project;
  names: AuditNames;
  actorName(actor: string, detail?: AuditEntry['detail']): string;
  status: AuditStatus;
  files: { id: string; name?: string }[];
  /** Verify ran in this visit and found the whole chain intact. */
  verified: boolean;
  newer?: () => void;
  older?: () => void;
  /** Reads older entries, offered where the entries loaded run out. */
  loadOlder?: () => void;
  loadingOlder?: boolean;
  position?: { at: number; of: number };
  onJump(hash: string): void;
  onOnlyFile(id: string): void;
  onOnlyPerson(actor: string): void;
  onClose(): void;
}) {
  const { entry: e, names, status, files } = props;
  const detail = Object.entries(e.detail);
  const json = JSON.stringify(e, null, 2);
  const before = props.entries.find((x) => x.hash === e.prevHash);
  const after = props.entries.find((x) => x.prevHash === e.hash);
  const keys = (ev: KeyboardEvent) => {
    if ((ev.target as HTMLElement).closest('input, select, textarea')) return;
    if (ev.key === 'ArrowLeft' && props.newer) props.newer();
    else if (ev.key === 'ArrowRight') (props.older ?? props.loadOlder)?.();
  };
  const neighbor = (x: AuditEntry | undefined, missing: string) =>
    x ? (
      <button className="link" onClick={() => props.onJump(x.hash)}>
        {entryName(x).replace(/^./, (c) => c.toUpperCase())}, {x.action}
      </button>
    ) : (
      <span className="muted">{missing}</span>
    );
  return (
    <Modal title={e.seq ? `Audit entry ${e.seq}` : 'Audit entry waiting to be sent'} onClose={props.onClose} wide>
      <div className="stack audit-entry" onKeyDown={keys}>
        {status !== 'ok' && (
          <div
            className={`banner${status === 'problem' ? ' bad' : ''}`}
            role={status === 'problem' ? 'alert' : 'status'}
          >
            {AUDIT_STATUS_LABEL[status]}
          </div>
        )}
        <p className="audit-entry-sentence">{describeAudit(e, names)}</p>
        <dl className="doc-details">
          <dt>When</dt>
          <dd>
            {fmtDate(e.ts)} <span className="muted mono small">{e.ts}</span>
          </dd>
          <dt>Who</dt>
          <dd>
            {props.actorName(e.actor, e.detail)} <span className="muted mono small">{e.actor}</span>{' '}
            <button className="link small" onClick={() => props.onOnlyPerson(e.actor)}>
              Only theirs
            </button>
          </dd>
          <dt>Action</dt>
          <dd>
            {auditActionLabel(e.action)} <span className="muted mono small">{e.action}</span>
          </dd>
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
                      <span className="muted mono small">{f.id}</span>{' '}
                      <button className="link small" onClick={() => props.onOnlyFile(f.id)}>
                        Only this file
                      </button>
                    </li>
                  ))}
                </ul>
              </dd>
            </>
          )}
        </dl>
        <section className="audit-chain" aria-label="Place in the chain">
          <h3>Place in the chain</h3>
          <ol>
            <li>
              <span className="audit-chain-role">Links back to</span>
              <span className="audit-chain-what">
                {e.prevHash === AUDIT_GENESIS ? (
                  neighbor(undefined, 'Nothing: this is the first entry in the log')
                ) : !e.seq ? (
                  neighbor(undefined, "Not linked yet: it joins the team's chain when the server takes it")
                ) : before || !props.loadOlder ? (
                  neighbor(
                    before,
                    "Not in this project's log: the workspace log is shared, and this entry follows one from elsewhere",
                  )
                ) : (
                  <LoadOlder className="link" onClick={props.loadOlder} loading={props.loadingOlder}>
                    Not loaded yet: load older entries
                  </LoadOlder>
                )}
                <span className="mono small audit-hash">{e.prevHash}</span>
              </span>
            </li>
            <li className="this">
              <span className="audit-chain-role">This entry</span>
              <span className="audit-chain-what">
                <CopyValue value={e.hash} />
                {props.verified && (
                  <span className="audit-chain-verified small">
                    <SealCheck size={14} pressed /> Recomputed by Verify in this visit, and it matches
                  </span>
                )}
              </span>
            </li>
            <li>
              <span className="audit-chain-role">Linked from</span>
              <span className="audit-chain-what">{neighbor(after, 'No later entry shown here links to it yet')}</span>
            </li>
          </ol>
        </section>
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
            <CopyButton value={json} label="Copy the JSON" fit />
          </div>
        </details>
        {props.position && (
          <div className="row audit-entry-nav">
            <button onClick={props.newer} disabled={!props.newer}>
              <span className="flip">
                <Icon name="chevron" size={14} />
              </span>{' '}
              Previous
            </button>
            <span className="muted small">
              {props.position.at} of {props.position.of}
            </span>
            {props.older || !props.loadOlder ? (
              <button onClick={props.older} disabled={!props.older}>
                Next <Icon name="chevron" size={14} />
              </button>
            ) : (
              <LoadOlder onClick={props.loadOlder} loading={props.loadingOlder}>
                Load older entries <Icon name="chevron" size={14} />
              </LoadOlder>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** A button that reads older entries into the log, saying so while it does. */
function LoadOlder(props: { onClick(): void; loading?: boolean; className?: string; children: ReactNode }) {
  return (
    <button className={props.className} onClick={props.onClick} disabled={props.loading}>
      <Busy on={props.loading === true} label="Loading older entries…">
        {props.children}
      </Busy>
    </button>
  );
}
