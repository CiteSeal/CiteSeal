import { describe, expect, it } from 'vitest';
import { fileKey } from '../src/main/fileindex';
import { textCopiesIn } from '../src/main/textCopies';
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
    return { api, store, audit, evidence, project, fx };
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

  it("does not list a folder's own text copy of a document as a version of it", async () => {
    const { api, store, evidence, project, fx } = await setup();
    const words =
      'The complaint alleges that the defendant entered the premises on the night in question and removed the items listed in the schedule below. '.repeat(
        2,
      );
    fx.drive.put('/Case/complaint.md', words);
    fx.drive.put('/Case/complaint.txt', words.replace('defendant', 'defendent'));
    const report = await api.crossCheckFiles(project.id, { download: true });
    // The two share most of their wording, but the .txt is someone else's reading of the .md, not a draft of it.
    expect(report.versions).toEqual([]);
    // The Files tab's pairing is what kept it out.
    const copies = textCopiesIn(store.db, evidence, project.id);
    expect(copies).toHaveLength(1);
    const nameOf = (key: string) => store.db.evidence.find((e) => fileKey(e.sourceId, e.fileRef) === key)?.name;
    expect(nameOf(copies[0].copy)).toBe('complaint.txt');
    expect(nameOf(copies[0].of)).toBe('complaint.md');
  });
});
