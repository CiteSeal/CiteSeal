import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { tempDir } from './helpers';

/** What another reader of the file sees: the store as it was last written. */
const onDisk = (dir: string) => new Store(dir).db;
const rows = (dir: string) =>
  new DatabaseSync(path.join(dir, 'citeseal.db'))
    .prepare('SELECT kind, id, pos FROM item ORDER BY kind, pos')
    .all() as { kind: string; id: string; pos: number }[];

describe('saving the database', () => {
  it('writes changes made together once, right after them', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    store.db.workspace.name = 'One';
    store.save();
    store.db.workspace.name = 'Two';
    store.save();
    const reader = new DatabaseSync(path.join(dir, 'citeseal.db'));
    const name = () =>
      JSON.parse((reader.prepare("SELECT json FROM value WHERE key = 'workspace'").get() as { json: string }).json)
        .name;
    expect(name()).not.toBe('Two');
    await new Promise((r) => setImmediate(r));
    expect(name()).toBe('Two');
  });

  it('writes pending changes at once when asked, as on quit, and before another store reads them', () => {
    const dir = tempDir();
    const store = new Store(dir);
    store.db.workspace.name = 'Pending';
    store.save();
    Store.flushAll();
    expect(onDisk(dir).workspace.name).toBe('Pending');
    store.db.workspace.name = 'Read by the next store';
    store.save();
    expect(new Store(dir).db.workspace.name).toBe('Read by the next store');
  });

  it('keeps each list as rows, in order, and drops what was removed', () => {
    const dir = tempDir();
    const store = new Store(dir);
    const link = (id: string) =>
      ({ id, projectId: 'p', from: 'a', to: 'b', relation: 'cites', by: 'm', at: '' }) as never;
    store.db.fileLinks.push(link('l1'), link('l2'), link('l3'));
    store.save();
    Store.flushAll();
    expect(
      rows(dir)
        .filter((r) => r.kind === 'fileLinks')
        .map((r) => r.id),
    ).toEqual(['l1', 'l2', 'l3']);
    // Moved to the end and one removed, as the app does when it replaces an item.
    store.db.fileLinks = [store.db.fileLinks[1], store.db.fileLinks[0]];
    store.save();
    Store.flushAll();
    expect(onDisk(dir).fileLinks.map((l) => l.id)).toEqual(['l2', 'l1']);
    expect(
      rows(dir)
        .filter((r) => r.kind === 'fileLinks')
        .map((r) => r.id),
    ).toEqual(['l2', 'l1']);
    // File labels are kept by their key, which is what identifies them.
    store.db.fileNotes.push({
      key: 'src:1',
      projectId: 'p',
      sourceId: 'src',
      ref: '1',
      name: 'a.pdf',
      path: '/a.pdf',
      tags: [],
    } as never);
    store.save();
    Store.flushAll();
    expect(
      rows(dir)
        .filter((r) => r.kind === 'fileNotes')
        .map((r) => r.id),
    ).toEqual(['src:1']);
  });

  it('imports a db.json from an earlier version once, and keeps it beside the new file', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'db.json'),
      JSON.stringify({
        workspace: {
          name: 'Earlier',
          members: [{ id: 'm1', name: 'Olive', email: '', role: 'owner' }],
          currentMemberId: 'm1',
        },
        findings: [{ id: 'f1', title: 'Kept' }],
      }),
    );
    const store = new Store(dir);
    expect(store.db.workspace.name).toBe('Earlier');
    expect(store.db.findings.map((f) => f.title)).toEqual(['Kept']);
    expect(fs.existsSync(path.join(dir, 'db.json'))).toBe(false);
    expect(fs.readdirSync(dir).some((f) => f.startsWith('db.json.imported-'))).toBe(true);
    // Not imported again: the database is what is read from now on.
    store.db.findings[0].title = 'Changed';
    store.save();
    Store.flushAll();
    expect(new Store(dir).db.findings[0].title).toBe('Changed');
  });
});
