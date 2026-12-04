import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { tempDir } from './helpers';

function desktop() {
  const dir = tempDir();
  const store = new Store(dir);
  const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
  const picked: { folder: string | null } = { folder: null };
  const steps: string[] = [];
  const api = createApi({
    store,
    audit,
    secrets: new MemorySecretStore(),
    evidence: new EvidenceStore(dir, store, audit),
    openUrl: async () => {},
    emit: (ev) => {
      if (ev.type === 'progress') steps.push(ev.step);
    },
    chooseSavePath: async () => null,
    chooseFolder: async () => picked.folder,
  });
  return { api, store, audit, picked, steps };
}

describe('a project that reviews a folder on this computer', () => {
  it('is created first and given its documents afterwards, with no cloud account', async () => {
    const { api, store, audit, picked } = desktop();
    const docs = fs.realpathSync(tempDir());
    fs.mkdirSync(path.join(docs, 'Contracts'));
    fs.writeFileSync(path.join(docs, 'Contracts', 'msa.txt'), 'This Agreement renews automatically.');
    fs.writeFileSync(path.join(path.dirname(docs), 'outside.txt'), 'not in scope');

    const project = await api.createProject({ name: 'Local case', description: '' });
    expect(project.sources).toEqual([]);

    // Closing the folder dialog adds nothing.
    expect(await api.addLocalFolder(project.id)).toBe(false);
    picked.folder = docs;
    expect(await api.addLocalFolder(project.id)).toBe(true);

    const state = await api.getState();
    const [source] = state.projects[0].sources;
    expect(source).toMatchObject({ provider: 'local', root: null, localPath: docs });
    // A local folder is not a cloud account, so it does not appear among the connections.
    expect(state.connections).toEqual([]);
    expect(audit.readAll().find((e) => e.action === 'source.add')?.detail).toMatchObject({
      provider: 'local',
      folder: docs,
    });

    const top = await api.listCloudFolder(source.connectionId, null);
    expect(top.entries.map((e) => e.path)).toEqual(['/Contracts']);
    const inside = await api.listCloudFolder(source.connectionId, '/Contracts');
    expect(inside.entries[0]).toMatchObject({ name: 'msa.txt', kind: 'file', providerHash: { algo: 'sha256' } });
    await expect(api.listCloudFolder(source.connectionId, '/../outside.txt')).rejects.toThrow();

    await expect(api.addLocalFolder(project.id)).rejects.toThrow(/already in this project/);

    await api.removeSource(project.id, source.id);
    expect(store.db.connections).toEqual([]);
    expect((await api.getState()).projects[0].sources).toEqual([]);
  });
});

describe('adding a folder', () => {
  it('reads the new folder on this computer and cross-checks it, without being asked', async () => {
    const { api, store, audit, picked, steps } = desktop();
    const docs = fs.realpathSync(tempDir());
    fs.writeFileSync(path.join(docs, 'a.txt'), 'Invoice INV-2024-0042 for 48,500 USD, payable to Northwind.');
    fs.writeFileSync(path.join(docs, 'b.txt'), 'Northwind confirms invoice INV-2024-0042 was received.');
    const project = await api.createProject({ name: 'Local case', description: '' });
    picked.folder = docs;
    await api.addLocalFolder(project.id);
    let report = null;
    for (let i = 0; i < 400 && !report; i++) {
      await new Promise((r) => setTimeout(r, 10));
      report = await api.lastCrossCheck(project.id);
    }
    expect(report).toMatchObject({ documents: 2 });
    // Both files were read and recorded as evidence, though nobody opened them.
    expect((await api.listEvidence(project.id)).map((r) => r.name).sort()).toEqual(['a.txt', 'b.txt']);
    expect(report!.shared.map((v) => v.value)).toContain('INV-2024-0042');

    // The app read them, for the person who added the folder: the log says so, and does not credit the person with it.
    const me = store.db.workspace.members[0];
    const reads = audit.readAll().filter((e) => e.action === 'evidence.acquire' || e.action === 'evidence.access');
    expect(reads.length).toBeGreaterThanOrEqual(4);
    for (const e of reads) expect(e).toMatchObject({ actor: 'system', detail: { userId: me.id, userName: me.name } });
    // The record still says who it was acquired for, so opening the file later reuses it.
    expect(store.db.evidence.every((r) => r.acquiredBy === me.id)).toBe(true);
    // Nothing is downloaded from a folder on this computer: the steps say it is read.
    expect(steps).toContain('Reading a.txt');
    expect(steps.some((s) => s.startsWith('Downloading'))).toBe(false);
  });
});

