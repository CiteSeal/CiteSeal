// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState, Project } from '../../shared/types';
import { App, type Ctx } from './App';
import { ProjectView } from './Project';

// Whole screens, drawn in a DOM against a stand-in for the main process: every tab of a project
// and every view of its files comes up with what the main process gave it, and nothing complains.
// What each part does with its data is tested beside that part; this is that the parts fit together.

const AT = '2026-12-01T10:00:00.000Z';
const project: Project = {
  id: 'proj_1',
  name: 'Acme vendor contracts',
  description: 'Renewal terms',
  createdAt: AT,
  createdBy: 'mem_1',
  memberIds: ['mem_1', 'mem_2'],
  sources: [
    {
      id: 'src_1',
      connectionId: 'conn_1',
      provider: 'dropbox',
      root: { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' },
      addedAt: AT,
      addedBy: 'mem_1',
    },
  ],
} as unknown as Project;
const state = {
  workspace: {
    name: 'My workspace',
    currentMemberId: 'mem_1',
    members: [
      { id: 'mem_1', name: 'Olive Owner', email: '', role: 'owner' },
      { id: 'mem_2', name: 'Rev Reviewer', email: '', role: 'reviewer' },
    ],
  },
  settings: {
    modelProfiles: [
      { id: 'model_1', name: 'Claude', kind: 'anthropic', model: 'claude-opus-5-5', dataPolicy: '', hasKey: true },
    ],
    defaultModelProfileId: 'model_1',
    cloud: {},
    sync: { serverUrl: '' },
  },
  connections: [{ id: 'conn_1', provider: 'dropbox', label: 'olive@example.test' }],
  projects: [project],
  speechJobs: [],
  ocrJobs: [],
  batchJobs: [],
  builtInCloud: [],
  sync: { signedIn: false, status: 'local', pendingAuditEvents: 0, deviceCode: '1234 5678 9012' },
  demoDrive: false,
  firstRun: false,
} as unknown as AppState;
const record = {
  id: 'ev_1',
  projectId: 'proj_1',
  sourceId: 'src_1',
  name: 'contract.pdf',
  path: '/Case/contract.pdf',
  sha256: 'a'.repeat(64),
  size: 1200,
  version: 'v1',
  acquiredAt: AT,
  acquiredBy: 'mem_1',
};
const answers: Record<string, unknown> = {
  listChats: [],
  listProviderModels: [],
  listQueued: [],
  listHighlights: [],
  listComputers: [],
  lastCrossCheck: null,
  crossCheckProgress: null,
  listFindings: [
    {
      id: 'fnd_1',
      projectId: 'proj_1',
      title: 'Auto-renewal clause',
      summary: 'The agreement renews yearly unless terminated.',
      severity: 'medium',
      status: 'proposed',
      citations: [
        {
          evidenceId: 'ev_1',
          page: 1,
          quote: 'renews yearly',
          fileName: 'contract.pdf',
          filePath: '/Case/contract.pdf',
          sha256: 'a'.repeat(64),
          version: 'v1',
          unit: 'page',
        },
      ],
      proposedBy: 'Claude',
      createdAt: AT,
      reviewedAt: null,
      reviewedBy: null,
    },
  ],
  listEvidence: [record],
  listFileIndex: {
    files: [
      {
        projectId: 'proj_1',
        key: 'src_1:/Case/contract.pdf',
        sourceId: 'src_1',
        fileRef: '/Case/contract.pdf',
        name: 'contract.pdf',
        path: '/Case/contract.pdf',
        title: 'Master services agreement',
        category: 'Contract',
        tags: ['signed'],
        authoredAt: '2024-03',
        evidenceId: 'ev_1',
        updatedAt: AT,
      },
    ],
    links: [],
    mentioned: [],
    others: [
      {
        projectId: 'proj_1',
        key: 'src_1:/Case/letter.txt',
        sourceId: 'src_1',
        fileRef: '/Case/letter.txt',
        name: 'letter.txt',
        path: '/Case/letter.txt',
        tags: [],
      },
    ],
    derived: [],
    unreachable: [],
    truncated: false,
  },
  listAudit: [
    {
      seq: 1,
      ts: AT,
      actor: 'mem_1',
      projectId: 'proj_1',
      action: 'project.create',
      detail: { name: 'Acme vendor contracts' },
      prevHash: '0',
      hash: 'h1',
    },
  ],
  verifyAudit: { ok: true, count: 1 },
  searchIndexStatus: { files: 2, searchable: 2, pages: 3, skipped: 0, builtAt: AT, bytes: 1000 },
};

const complaints: string[] = [];
beforeEach(() => {
  complaints.length = 0;
  vi.spyOn(console, 'error').mockImplementation((...args) => {
    complaints.push(args.map(String).join(' ').slice(0, 300));
  });
  window.bridge = {
    invoke: async (method) => ({ ok: true, value: method in answers ? answers[method] : null }),
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  };
  // What a browser has and this DOM does not.
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.scrollTo ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ctx: Ctx = {
  state,
  removeLater: (_said, commit) => void commit(),
  refresh: async () => {},
  act: async (fn) => {
    await fn();
    return true;
  },
  notify: (message) => {
    complaints.push(`notified: ${message}`);
  },
};
const open = () => render(<ProjectView ctx={ctx} project={project} openSettings={() => {}} jump={null} />);
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

describe('a project on screen', () => {
  it('shows each of its tabs with what the main process gave it', async () => {
    open();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(
      expect.arrayContaining(['Sessions', 'Files', 'Highlights', 'Findings', 'Sources', 'Automated checks']),
    );
    // Who is in the project and its audit log are in its settings, from its ⋯ menu, not tabs of their own.
    expect(screen.queryByRole('tab', { name: 'Team' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Audit' })).toBeNull();

    tab('Findings');
    await screen.findByText('Auto-renewal clause');
    expect(screen.getAllByText(/renews yearly/).length).toBeGreaterThan(0);

    tab('Highlights');
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Highlights' }).getAttribute('aria-selected')).toBe('true'),
    );

    tab('Automated checks');
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Automated checks' }).getAttribute('aria-selected')).toBe('true'),
    );

    tab('Sources');
    await screen.findAllByText(/Case/);

    fireEvent.click(screen.getByRole('button', { name: `Actions for ${project.name}` }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Project settings' }));
    const settings = screen.getByRole('dialog', { name: `${project.name} · Project settings` });
    expect(within(settings).getByText('Default model')).toBeTruthy();
    fireEvent.click(within(settings).getByRole('tab', { name: 'Team' }));
    await within(settings).findAllByText('Rev Reviewer');
    fireEvent.click(within(settings).getByRole('tab', { name: 'Audit log' }));
    await within(settings).findAllByText(/project\.create|Olive Owner/);
    // At its foot: the app's own settings, and Close.
    expect(within(settings).getByRole('button', { name: 'System settings' })).toBeTruthy();
    fireEvent.click(within(settings).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(screen.queryByRole('dialog', { name: `${project.name} · Project settings` })).toBeNull();

    tab('Sessions');
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Sessions' }).getAttribute('aria-selected')).toBe('true'),
    );
    expect(complaints).toEqual([]);
  });

  it('shows its files as a list, a graph and a timeline', async () => {
    open();
    tab('Files');
    await screen.findAllByText('Master services agreement');
    expect(screen.getAllByText(/letter\.txt/).length).toBeGreaterThan(0);
    // The graph draws itself to the size of its pane, which this DOM does not have; that it comes up without complaint is what is checked.
    for (const [view, shows] of [
      ['Graph', null],
      ['Timeline', /Master services agreement|contract\.pdf/],
      ['List', /Master services agreement/],
    ] as const) {
      const control = screen.getByRole('tab', { name: new RegExp(view) });
      fireEvent.click(control);
      await waitFor(() => expect(control.getAttribute('aria-selected')).toBe('true'));
      if (shows) await screen.findAllByText(shows);
    }
    expect(complaints).toEqual([]);
  });
});

describe('the app as it opens', () => {
  const opening = (sync: Partial<AppState['sync']>) => {
    const ready = vi.fn();
    window.bridge = {
      invoke: async (method) => ({
        ok: true,
        value:
          method === 'getState'
            ? {
                ...state,
                sync: { ...state.sync, signedIn: true, server: 'https://cloud.example', team: 'Review team', ...sync },
              }
            : method in answers
              ? answers[method]
              : method === 'listMovableProjects'
                ? []
                : null,
      }),
      onAgentEvent: () => () => {},
      onStateChanged: () => () => {},
      ready,
    };
    render(<App />);
    return ready;
  };

  it('says nothing about the server while its first answer is on the way, and opens the window once it is in', async () => {
    const ready = opening({ status: 'connecting' });
    await screen.findByText('Acme vendor contracts', { selector: '.nav-title' });
    await new Promise((r) => setTimeout(r, 200));
    expect(document.querySelector('.sync-banner')).toBeNull();
    // Home is drawn, but the window waits a moment for the server rather than open onto a connecting one.
    expect(ready).not.toHaveBeenCalled();
    cleanup();

    const readyOnline = opening({ status: 'online' });
    await waitFor(() => expect(readyOnline).toHaveBeenCalledTimes(1));
    expect(document.querySelector('.sync-banner')).toBeNull();
  });

  it('says what is wrong when the server cannot be reached or refused', async () => {
    opening({ status: 'offline' });
    expect((await screen.findByText(/cannot be reached/)).closest('.sync-banner')).toBeTruthy();
    cleanup();
    opening({ status: 'error', message: 'The server no longer accepts this computer: removed' });
    expect(await screen.findByText(/no longer accepts this computer/)).toBeTruthy();
  });
});
