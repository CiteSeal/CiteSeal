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
import { api } from './api';
import { useLoader } from './useLoader';
import type { Ctx } from './App';
import { CopyValue, count, fmtDate, Icon, Loading, Modal, SealCheck, useSort, warnFailed } from './ui';

// The Audit tab: the project's audit log.

/** Entries read at first, and how many more each press of "Load older entries" reads. */
const FIRST = 500;
const MORE = 500;

const STATUSES: AuditStatus[] = ['problem', 'warning', 'ok'];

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
  const advanceFrom = useRef<number | null>(null);
  const [result, setResult] = useState<AuditVerification | null>(null);
  const [docs] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [showJson, setShowJson] = useState(false);
  const [status, setStatus] = useState<AuditStatus | ''>('');
  const [person, setPerson] = useState('');
  const [file, setFile] = useState('');
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const members = ctx.state.workspace.members;
  // Looked up by id, and rebuilt only when the documents or the people change, so the sentences below can be kept.
  const names = useMemo<AuditNames>(() => {
    const docName = new Map((docs ?? []).map((r) => [r.id, r.name]));
    const memberById = new Map(members.map((m) => [m.id, m.name]));
    return { evidence: (id) => docName.get(id), member: (id) => memberById.get(id) };
  }, [docs, members]);
  const memberName = names.member;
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
    detail: (e) => described.get(e.seq) ?? '',
  });

  // Each entry's sentence, written once per load rather than on every render and every comparison of a sort.
  const described = useMemo(
    () => new Map((entries ?? []).map((e) => [e.seq, describeAudit(e, names)])),
    [entries, names],
  );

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
        (!status || index.status.get(e.seq) === status) &&
        matchesPerson(e.actor) &&
        (!file || index.files.get(e.seq)?.some((f) => f.id === file)),
    );

  // Older entries have arrived: a dialog that asked for them steps on to the next one shown.
  useEffect(() => {
    const from = advanceFrom.current;
    advanceFrom.current = null;
    if (from === null) return;
    const i = shown.findIndex((e) => e.seq === from);
    if (i >= 0 && i < shown.length - 1) setOpenSeq(shown[i + 1].seq);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);

  if (!entries) return <Loading label="Loading the audit log…" />;
  const more = entries.length >= limit.current;
  const loadMore = (advance?: number) => {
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
          className={`fit${status ? ' set' : ''}`}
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
        <select
          className={`fit${person ? ' set' : ''}`}
          aria-label="Person"
          value={person}
          onChange={(e) => setPerson(e.target.value)}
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
        </select>
        <FileFilter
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
        {more && loadButton(`Load ${MORE} older entries`, 'link')}
        <span className="grow" />
        <label className="row small">
          <input type="checkbox" checked={showJson} onChange={(e) => setShowJson(e.target.checked)} /> Show the recorded
          JSON
        </label>
      </div>
      {shown.length === 0 ? (
        <div className="filter-none stack">
          <span>No entry {more ? 'among those loaded ' : ''}matches these filters.</span>
          <span className="row audit-none-actions">
            <button onClick={clear}>Clear filters</button>
            {more && loadButton('Look in older entries')}
          </span>
        </div>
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
                      <div className="audit-detail">{described.get(e.seq)}</div>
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
          status={index.status.get(open.seq) ?? auditStatus(open)}
          entries={entries}
          verified={result?.ok === true}
          onJump={setOpenSeq}
          onOnlyFile={(id) => {
            setFile(id);
            setOpenSeq(null);
          }}
          onOnlyPerson={(actor) => {
            setPerson(actor);
            setOpenSeq(null);
          }}
          files={index.files.get(open.seq) ?? auditFiles(open)}
          newer={at > 0 ? () => setOpenSeq(shown[at - 1].seq) : undefined}
          older={at >= 0 && at < shown.length - 1 ? () => setOpenSeq(shown[at + 1].seq) : undefined}
          loadOlder={more ? () => loadMore(at >= 0 ? open.seq : undefined) : undefined}
          loadingOlder={loadingMore}
          position={at >= 0 ? { at: at + 1, of: shown.length } : undefined}
          onClose={() => setOpenSeq(null)}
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
  actorName(actor: string): string;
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
  onJump(seq: number): void;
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
      <button className="link" onClick={() => props.onJump(x.seq)}>
        Entry {x.seq}, {x.action}
      </button>
    ) : (
      <span className="muted">{missing}</span>
    );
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
            {props.actorName(e.actor)} <span className="muted mono small">{e.actor}</span>{' '}
            <button className="link small" onClick={() => props.onOnlyPerson(e.actor)}>
              Only theirs
            </button>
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
            <CopyJson json={json} />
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

/** A name with the letters typed into the filter marked where they occur. */
function Marked({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

/** How many suggestions the file filter lists before asking for more letters. */
const OFFERED = 8;

/**
 * The file filter: type part of a name and choose from the documents this log names, each with how many entries
 * name it. Arrow keys move, Enter chooses, Escape closes the list or, with it closed, clears the filter.
 */
function FileFilter(props: {
  files: { id: string; name: string; n: number }[];
  value: string;
  onChange(id: string): void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const chosen = props.files.find((f) => f.id === props.value);
  const q = query.trim().toLowerCase();
  const matching = q ? props.files.filter((f) => f.name.toLowerCase().includes(q)) : props.files;
  // The busiest files first while nothing is typed; once typed, names that start with it lead.
  const ranked = q
    ? [...matching].sort(
        (a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)),
      )
    : [...matching].sort((a, b) => b.n - a.n);
  const offered = open && !chosen ? ranked.slice(0, OFFERED) : [];
  const choose = (id: string) => {
    props.onChange(id);
    setQuery('');
    setOpen(false);
  };
  const clear = () => {
    props.onChange('');
    setQuery('');
    setAt(0);
    box.current?.focus();
  };
  return (
    <div className={`mention-box audit-file${chosen ? ' set' : ''}`}>
      <Icon name="file" size={14} />
      <input
        ref={box}
        type="text"
        value={chosen ? chosen.name : query}
        placeholder={props.files.length ? 'Every file' : 'No file named yet'}
        disabled={props.files.length === 0 && !chosen}
        autoComplete="off"
        spellCheck={false}
        aria-label="File"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={offered.length > 0}
        aria-controls="audit-file-list"
        aria-activedescendant={offered[at] ? `audit-file-list-${at}` : undefined}
        onChange={(ev) => {
          if (chosen) props.onChange('');
          setQuery(ev.target.value);
          setOpen(true);
          setAt(0);
        }}
        onFocus={(ev) => {
          setOpen(true);
          if (chosen) ev.target.select();
        }}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            if (offered.length) setOpen(false);
            else if (chosen || query) clear();
            else return;
          } else if (ev.key === 'ArrowDown' && !offered.length) setOpen(true);
          else if (!offered.length) return;
          else if (ev.key === 'ArrowDown') setAt((i) => (i + 1) % offered.length);
          else if (ev.key === 'ArrowUp') setAt((i) => (i - 1 + offered.length) % offered.length);
          else if (ev.key === 'Enter') choose(offered[at].id);
          else return;
          ev.preventDefault();
          ev.stopPropagation();
        }}
      />
      {(chosen || query) && (
        <button className="ghost icon-btn audit-file-clear" aria-label="Clear the file filter" onClick={clear}>
          <Icon name="close" size={12} />
        </button>
      )}
      {offered.length > 0 && (
        <ul className="mention-list" id="audit-file-list" role="listbox" aria-label="Files named in this log">
          {offered.map((f, i) => (
            // Chosen on mouse-down so the box keeps the keyboard and is not treated as left.
            <li
              key={f.id}
              id={`audit-file-list-${i}`}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : ''}
              onMouseDown={(ev) => {
                ev.preventDefault();
                choose(f.id);
              }}
              onMouseEnter={() => setAt(i)}
            >
              <span>
                <Marked text={f.name} query={query.trim()} />
              </span>
              <span className="muted small">{count(f.n, 'entry', 'entries')}</span>
            </li>
          ))}
          {matching.length > offered.length && (
            <li className="muted small audit-file-more" role="presentation">
              {matching.length - offered.length} more. Type more of the name to narrow them.
            </li>
          )}
        </ul>
      )}
      {open && !chosen && q !== '' && matching.length === 0 && (
        <div className="mention-list muted small" role="status">
          No file named in the loaded entries has that in its name.
        </div>
      )}
    </div>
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

/** A button that reads older entries into the log, saying so while it does. */
function LoadOlder(props: { onClick(): void; loading?: boolean; className?: string; children: ReactNode }) {
  return (
    <button className={props.className} onClick={props.onClick} disabled={props.loading}>
      {props.loading ? 'Loading older entries…' : props.children}
    </button>
  );
}
