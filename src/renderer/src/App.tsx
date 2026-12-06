import { usableModel } from '../../shared/providers';
import { currentMember } from './derived';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { AppState } from '../../shared/types';
import { api, onInviteLink, onStateChanged, windowReady } from './api';
import { type Destination, MOD, Palette } from './Palette';
import { type Jump, ProjectView } from './Project';
import { ProjectMenu } from './ProjectMenu';
import type { Section } from './Settings';
import { Home } from './Setup';
import { lazyScreen, Soon } from './lazy';
import { OcrTray } from './OcrTray';
import { SpeechTray } from './Speech';
import { UserMenu } from './UserMenu';
import { count, errorText, Icon, Loading, Logo, Modal, type Notice, Toast, warnFailed } from './ui';

const Welcome = lazyScreen(() => import('./Welcome'), 'Welcome');
const SettingsModal = lazyScreen(() => import('./Settings'), 'SettingsModal');
const ProjectCreator = lazyScreen(() => import('./Setup'), 'ProjectCreator');
const DocumentViewer = lazyScreen(() => import('./Viewer'), 'DocumentViewer');

export interface Ctx {
  state: AppState;
  refresh(): Promise<void>;
  /** Run an action, surface its error as a toast, then refresh shared state. */
  act(fn: () => Promise<unknown>): Promise<boolean>;
  notify(message: string, kind?: 'error' | 'info'): void;
  /**
   * Take something away with a way back: the screen stops showing it at once (the caller sees to that), a notice
   * says so with Undo, and `commit` runs only when the notice goes, by itself, by its × or because another takes
   * its place. Nothing is removed, or written to the audit log, before then. Undo, or a `commit` that fails, calls
   * `undo` to show it again.
   */
  removeLater(message: string, commit: () => Promise<unknown>, undo: () => void): void;
  /** While the sidebar is put away: the small logo and the button that brings it back, to sit before a page's title. */
  lead?: ReactNode;
}

/** Set when this window was opened to show one document on its own. */
const SOLO = (() => {
  const q = new URLSearchParams(window.location.search);
  const project = q.get('project'),
    evidence = q.get('evidence');
  return project && evidence ? { project, evidence, page: Number(q.get('page')) || undefined } : null;
})();
if (/mac/i.test(navigator.platform)) document.body.classList.add('mac');

/** Below this width the sidebar opens over the page instead of beside it. The same number is in styles.css. */
const NARROW = '(max-width: 900px)';

