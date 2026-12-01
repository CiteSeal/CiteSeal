import { type KeyboardEvent, type MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type AuditEntry, type AuditVerification, type BatchJob, CLOUD_LABEL, type EvidenceRecord, type Finding,
  type ExportFormat, type ExportResult, type Project, type Member, type HighlightEntry, type HighlightColor, type TriageReport, HIGHLIGHT_COLORS,
} from '../../shared/types';
import { ACCESS_LABEL, accessOf, batchOf, usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { type AuditNames, describeAudit } from '../../shared/auditText';
import { clock } from '../../shared/time';
import { api, onAgentEvent, onStateChanged } from './api';
import { basedOnText, derivedKind, hasParent } from './derived';
import { MentionArea, Mentions } from './Mention';
import type { Ctx } from './App';
import { ReviewTab } from './Chat';
import { FilesTab } from './Files';
import { DocumentViewer } from './Viewer';
import { SpeechDialog, SPOKEN } from './Speech';
import { AddDocuments } from './Setup';
import type { Section } from './Settings';
import { AccessMark, ConfirmButton, CopyValue, count, Empty, errorText, Field, fmtDate, fmtSize, Icon, Loading, Modal, SealCheck, shortHash, TabList, useSort, warnFailed } from './ui';

/** Asks which kind of export to make, and says what the report fetches before it does. */
function ExportReview({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [saved, setSaved] = useState<(ExportResult & { format: ExportFormat }) | null>(null);
  const save = async (format: ExportFormat) => {
    setBusy(format);
    try {
      const result = await api.exportProject(project.id, format);
      if (result) setSaved({ ...result, format });
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  if (saved) {
    const name = saved.file.split(/[\\/]/).pop();
    return (
      <Modal title="Export review" onClose={onClose}>
        <div className="export-sealed" role="status">
          <SealCheck size={44} pressed />
          <div>
            <h3>{saved.format === 'pdf' ? 'Report saved' : 'Data saved'}</h3>
            <div className="mono small" title={saved.file}>{name} · {fmtSize(saved.bytes)}</div>
          </div>
        </div>
        <div className="field export-fingerprint">
          <span className="field-label">Fingerprint (SHA-256)</span>
          <CopyValue value={saved.sha256} />
        </div>
        <p className="muted small">
          The audit log records this fingerprint. Whoever receives the file can compute it again to show it is the one
          exported here, unchanged.
        </p>
        <div className="row end">
          <button onClick={() => void ctx.act(() => api.showExportedFile(saved.file))}>Show in folder</button>
          <button className="primary" autoFocus onClick={onClose}>Done</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Export review" onClose={() => { if (!busy) onClose(); }}>
      <div className="choices">
        <button className="choice" disabled={busy !== null} onClick={() => void save('pdf')}>
          <span className="choice-title">{busy === 'pdf' ? 'Preparing the report…' : 'PDF report'}</span>
          <span className="choice-text">
            To read and hand over: findings, documents and their fingerprints, the models used and their providers' data
            policies, every session, and the audit trail.
          </span>
        </button>
        <button className="choice" disabled={busy !== null} onClick={() => void save('json')}>
          <span className="choice-title">{busy === 'json' ? 'Saving…' : 'JSON data'}</span>
          <span className="choice-text">
            For other software: findings, evidence records and audit entries as data. Conversations are not included.
          </span>
        </button>
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>
        The PDF includes today's data-handling terms of each AI provider used, so the app visits their websites. They
        learn nothing about the project. Neither export includes the documents. Each export is noted in the audit log.
      </p>
    </Modal>
  );
}

/** Change a project's name and purpose. */
function EditProject({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    if (await ctx.act(() => api.updateProject(project.id, { name, description }))) onClose();
    setBusy(false);
  };
  return (
    <Modal title="Edit project" onClose={() => !busy && onClose()}>
      <div className="stack">
        <Field label="Project name">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="What is this review about? (optional)" hint="Given to the AI assistant as background for every session in the project.">
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="row end">
          <button disabled={busy} onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !name.trim()} onClick={() => void save()}>Save</button>
        </div>
      </div>
    </Modal>
  );
}

/** Asks before deleting a project, saying what goes and what stays. Starts on Cancel. */
function DeleteProject({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  const [busy, setBusy] = useState(false);
  const shared = ctx.state.sync.signedIn && !project.movedTo;
  const go = async () => {
    setBusy(true);
    await ctx.act(() => api.deleteProject(project.id));
    setBusy(false);
    onClose();
  };
  return (
    <Modal title={`Delete "${project.name}"?`} onClose={() => !busy && onClose()}>
      <div className="confirm-text">
        <p>
          Its sessions, findings, notes, evidence copies and uploaded files are deleted from this computer
          {shared ? ', and the project is deleted from the team workspace for every member' : ''}. This cannot be undone.
        </p>
        <p>Folders you added from this computer or from cloud storage are not touched. The audit log keeps its entries about the project, and records the deletion.</p>
      </div>
      <div className="row end">
        <button autoFocus disabled={busy} onClick={onClose}>Cancel</button>
        <button className="danger" disabled={busy} onClick={() => void go()}>Delete project</button>
      </div>
    </Modal>
  );
}

/**
 * A project's actions: edit, export, delete. Shown as "⋯" at the top of the project and as "⋮" beside
 * it in the sidebar. The menu is drawn over everything, so a scrolling list does not cut it off.
 */
export function ProjectMenu({ ctx, project, vertical, className }: { ctx: Ctx; project: Project; vertical?: boolean; className?: string }) {
  const [open, setOpen] = useState<{ top: number; right: number } | null>(null);
  const [dialog, setDialog] = useState<'edit' | 'export' | 'delete' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const me = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId);
  const canEdit = me?.role !== 'viewer' && !project.movedTo;
  const canDelete = me?.role === 'owner';

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(null);
    };
    const away = () => setOpen(null);
    document.addEventListener('mousedown', outside);
    window.addEventListener('resize', away);
    document.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('resize', away);
      document.removeEventListener('scroll', away, true);
    };
  }, [open]);

  const toggle = (e: ReactMouseEvent) => {
    e.stopPropagation();
    if (open) return setOpen(null);
    const r = trigger.current!.getBoundingClientRect();
    setOpen({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  };
  const close = (refocus = true) => {
    setOpen(null);
    if (refocus) trigger.current?.focus();
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close(false);
    else if (to !== null) { e.preventDefault(); items[(to + items.length) % items.length]?.focus(); }
  };
  const pick = (d: 'edit' | 'export' | 'delete') => () => { close(false); setDialog(d); };

  return (
    <>
      <button
        ref={trigger} className={`ghost icon-button ${className ?? ''}`} aria-label={`Actions for ${project.name}`}
        aria-haspopup="menu" aria-expanded={open !== null} onClick={toggle}
      >
        <Icon name={vertical ? 'kebab' : 'more'} />
      </button>
      {open && createPortal(
        <div className="menu floating" role="menu" aria-label={`Actions for ${project.name}`} ref={menu} onKeyDown={keys} style={{ top: open.top, right: open.right }}>
          {canEdit && <button role="menuitem" onClick={pick('edit')}><Icon name="pencil" /> <span>Edit project</span></button>}
          <button role="menuitem" onClick={pick('export')}><Icon name="external" /> <span>Export review</span></button>
          {canDelete && (
            <>
              <div className="menu-sep" />
              <button role="menuitem" className="danger-text" onClick={pick('delete')}><Icon name="trash" /> <span>Delete project…</span></button>
            </>
          )}
        </div>,
        document.body,
      )}
      {dialog === 'edit' && <EditProject ctx={ctx} project={project} onClose={() => setDialog(null)} />}
      {dialog === 'export' && <ExportReview ctx={ctx} project={project} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteProject ctx={ctx} project={project} onClose={() => setDialog(null)} />}
    </>
  );
}

const TABS = ['Sessions', 'Findings', 'Highlights', 'Files', 'Cross-checks', 'Evidence', 'Sources', 'Team', 'Audit log'] as const;
type Tab = (typeof TABS)[number];
export type ProjectTab = Tab;
/** A place inside a project to go to, from a search result. `n` changes each time, so the same place can be asked for twice. */
export interface Jump { tab?: Tab; chatId?: string; findingId?: string; evidenceId?: string; query?: string; draft?: string; n: number }

export function ProjectView({ ctx, project, openSettings, jump }: { ctx: Ctx; project: Project; openSettings(at: Section): void; jump: Jump | null }) {
  const [tab, setTab] = useState<Tab>(jump?.tab ?? (project.sources.length === 0 ? 'Sources' : 'Sessions'));
  /** The jump still being acted on. Dropped when the person picks a tab themselves, so coming back to a tab does not repeat it. */
  const [pending, setPending] = useState<Jump | null>(jump);
  /** The document open in the viewer, over whichever tab is showing. */
  const [viewing, setViewing] = useState<{ evidenceId: string; page?: number } | null>(null);
  const openDocument = (evidenceId: string, page?: number) => setViewing({ evidenceId, page });
  /** Counts each time the document screen is closed, so lists of what was marked in it are read again. */
  const [closedViewer, setClosedViewer] = useState(0);
  useEffect(() => setViewing(null), [project.id]);
  useEffect(() => {
    if (!jump) return;
    setPending(jump);
    if (jump.tab) setTab(jump.tab);
    setViewing(jump.evidenceId ? { evidenceId: jump.evidenceId } : null);
  }, [jump]);
  const me = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId);
  // A project moved into a team workspace stays here as it was, for the record.
  const readOnly = me?.role === 'viewer' || Boolean(project.movedTo);
  /** An empty screen's suggestion: a new session with the request written in, for the person to send or change. */
  const ask = readOnly ? undefined : (draft: string) => { setTab('Sessions'); setPending({ draft, n: Date.now() }); };

  return (
    <div className="project">
      {viewing && (
        <DocumentViewer
          ctx={ctx} project={project} evidenceId={viewing.evidenceId} page={viewing.page} readOnly={readOnly}
          onClose={() => { setViewing(null); setClosedViewer((n) => n + 1); }} onOpen={openDocument}
        />
      )}
      {/* While a document is open over the project, the project underneath is out of reach of the keyboard and screen readers. */}
      <div className="project-under" inert={viewing !== null}>
      {project.movedTo && (
        <div className="banner">
          Moved to {project.movedTo.team} on {fmtDate(project.movedTo.at)}. This is the record kept on this computer of
          the project as it was; it cannot be changed. Work on it continues in the team workspace.
        </div>
      )}
      {project.keyState === 'waiting' && (
        <div className="banner">
          This project has been shared with you, but this computer does not have its key yet. It arrives when a teammate
          who already has the project verifies this computer (they will ask you for the code under Settings › Workspace
          server) and next opens the app.
        </div>
      )}
      {project.keyState === 'unverified' && (
        <div className="banner">
          This project's key came from {project.keyFrom ?? 'a teammate'}'s computer, which you have not verified. Until you do,
          you are trusting the server that the computer is really theirs. Compare codes with them under Settings › Team.
        </div>
      )}
      <header className="project-head">
        <div>
          <div className="title-row">{ctx.lead}<h1 className="display">{project.name}</h1></div>
          {project.description && <p className="muted">{project.description}</p>}
        </div>
        <ProjectMenu ctx={ctx} project={project} />
      </header>
      <TabList label="Project sections" className="tabs" tabs={TABS} value={tab} onChange={(t) => { setTab(t); setPending(null); }} />
      <div className="tab-body">
        {tab === 'Sessions' && <ReviewTab ctx={ctx} project={project} readOnly={readOnly} openSettings={openSettings} goSources={() => setTab('Sources')} open={pending?.chatId || pending?.draft ? pending : null} openDocument={openDocument} />}
        {tab === 'Cross-checks' && <CrossChecksTab ctx={ctx} project={project} openDocument={openDocument} goSessions={() => setTab('Sessions')} />}
        {tab === 'Highlights' && <HighlightsTab ctx={ctx} project={project} openDocument={openDocument} changed={closedViewer} goFiles={() => setTab('Files')} />}
        {tab === 'Findings' && <FindingsTab ctx={ctx} project={project} readOnly={readOnly} openDocument={openDocument} focus={pending?.findingId ? pending : null} />}
        {tab === 'Files' && <FilesTab ctx={ctx} project={project} readOnly={readOnly} openDocument={openDocument} search={pending?.query ? pending : null} ask={ask} />}
        {tab === 'Sources' && <SourcesTab ctx={ctx} project={project} readOnly={readOnly} openDocument={openDocument} />}
        {tab === 'Evidence' && <EvidenceTab ctx={ctx} project={project} openDocument={openDocument} ask={ask} />}
        {tab === 'Audit log' && <AuditTab ctx={ctx} project={project} />}
        {tab === 'Team' && <TeamTab ctx={ctx} project={project} openSettings={openSettings} />}
      </div>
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
  // A teammate changed something and this computer has fetched it: show it without a click.
  useEffect(() => onStateChanged(reload), [reload]);
  return [value, reload];
}

// ---------- Findings ----------

function FindingsTab({ ctx, project, readOnly, openDocument, focus }: { ctx: Ctx; project: Project; readOnly: boolean; openDocument(evidenceId: string, page?: number): void; focus: Jump | null }) {
  const [findings, reload] = useLoader<Finding[]>(() => api.listFindings(project.id), ctx.notify);
  const name = (id: string | null) => ctx.state.workspace.members.find((m) => m.id === id)?.name ?? '—';
  const [sealed, setSealed] = useState<string | null>(null);
  // Arriving from a search result: bring that finding into view.
  const shownOnce = findings !== null;
  useEffect(() => {
    if (focus?.findingId && shownOnce) document.getElementById(`finding-${focus.findingId}`)?.scrollIntoView({ block: 'center' });
  }, [focus, shownOnce]);
  const [adding, setAdding] = useState(false);
  if (!findings) return <Loading label="Loading findings…" />;
  const addButton = !readOnly && <button onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Add a finding or note</button>;
  if (findings.length === 0 && !adding) {
    return (
      <Empty icon="shield" title="No findings yet" action={addButton}>
        Findings the AI assistant records appear here as “proposed”. Each one carries verbatim citations for a human to confirm or reject. You can also write your own.
      </Empty>
    );
  }
  const setStatus = async (id: string, status: Finding['status']) => {
    try {
      await api.setFindingStatus(id, status);
      // Confirming is the moment a person puts their name to a finding: the seal lands on it, once.
      setSealed(status === 'confirmed' ? id : null);
      reload();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  return (
    <div className="scroll pad-lg stack">
      {adding
        ? <FindingForm ctx={ctx} project={project} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />
        : addButton && <div className="row end">{addButton}</div>}
      {findings.map((f) => (
        <article key={f.id} id={`finding-${f.id}`} className={`card finding${focus?.findingId === f.id ? ' found' : ''}`}>
          <div className="row between">
            <h2 className="h3">{f.title}</h2>
            <div className="row">
              {f.author && f.citations.length === 0 && <span className="badge kind-note" title="Written by a person, with no quote from a document behind it.">note</span>}
              <span className={`badge sev-${f.severity}`}>{f.severity}</span>
              <span className={`badge status-${f.status}`}>
                {f.status === 'confirmed' && <SealCheck size={14} pressed={sealed === f.id} />}
                {f.status}
              </span>
            </div>
          </div>
          <p className="pre-wrap"><Mentions text={f.summary} onOpen={openDocument} /></p>
          {f.about && (
            <div className="cite-meta">About <button className="doc-link" title="Open the document" onClick={() => openDocument(f.about!.evidenceId)}>{f.about.fileName}</button> as a whole</div>
          )}
          {f.citations.map((c, i) => (
            <blockquote key={i} className="citation">
              <div className="quote">“{c.quote}”</div>
              <div className="cite-meta">
                <span className="cite-checked" title="This quote was checked word for word against the stored page when the finding was recorded."><SealCheck size={13} /></span>
                <button className="doc-link" title="Open the document at this passage" onClick={() => openDocument(c.evidenceId, c.page)}>{c.fileName}</button> · {c.unit} {c.page}{c.atSeconds !== undefined && <> at {clock(c.atSeconds)}</>} · <span className="mono" title={c.sha256}>SHA-256 {shortHash(c.sha256)}</span>
                {c.version && <> · version <span className="mono">{c.version}</span></>}
                {c.ocr && <> · <span className="badge status-proposed keep-case" title="This text was read from a picture by OCR. Check it against the original before relying on it.">read by OCR</span></>}
              </div>
            </blockquote>
          ))}
          <div className="row between">
            <span className="muted small">
              {f.author ? `Written by ${name(f.author)}` : `Proposed by ${f.proposedBy}`} · {fmtDate(f.createdAt)}
              {f.reviewedBy && !(f.reviewedBy === f.author && f.status === 'confirmed') && <> · {f.status} by {name(f.reviewedBy)} {fmtDate(f.reviewedAt)}</>}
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

const KIND_LABEL: Record<TriageReport['shared'][number]['kind'], string> = { reference: 'Number', iban: 'IBAN', amount: 'Sum', email: 'Email' };

/**
 * The project's documents checked against one another without a model: copies, versions, numbers and
 * sums found in more than one file, and points about single files. Each entry opens the document it names.
 */
function CrossChecksTab({ ctx, project, openDocument, goSessions }: { ctx: Ctx; project: Project; openDocument(evidenceId: string, page?: number): void; goSessions(): void }) {
  const [report, setReport] = useState<TriageReport | null>(null);
  const [busy, setBusy] = useState(false);
  /** How far a running check has got: documents read so far, of how many, and the one being read. */
  const [progress, setProgress] = useState<{ done: number; total: number; step: string } | null>(null);
  const [records] = useLoader<EvidenceRecord[]>(() => api.listEvidence(project.id), ctx.notify);
  // The last check is kept with the project, so it is shown again when the tab or the app is reopened.
  useEffect(() => {
    let live = true;
    const load = (fresh: boolean) => api.lastCrossCheck(project.id)
      .then((r) => { if (live) setReport((now) => (fresh ? r ?? now : now ?? r)); })
      .catch(warnFailed('lastCrossCheck'));
    void load(false);
    // A teammate's newer check arrives with the project's shared log.
    const off = onStateChanged(() => void load(true));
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
    <div className="row">
      <button className="primary" disabled={busy} onClick={() => void run()}>{busy ? 'Checking…' : 'Check again'}</button>
      {report && !busy && (
        <span className="muted small">
          {`${count(report.documents, 'document', 'documents')} checked ${fmtDate(report.checkedAt)}${report.checkedBy && report.checkedBy !== ctx.state.workspace.currentMemberId ? ` by ${ctx.state.workspace.members.find((m) => m.id === report.checkedBy)?.name ?? 'a teammate'}` : ''}${report.skipped.length ? `, ${report.skipped.length} could not be read` : ''}.`}
        </span>
      )}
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

/** Every highlight in the project, by document, each opening its document at the place it marks. */
function HighlightsTab({ ctx, project, openDocument, changed, goFiles }: { ctx: Ctx; project: Project; openDocument(evidenceId: string, page?: number): void; changed: number; goFiles(): void }) {
  const [highlights, reload] = useLoader<HighlightEntry[]>(() => api.listHighlights(project.id), ctx.notify);
  // Highlights made or removed in the document screen show as soon as it closes.
  useEffect(() => { if (changed > 0) reload(); }, [changed, reload]);
  const [color, setColor] = useState<HighlightColor | null>(null);
  if (!highlights) return <Loading label="Loading highlights…" />;
  if (highlights.length === 0) {
    return (
      <Empty icon="pencil" title="No highlights yet" action={<button onClick={goFiles}>Browse the files</button>}>
        Open a document, select words (or drag a box over a scan or picture) and pick a color. Every highlight in the project is listed here.
      </Empty>
    );
  }
  const by = (id: string) => {
    const member = ctx.state.workspace.members.find((m) => m.id === id.replace(/^agent:/, ''))?.name ?? 'someone';
    return id.startsWith('agent:') ? `the AI assistant (for ${member})` : member;
  };
  const shown = highlights.filter((h) => !color || h.color === color);
  const docs = new Map<string, HighlightEntry[]>();
  for (const h of shown) docs.set(h.evidenceId, [...(docs.get(h.evidenceId) ?? []), h]);
  return (
    <div className="scroll pad-lg stack">
      <div className="row" role="group" aria-label="Show highlights of one color">
        <button className={`small${color === null ? ' on' : ''}`} aria-pressed={color === null} onClick={() => setColor(null)}>All {highlights.length}</button>
        {HIGHLIGHT_COLORS.filter((c) => highlights.some((h) => h.color === c)).map((c) => (
          <button key={c} className={`small${color === c ? ' on' : ''}`} aria-pressed={color === c} onClick={() => setColor(color === c ? null : c)}>
            <span className={`swatch small-swatch mark-${c}`} aria-hidden="true" /> <span className="highlight-color">{c}</span> {highlights.filter((h) => h.color === c).length}
          </button>
        ))}
      </div>
      {[...docs.values()].map((list) => (
        <section key={list[0].evidenceId} className="card stack tight">
          <h2 className="h3"><button className="doc-link" title="Open the document" onClick={() => openDocument(list[0].evidenceId)}>{list[0].fileName}</button> <span className="muted small">{count(list.length, 'highlight', 'highlights')}</span></h2>
          {[...list].sort((a, b) => a.page - b.page || a.at.localeCompare(b.at)).map((h) => (
            <button key={h.id} className="highlight-row" title={`Open ${h.fileName} at ${h.unit} ${h.page}`} onClick={() => openDocument(h.evidenceId, h.page)}>
              <span className="highlight-quote">{h.quote ? `“${h.quote}”` : h.point ? <em>Point {h.point.n} on the {h.unit}</em> : <em>An area of the {h.unit}</em>}</span>
              {h.comment && <span className="highlight-comment">{h.comment}</span>}
              <span className="muted small"><span className="highlight-color"><span className={`swatch small-swatch mark-${h.color}`} aria-hidden="true" />{h.color}</span> · {h.unit} {h.page} · {by(h.by)} · {fmtDate(h.updatedAt ?? h.at)}{h.origin && <> · on a copy of {h.origin.name}</>}</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

/** A person's own finding or note. Quotes are optional; each one given is checked against the document before it is saved. */
function FindingForm({ ctx, project, onClose, onSaved }: { ctx: Ctx; project: Project; onClose(): void; onSaved(): void }) {
  const [evidence] = useLoader<EvidenceRecord[]>(() => api.listEvidence(project.id), ctx.notify);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<Finding['severity']>('info');
  const [quotes, setQuotes] = useState<{ evidenceId: string; page: string; quote: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const docs = evidence ?? [];
  const change = (i: number, patch: Partial<(typeof quotes)[number]>) => setQuotes(quotes.map((q, at) => (at === i ? { ...q, ...patch } : q)));
  const save = async () => {
    setBusy(true);
    try {
      await api.addFinding(project.id, {
        title, summary, severity,
        citations: quotes.filter((q) => q.quote.trim()).map((q) => ({ evidenceId: q.evidenceId, page: Math.max(1, Number(q.page) || 1), quote: q.quote })),
      });
      onSaved();
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };
  return (
    <section className="card stack finding-form" aria-label="Add a finding or note">
      <h2 className="h3">Your own finding or note</h2>
      <p className="muted small">
        Add a quote and the app checks it word for word against the document, as it does for the AI assistant. Without a
        quote it is saved as a note, marked as having no document behind it. Either way it carries your name.
      </p>
      <Field label="Title"><input id="finding-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label="What you found" hint="Type @ to mention another document."><MentionArea id="finding-summary" rows={3} value={summary} docs={docs.filter((d) => !d.derivedFrom)} onChange={setSummary} /></Field>
      <Field label="Severity">
        <select id="finding-severity" className="fit" value={severity} onChange={(e) => setSeverity(e.target.value as Finding['severity'])}>
          <option value="info">Info</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
        </select>
      </Field>
      {quotes.map((q, i) => (
        <div key={i} className="quote-row">
          <Field label="Document">
            <select id={`finding-doc-${i}`} value={q.evidenceId} onChange={(e) => change(i, { evidenceId: e.target.value })}>
              {docs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Page, section or frame"><input id={`finding-page-${i}`} type="number" min={1} value={q.page} onChange={(e) => change(i, { page: e.target.value })} /></Field>
          <Field label="Quote, exactly as written"><textarea id={`finding-quote-${i}`} rows={2} value={q.quote} onChange={(e) => change(i, { quote: e.target.value })} /></Field>
          <button className="link" onClick={() => setQuotes(quotes.filter((_, at) => at !== i))}>Remove this quote</button>
        </div>
      ))}
      <div className="row between">
        {docs.length > 0
          ? <button onClick={() => setQuotes([...quotes, { evidenceId: docs[0].id, page: '1', quote: '' }])}><Icon name="plus" size={14} /> Add a quote</button>
          : <span className="muted small">No document has been opened in this project yet, so there is nothing to quote from.</span>}
        <div className="row">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !title.trim() || !summary.trim()} onClick={() => void save()}>Save</button>
        </div>
      </div>
    </section>
  );
}

// ---------- Sources ----------



function SourcesTab({ ctx, project, readOnly, openDocument }: { ctx: Ctx; project: Project; readOnly: boolean; openDocument(evidenceId: string): void }) {
  const [adding, setAdding] = useState(false);
  // The files the app made from what is in each folder, listed under it as the Evidence tab lists them under their originals.
  const [records] = useLoader<EvidenceRecord[]>(() => api.listEvidence(project.id), ctx.notify);
  const nameOf = (evidenceId: string) => records?.find((r) => r.id === evidenceId)?.name ?? 'a document no longer on record';
  const conn = (id: string) => ctx.state.connections.find((c) => c.id === id);
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          The AI assistant can only list and read files inside these folders. Nothing in them is ever changed or deleted.
          In cloud folders the app adds copies it makes itself (frozen PDFs, text read from scans, video frames) in a
          folder of its own, _CiteSeal.
        </p>
        {!readOnly && project.sources.length > 0 && <button className="primary" onClick={() => setAdding(true)}>Add a folder</button>}
      </div>
      {project.sources.length === 0 && (
        <Empty icon="folder" title="Where are the documents?">
          {readOnly ? 'No folder has been added to this project yet.' : 'Choose a folder on this computer or in cloud storage for this project to review.'}
        </Empty>
      )}
      {project.sources.length === 0 && !readOnly && <AddDocuments ctx={ctx} project={project} />}
      {project.sources.map((s) => (
        <div key={s.id} className="item">
          <div className="item-icon"><Icon name="folder" /></div>
          <div className="item-main">
            <h2 className="item-heading">{s.uploads ? 'Files added to this project' : s.provider === 'local' ? s.localPath : s.root ? s.root.path : 'Entire drive'}</h2>
            <div className="muted">
              {s.uploads
                ? 'Kept on this computer only. Added with + in a session.'
                : `${CLOUD_LABEL[s.provider]}${s.provider === 'local' ? ' · nothing is uploaded' : ` · ${conn(s.connectionId)?.label ?? 'connection removed'}`}`}
              {s.provider !== 'local' && (
                <> · <button className="link" onClick={() => void ctx.act(() => api.openSourceFolder(project.id, s.id))}>
                  Open in {CLOUD_LABEL[s.provider]} <Icon name="external" size={12} />
                </button></>
              )}
            </div>
            <div className="muted small">Never changed · added {fmtDate(s.addedAt)}</div>
          </div>
          <div className="item-actions">
            {!readOnly && !s.uploads && (
              <ConfirmButton label="Remove folder" title="Remove this folder from the project?" confirm="Remove folder" onConfirm={() => ctx.act(() => api.removeSource(project.id, s.id))}>
                <p className="mono">{s.provider === 'local' ? s.localPath : s.root ? s.root.path : 'Entire drive'}</p>
                <p>The assistant can no longer reach it. Documents already acquired stay in Evidence, and findings that cite them are kept.</p>
                <p>Nothing in the folder is changed. You can add it again later.</p>
              </ConfirmButton>
            )}
          </div>
          {(() => {
            const made = (records ?? []).filter((r) => r.derivedFrom && r.sourceId === s.id);
            if (made.length === 0) return null;
            return (
              <div className="source-derived">
                <h3>{count(made.length, 'file', 'files')} the app made from this folder</h3>
                <p className="muted small">
                  {s.provider === 'local' || s.uploads
                    ? 'Kept in the app\'s own storage on this computer. Nothing is added to the folder.'
                    : 'Saved in the folder named _CiteSeal inside this one, beside the originals.'}
                </p>
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>Document</th><th>Made from</th><th>SHA-256</th><th>Made</th></tr></thead>
                    <tbody>
                      {made.map((r) => (
                        <tr key={r.id}>
                          <td className="derived">
                            <div className="derived-link"><span aria-hidden="true">↳</span><button className="doc-link" title="Open" onClick={() => openDocument(r.id)}>{r.name}</button></div>
                            <div className="muted small">{derivedKind(r)} · {fmtSize(r.size)}</div>
                          </td>
                          <td>{hasParent(r)
                            ? <button className="doc-link" title="Open the original" onClick={() => openDocument(r.derivedFrom!.evidenceId)}>{nameOf(r.derivedFrom!.evidenceId)}</button>
                            : <span className="muted small">{basedOnText(r, nameOf)}</span>}</td>
                          <td className="mono" title={r.sha256}>{shortHash(r.sha256)}</td>
                          <td className="small">{fmtDate(r.acquiredAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      ))}
      {adding && (
        <Modal title="Add a folder" onClose={() => setAdding(false)} wide>
          <AddDocuments ctx={ctx} project={project} onAdded={() => setAdding(false)} />
        </Modal>
      )}
    </div>
  );
}

// ---------- Evidence ----------

/** What the Evidence screen's empty state suggests asking. */
const EVIDENCE_PROMPT = 'Open every document in the project folder and tell me in a few lines what each one is.';

function EvidenceTab({ ctx, project, openDocument, ask }: { ctx: Ctx; project: Project; openDocument(evidenceId: string, page?: number): void; ask?(draft: string): void }) {
  const [records, reload] = useLoader<EvidenceRecord[]>(() => api.listEvidence(project.id), ctx.notify);
  const [check, setCheck] = useState<{ checked: number; failed: string[]; unreachable: number } | null>(null);
  const [transcribing, setTranscribing] = useState<EvidenceRecord | null>(null);
  const keep = ctx.state.settings.keepCopies === true;
  const me = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId);
  const canTranscribe = (r: EvidenceRecord) => !r.derivedFrom && me?.role !== 'viewer' && TRANSCRIBABLE.test(r.name);
  const [hearing, setHearing] = useState<EvidenceRecord | null>(null);
  const canHear = (r: EvidenceRecord) => !r.derivedFrom && me?.role !== 'viewer' && SPOKEN.test(r.name);
  const shared = ctx.state.sync.signedIn;
  const who = (actor: string) => {
    const name = ctx.state.workspace.members.find((m) => m.id === actor.replace(/^agent:/, ''))?.name ?? 'unknown';
    return actor.startsWith('agent:') ? `AI assistant for ${name}` : name;
  };
  const sort = useSort<EvidenceRecord>({
    name: (r) => r.name, source: (r) => CLOUD_LABEL[r.provider], sha: (r) => r.sha256,
    provider: (r) => (r.providerHashVerified === true ? 0 : r.providerHashVerified === null ? 1 : 2), version: (r) => r.version,
    acquired: (r) => r.acquiredAt, opened: (r) => r.opened?.lastAt, sent: (r) => (r.sentTo ?? []).map((d) => d.profile).join(', '), by: (r) => who(r.acquiredBy),
  });
  if (!records) return <Loading label="Loading documents…" />;
  const conflicts = records.filter((r) => r.hashConflict).length;
  // A derived document is listed directly under the one it was made from.
  const children = (id: string) => records.filter((r) => r.derivedFrom?.evidenceId === id);
  const known = new Set(records.map((r) => r.id));
  const ordered = sort.sorted(records.filter((r) => !r.derivedFrom || !known.has(r.derivedFrom.evidenceId))).flatMap((r) => [r, ...children(r.id)]);
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          Every document the assistant opens is listed here with a unique fingerprint. {keep
            ? 'A sealed copy is kept on this computer and checked each time it is read.'
            : 'No copy is kept. Next time, the document is read again from its source and checked against its fingerprint.'}
          {' '}Text copies of scanned files are listed under the original. "Sent to" shows which AI models saw each document.
        </p>
        <button
          onClick={async () => {
            try {
              setCheck(null);
              setCheck(await api.verifyEvidence(project.id));
              reload();
            } catch (err) {
              ctx.notify(errorText(err));
            }
          }}
        >
          Check every document against its fingerprint
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={keep} onChange={(e) => void ctx.act(() => api.saveSettings({ keepCopies: e.target.checked }))} />
        <span>
          <strong>Keep a sealed copy of every document opened.</strong> When on, documents opened from now on are saved here,
          so you can still check them if the original is changed or deleted. When off, only what the assistant quoted is kept.
        </span>
      </label>
      {check && (
        <div className={`banner ${check.failed.length ? 'bad' : 'good'}`} role="status">
          {check.failed.length === 0 && <SealCheck size={20} pressed />}
          {check.failed.length === 0
            ? `All ${check.checked} documents are unchanged.`
            : `${check.failed.length} of ${check.checked} documents have changed since they were first opened, either here or at their source.`}
          {check.unreachable > 0 && ` ${check.unreachable} could not be checked because their source can’t be reached.`}
        </div>
      )}
      {conflicts > 0 && (
        <div className="banner bad">
          {conflicts} records disagree: the same file looks different on different computers. Open the file again and
          compare before relying on findings that cite it.
        </div>
      )}
      <BatchList ctx={ctx} project={project} onSaved={reload} openDocument={openDocument} />
      {records.length === 0 ? (
        <Empty
          icon="hash" title="No documents opened yet"
          action={ask && <button className="primary" onClick={() => ask(EVIDENCE_PROMPT)}>Ask the assistant to read them</button>}
        >
          Each file the assistant or you open is copied here, fingerprinted and logged, so every quotation can be checked against it.
        </Empty>
      ) : (
        <div className="table-scroll">
        {transcribing && (
          <TranscribeDialog ctx={ctx} project={project} record={transcribing} onClose={() => setTranscribing(null)}
            onDone={(id) => { setTranscribing(null); reload(); openDocument(id); }} />
        )}
        {hearing && (
          <SpeechDialog ctx={ctx} project={project} record={hearing} onClose={() => setHearing(null)}
            onDone={(id) => { setHearing(null); reload(); openDocument(id); }} />
        )}
        <div className="table-scroll"><table className="evidence-table">
          <thead>
            <tr>{sort.th('name', 'Document')}{sort.th('source', 'Source')}{sort.th('sha', 'SHA-256')}{sort.th('provider', 'Provider hash')}{sort.th('version', 'Version')}{sort.th('acquired', 'Acquired')}{sort.th('opened', 'Opened')}{sort.th('sent', 'Sent to')}{shared && sort.th('by', 'By')}</tr>
          </thead>
          <tbody>
            {ordered.map((r) => (
              <tr key={r.id} className={check?.failed.includes(r.id) || r.hashConflict ? 'bad-row' : ''}>
                <td className={r.derivedFrom && hasParent(r) ? 'derived' : ''}>
                  <div>{r.derivedFrom && hasParent(r) && '↳ '}<button className="doc-link" title="Open, highlight and comment" onClick={() => openDocument(r.id)}>{r.name}</button></div>
                  <div className="muted small">
                    {r.derivedFrom
                      ? `${derivedKind(r)} · ${fmtSize(r.size)}${hasParent(r) ? '' : ` · ${basedOnText(r, (id) => records.find((x) => x.id === id)?.name ?? 'a document')}`}`
                      : `${r.path} · ${fmtSize(r.size)}`}
                    {(r.annotations ?? 0) > 0 && ` · ${count(r.annotations ?? 0, 'highlight', 'highlights')}`}
                  </div>
                  {canTranscribe(r) && (
                    <button className="small transcribe" title="Have an AI model write it out in the layout of the original" onClick={() => setTranscribing(r)}>
                      Transcribe…
                    </button>
                  )}
                  {canHear(r) && (
                    <button className="small transcribe" title="Write out what is said in it, on this computer" onClick={() => setHearing(r)}>
                      Transcribe speech…
                    </button>
                  )}
                </td>
                <td>{r.derivedFrom ? <span className="muted">made by the app</span> : CLOUD_LABEL[r.provider]}</td>
                <td className="mono" title={r.sha256}>
                  {shortHash(r.sha256)}
                  {r.hashConflict && <div><span className="badge status-rejected">fingerprint conflict</span></div>}
                  {r.kept && <div className="muted small">sealed copy kept</div>}
                </td>
                <td>
                  {r.providerHashVerified === true && <span className="badge status-confirmed">matched</span>}
                  {r.providerHashVerified === null && !r.derivedFrom && (
                    <span className="badge" title={r.providerHash ? `${r.providerHash.algo} is recorded but not recomputed by this app` : 'The provider reported no fingerprint'}>
                      not checked
                    </span>
                  )}
                </td>
                <td className="mono small" title={r.version ?? undefined}>{r.version ? (r.version.length > 14 ? `${r.version.slice(0, 12)}…` : r.version) : '—'}</td>
                <td className="small">{fmtDate(r.acquiredAt)}</td>
                <td className="small">
                  {r.opened ? (
                    <div title={`Last opened ${fmtDate(r.opened.lastAt)} for ${r.opened.lastBy}${r.opened.lastModel ? ` by ${r.opened.lastModel}` : ''}. Opening a text version counts here too. Every access is in the audit log with the user, model and computer address.`}>
                      {r.opened.count}× · {fmtDate(r.opened.lastAt)}
                      <div className="muted">{r.opened.lastBy}{r.opened.lastModel ? ` · ${r.opened.lastModel}` : ''}</div>
                    </div>
                  ) : <span className="muted">—</span>}
                </td>
                <td className="small">
                  {(r.sentTo ?? []).length === 0 && <span className="muted">not sent</span>}
                  {(r.sentTo ?? []).map((d) => (
                    <div key={`${d.profile} ${d.endpoint}`} title={`${d.endpoint}\n${count(d.calls, 'model call', 'model calls')}, last ${fmtDate(d.lastAt)}`}>
                      {d.profile} <AccessMark access={d.access} />
                      {d.picture && <span className="muted"> + picture</span>}
                    </div>
                  ))}
                </td>
                {shared && (
                  <td className="small">
                    {who(r.acquiredBy)}

                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table></div>
        </div>
      )}
    </div>
  );
}

// ---------- Audit ----------

/** Scans and photographs: what a model can look at page by page. */
const TRANSCRIBABLE = /\.(pdf|png|jpe?g|webp|gif|bmp)$/i;

function TranscribeDialog({ ctx, project, record, onClose, onDone }: { ctx: Ctx; project: Project; record: EvidenceRecord; onClose(): void; onDone(id: string): void }) {
  const { modelProfiles, defaultModelProfileId, visionModels } = ctx.state.settings;
  const ready = modelProfiles.filter(usableModel);
  /** From the OCR text any model will do and only words are sent; from pictures, the model has to see. */
  const [from, setFrom] = useState<'ocr' | 'pictures'>('ocr');
  // Only models that can read pictures. Ones the app has not learned about yet are offered too, marked as such.
  const sees = ready.filter((p) => seesPictures(p, visionModels) === true);
  const untested = ready.filter((p) => seesPictures(p, visionModels) === undefined);
  const usable = from === 'ocr' ? ready : [...sees, ...untested];
  const [profileId, setProfileId] = useState(ready.find((p) => p.id === defaultModelProfileId)?.id ?? ready[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  /** Now, live at the usual price; or as a batch, answered within 24 hours for less, where the service takes one. */
  const [when, setWhen] = useState<'now' | 'batch'>('now');
  const [progress, setProgress] = useState<{ done: number; total: number; step: string } | null>(null);
  useEffect(() => onAgentEvent((ev) => {
    if (ev.type === 'progress' && ev.chatId === `transcribe:${record.id}`) setProgress({ done: ev.done, total: ev.total, step: ev.step });
  }), [record.id]);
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
        ctx.notify(`The pages of ${record.name} were sent to ${profile!.name} as a batch. The copy is saved here when the answers come back, within 24 hours.`, 'info');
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
  const option = (p: (typeof ready)[number]) => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>;
  return (
    <Modal title={`Transcribe ${record.name}`} onClose={() => !busy && onClose()}>
      <div className="stack">
        <p className="muted">
          Makes a PDF copy with each page's headings, lists and tables, saved next to the original. Check anything
          important against the original.
        </p>
        <div className="choices" role="radiogroup" aria-label="Make the copy from">
          <button role="radio" aria-checked={from === 'ocr'} className={`choice${from === 'ocr' ? ' selected' : ''}`} disabled={busy} onClick={() => pick('ocr')}>
            <span className="choice-title">From the scanned text</span>
            <span className="choice-text">Any AI model. Only words are sent.</span>
          </button>
          <button role="radio" aria-checked={from === 'pictures'} className={`choice${from === 'pictures' ? ' selected' : ''}`} disabled={busy} onClick={() => pick('pictures')}>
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
                {from === 'ocr' ? ready.map(option) : (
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
                  {from === 'pictures' && seesPictures(profile, visionModels) === undefined && ' Not yet known if it reads pictures.'}
                </span>
              </div>
            )}
          </>
        )}
        {batch && (
          <div className="choices" role="radiogroup" aria-label="When">
            <button role="radio" aria-checked={!batched} className={`choice${!batched ? ' selected' : ''}`} disabled={busy} onClick={() => setWhen('now')}>
              <span className="choice-title">Now</span>
              <span className="choice-text">Wait for it here. Usual price.</span>
            </button>
            <button role="radio" aria-checked={batched} className={`choice${batched ? ' selected' : ''}`} disabled={busy} onClick={() => setWhen('batch')}>
              <span className="choice-title">Within 24 hours</span>
              <span className="choice-text">Sent as one batch, about {batch.discount} cheaper. Saved here when it's ready.</span>
            </button>
          </div>
        )}
        {batched && (
          <div className="banner">
            <span>
              A batch is not covered by zero data retention. The service holds the pages until the answers are collected;
              the app then deletes them there. {batch.keeps}
            </span>
          </div>
        )}
        {busy && progress && (
          <div className="progress-box" role="status" aria-live="polite">
            <div className="progress-line">
              <span>{progress.step}…</span>
              {progress.total > 0 && <span className="muted">{progress.done} of {progress.total} pages</span>}
            </div>
            <progress max={progress.total || 1} value={progress.total ? progress.done : undefined} />
          </div>
        )}
        <div className="row end">
          <button disabled={busy} onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !profile} onClick={() => void run()}>{busy ? 'Working…' : batched ? 'Send as a batch' : 'Transcribe'}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Transcripts sent as a batch for this project: waiting for the service, or ended and not yet put away. */
function BatchList({ ctx, project, onSaved, openDocument }: { ctx: Ctx; project: Project; onSaved(): void; openDocument(evidenceId: string): void }) {
  const [jobs, setJobs] = useState<BatchJob[]>(() => ctx.state.batchJobs.filter((j) => j.projectId === project.id));
  const known = ctx.state.batchJobs.map((j) => `${j.id}:${j.stage}`).join(',');
  useEffect(() => { setJobs(ctx.state.batchJobs.filter((j) => j.projectId === project.id)); }, [known, project.id]);
  useEffect(() => onAgentEvent((ev) => {
    if (ev.type !== 'batch_job' || ev.job.projectId !== project.id) return;
    const job = ev.job;
    setJobs((list) => (list.some((j) => j.id === job.id) ? list.map((j) => (j.id === job.id ? job : j)) : [...list, job]));
    if (job.stage === 'done') { onSaved(); ctx.notify(`The batch for ${job.name} is back. Its copy is saved under it.`, 'info'); }
    if (job.stage === 'failed') ctx.notify(`The batch for ${job.name} ended without a copy: ${job.error ?? 'no reason given'}`);
  }), [project.id]);
  const [checking, setChecking] = useState(false);
  if (jobs.length === 0) return null;
  const dismiss = (id: string) => { setJobs((list) => list.filter((j) => j.id !== id)); void api.dismissBatchJob(id); };
  const status = (j: BatchJob) => {
    switch (j.stage) {
      case 'waiting': return `Waiting for ${j.profileName}: ${j.done} of ${count(j.total, 'page', 'pages')} answered. Sent ${fmtDate(j.sentAt)}${j.checkedAt ? `, last checked ${fmtDate(j.checkedAt)}` : ''}.`;
      case 'saving': return 'The answers are in. Saving the copy…';
      case 'done': return `Saved ${j.finishedAt ? fmtDate(j.finishedAt) : ''}.`;
      case 'canceled': return 'Canceled. Nothing was saved.';
      case 'failed': return `Ended without a copy: ${j.error ?? 'no reason given'}`;
    }
  };
  return (
    <section className="stack" aria-label="Batches">
      <div className="row between">
        <strong>Sent as a batch</strong>
        {jobs.some((j) => j.stage === 'waiting') && (
          <button disabled={checking} onClick={async () => { setChecking(true); try { await api.checkBatches(); } catch (err) { ctx.notify(errorText(err)); } finally { setChecking(false); } }}>
            {checking ? 'Checking…' : 'Check now'}
          </button>
        )}
      </div>
      {jobs.map((j) => (
        <div key={j.id} className={`banner${j.stage === 'failed' ? ' bad' : j.stage === 'done' ? ' good' : ''}`} role="status">
          <span>
            <strong>{j.name}</strong> · {j.from === 'ocr' ? 'from the scanned text' : 'from page pictures'} · {j.profileName}
            <br />{status(j)}
          </span>
          <span className="row">
            {j.stage === 'waiting' && <ConfirmButton label="Cancel" title="Cancel this batch?" confirm="Cancel the batch" onConfirm={() => ctx.act(() => api.cancelBatch(j.id))}>
                Pages the service has already answered are dropped, and nothing is saved.
              </ConfirmButton>}
            {j.stage === 'done' && j.resultId && <button onClick={() => openDocument(j.resultId!)}>Open</button>}
            {['done', 'failed', 'canceled'].includes(j.stage) && <button onClick={() => dismiss(j.id)}>Dismiss</button>}
          </span>
        </div>
      ))}
    </section>
  );
}

function AuditTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const [entries] = useLoader<AuditEntry[]>(() => api.listAudit(project.id, 500), ctx.notify);
  const [result, setResult] = useState<AuditVerification | null>(null);
  const [docs] = useLoader<EvidenceRecord[]>(() => api.listEvidence(project.id), ctx.notify);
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
  const sort = useSort<AuditEntry>({ seq: (e) => e.seq, time: (e) => e.ts, actor: (e) => actorName(e.actor), action: (e) => e.action, detail: (e) => describeAudit(e, names) });
  if (!entries) return <Loading label="Loading the audit log…" />;
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          A permanent record of who did what in this project, including every step the AI took and which model it
          used. Entries are linked so any later change can be detected.
        </p>
        <div className="row">
          <label className="row small"><input type="checkbox" checked={showJson} onChange={(e) => setShowJson(e.target.checked)} /> Show the recorded JSON</label>
          <button onClick={async () => { setResult(null); setResult(await api.verifyAudit().catch(warnFailed('verifyAudit', null))); }}>Verify the audit log</button>
        </div>
      </div>
      {result && (
        <div className={`banner ${result.ok ? 'good' : 'bad'}`} role="status">
          {result.ok && <SealCheck size={20} pressed />}
          {result.ok
            ? `Chain intact: all ${result.count} entries in the workspace log verify.`
            : (result.brokenAtSeq != null ? `Chain broken at entry ${result.brokenAtSeq}: ${result.reason}` : `Chain broken: ${result.reason}`)}
        </div>
      )}
      <div className="table-scroll">
      <table className="audit-table">
        <thead><tr>{sort.th('seq', '#')}{sort.th('time', 'Time')}{sort.th('actor', 'Actor')}{sort.th('action', 'Action')}{sort.th('detail', 'What happened')}</tr></thead>
        <tbody>
          {sort.sorted(entries).map((e) => (
            <tr key={e.seq}>
              <td className="mono small">{e.seq}</td>
              <td className="small nowrap">{fmtDate(e.ts)}</td>
              <td className="small">{actorName(e.actor)}</td>
              <td className="mono small">{e.action}</td>
              <td className="small">
                <div className="audit-detail">{describeAudit(e, names)}</div>
                {showJson ? <div className="mono detail audit-json">{JSON.stringify(e.detail)}</div> : (
                  <details className="audit-json-toggle"><summary className="muted">Recorded JSON</summary><div className="mono detail audit-json">{JSON.stringify(e.detail)}</div></details>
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

// ---------- Team ----------

/** What each role can do in a project, in plain words. */
const ROLE_CAN: Record<Member['role'], string> = {
  owner: 'Can do everything, including adding people',
  reviewer: 'Can ask the assistant and confirm findings',
  viewer: 'Can read, but not change anything',
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

function TeamTab({ ctx, project, openSettings }: { ctx: Ctx; project: Project; openSettings(at: Section): void }) {
  const { members, currentMemberId } = ctx.state.workspace;
  const shared = ctx.state.sync.signedIn;
  const isOwner = members.find((m) => m.id === currentMemberId)?.role === 'owner';
  // On this computer alone an owner sees every project. On a server nobody does until they are
  // added, because seeing a project means holding its key.
  const always = (m: Member) => !shared && m.role === 'owner';
  const toggle = (id: string) => {
    const next = project.memberIds.includes(id) ? project.memberIds.filter((x) => x !== id) : [...project.memberIds, id];
    void ctx.act(() => api.updateProject(project.id, { memberIds: next }));
  };
  const inside = members.filter((m) => always(m) || project.memberIds.includes(m.id)).length;
  const alone = members.length === 1;
  return (
    <div className="scroll pad-lg stack">
      <div className="row between team-head">
        <div>
          <h2 className="h3">Who can open this project</h2>
          <p className="muted small">
            {isOwner ? 'Switch someone on to let them in.' : 'Only an owner can change who is in.'}
            {shared && isOwner && ' A colleague\'s computer needs checking first, in Settings › Team.'}
          </p>
        </div>
        <span className="muted small tabular">{inside} of {count(members.length, 'person', 'people')}</span>
      </div>
      <div className="team-list">
        {members.map((m) => {
          const fixed = always(m) || (shared && m.id === currentMemberId);
          const on = always(m) || project.memberIds.includes(m.id);
          return (
            <label key={m.id} className={`team-row${on ? ' in' : ''}`}>
              <span className="avatar team-avatar" aria-hidden="true">{initials(m.name)}</span>
              <span className="team-who">
                <span>
                  <strong>{m.name}</strong>{m.id === currentMemberId && <span className="muted"> (you)</span>}
                  {m.status === 'invited' && <span className="badge status-proposed">invited, not joined yet</span>}
                </span>
                <span className="muted small">{ROLE_CAN[m.role]}{m.email ? ` · ${m.email}` : ''}</span>
              </span>
              <span className="muted small team-state">{fixed && on ? 'Always in' : on ? 'Has access' : 'No access'}</span>
              <input
                type="checkbox" role="switch" className="switch" aria-label={`${m.name} can open this project`}
                disabled={!isOwner || fixed} checked={on} onChange={() => toggle(m.id)}
              />
            </label>
          );
        })}
      </div>
      {alone && isOwner && (
        <div className="team-invite">
          <span>It's just you so far. Invite a colleague to review this case with you.</span>
          <button onClick={() => openSettings('Team')}>Invite a colleague</button>
        </div>
      )}
      {shared && isOwner && !alone && (
        <p className="muted small">Taking someone out stops new changes reaching them. They keep what they already have.</p>
      )}
    </div>
  );
}
