import { useCallback, useEffect, useState } from 'react';
import type { AppState } from '../../shared/types';
import { api } from './api';
import { ProjectView } from './Project';
import { SettingsModal } from './Settings';
import { Empty, errorText, Field, Modal } from './ui';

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
  const [showSettings, setShowSettings] = useState(false);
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

  if (!state) return <div className="boot">Loading…</div>;
  const ctx: Ctx = { state, refresh, act, notify };
  const project = state.projects.find((p) => p.id === projectId) ?? null;
  const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId);
  const canCreate = me?.role !== 'viewer';

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="drag-region" />
        <div className="workspace-name">{state.workspace.name}</div>
        <div className="sidebar-heading">
          <span>Projects</span>
          {canCreate && <button className="ghost small" onClick={() => setShowNew(true)}>+ New</button>}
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
          <button onClick={() => setShowSettings(true)}>Settings</button>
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
          <ProjectView key={project.id} ctx={ctx} project={project} openSettings={() => setShowSettings(true)} />
        ) : (
          <Empty title="Select or create a project">
            A project groups the cloud folders under review, the conversations with the AI reviewer, the findings it
            proposes, and the evidence and audit records behind them.
          </Empty>
        )}
      </main>

      {showSettings && <SettingsModal ctx={ctx} onClose={() => setShowSettings(false)} />}
      {showNew && (
        <NewProject
          onClose={() => setShowNew(false)}
          onCreate={async (name, description) => {
            let id: string | null = null;
            const ok = await act(async () => { id = (await api.createProject({ name, description })).id; });
            if (ok) {
              setProjectId(id);
              setShowNew(false);
            }
          }}
        />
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

function NewProject(props: { onClose(): void; onCreate(name: string, description: string): void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return (
    <Modal title="New project" onClose={props.onClose}>
      <Field label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme vendor contracts review" />
      </Field>
      <Field label="What is this review about?" hint="Shown to the AI reviewer as context for every conversation in the project.">
        <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="row end">
        <button onClick={props.onClose}>Cancel</button>
        <button className="primary" disabled={!name.trim()} onClick={() => props.onCreate(name, description)}>Create project</button>
      </div>
    </Modal>
  );
}
