import { describe, expect, it } from 'vitest';
import { fixture, freshStore, LAPTOP, testApi } from './helpers';

describe('the automated checks', () => {
  const setup = async () => {
    const { store, audit, evidence } = freshStore();
    const fx = fixture();
    fx.drive.put('/Case/a.txt', 'Invoice INV-2041 for 12,500 USD.');
    fx.drive.put('/Case/Sub/b.txt', 'Payment of 12,500 USD against INV-2041.');
    fx.drive.put('/Elsewhere/c.txt', 'Not in the project.');
    const api = testApi({ store, audit, evidence }, fx.drive, {
      clientInfo: () => LAPTOP,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    return { api, store, audit, project, fx };
  };

  it('download every file in a cloud folder, record each, keep its text for search, and then compare them', async () => {
    const { api, store, audit, project, fx } = await setup();
    // Adding a cloud folder downloads nothing on its own.
    expect(store.db.evidence).toEqual([]);
    const report = await api.crossCheckFiles(project.id, { download: true });
    const names = store.db.evidence.filter((e) => !e.derivedFrom).map((e) => e.path);
    expect(names).toEqual(expect.arrayContaining(['/Case/a.txt', '/Case/Sub/b.txt']));
    expect(names).not.toContain('/Elsewhere/c.txt');
    expect(report.fetched).toMatchObject({ read: names.length, unchanged: 0, failed: [], unreachable: [] });
    expect(report.documents).toBe(names.length);
    expect(audit.readAll().filter((e) => e.action === 'evidence.acquire')).toHaveLength(names.length);
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'crosscheck.run',
      detail: { folders: { files: names.length, read: names.length } },
    });
    // The words of a cloud file are now found by the project's own search.
    const found = await api.searchProject(project.id, 'INV-2041');
    expect(found.documents.map((d) => d.name).sort()).toEqual(['a.txt', 'b.txt']);
    // Run again, nothing is downloaded a second time.
    const before = fx.drive.downloads;
    expect((await api.crossCheckFiles(project.id, { download: true })).fetched).toMatchObject({ read: 0 });
    expect(fx.drive.downloads).toBe(before);
  });
});
