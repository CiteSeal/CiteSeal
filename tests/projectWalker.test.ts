import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProjectWalker } from '../src/main/api/projectFiles';
import { createConnector } from '../src/main/connectors';
import type { FetchLike } from '../src/main/connectors/types';
import { aroundDerived } from '../src/main/connectors/derived';
import type { Connector } from '../src/main/connectors';
import { Store } from '../src/main/store';
import type { CloudEntry, Project } from '../src/shared/types';

const root: CloudEntry = { ref: 'id:root', kind: 'folder', name: 'Case', path: '/Case' };
const project = {
  id: 'proj_1',
  sources: [{ id: 'src_1', connectionId: 'conn_1', provider: 'dropbox', root }],
} as unknown as Project;
const file = (name: string, dir = '/Case'): CloudEntry => ({
  ref: `id:${name}`,
  kind: 'file',
  name,
  path: `${dir}/${name}`,
  size: 3,
});

/** A drive of folders, each listed with a request of its own; `calls` counts them. */
function drive(tree: Record<string, CloudEntry[]>) {
  const calls: string[] = [];
  let down = false;
  const connector = {
    provider: 'dropbox',
    async list(folder: CloudEntry | null) {
      calls.push(folder?.path ?? '/');
      if (down) throw new Error('offline');
      return { entries: tree[folder?.path ?? '/'] ?? [] };
    },
    within: () => true,
  } as unknown as Connector;
  return { connector, calls, tree, fail: (on: boolean) => (down = on) };
}

const dirs: string[] = [];
const store = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walker-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const keptIn = (s: Store) => ({
  get: <T>(key: string) => s.kept<T>(key),
  set: (key: string, v: unknown) => s.keep(key, v),
});

describe("a project's folder listing, kept between runs of the app", () => {
  const tree = () => ({
    '/Case': [file('a.pdf'), { ref: 'id:sub', kind: 'folder', name: 'Sub', path: '/Case/Sub' } as CloudEntry],
    '/Case/Sub': [file('b.pdf', '/Case/Sub')],
  });

  it('is shown at once the first time it is asked for after a start, and found again behind the screen', async () => {
    const dir = store();
    const d = drive(tree());
    // The first run: nothing kept, so the folders are walked and the look waits for it.
    const first = new Store(dir);
    const run1 = createProjectWalker({
      deps: { refresh: 'background' } as never,
      connectorFor: () => d.connector,
      kept: keptIn(first),
    });
    expect((await run1.folderContents(project)).files.map((f) => f.name)).toEqual(['a.pdf', 'b.pdf']);
    expect(d.calls).toHaveLength(2);
    first.flush();

    // The app starts again; a file has been added since. The look does not wait for the folders.
    d.tree['/Case'].push(file('c.pdf'));
    d.calls.length = 0;
    const changed: unknown[] = [];
    const run2 = createProjectWalker({
      deps: { refresh: 'background', changed: (c: unknown) => changed.push(c) } as never,
      connectorFor: () => d.connector,
      kept: keptIn(new Store(dir)),
    });
    const shown = await run2.folderContents(project);
    expect(shown.files.map((f) => [f.name, f.size])).toEqual([
      ['a.pdf', 3],
      ['b.pdf', 3],
    ]);
    // Behind the screen the folders are walked, and the screen is told what changed.
    await expect.poll(() => changed).toEqual([{ scope: 'files', projectId: 'proj_1' }]);
    expect((await run2.folderContents(project)).files.map((f) => f.path)).toEqual([
      '/Case/a.pdf',
      '/Case/c.pdf',
      '/Case/Sub/b.pdf',
    ]);
  });

  it('is not used for other folders than it was made from, nor after it is forgotten', async () => {
    const dir = store();
    const d = drive(tree());
    const s = new Store(dir);
    const walker = () =>
      createProjectWalker({
        deps: { refresh: 'background' } as never,
        connectorFor: () => d.connector,
        kept: keptIn(s),
      });
    await walker().folderContents(project);

    d.calls.length = 0;
    const moved = { ...project, sources: [{ ...project.sources[0], id: 'src_2' }] } as Project;
    await walker().folderContents(moved);
    expect(d.calls.length).toBe(2);

    await walker().folderContents(project);
    const again = walker();
    again.forget(project.id);
    d.calls.length = 0;
    await again.folderContents(project);
    expect(d.calls.length).toBe(2);
  });

  it('is not replaced by a listing that could not reach a folder', async () => {
    const dir = store();
    const d = drive(tree());
    const s = new Store(dir);
    const walker = () =>
      createProjectWalker({ deps: { refresh: 'wait' } as never, connectorFor: () => d.connector, kept: keptIn(s) });
    await walker().folderContents(project);
    d.fail(true);
    expect((await walker().folderContents(project)).unreachable).toHaveLength(1);
    expect(s.kept<{ files: unknown[] }>('files:proj_1')!.files).toHaveLength(2);
  });
});

describe('a Dropbox folder', () => {
  it('is listed whole in one listing, however many folders are in it, without the app’s own folder', async () => {
    const bodies: unknown[] = [];
    const base: FetchLike = async (url, init) => {
      bodies.push([url.split('/2')[1], JSON.parse(String(init?.body))]);
      const more = url.endsWith('/continue');
      return Response.json({
        has_more: !more,
        cursor: 'c1',
        entries: more
          ? [{ '.tag': 'file', id: 'id:b', name: 'b.pdf', path_display: '/Case/Sub/Deep/b.pdf', size: 2 }]
          : [
              { '.tag': 'folder', id: 'id:sub', name: 'Sub', path_display: '/Case/Sub' },
              { '.tag': 'file', id: 'id:a', name: 'a.pdf', path_display: '/Case/a.pdf', size: 1 },
              { '.tag': 'deleted', name: 'gone.pdf', path_display: '/Case/gone.pdf' },
            ],
      });
    };
    const dbx = aroundDerived(createConnector('dropbox', async () => 'token', base));
    const walker = createProjectWalker({ deps: { refresh: 'wait' } as never, connectorFor: () => dbx });
    const found = await walker.folderContents(project);
    expect(found.files.map((f) => [f.path, f.size])).toEqual([
      ['/Case/a.pdf', 1],
      ['/Case/Sub/Deep/b.pdf', 2],
    ]);
    expect(bodies).toEqual([
      ['/files/list_folder', { path: 'id:root', recursive: true, limit: 2000 }],
      ['/files/list_folder/continue', { cursor: 'c1' }],
    ]);
  });
});
