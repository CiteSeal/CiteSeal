import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { apiArgsProblem } from '../src/main/apiArgs';
import { documentPasswords } from '../src/main/passwords';
import { MemorySecretStore } from '../src/main/secrets';
import { describeAudit } from '../src/shared/auditText';
import { fixture } from './helpers';

const locked = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures', 'locked', name));

/** A project on a cloud folder, as its screens see it, with a document saved with a password to open on the drive. */
async function setup(name: string, bytes: Buffer) {
  const fx = fixture();
  const secrets = new MemorySecretStore();
  const api = createApi({
    store: fx.store,
    audit: fx.audit,
    secrets,
    evidence: fx.evidence,
    openUrl: async () => {},
    emit: () => {},
    chooseSavePath: async () => null,
    connectorFor: () => fx.drive,
    publicIp: async () => null,
    clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
  });
  fx.store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'Box', addedBy: 'x', addedAt: '' });
  const project = await api.createProject({ name: 'P', description: '' });
  await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
  const put = async (fileName: string, file: Buffer) => {
    fx.drive.put(`/Case/${fileName}`, file);
    return fx.evidence.acquire({
      projectId: project.id,
      source: fx.store.db.projects.find((p) => p.id === project.id)!.sources[0],
      connector: fx.drive,
      fileRef: `/Case/${fileName}`,
      actor: fx.store.db.workspace.currentMemberId,
    });
  };
  const record = await put(name, bytes);
  const names = {
    evidence: (id: string) => (id === record.id ? name : `the document ${id}`),
    member: (id: string) => (id === fx.store.db.workspace.currentMemberId ? 'Rey Rodrigues' : undefined),
  };
  return { ...fx, api, secrets, project, record, put, names };
}

describe('a document saved with a password to open', () => {
  it('asks for the password on its document screen, and is shown once it is given', async () => {
    const { api, audit, project, record, secrets, names } = await setup('Quarterly.docx', locked('standard.docx'));
    expect(await api.viewDocument(project.id, record.id)).toMatchObject({ kind: 'other', passwordRequired: true });

    // A password that does not open the document is refused, and is not kept.
    await expect(api.unlockDocument(project.id, record.id, 'not-it')).rejects.toThrow(/does not open this document/);
    expect(documentPasswords(secrets, project.id)).toEqual([]);
    expect(await api.viewDocument(project.id, record.id)).toMatchObject({ kind: 'other', passwordRequired: true });

    await api.unlockDocument(project.id, record.id, 'Password1234_');
    const view = await api.viewDocument(project.id, record.id);
    expect(view).toMatchObject({ kind: 'text', unit: 'section' });
    expect(view.passwordRequired).toBeUndefined();
    expect(view.sections!.join('\n')).toMatch(/lorem\s+ipsum/i);
    expect(documentPasswords(secrets, project.id)).toEqual(['Password1234_']);

    // Now that its text is kept, a password is still checked against the document itself.
    await expect(api.unlockDocument(project.id, record.id, 'not-it')).rejects.toThrow(/does not open this document/);
    expect(documentPasswords(secrets, project.id)).toEqual(['Password1234_']);

    // The log says the document was opened with its password, and keeps nothing of the password itself.
    expect(JSON.stringify(audit.readAll())).not.toContain('Password1234_');
    const entries = audit.readAll();
    expect(entries.filter((e) => e.action === 'evidence.unlock')).toMatchObject([
      { projectId: project.id, detail: { evidenceId: record.id, name: 'Quarterly.docx', sha256: record.sha256 } },
    ]);
    expect(
      describeAudit(
        entries.find((e) => e.action === 'evidence.unlock')!,
        names,
      ),
    ).toMatch(
      /^Rey Rodrigues opened .Quarterly\.docx. \(SHA-256 [0-9a-f]+…\) with its password, which is kept for the project on this computer\.$/,
    );
    expect(
      describeAudit(
        entries.find((e) => e.detail.via === 'unlock')!,
        names,
      ),
    ).toMatch(/^Rey Rodrigues opened .Quarterly\.docx. \(to give its password\)/);
  });

  it('opens every document of the project that the kept password opens, without asking again', async () => {
    const { api, evidence, project, record, put, secrets } = await setup('First.docx', locked('standard.docx'));
    const same = await put('Second.docx', locked('standard.docx'));
    const sheet = await put('Ledger.xlsx', locked('agile.xlsx'));
    const another = await put('Old.doc', locked('rc4-binary.doc'));
    // Nothing is kept yet, so each asks.
    expect((await api.viewDocument(project.id, sheet.id)).passwordRequired).toBe(true);
    await expect(evidence.text(same)).rejects.toMatchObject({ password: true });

    await api.unlockDocument(project.id, record.id, 'Password1234_');
    // The kept password is tried wherever a document is read: on the screen, and by search and the assistant.
    expect(await api.viewDocument(project.id, sheet.id)).toMatchObject({ kind: 'text', unit: 'sheet' });
    expect((await evidence.text(same)).pages.join('\n')).toMatch(/lorem\s+ipsum/i);

    // A document the password does not open still asks for its own.
    expect(await api.viewDocument(project.id, another.id)).toMatchObject({ kind: 'other', passwordRequired: true });
    await api.unlockDocument(project.id, another.id, 'tika');
    expect(await api.viewDocument(project.id, another.id)).toMatchObject({ kind: 'text' });
    // It is kept beside the first, and tried first from now on: it has just opened a document.
    expect(documentPasswords(secrets, project.id)).toEqual(['tika', 'Password1234_']);
  });

  it('forgets the passwords with the project', async () => {
    const { api, project, record, secrets } = await setup('Quarterly.docx', locked('standard.docx'));
    await api.unlockDocument(project.id, record.id, 'Password1234_');
    expect(documentPasswords(secrets, project.id)).toHaveLength(1);
    await api.deleteProject(project.id);
    expect(documentPasswords(secrets, project.id)).toEqual([]);
  });

  it('takes a password of 1 to 255 characters, and nothing else', () => {
    expect(apiArgsProblem('unlockDocument', ['p', 'e', 'x'])).toBeNull();
    expect(apiArgsProblem('unlockDocument', ['p', 'e', 'x'.repeat(255)])).toBeNull();
    expect(apiArgsProblem('unlockDocument', ['p', 'e', ''])).not.toBeNull();
    expect(apiArgsProblem('unlockDocument', ['p', 'e', 'x'.repeat(256)])).not.toBeNull();
    expect(apiArgsProblem('unlockDocument', ['p', 'e', 1234])).not.toBeNull();
  });
});
