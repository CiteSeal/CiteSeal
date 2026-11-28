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
  const api = createApi({
    store, audit, secrets: new MemorySecretStore(), evidence: new EvidenceStore(dir, store, audit),
    openUrl: async () => {}, emit: () => {}, chooseSavePath: async () => null, chooseFolder: async () => picked.folder,
  });
  return { api, store, audit, picked };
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
    expect(audit.readAll().find((e) => e.action === 'source.add')?.detail).toMatchObject({ provider: 'local', folder: docs });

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