describe('editing and deleting a project', () => {
  it('renames it, then deletes it and what it kept, leaving the folder and the audit chain intact', async () => {
    const { api, store, audit, picked } = desktop();
    const docs = fs.realpathSync(tempDir());
    fs.writeFileSync(path.join(docs, 'a.txt'), 'kept');
    const project = await api.createProject({ name: 'Old', description: '' });
    picked.folder = docs;
    await api.addLocalFolder(project.id);
    const other = await api.createProject({ name: 'Other', description: '' });

    await api.updateProject(project.id, { name: '  New name ', description: 'About it' });
    expect(store.project(project.id)).toMatchObject({ name: 'New name', description: 'About it' });

    await api.deleteProject(project.id);
    const state = await api.getState();
    expect(state.projects.map((p) => p.id)).toEqual([other.id]);
    expect(store.db.connections).toEqual([]);
    expect(fs.readFileSync(path.join(docs, 'a.txt'), 'utf8')).toBe('kept');
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'project.delete',
      projectId: null,
      detail: { projectId: project.id, name: 'New name' },
    });
    expect((await api.verifyAudit()).ok).toBe(true);
  });

  it('is for the owner only', async () => {
    const { api, store } = desktop();
    const project = await api.createProject({ name: 'P', description: '' });
    store.db.workspace.members[0].role = 'reviewer';
    await expect(api.deleteProject(project.id)).rejects.toThrow();
    expect(store.db.projects).toHaveLength(1);
  });
});

