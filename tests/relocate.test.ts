// A cloud folder whose documents are now somewhere else: moved within the same account, or the account
// is no longer connected on this computer. Documents are found again by fingerprint, never by name.
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { MemorySecretStore } from '../src/main/secrets';
import type { CloudEntry } from '../src/shared/types';
import { fixture } from './helpers';

const folder = (p: string): CloudEntry => ({ ref: p, kind: 'folder', name: p.split('/').pop()!, path: p });

async function setUp() {
  const fx = fixture();
  const { store, audit, evidence } = fx;
  // The fixture's project is replaced by one made through the API, so the folder is added as a person would.
  store.db.projects = [];
  store.db.chats = [];
  const api = createApi({
    store,
    audit,
    secrets: new MemorySecretStore(),
    evidence,
    openUrl: async () => {},
    emit: () => {},
    chooseSavePath: async () => null,
    connectorFor: () => fx.drive,
    publicIp: async () => null,
    clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
  });
  store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'old@example.test', addedBy: 'x', addedAt: '' });
  const project = await api.createProject({ name: 'Acme', description: '' });
  await api.addSource(project.id, 'conn_1', folder('/Case'));
  const source = store.db.projects[0].sources[0];
  const acquire = (fileRef: string) =>
    evidence.acquire({
      projectId: project.id,
      source,
      connector: fx.drive,
      fileRef,
      actor: store.db.workspace.currentMemberId,
    });
  const contract = await acquire('/Case/contract.txt');
  const notes = await acquire('/Case/notes.md');
  const recorded = { contract: { ...contract }, notes: { ...notes } };
  /** Move every file under one folder to another, as a person reorganizing the drive would. */
  const moveFolder = (from: string, to: string, rename: Record<string, string> = {}) => {
    for (const [p, f] of [...fx.drive.files]) {
      if (!p.startsWith(`${from}/`)) continue;
      fx.drive.files.delete(p);
      const rest = p.slice(from.length);
      fx.drive.files.set(`${to}${rename[rest] ?? rest}`, f);
    }
  };
  return { ...fx, api, project, source, contract, notes, recorded, moveFolder };
}

