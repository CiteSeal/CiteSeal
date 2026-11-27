// End-to-end: two "desktops" (separate data folders) against the real dev stack.
// Needs a FRESH stack, because it creates members and projects:
//   cd server && docker compose -f docker-compose.dev.yml down -v && docker compose -f docker-compose.dev.yml up -d --build
//   npm run test:e2e
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { OAUTH_REDIRECT_URI } from '../src/main/oauth';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { tempDir } from '../tests/helpers';

const CONFIG = { serverUrl: 'http://localhost:8787', issuer: 'http://localhost:5556/dex', clientId: 'forensic-harness-desktop' };

/** Stands in for the person at the browser: follows Dex's redirects and submits the login form. */
function browserAs(email: string) {
  return async (authorizeUrl: string) => {
    let url = authorizeUrl;
    let init: RequestInit = { redirect: 'manual' };
    for (let hop = 0; hop < 12; hop++) {
      if (url.startsWith(OAUTH_REDIRECT_URI)) {
        await fetch(url); // deliver the code to the app's loopback listener
        return;
      }
      const res = await fetch(url, init);
      init = { redirect: 'manual' };
      const location = res.headers.get('location');
      if (location) {
        url = new URL(location, url).toString();
      } else if (res.status === 200 && (await res.text()).includes('name="password"')) {
        init = {
          redirect: 'manual', method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ login: email, password: 'password' }),
        };
      } else {
        throw new Error(`Unexpected sign-in page at ${url} (${res.status})`);
      }
    }
    throw new Error('Sign-in did not complete');
  };
}

function desktop(email: string) {
  const dir = tempDir();
  const store = new Store(dir);
  const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
  const api = createApi({
    store, audit, secrets: new MemorySecretStore(), evidence: new EvidenceStore(dir, store, audit),
    openUrl: browserAs(email), emit: () => {}, chooseSavePath: async () => null,
  });
  return { api, store, audit };
}

const until = async (cond: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('condition not reached');
};

describe('desktop <-> workspace server', () => {
  const owner = desktop('owner@example.test');
  const reviewer = desktop('reviewer@example.test');
  const viewer = desktop('viewer@example.test');
  let projectId = '';

  it('keeps a desktop in local mode when the account has not been invited', async () => {
    const localProject = await reviewer.api.createProject({ name: 'My local project', description: '' });
    await reviewer.api.saveSyncConfig(CONFIG);
    await expect(reviewer.api.syncSignIn()).rejects.toThrow(/not been invited/);
    const state = await reviewer.api.getState();
    expect(state.sync).toMatchObject({ signedIn: false, status: 'local' });
    expect(state.projects.map((p) => p.id)).toEqual([localProject.id]);
  });

  it('signs the bootstrap owner in and switches the desktop to the shared workspace', async () => {
    await owner.api.createProject({ name: 'Owner local project', description: '' });
    await owner.api.saveSyncConfig(CONFIG);
    await owner.api.syncSignIn();
    const state = await owner.api.getState();
    expect(state.sync).toMatchObject({ signedIn: true, status: 'online' });
    expect(state.projects).toEqual([]); // the local project is set aside, not uploaded
    const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId)!;
    expect(me).toMatchObject({ email: 'owner@example.test', name: 'Olive Owner', role: 'owner', status: 'active' });
    await expect(owner.api.updateWorkspace({ currentMemberId: me.id })).rejects.toThrow(/sign out/);
    await expect(owner.api.saveSyncConfig({ ...CONFIG, serverUrl: 'http://elsewhere.test' })).rejects.toThrow(/Sign out/);
  });

  it('shares members, projects and sources between desktops according to role', async () => {
    await owner.api.saveMember({ email: 'reviewer@example.test', name: '', role: 'reviewer' });
    await owner.api.saveMember({ email: 'viewer@example.test', name: '', role: 'viewer' });
    const project = await owner.api.createProject({ name: 'Shared review', description: 'vendor contracts' });
    projectId = project.id;
    owner.store.db.connections.push({ id: 'conn_owner', provider: 'dropbox', label: 'owner-dropbox', addedBy: 'x', addedAt: '' });
    await owner.api.addSource(projectId, 'conn_owner', null);
    const ownerView = (await owner.api.getState()).projects[0];
    expect(ownerView.sources).toHaveLength(1);
    expect(ownerView.sources[0]).toMatchObject({ provider: 'dropbox', root: null, connectionId: 'conn_owner' });

    await reviewer.api.syncSignIn();
    await viewer.api.saveSyncConfig(CONFIG);
    await viewer.api.syncSignIn();
    expect((await reviewer.api.getState()).projects).toEqual([]); // invited to the workspace, not yet to the project

    const members = (await owner.api.getState()).workspace.members;
    expect(members.map((m) => [m.email, m.role, m.status])).toEqual([
      ['owner@example.test', 'owner', 'active'], ['reviewer@example.test', 'reviewer', 'active'], ['viewer@example.test', 'viewer', 'active'],
    ]);
    await owner.api.updateProject(projectId, { memberIds: members.map((m) => m.id) });

    const reviewerView = (await reviewer.api.getState()).projects;
    expect(reviewerView.map((p) => p.name)).toEqual(['Shared review']);
    // The reviewer has not connected their own Dropbox, so the shared source has no connection for them yet.
    expect(reviewerView[0].sources[0]).toMatchObject({ id: ownerView.sources[0].id, connectionId: '' });

    await reviewer.api.updateProject(projectId, { description: 'vendor contracts, 2026 renewals' });
    expect((await owner.api.getState()).projects[0].description).toBe('vendor contracts, 2026 renewals');

    const viewerState = await viewer.api.getState();
    expect(viewerState.projects.map((p) => p.name)).toEqual(['Shared review']);
    await expect(viewer.api.createProject({ name: 'nope', description: '' })).rejects.toThrow(/owner or reviewer/);
    await expect(viewer.api.removeSource(projectId, ownerView.sources[0].id)).rejects.toThrow(/owner or reviewer/);
    await expect(reviewer.api.saveMember({ email: 'x@example.test', name: '', role: 'owner' })).rejects.toThrow(/owner role/);
  });

  it('forwards desktop audit events to the server chain under the signed-in identity', async () => {
    await reviewer.api.verifyEvidence(projectId); // records evidence.verify locally
    await until(async () => (await reviewer.api.getState()).sync.pendingAuditEvents === 0);

    const log = await owner.api.listAudit(projectId, 100); // newest first, read from the server
    const reviewerId = (await reviewer.api.getState()).workspace.currentMemberId;
    expect(log[0]).toMatchObject({ action: 'evidence.verify', actor: reviewerId });
    expect(log[0].detail).toMatchObject({ checked: 0, device: reviewer.store.db.deviceId });
    expect(log.map((e) => e.action).reverse()).toEqual(['project.create', 'source.add', 'project.set_members', 'project.update', 'evidence.verify']);
    expect(await viewer.api.verifyAudit()).toMatchObject({ ok: true });
    await expect(reviewer.api.listAudit(null, 10)).rejects.toThrow(/owner role/);
    const all = await owner.api.listAudit(null, 200);
    expect(all.filter((e) => e.action === 'app.sign_in')).toHaveLength(3);
  });

  it('restores the local workspace on sign-out', async () => {
    await reviewer.api.syncSignOut();
    const state = await reviewer.api.getState();
    expect(state.sync).toMatchObject({ signedIn: false, status: 'local' });
    expect(state.projects.map((p) => p.name)).toEqual(['My local project']);
    expect(state.workspace.members.map((m) => m.name)).toEqual(['Owner']);
  });
});
