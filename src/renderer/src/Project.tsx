import { useCallback, useEffect, useState } from 'react';
import {
  type AuditEntry, type AuditVerification, CLOUD_LABEL, type CloudEntry, type EvidenceRecord, type Finding,
  type Project,
} from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { ReviewTab } from './Chat';
import { Empty, errorText, fmtDate, fmtSize, Modal, shortHash } from './ui';

const TABS = ['Review', 'Findings', 'Sources', 'Evidence', 'Audit log', 'Team'] as const;
type Tab = (typeof TABS)[number];

export function ProjectView({ ctx, project, openSettings }: { ctx: Ctx; project: Project; openSettings(): void }) {
  const [tab, setTab] = useState<Tab>(project.sources.length === 0 ? 'Sources' : 'Review');
  const me = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId);
  const readOnly = me?.role === 'viewer';

  return (
    <div className="project">
      <header className="project-head">
        <div>
          <h1>{project.name}</h1>
          {project.description && <p className="muted">{project.description}</p>}
        </div>
        <button
          onClick={async () => {
            try {
              const file = await api.exportProject(project.id);
              if (file) ctx.notify(`Exported to ${file}`, 'info');
            } catch (err) {
              ctx.notify(errorText(err));
            }
          }}
        >
          Export review
        </button>
      </header>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={t === tab} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <div className="tab-body">
        {tab === 'Review' && <ReviewTab ctx={ctx} project={project} readOnly={readOnly} openSettings={openSettings} />}
        {tab === 'Findings' && <FindingsTab ctx={ctx} project={project} readOnly={readOnly} />}
        {tab === 'Sources' && <SourcesTab ctx={ctx} project={project} readOnly={readOnly} openSettings={openSettings} />}
        {tab === 'Evidence' && <EvidenceTab ctx={ctx} project={project} />}
        {tab === 'Audit log' && <AuditTab ctx={ctx} project={project} />}
        {tab === 'Team' && <TeamTab ctx={ctx} project={project} />}
      </div>
    </div>
  );
}