describe('pointing a cloud folder at its new place', () => {
  it('finds documents moved within the same account by fingerprint, shows the plan, and re-points only on confirm', async () => {
    const t = await setUp();
    // Moved to an archive; the contract renamed; the notes replaced by a different file of the same name.
    t.moveFolder('/Case', '/Archive/2026/Case', { '/contract.txt': '/Signed contract.txt' });
    t.drive.put('/Archive/2026/Case/notes.md', '# Notes\nRewritten later.');
    const target = { connectionId: 'conn_1', root: folder('/Archive/2026/Case') };

    const plan = await t.api.planRelocateSource(t.project.id, t.source.id, target);
    expect(plan.matched).toEqual([
      {
        evidenceId: t.contract.id,
        name: 'contract.txt',
        from: '/Case/contract.txt',
        to: '/Archive/2026/Case/Signed contract.txt',
        same: false,
      },
    ]);
    expect(plan.missing).toEqual([
      { evidenceId: t.notes.id, name: 'notes.md', from: '/Case/notes.md', changed: '/Archive/2026/Case/notes.md' },
    ]);
    // Planning changes nothing.
    expect(t.store.db.evidence.find((e) => e.id === t.contract.id)!.fileRef).toBe('/Case/contract.txt');
    expect(t.store.db.projects[0].sources[0].root?.path).toBe('/Case');

    expect(await t.api.relocateSource(t.project.id, t.source.id, target)).toEqual({ relocated: 1, notFound: 1 });
    const source = t.store.db.projects[0].sources[0];
    expect(source.root?.path).toBe('/Archive/2026/Case');
    const contract = t.store.db.evidence.find((e) => e.id === t.contract.id)!;
    expect(contract).toMatchObject({
      fileRef: '/Archive/2026/Case/Signed contract.txt',
      path: '/Archive/2026/Case/Signed contract.txt',
      sha256: t.recorded.contract.sha256,
      size: t.recorded.contract.size,
      relocatedFrom: { provider: 'box', fileRef: '/Case/contract.txt', path: '/Case/contract.txt' },
    });
    // The changed file is not taken for the document on record.
    const notes = t.store.db.evidence.find((e) => e.id === t.notes.id)!;
    expect(notes).toMatchObject({ fileRef: '/Case/notes.md', sha256: t.recorded.notes.sha256 });
    // The re-pointed document reads, and checks out against its recorded fingerprint.
    t.evidence.releaseWorkingCopies();
    expect((await t.evidence.text(contract)).pages[0]).toContain('renews automatically');

    const log = t.audit.readAll().filter((e) => e.projectId === t.project.id);
    expect(log.find((e) => e.action === 'evidence.relocate')!.detail).toMatchObject({
      evidenceId: t.contract.id,
      sha256: t.recorded.contract.sha256,
      from: { fileRef: '/Case/contract.txt' },
      to: { fileRef: '/Archive/2026/Case/Signed contract.txt' },
    });
    expect(log.find((e) => e.action === 'evidence.not_found')!.detail).toMatchObject({
      evidenceId: t.notes.id,
      changedFile: '/Archive/2026/Case/notes.md',
    });
    expect(log.find((e) => e.action === 'source.relocate')!.detail).toMatchObject({
      sourceId: t.source.id,
      from: { connectionId: 'conn_1', folder: '/Case' },
      to: { connectionId: 'conn_1', folder: '/Archive/2026/Case' },
      relocated: 1,
      notFound: 1,
    });
    expect((await t.api.verifyAudit()).ok).toBe(true);
  });

  it('re-points a folder whose account is no longer connected to a new connection and folder', async () => {
    const t = await setUp();
    // Signed out on this computer; signed in again, which made a new connection.
    t.store.db.connections = [{ id: 'conn_2', provider: 'box', label: 'new@example.test', addedBy: 'x', addedAt: '' }];
    t.evidence.releaseWorkingCopies();
    t.moveFolder('/Case', '/Shared/Case');
    const target = { connectionId: 'conn_2', root: folder('/Shared/Case') };

    const plan = await t.api.planRelocateSource(t.project.id, t.source.id, target);
    expect(plan.matched.map((m) => m.name).sort()).toEqual(['contract.txt', 'notes.md']);
    expect(plan.missing).toEqual([]);

    await t.api.relocateSource(t.project.id, t.source.id, target);
    expect(t.store.db.projects[0].sources[0]).toMatchObject({ connectionId: 'conn_2', root: { path: '/Shared/Case' } });
    for (const id of [t.contract.id, t.notes.id]) {
      const rec = t.store.db.evidence.find((e) => e.id === id)!;
      expect(rec.path.startsWith('/Shared/Case/')).toBe(true);
    }
    expect(t.store.db.evidence.map((e) => e.sha256).sort()).toEqual(
      [t.recorded.contract.sha256, t.recorded.notes.sha256].sort(),
    );
    const entry = t.audit.readAll().find((e) => e.action === 'source.relocate')!;
    expect(entry.detail).toMatchObject({
      from: { connectionId: 'conn_1', account: null, folder: '/Case' },
      to: { connectionId: 'conn_2', account: 'new@example.test', folder: '/Shared/Case' },
      relocated: 2,
    });
  });

  it('changes nothing when no document on record is in the folder chosen, or the account is another provider', async () => {
    const t = await setUp();
    t.drive.put('/Elsewhere/unrelated.txt', 'nothing to do with the case');
    await expect(
      t.api.relocateSource(t.project.id, t.source.id, { connectionId: 'conn_1', root: folder('/Elsewhere') }),
    ).rejects.toThrow(/None of the documents on record were found/);
    expect(t.store.db.projects[0].sources[0].root?.path).toBe('/Case');

    t.store.db.connections.push({ id: 'conn_d', provider: 'dropbox', label: 'd', addedBy: 'x', addedAt: '' });
    await expect(
      t.api.planRelocateSource(t.project.id, t.source.id, { connectionId: 'conn_d', root: null }),
    ).rejects.toThrow(/Choose a folder in Box/);
    expect(t.audit.readAll().some((e) => e.action === 'source.relocate')).toBe(false);
  });
});
