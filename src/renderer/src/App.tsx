import { usableModel } from '../../shared/providers';
import { useCallback, useEffect, useState } from 'react';
import type { AppState } from '../../shared/types';
import { api } from './api';
import { ProjectView } from './Project';
import { type Section, SettingsModal } from './Settings';
import { Home, ProjectCreator } from './Setup';
import { Welcome } from './Welcome';
import { errorText, Field, Icon, Logo, Modal } from './ui';

export interface Ctx {
  state: AppState;
  refresh(): Promise<void>;
  /** Run an action, surface its error as a toast, then refresh shared state. */
  act(fn: () => Promise<unknown>): Promise<boolean>;
  notify(message: string, kind?: 'error' | 'info'): void;
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [settingsAt, setSettingsAt] = useState<Section | null>(null);
  const [showNew, setShowNew] = useState(false);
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
    const timer = setInterval(() => void api.getState().then(setState).catch(() => {}), 20_000);
    return () => clearInterval(timer);
  }, [connected]);

  if (!state) return <div className="boot">Loading…</div>;
  const ctx: Ctx = { state, refresh, act, notify };
  const project = state.projects.find((p) => p.id === projectId) ?? null;
  const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId);
  const canCreate = me?.role !== 'viewer';
  const setupDone = [
    state.settings.modelProfiles.some(usableModel), state.projects.length > 0, state.projects.some((p) => p.sources.length > 0),
  ].filter(Boolean).length;

  if (state.firstRun) {
    return (
      <>
        <Welcome ctx={ctx} />
        {toast && (
          <div className={`toast ${toast.kind}`} role="alert">
            <span>{toast.message}</span>
            <button className="ghost" aria-label="Dismiss" onClick={() => setToast(null)}>✕</button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="drag-region" />
        <div className="brand">
          <span className="brand-mark"><Logo /></span>
          <span className="brand-titles">
            <span className="brand-product">Cite<b>Seal</b></span>
            <span className="brand-name">{state.workspace.name}</span>
          </span>
        </div>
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
              <span className="nav-sub">{p.sources.length} source{p.sources.length === 1 ? '' : 's'}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          {state.sync.signedIn ? (
            <div className="signed-in">
              <span className="field-label">Signed in</span>
              <span>{me?.name || me?.email} <span className="badge">{me?.role}</span></span>
              <span className={`sync-status ${state.sync.status}`}>
                {state.sync.status === 'online' ? 'In step with the server' : state.sync.status === 'offline' ? 'Server unreachable' : 'Server problem'}
                {state.sync.pendingAuditEvents > 0 && ` · ${state.sync.pendingAuditEvents} audit events to send`}
              </span>
            </div>
          ) : (
            <Field label="Acting as">
              <select
                value={state.workspace.currentMemberId}
                onChange={(e) => void act(() => api.updateWorkspace({ currentMemberId: e.target.value }))}
              >
                {state.workspace.members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name} ({m.role})</option>
                ))}
              </select>
            </Field>
          )}
          <button onClick={() => setSettingsAt('AI models')}><Icon name="gear" /> Settings</button>
        </div>
      </aside>

      <main className="main">
        <div className="drag-region" />
        {state.sync.signedIn && state.sync.status !== 'online' && (
          <div className="banner bad sync-banner">
            {state.sync.status === 'offline'
              ? 'The workspace server cannot be reached. You are seeing the last copy fetched; changes to projects and members will fail until it is back.'
              : `The workspace server refused the request: ${state.sync.message ?? 'unknown error'}`}
            <button className="small" onClick={() => void refresh()}>Retry</button>
          </div>
        )}
        {project ? (
          <ProjectView key={project.id} ctx={ctx} project={project} openSettings={setSettingsAt} />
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
      {toast && (
        <div className={`toast ${toast.kind}`} role="alert">
          <span>{toast.message}</span>
          <button className="ghost" onClick={() => setToast(null)} aria-label="Dismiss">✕</button>
        </div>
      )}
    </div>
  );
}