function useLoader<T>(load: () => Promise<T>, notify: Ctx['notify']): [T | null, () => void] {
  const [value, setValue] = useState<T | null>(null);
  const reload = useCallback(() => {
    load().then(setValue).catch((err: unknown) => notify(errorText(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notify]);
  useEffect(reload, [reload]);
  return [value, reload];
}

// ---------- Findings ----------

function FindingsTab({ ctx, project, readOnly }: { ctx: Ctx; project: Project; readOnly: boolean }) {
  const [findings, reload] = useLoader<Finding[]>(() => api.listFindings(project.id), ctx.notify);
  const name = (id: string | null) => ctx.state.workspace.members.find((m) => m.id === id)?.name ?? '—';
  if (!findings) return null;
  if (findings.length === 0) {
    return <Empty title="No findings yet">Findings the AI reviewer records appear here as “proposed”. Each one carries verbatim citations for a human to confirm or reject.</Empty>;
  }
  const setStatus = async (id: string, status: Finding['status']) => {
    try {
      await api.setFindingStatus(id, status);
      reload();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  return (
    <div className="scroll pad-lg stack">
      {findings.map((f) => (
        <article key={f.id} className="card finding">
          <div className="row between">
            <h3>{f.title}</h3>
            <div className="row">
              <span className={`badge sev-${f.severity}`}>{f.severity}</span>
              <span className={`badge status-${f.status}`}>{f.status}</span>
            </div>
          </div>
          <p>{f.summary}</p>
          {f.citations.map((c, i) => (
            <blockquote key={i} className="citation">
              <div className="quote">“{c.quote}”</div>
              <div className="cite-meta">
                {c.fileName} · {c.unit} {c.page} · <span className="mono" title={c.sha256}>SHA-256 {shortHash(c.sha256)}</span>
                {c.version && <> · version <span className="mono">{c.version}</span></>}
              </div>
            </blockquote>
          ))}
          <div className="row between">
            <span className="muted small">
              Proposed by {f.proposedBy} · {fmtDate(f.createdAt)}
              {f.reviewedBy && <> · {f.status} by {name(f.reviewedBy)} {fmtDate(f.reviewedAt)}</>}
            </span>
            {!readOnly && (
              <div className="row">
                {f.status !== 'proposed' && <button onClick={() => void setStatus(f.id, 'proposed')}>Reopen</button>}
                {f.status !== 'rejected' && <button onClick={() => void setStatus(f.id, 'rejected')}>Reject</button>}
                {f.status !== 'confirmed' && <button className="primary" onClick={() => void setStatus(f.id, 'confirmed')}>Confirm</button>}
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

// ---------- Sources ----------

function SourcesTab({ ctx, project, readOnly, openSettings }: { ctx: Ctx; project: Project; readOnly: boolean; openSettings(): void }) {
  const [adding, setAdding] = useState(false);
  const conn = (id: string) => ctx.state.connections.find((c) => c.id === id);
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          The AI reviewer can only list and read files inside these folders. Access is read-only; nothing in the cloud
          drive is changed.
        </p>
        {!readOnly && <button className="primary" onClick={() => setAdding(true)}>Add cloud folder</button>}
      </div>
      {project.sources.length === 0 && <Empty title="No sources yet">Add a Dropbox, OneDrive or Box folder to review.</Empty>}
      {project.sources.map((s) => (
        <div key={s.id} className="card row between">
          <div>
            <strong>{CLOUD_LABEL[s.provider]}</strong> <span className="muted">{conn(s.connectionId)?.label ?? 'connection removed'}</span>
            <div className="mono">{s.root ? s.root.path : '/ (entire drive)'}</div>
            <div className="muted small">Added {fmtDate(s.addedAt)}</div>
          </div>
          {!readOnly && <button onClick={() => void ctx.act(() => api.removeSource(project.id, s.id))}>Remove</button>}
        </div>
      ))}
      {adding && (
        <FolderPicker
          ctx={ctx}
          openSettings={openSettings}
          onClose={() => setAdding(false)}
          onPick={async (connectionId, root) => {
            if (await ctx.act(() => api.addSource(project.id, connectionId, root))) setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function FolderPicker(props: { ctx: Ctx; openSettings(): void; onClose(): void; onPick(connectionId: string, root: CloudEntry | null): void }) {
  const { connections } = props.ctx.state;
  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? '');
  const [trail, setTrail] = useState<CloudEntry[]>([]);
  const [entries, setEntries] = useState<CloudEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const current = trail[trail.length - 1] ?? null;

  const load = useCallback(async (more?: string) => {
    if (!connectionId) return;
    setError(null);
    if (!more) setEntries(null);
    try {
      const page = await api.listCloudFolder(connectionId, current?.ref ?? null, more);
      setEntries((prev) => (more && prev ? [...prev, ...page.entries] : page.entries));
      setCursor(page.nextCursor);
    } catch (err) {
      setError(errorText(err));
      setEntries([]);
    }
  }, [connectionId, current?.ref]);

  useEffect(() => { void load(); }, [load]);

  if (connections.length === 0) {
    return (
      <Modal title="Add cloud folder" onClose={props.onClose}>
        <p>No cloud accounts are connected yet. Connect Dropbox, OneDrive or Box in Settings, then come back here.</p>
        <div className="row end">
          <button className="primary" onClick={() => { props.onClose(); props.openSettings(); }}>Open Settings</button>
        </div>
      </Modal>
    );
  }

  const folders = (entries ?? []).filter((e) => e.kind === 'folder');
  const files = (entries ?? []).filter((e) => e.kind === 'file');
  return (
    <Modal title="Add cloud folder" onClose={props.onClose} wide>
      <select value={connectionId} onChange={(e) => { setConnectionId(e.target.value); setTrail([]); }} aria-label="Cloud account">
        {connections.map((c) => <option key={c.id} value={c.id}>{CLOUD_LABEL[c.provider]} — {c.label}</option>)}
      </select>
      <div className="crumbs">
        <button className="link" onClick={() => setTrail([])}>Drive root</button>
        {trail.map((t, i) => (
          <span key={t.ref}> / <button className="link" onClick={() => setTrail(trail.slice(0, i + 1))}>{t.name}</button></span>
        ))}
      </div>
      <div className="browser">
        {entries === null && <div className="muted pad">Loading…</div>}
        {error && <div className="error pad">{error}</div>}
        {folders.map((e) => (
          <button key={e.ref} className="browser-row" onClick={() => setTrail([...trail, e])}>
            <span>📁 {e.name}</span>
          </button>
        ))}
        {files.map((e) => (
          <div key={e.ref} className="browser-row file">
            <span>{e.name}</span>
            <span className="muted">{fmtSize(e.size)}</span>
          </div>
        ))}
        {entries !== null && !error && entries.length === 0 && <div className="muted pad">This folder is empty.</div>}
        {cursor && <button className="link pad" onClick={() => void load(cursor)}>Load more</button>}
      </div>
      <div className="row end">
        <button onClick={props.onClose}>Cancel</button>
        <button className="primary" onClick={() => props.onPick(connectionId, current)}>
          {current ? `Use “${current.name}”` : 'Use entire drive'}
        </button>
      </div>
    </Modal>
  );
}

// ---------- Evidence ----------

function EvidenceTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const [records, reload] = useLoader<EvidenceRecord[]>(() => api.listEvidence(project.id), ctx.notify);
  const [check, setCheck] = useState<{ checked: number; failed: string[] } | null>(null);
  if (!records) return null;
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          Every document the reviewer opens is copied here read-only and identified by its SHA-256. Stored copies are
          re-hashed each time they are read.
        </p>
        <button
          onClick={async () => {
            try {
              setCheck(await api.verifyEvidence(project.id));
              reload();
            } catch (err) {
              ctx.notify(errorText(err));
            }
          }}
        >
          Re-verify stored copies
        </button>
      </div>
      {check && (
        <div className={`banner ${check.failed.length ? 'bad' : 'good'}`}>
          {check.failed.length === 0
            ? `All ${check.checked} stored copies match their recorded SHA-256.`
            : `${check.failed.length} of ${check.checked} stored copies no longer match their recorded hash.`}
        </div>
      )}
      {records.length === 0 ? (
        <Empty title="No evidence acquired yet" />
      ) : (
        <table>
          <thead>
            <tr><th>Document</th><th>Source</th><th>SHA-256</th><th>Provider hash</th><th>Version</th><th>Acquired</th></tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <tr key={r.id} className={check?.failed.includes(r.id) ? 'bad-row' : ''}>
                <td><div>{r.name}</div><div className="muted small">{r.path} · {fmtSize(r.size)}</div></td>
                <td>{CLOUD_LABEL[r.provider]}</td>
                <td className="mono" title={r.sha256}>{shortHash(r.sha256)}</td>
                <td>
                  {r.providerHashVerified === true && <span className="badge status-confirmed">matched</span>}
                  {r.providerHashVerified === null && (
                    <span className="badge" title={r.providerHash ? `${r.providerHash.algo} is recorded but not recomputed by this app` : 'The provider reported no hash'}>
                      not checked
                    </span>
                  )}
                </td>
                <td className="mono small">{r.version ?? '—'}</td>
                <td className="small">{fmtDate(r.acquiredAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---------- Audit ----------

function AuditTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const [entries] = useLoader<AuditEntry[]>(() => api.listAudit(project.id, 500), ctx.notify);
  const [result, setResult] = useState<AuditVerification | null>(null);
  const actorName = (actor: string) => {
    const id = actor.replace(/^agent:/, '');
    const name = ctx.state.workspace.members.find((m) => m.id === id)?.name;
    if (actor.startsWith('agent:')) return `AI reviewer (for ${name ?? 'unknown'})`;
    return name ?? actor;
  };
  if (!entries) return null;
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          Append-only record of who did what in this project, including every tool call the AI made and which model
          endpoint served it. Entries are hash-chained across the whole workspace log.
        </p>
        <button onClick={async () => setResult(await api.verifyAudit().catch(() => null))}>Verify chain</button>
      </div>
      {result && (
        <div className={`banner ${result.ok ? 'good' : 'bad'}`}>
          {result.ok
            ? `Chain intact: all ${result.count} entries in the workspace log verify.`
            : `Chain broken at entry ${result.brokenAtSeq ?? '?'}: ${result.reason}`}
        </div>
      )}
      <table>
        <thead><tr><th>#</th><th>Time</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.seq}>
              <td className="mono small">{e.seq}</td>
              <td className="small nowrap">{fmtDate(e.ts)}</td>
              <td className="small">{actorName(e.actor)}</td>
              <td className="mono small">{e.action}</td>
              <td className="mono small detail">{JSON.stringify(e.detail)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Team ----------

function TeamTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const { members, currentMemberId } = ctx.state.workspace;
  const isOwner = members.find((m) => m.id === currentMemberId)?.role === 'owner';
  const toggle = (id: string) => {
    const next = project.memberIds.includes(id) ? project.memberIds.filter((x) => x !== id) : [...project.memberIds, id];
    void ctx.act(() => api.updateProject(project.id, { memberIds: next }));
  };
  return (
    <div className="scroll pad-lg stack">
      <p className="muted">
        Workspace owners see every project. Reviewers and viewers see a project only when they are added here. Viewers
        can read findings, evidence and the audit log but cannot run reviews or change anything.
      </p>
      {members.map((m) => (
        <label key={m.id} className="card row between">
          <span><strong>{m.name}</strong> <span className="muted">{m.email}</span> <span className="badge">{m.role}</span></span>
          <input
            type="checkbox"
            disabled={!isOwner || m.role === 'owner'}
            checked={m.role === 'owner' || project.memberIds.includes(m.id)}
            onChange={() => toggle(m.id)}
          />
        </label>
      ))}
      {!isOwner && <p className="muted small">Only a workspace owner can change project membership.</p>}
    </div>
  );
}
