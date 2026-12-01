import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { tempDir } from './helpers';

const onDisk = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));

describe('saving the database', () => {
  it('writes changes made together once, right after them', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    await new Promise((r) => setImmediate(r));
    const writes: string[] = [];
    const spy = fs.renameSync;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { writes.push(String(to)); spy(from, to); }) as typeof fs.renameSync;
    try {
      store.db.workspace.name = 'One';
      store.save();
      store.db.workspace.name = 'Two';
      store.save();
      expect(onDisk(dir).workspace.name).not.toBe('Two');
      await new Promise((r) => setImmediate(r));
    } finally {
      fs.renameSync = spy;
    }
    expect(writes.filter((f) => f.endsWith('db.json'))).toHaveLength(1);
    expect(onDisk(dir).workspace.name).toBe('Two');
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
});
