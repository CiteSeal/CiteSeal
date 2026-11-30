import { usableModel } from '../../shared/providers';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { AppState } from '../../shared/types';
import { api, onStateChanged } from './api';
import { type Destination, MOD, Palette } from './Palette';
import { type Jump, ProjectView } from './Project';
import { type Section, SettingsModal } from './Settings';
import { Home, ProjectCreator } from './Setup';
import { Welcome } from './Welcome';
import { DocumentViewer } from './Viewer';
import { SpeechTray } from './Speech';
import { UserMenu } from './UserMenu';
import { count, errorText, Icon, Logo, Modal } from './ui';

export interface Ctx {
  state: AppState;
  refresh(): Promise<void>;
  /** Run an action, surface its error as a toast, then refresh shared state. */
  act(fn: () => Promise<unknown>): Promise<boolean>;
  notify(message: string, kind?: 'error' | 'info'): void;
  /** While the sidebar is put away: the small logo and the button that brings it back, to sit before a page's title. */
  lead?: ReactNode;
}

/** Set when this window was opened to show one document on its own. */
const SOLO = (() => {
  const q = new URLSearchParams(window.location.search);
  const project = q.get('project'), evidence = q.get('evidence');
  return project && evidence ? { project, evidence, page: Number(q.get('page')) || undefined } : null;
})();
if (/mac/i.test(navigator.platform)) document.body.classList.add('mac');

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [settingsAt, setSettingsAt] = useState<Section | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [searching, setSearching] = useState(false);
  /** Where in a project a search result pointed; the project view goes there when it changes. */
  const [jump, setJump] = useState<(Jump & { projectId: string }) | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: 'error' | 'info' } | null>(null);

  const notify = useCallback((message: string, kind: 'error' | 'info' = 'error') => {
    setToast({ message, kind });
    if (kind === 'info') setTimeout(() => setToast((t) => (t?.message === message ? null : t)), 5000);
  }, []);

  const refresh = useCallback(async () => {
    try {
      setState(await api.getState());
    } catch (err) {
      notify(errorText(err));
    }
  }, [notify]);

  const act = useCallback(async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await refresh();
      return true;
    } catch (err) {
      notify(errorText(err));
      return false;
    }
  }, [refresh, notify]);

  useEffect(() => { void refresh(); }, [refresh]);
  // On a team server, pick up what teammates did (new projects, findings, people) without waiting for a click.
  const connected = state?.sync.signedIn ?? false;
  useEffect(() => {
    if (!connected) return;
    const fetchState = () => void api.getState().then(setState).catch(() => {});
    const timer = setInterval(fetchState, 20_000);
    // Where the server sends change notices, the same fetch happens as soon as one arrives.
    const stop = onStateChanged(fetchState);
    return () => { clearInterval(timer); stop(); };
  }, [connected]);

  // The sidebar can be put away to give a document or the graph the whole window. Remembered on this computer.
  const [sidebar, setSidebar] = useState(() => {
    try { return localStorage.getItem('citeseal:sidebar') !== 'hidden'; } catch { return true; }
  });
  const toggleSidebar = useCallback(() => setSidebar((shown) => {
    try { localStorage.setItem('citeseal:sidebar', shown ? 'hidden' : 'shown'); } catch { /* not remembered */ }
    return !shown;
  }), []);

  const ready = state !== null && !state.firstRun;
  useEffect(() => {
    if (!ready) return;
    const keys = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching((s) => !s); }
      else if (e.key === ',') { e.preventDefault(); setSearching(false); setSettingsAt((s) => s ?? 'AI models'); }
      else if (e.key === '\\') { e.preventDefault(); toggleSidebar(); }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [ready, toggleSidebar]);

  if (!state) return <div className="boot">Loading…</div>;
  const lead = sidebar ? undefined : (
    <span className="lead">
      <span className="lead-logo" aria-hidden="true"><Logo /></span>
      <button id="sidebar-show" className="icon-btn ghost" aria-label="Show the sidebar" title={`Show the sidebar (${MOD}\\)`} aria-expanded="false" aria-controls="sidebar" onClick={toggleSidebar}><Icon name="panel" /></button>
    </span>
  );
  const ctx: Ctx = { state, refresh, act, notify, lead };
  const project = state.projects.find((p) => p.id === projectId) ?? null;
  const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId);
  const canCreate = me?.role !== 'viewer';
  const setupDone = [
    state.settings.modelProfiles.some(usableModel), state.projects.length > 0, state.projects.some((p) => p.sources.length > 0),
  ].filter(Boolean).length;

  const go = (to: Destination) => {
    if (to.kind === 'home') setProjectId(null);
    else if (to.kind === 'new-project') setShowNew(true);
    else if (to.kind === 'settings') setSettingsAt(to.section);
    else {
      const { kind: _kind, ...where } = to;
      setJump({ ...where, n: Date.now() });
      setProjectId(to.projectId);
    }
  };

  if (SOLO) return <SoloDocument ctx={ctx} toast={toast} onDismiss={() => setToast(null)} />;

  if (state.firstRun) {
    return (
      <>
        <Welcome ctx={ctx} />
        {toast && (
          <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
            <span>{toast.message}</span>
            <button className="ghost" aria-label="Dismiss" onClick={() => setToast(null)}>✕</button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className={`app${sidebar ? '' : ' sidebar-hidden'}`}>
      <aside className="sidebar" id="sidebar" inert={!sidebar}>
        <div className="drag-region" />
        <div className="brand">
          <span className="brand-mark"><Logo /></span>
          <span className="brand-titles">
            <span className="brand-product">Cite<b>Seal</b></span>
            <span className="brand-name">{state.workspace.name}</span>
          </span>
          <button id="sidebar-hide" className="icon-btn ghost" aria-label="Hide the sidebar" title={`Hide the sidebar (${MOD}\\)`} aria-expanded="true" aria-controls="sidebar" onClick={toggleSidebar}><Icon name="panel" /></button>
        </div>
        <button className="search-button" onClick={() => setSearching(true)}>
          <Icon name="search" /> <span>Search</span> <kbd>{MOD}K</kbd>
        </button>
        <nav className="project-list top">
          <button className={`nav-item one-line${project ? '' : ' active'}`} onClick={() => setProjectId(null)}>
            <span className="nav-title"><Icon name="home" /> {setupDone < 3 ? 'Get started' : 'Home'}</span>
            {setupDone < 3 && <span className="nav-count">{setupDone}/3</span>}
          </button>
        </nav>
        <div className="sidebar-heading">
          <span>Projects</span>
          {canCreate && <button className="ghost small" onClick={() => setShowNew(true)} aria-label="New project"><Icon name="plus" size={14} /> New</button>}
        </div>
        <nav className="project-list">
          {state.projects.length === 0 && <div className="muted pad">No projects yet.</div>}
          {state.projects.map((p) => (
            <button key={p.id} className={`nav-item${p.id === projectId ? ' active' : ''}`} onClick={() => setProjectId(p.id)}>
              <span className="nav-title">{p.name}</span>
              <span className="nav-sub">{count(p.sources.length, 'source', 'sources')}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <SpeechTray ctx={ctx} openDocument={(projectId, evidenceId) => go({ kind: 'project', projectId, evidenceId })} />
          <UserMenu ctx={ctx} openSettings={() => setSettingsAt('AI models')} openSearch={() => setSearching(true)} />
        </div>
      </aside>

      <main className="main">
        <div className="drag-region" />
        {state.sync.signedIn && state.sync.status !== 'online' && (
          <div className="banner bad sync-banner">
            {state.sync.status === 'offline'
              ? 'The workspace server cannot be reached. You are seeing the last copy fetched; changes to projects and members will fail until it is back.'
              : state.sync.message || 'The workspace server refused the request and gave no reason.'}
            <button className="small" onClick={() => void refresh()}>Retry</button>
          </div>
        )}
        {project ? (
          <ProjectView key={project.id} ctx={ctx} project={project} openSettings={setSettingsAt} jump={jump?.projectId === project.id ? jump : null} />
        ) : (
          <Home ctx={ctx} openProject={setProjectId} />
        )}
      </main>

      {settingsAt && <SettingsModal ctx={ctx} initial={settingsAt} onClose={() => setSettingsAt(null)} />}
      {showNew && (
        <Modal title="New project" onClose={() => setShowNew(false)} wide>
          <ProjectCreator
            ctx={ctx}
            onCancel={() => setShowNew(false)}
            onCreated={(id) => { setProjectId(id); setShowNew(false); }}
          />
        </Modal>
      )}
      {searching && <Palette ctx={ctx} currentProjectId={project?.id ?? null} canCreate={canCreate} onClose={() => setSearching(false)} go={go} />}
      {toast && (
        <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          <span>{toast.message}</span>
          <button className="ghost" onClick={() => setToast(null)} aria-label="Dismiss">✕</button>
        </div>
      )}
    </div>
  );
}

/** A window that shows one document. Links to other documents open in the same window. */
function SoloDocument({ ctx, toast, onDismiss }: { ctx: Ctx; toast: { message: string; kind: 'error' | 'info' } | null; onDismiss(): void }) {
  const [at, setAt] = useState<{ evidenceId: string; page?: number }>({ evidenceId: SOLO!.evidence, page: SOLO!.page });
  const project = ctx.state.projects.find((p) => p.id === SOLO!.project);
  const me = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId);
  return (
    <div className="app solo">
      {project
        ? <DocumentViewer
            key={at.evidenceId} ctx={ctx} project={project} evidenceId={at.evidenceId} page={at.page} readOnly={me?.role === 'viewer'} standalone
            onClose={() => window.close()} onOpen={(evidenceId, page) => setAt({ evidenceId, page })}
          />
        : <div className="viewer-empty muted">This project is no longer available.</div>}
      {toast && (
        <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          <span>{toast.message}</span>
          <button className="ghost" aria-label="Dismiss" onClick={onDismiss}>✕</button>
        </div>
      )}
    </div>
  );
}