describe('public address lookup', () => {
  it('uses the default service unless another is named, and makes no request when turned off', async () => {
    const { createPublicIpLookup, publicIpUrl } = await import('../src/main/publicIp');
    expect(publicIpUrl({})).toBe('https://icanhazip.com');
    expect(publicIpUrl({ CITESEAL_PUBLIC_IP_URL: 'http://ip.corp.net/' })).toBeNull(); // https only
    const off = publicIpUrl({ CITESEAL_PUBLIC_IP_URL: 'off' });
    expect(off).toBeNull();
    let calls = 0;
    const lookup = createPublicIpLookup(off, (async () => {
      calls += 1;
      return new Response('1.2.3.4');
    }) as unknown as typeof fetch);
    expect(await lookup()).toBeNull();
    expect(calls).toBe(0);
  });

  it('reads the address from text or JSON, caches it, and never throws', async () => {
    const { createPublicIpLookup, publicIpUrl } = await import('../src/main/publicIp');
    const url = publicIpUrl({ CITESEAL_PUBLIC_IP_URL: 'https://ip.corp.net/v1/ip' });
    expect(url).toBe('https://ip.corp.net/v1/ip');
    let calls = 0;
    let clock = 0;
    const answering = (body: string, status = 200) =>
      (async () => {
        calls += 1;
        return new Response(body, { status });
      }) as unknown as typeof fetch;
    const json = createPublicIpLookup(url, answering('{"ip":"203.0.113.7"}'), () => clock);
    expect(await json()).toBe('203.0.113.7');
    expect(await json()).toBe('203.0.113.7');
    expect(calls).toBe(1);
    clock += 11 * 60 * 1000;
    await json();
    expect(calls).toBe(2);
    expect(await createPublicIpLookup(url, answering('198.51.100.4\n'))()).toBe('198.51.100.4');
    expect(await createPublicIpLookup(url, answering('<html>blocked</html>'))()).toBeNull();
    expect(
      await createPublicIpLookup(url, (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch)(),
    ).toBeNull();
  });
});

describe('splash screen', () => {
  it('is one self-contained page: no scripts, nothing fetched, and still when motion is unwelcome', async () => {
    const { vi } = await import('vitest');
    vi.doMock('electron', () => ({ app: { getVersion: () => '9.9.9' }, BrowserWindow: class {} }));
    const { splashPage } = await import('../src/main/splash');
    const html = splashPage('1.2.3');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script|https?:\/\/|url\(/i);
    expect(html).toContain('Version 1.2.3');
    expect(html).toContain('prefers-reduced-motion: reduce');
    expect(html).toContain('prefers-color-scheme: dark');
  });
});

describe('first run', () => {
  it('welcomes a new person once, and not someone who is already set up', async () => {
    const { api, store } = desktop();
    expect((await api.getState()).firstRun).toBe(true);
    await expect(api.setProfile({ name: ' ', email: '' })).rejects.toThrow(/name/);
    await expect(api.setProfile({ name: 'Rhea Reviewer', email: 'not-an-email' })).rejects.toThrow(/email/);
    await api.setProfile({ name: ' Rhea Reviewer ', email: 'rhea@example.test' });
    const state = await api.getState();
    expect(state.workspace.members[0]).toMatchObject({
      name: 'Rhea Reviewer',
      email: 'rhea@example.test',
      role: 'owner',
    });
    // Connecting a model or creating a project part-way through does not close the welcome.
    await api.saveModelProfile({
      name: 'Local',
      kind: 'openai-compatible',
      model: 'llama',
      baseUrl: 'http://localhost:11434/v1',
      dataPolicy: '',
    });
    await api.createProject({ name: 'P', description: '' });
    expect((await api.getState()).firstRun).toBe(true);
    // A context size and summary level set on a model are kept, and cleared when left empty.
    const local = (await api.getState()).settings.modelProfiles.find((p) => p.name === 'Local')!;
    await api.saveModelProfile({ ...local, contextWindow: 32_000, compactPercent: 60 });
    expect((await api.getState()).settings.modelProfiles.find((p) => p.id === local.id)).toMatchObject({
      contextWindow: 32_000,
      compactPercent: 60,
    });
    // Thinking left unread is kept for an OpenAI-compatible model, and never set on a Claude one.
    await api.saveModelProfile({ ...local, skipReasoning: true });
    expect((await api.getState()).settings.modelProfiles.find((p) => p.id === local.id)?.skipReasoning).toBe(true);
    const claudeId = await api.saveModelProfile({
      name: 'C',
      kind: 'anthropic',
      model: 'claude-opus-5-5',
      dataPolicy: '',
      skipReasoning: true,
    });
    expect((await api.getState()).settings.modelProfiles.find((p) => p.id === claudeId)?.skipReasoning).toBeUndefined();
    await api.saveModelProfile({
      ...local,
      contextWindow: undefined,
      compactPercent: undefined,
      skipReasoning: undefined,
    });
    const cleared = (await api.getState()).settings.modelProfiles.find((p) => p.id === local.id)!;
    expect([cleared.contextWindow, cleared.compactPercent]).toEqual([undefined, undefined]);
    await api.finishWelcome();
    expect((await api.getState()).firstRun).toBe(false);

    // The same data opened again: still done. And a store from before the welcome existed, with a project in it, never sees it.
    delete store.db.settings.onboarded;
    const again = createApi({
      store,
      audit: new AuditLog(path.join(store.dataDir, 'audit.jsonl')),
      secrets: new MemorySecretStore(),
      evidence: new EvidenceStore(store.dataDir, store, new AuditLog(path.join(store.dataDir, 'audit.jsonl'))),
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
    });
    expect((await again.getState()).firstRun).toBe(false);
  });
});

describe('a file that is not in a folder on this computer', () => {
  it('is said to be missing by its place in the folder, not by the full path on this computer', async () => {
    const { FolderDrive } = await import('../src/main/connectors/demo');
    const { tempDir } = await import('./helpers');
    const root = tempDir();
    const drive = new FolderDrive('local', root);
    await expect(drive.stat('/court/Search Warrant.pdf')).rejects.toThrow(
      'There is no file or folder at "/court/Search Warrant.pdf" in this folder.',
    );
    await expect(drive.stat('/court/Search Warrant.pdf')).rejects.not.toThrow(root);
  });
});
