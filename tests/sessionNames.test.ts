import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { fixture, tempDir } from './helpers';

describe('renaming and archiving a session', () => {
  async function setup() {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const fx = fixture();
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
    });
    const profile = await api.saveModelProfile({
      name: 'Local',
      kind: 'openai-compatible',
      model: 'm',
      baseUrl: 'http://localhost:11434/v1',
      dataPolicy: '',
    });
    const project = await api.createProject({ name: 'P', description: '' });
    const chat = await api.createChat(project.id, profile);
    return { api, audit, project, chat };
  }

  it('renames a session, trimmed, and logs the old and new names', async () => {
    const { api, audit, project, chat } = await setup();
    await api.renameChat(chat.id, '  Timeline   of events ');
    expect((await api.listChats(project.id))[0].title).toBe('Timeline of events');
    const entry = audit.readAll().find((e) => e.action === 'chat.rename');
    expect(entry?.detail).toMatchObject({ from: 'New session', to: 'Timeline of events' });
  });

  it('refuses an empty or overlong name', async () => {
    const { api, chat } = await setup();
    await expect(api.renameChat(chat.id, '   ')).rejects.toThrow('Give the session a name.');
    await expect(api.renameChat(chat.id, 'x'.repeat(121))).rejects.toThrow('120 characters');
  });

  it('archives a session and brings it back, keeping it in the list marked', async () => {
    const { api, audit, project, chat } = await setup();
    await api.setChatArchived(chat.id, true);
    expect((await api.listChats(project.id))[0].archived).toBe(true);
    await api.setChatArchived(chat.id, false);
    expect((await api.listChats(project.id))[0].archived).toBeUndefined();
    expect(audit.readAll().map((e) => e.action)).toEqual(expect.arrayContaining(['chat.archive', 'chat.unarchive']));
  });
});