/** How long the splash waits for a workspace server's first answer once Home is loaded. */
const SERVER_WAIT_MS = 3000;

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [settingsAt, setSettingsAt] = useState<Section | null>(null);
  /**
   * An invite link the computer handed to the app (the link's page has "Open in CiteSeal"). It is filled in where a
   * link is pasted, on the welcome screen or under Settings, and joined with only when the person presses the button.
   */
  const [invite, setInvite] = useState<string | null>(null);
  useEffect(() => onInviteLink(setInvite), []);
  const firstRun = state?.firstRun;
  useEffect(() => {
    // On the welcome screen the link is filled in there; once that is done with, under Settings.
    if (invite && firstRun === false) setSettingsAt('Workspace server');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a link arriving opens Settings, not the welcome ending
  }, [invite]);
  const [showNew, setShowNew] = useState(false);
  const [searching, setSearching] = useState(false);
  /** Where in a project a search result pointed; the project view goes there when it changes. */
  const [jump, setJump] = useState<(Jump & { projectId: string }) | null>(null);
  const [toast, setToast] = useState<Notice | null>(null);

  // A removal waiting behind its Undo notice: carried out when the notice goes, whatever makes it go.
  const waiting = useRef<{ id: number; commit: () => Promise<unknown>; undo: () => void } | null>(null);
  const carryOut = useCallback(() => {
    const w = waiting.current;
    waiting.current = null;
    if (!w) return;
    void w.commit().catch((err: unknown) => {
      w.undo();
      setToast({ id: Date.now(), message: errorText(err), kind: 'error', times: 1 });
    });
  }, []);
  // The same message again is counted on the notice already showing, not drawn over it.
  const notify = useCallback(
    (message: string, kind: 'error' | 'info' = 'error') => {
      carryOut();
      setToast((t) =>
        t && t.message === message && t.kind === kind
          ? { ...t, times: t.times + 1 }
          : { id: Date.now(), message, kind, times: 1 },
      );
    },
    [carryOut],
  );
  const dismiss = useCallback(() => {
    carryOut();
    setToast(null);
  }, [carryOut]);
  const removeLater = useCallback(
    (message: string, commit: () => Promise<unknown>, undo: () => void) => {
      carryOut();
      const id = Date.now();
      waiting.current = { id, commit, undo };
      setToast({
        id,
        message,
        kind: 'info',
        times: 1,
        undo: () => {
          if (waiting.current?.id === id) waiting.current = null;
          undo();
          setToast(null);
        },
      });
    },
    [carryOut],
  );
  // Closing the window is not a way to take it back.
  useEffect(() => {
    window.addEventListener('beforeunload', carryOut);
    return () => window.removeEventListener('beforeunload', carryOut);
  }, [carryOut]);

  const refresh = useCallback(async () => {
    try {
      setState(await api.getState());
    } catch (err) {
      notify(errorText(err));
    }
  }, [notify]);

  const act = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        await refresh();
        return true;
      } catch (err) {
        notify(errorText(err));
        return false;
      }
    },
    [refresh, notify],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);
  // On a team server, pick up what teammates did (new projects, findings, people) without waiting for a click.
  const connected = state?.sync.signedIn ?? false;
  const noticed = state?.sync.notices ?? false;
  useEffect(() => {
    if (!connected) return;
    const fetchState = () => void api.getState().then(setState).catch(warnFailed('getState'));
    // While the server's notices are arriving they say when to look; looking anyway is then a rare net under a missed one.
    const timer = setInterval(fetchState, noticed ? 120_000 : 20_000);
    // Where the server sends change notices, the same fetch happens as soon as one arrives.
    // A project's name and folders travel in its log; its sessions and the files in its folders are not part of this state.
    const stop = onStateChanged((change) => {
      if (change.scope === 'team' || change.scope === 'project') fetchState();
    });
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [connected, noticed]);

  // The sidebar can be put away to give a document or the graph the whole window. Remembered on this computer.
  const [sidebar, setSidebar] = useState(() => {
    try {
      return localStorage.getItem('citeseal:sidebar') !== 'hidden';
    } catch {
      return true;
    }
  });
  // In a narrow window the sidebar would leave no room for the page: it starts put away, and opens over the page.
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  const [narrowOpen, setNarrowOpen] = useState(false);
  useEffect(() => {
    const media = matchMedia(NARROW);
    const changed = () => {
      setNarrow(media.matches);
      setNarrowOpen(false);
    };
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  const toggleSidebar = useCallback(() => {
    if (matchMedia(NARROW).matches) return setNarrowOpen((open) => !open);
    setSidebar((shown) => {
      try {
        localStorage.setItem('citeseal:sidebar', shown ? 'hidden' : 'shown');
      } catch {
        /* not remembered */
      }
      return !shown;
    });
  }, []);
  const sidebarShown = narrow ? narrowOpen : sidebar;

  // The window opens in place of the splash once Home has what it shows and the first fetch from a workspace server
  // is in, so neither its loading screen nor a connecting server is the first thing seen. A slow server is not
  // waited on for long: the window opens and the server's copy arrives in it.
  const [homeLoaded, setHomeLoaded] = useState(false);
  const homeIsLoaded = useCallback(() => setHomeLoaded(true), []);
  const connecting = state?.sync.status === 'connecting';
  useEffect(() => {
    if (!state) return;
    if (state.firstRun) return windowReady();
    if (!homeLoaded) return;
    if (!connecting) return windowReady();
    const timer = setTimeout(windowReady, SERVER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [state, homeLoaded, connecting]);

  const ready = state !== null && !state.firstRun;
  useEffect(() => {
    if (!ready) return;
    const keys = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching((s) => !s);
      } else if (e.key === ',') {
        e.preventDefault();
        setSearching(false);
        setSettingsAt((s) => s ?? 'Your profile');
      } else if (e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [ready, toggleSidebar]);

  if (!state)
    return (
      <div className="boot">
        <Loading label="Opening CiteSeal…" />
      </div>
    );
  const lead = sidebarShown ? undefined : (
    <span className="lead">
      <span className="lead-logo" aria-hidden="true">
        <Logo />
      </span>
      <button
        id="sidebar-show"
        className="icon-btn ghost"
        aria-label="Show the sidebar"
        title={`Show the sidebar (${MOD}\\)`}
        aria-expanded="false"
        aria-controls="sidebar"
        onClick={toggleSidebar}
      >
        <Icon name="panel" />
      </button>
    </span>
  );
  const ctx: Ctx = { state, refresh, act, notify, removeLater, lead };
  const project = state.projects.find((p) => p.id === projectId) ?? null;
  const me = currentMember(state.workspace);
  const canCreate = me?.role !== 'viewer';
  // The same four steps Home lists: a model, a project, its documents, and a first question asked. Whether a question
  // was asked is what Home last found (Setup.tsx keeps it per workspace).
  const asked = (() => {
    try {
      return localStorage.getItem(`citeseal.reviewed.${state.workspace.name}`) === '1';
    } catch {
      return false;
    }
  })();
  const setupDone = [
    state.settings.modelProfiles.some(usableModel),
    state.projects.length > 0,
    state.projects.some((p) => p.sources.length > 0),
    asked,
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

  if (SOLO) return <SoloDocument ctx={ctx} toast={toast} onDismiss={dismiss} />;

  if (state.firstRun) {
    return (
      <>
        <Soon label="Opening CiteSeal…">
          <Welcome ctx={ctx} invite={invite ?? undefined} />
        </Soon>
        {toast && <Toast notice={toast} onDismiss={dismiss} />}
      </>
    );
  }

  return (
    <div className={`app${sidebarShown ? '' : ' sidebar-hidden'}`}>
      {narrow && narrowOpen && <div className="sidebar-scrim" onClick={() => setNarrowOpen(false)} />}
      <aside
        className="sidebar"
        id="sidebar"
        inert={!sidebarShown}
        onClick={(e) => {
          if (narrow && (e.target as HTMLElement).closest('.nav-item, .search-button')) setNarrowOpen(false);
        }}
        onKeyDown={(e) => {
          if (narrow && e.key === 'Escape') setNarrowOpen(false);
        }}
      >
        <div className="drag-region" />
        <div className="brand">
          <span className="brand-mark">
            <Logo />
          </span>
          <span className="brand-titles">
            <span className="brand-product">
              Cite<b>Seal</b>
            </span>
            <span className="brand-name">{state.workspace.name}</span>
          </span>
          <button
            id="sidebar-hide"
            className="icon-btn ghost"
            aria-label="Hide the sidebar"
            title={`Hide the sidebar (${MOD}\\)`}
            aria-expanded="true"
            aria-controls="sidebar"
            onClick={toggleSidebar}
          >
            <Icon name="panel" />
          </button>
        </div>
        <button className="search-button" onClick={() => setSearching(true)}>
          <Icon name="search" /> <span>Search</span> <kbd>{MOD}K</kbd>
        </button>
        <nav className="project-list top">
          <button className={`nav-item one-line${project ? '' : ' active'}`} onClick={() => setProjectId(null)}>
            <span className="nav-title">
              <Icon name="home" /> {setupDone < 4 ? 'Get started' : 'Home'}
            </span>
            {setupDone < 4 && <span className="nav-count">{setupDone}/4</span>}
          </button>
        </nav>
        <div className="sidebar-heading">
          <span>Projects</span>
          {canCreate && (
            <button className="ghost small" onClick={() => setShowNew(true)} aria-label="New project">
              <Icon name="plus" size={14} /> New
            </button>
          )}
        </div>
        <nav className="project-list">
          {state.projects.length === 0 && <div className="muted pad">No projects yet.</div>}
          {state.projects.map((p) => (
            <div key={p.id} className="nav-row">
              <button className={`nav-item${p.id === projectId ? ' active' : ''}`} onClick={() => setProjectId(p.id)}>
                <span className="nav-title">{p.name}</span>
                <span className="nav-sub">{count(p.sources.length, 'source', 'sources')}</span>
              </button>
              <ProjectMenu ctx={ctx} project={p} vertical className="nav-kebab" openSettings={setSettingsAt} />
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <SpeechTray
            ctx={ctx}
            openDocument={(projectId, evidenceId) => go({ kind: 'project', projectId, evidenceId })}
          />
          <OcrTray ctx={ctx} openDocument={(projectId, evidenceId) => go({ kind: 'project', projectId, evidenceId })} />
          <UserMenu
            ctx={ctx}
            openSettings={() => setSettingsAt('Your profile')}
            openSearch={() => setSearching(true)}
          />
        </div>
      </aside>

      <main className="main">
        <div className="drag-region" />
        {/* Only a real problem: while the first fetch is under way, there is nothing to report yet. */}
        {state.sync.signedIn && (state.sync.status === 'offline' || state.sync.status === 'error') && (
          <div className="banner bad sync-banner" role="alert">
            {state.sync.status === 'offline'
              ? 'The workspace server cannot be reached. You are seeing the last copy fetched; changes to projects and members will fail until it is back.'
              : state.sync.message || 'The workspace server refused the request and gave no reason.'}
            <button className="small" onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        )}
        {project ? (
          <ProjectView
            key={project.id}
            ctx={ctx}
            project={project}
            openSettings={setSettingsAt}
            jump={jump?.projectId === project.id ? jump : null}
          />
        ) : (
          <Home ctx={ctx} openProject={setProjectId} onLoaded={homeIsLoaded} />
        )}
      </main>

      {settingsAt && (
        <Soon>
          <SettingsModal
            ctx={ctx}
            initial={settingsAt}
            invite={invite ?? undefined}
            onClose={() => {
              setSettingsAt(null);
              setInvite(null);
            }}
          />
        </Soon>
      )}
      {showNew && (
        <Modal title="New project" onClose={() => setShowNew(false)} wide>
          <Soon label="Opening…">
            <ProjectCreator
              ctx={ctx}
              onCancel={() => setShowNew(false)}
              onCreated={(id) => {
                setProjectId(id);
                setShowNew(false);
              }}
            />
          </Soon>
        </Modal>
      )}
      {searching && (
        <Palette
          ctx={ctx}
          currentProjectId={project?.id ?? null}
          canCreate={canCreate}
          onClose={() => setSearching(false)}
          go={go}
        />
      )}
      {toast && <Toast notice={toast} onDismiss={dismiss} />}
    </div>
  );
}

/** A window that shows one document. Links to other documents open in the same window. */
function SoloDocument({ ctx, toast, onDismiss }: { ctx: Ctx; toast: Notice | null; onDismiss(): void }) {
  const [at, setAt] = useState<{ evidenceId: string; page?: number }>({ evidenceId: SOLO!.evidence, page: SOLO!.page });
  const project = ctx.state.projects.find((p) => p.id === SOLO!.project);
  const me = currentMember(ctx.state.workspace);
  return (
    <div className="app solo">
      {project ? (
        <Soon label="Opening…">
          <DocumentViewer
            key={at.evidenceId}
            ctx={ctx}
            project={project}
            evidenceId={at.evidenceId}
            page={at.page}
            readOnly={me?.role === 'viewer'}
            standalone
            onClose={() => window.close()}
            onOpen={(evidenceId, page) => setAt({ evidenceId, page })}
          />
        </Soon>
      ) : (
        <div className="viewer-empty muted">This project is no longer available.</div>
      )}
      {toast && <Toast notice={toast} onDismiss={onDismiss} />}
    </div>
  );
}
