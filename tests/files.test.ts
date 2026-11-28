import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore, IntegrityError } from '../src/main/evidence';
import { extractPages, looksLikeText } from '../src/main/extract';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { fixture, tempDir } from './helpers';

describe('reading documents without keeping copies', () => {
  const streaming = () => {
    const fx = fixture();
    fx.evidence.keepCopies = () => false;
    fx.evidence.resolve = () => ({ connector: fx.drive });
    const acquire = (p: string) => fx.evidence.acquire({ projectId: fx.project.id, source: fx.source, connector: fx.drive, fileRef: p, actor: 'mem_1' });
    const onDisk = () => fs.readdirSync(fx.dir, { recursive: true }).map(String).filter((f) => /evidence/.test(f) && !/evidence(-working)?$/.test(f));
    return { ...fx, acquire, onDisk };
  };

  it('holds a document only while it is being read, then fetches and checks it again', async () => {
    const fx = streaming();
    const rec = await fx.acquire('/Case/contract.txt');
    expect(fx.evidence.isKept(rec)).toBe(false);
    expect((await fx.evidence.text(rec)).pages[0]).toContain('renews automatically');
    expect(fx.onDisk().length).toBeGreaterThan(0);

    fx.evidence.releaseWorkingCopies();
    expect(fx.onDisk()).toEqual([]);
    expect(fx.evidence.hasCopy(rec)).toBe(false);

    // Needed again: read from the source, same fingerprint, same record.
    const before = fx.drive.downloads;
    expect((await fx.evidence.text(rec)).pages[0]).toContain('renews automatically');
    expect(fx.drive.downloads).toBe(before + 1);
    expect(await fx.acquire('/Case/contract.txt')).toMatchObject({ id: rec.id });
    expect(fx.store.db.evidence).toHaveLength(1);
    expect(await fx.evidence.verifyAll(fx.project.id)).toEqual({ checked: 1, failed: [], unreachable: 0 });
  });

  it('refuses to read past a file that changed at its source, and says so in the log', async () => {
    const fx = streaming();
    const rec = await fx.acquire('/Case/contract.txt');
    fx.evidence.releaseWorkingCopies();
    // Same version label, different bytes: the worst case, a silent change.
    fx.drive.files.get('/Case/contract.txt')!.bytes = Buffer.from('This Agreement renews automatically for successive five-year terms.');
    await expect(fx.evidence.text(rec)).rejects.toThrow(IntegrityError);
    await expect(fx.evidence.text(rec)).rejects.toThrow(/changed at its source/);
    expect(fx.audit.readAll().some((e) => e.action === 'evidence.changed_at_source' && e.detail.evidenceId === rec.id)).toBe(true);
    expect(await fx.evidence.verifyAll(fx.project.id)).toMatchObject({ checked: 1, failed: [rec.id] });
    // Opening it again records what is there now as a new record; the old one stands.
    const again = await fx.acquire('/Case/contract.txt');
    expect(again.id).not.toBe(rec.id);
    expect(fx.store.db.evidence).toHaveLength(2);
  });

  it('keeps sealed copies when asked to, and counts what it cannot reach', async () => {
    const fx = streaming();
    fx.evidence.keepCopies = () => true;
    const kept = await fx.acquire('/Case/contract.txt');
    fx.evidence.releaseWorkingCopies();
    expect([fx.evidence.isKept(kept), fx.evidence.hasCopy(kept)]).toEqual([true, true]);
    fx.evidence.keepCopies = () => false;
    await fx.acquire('/Case/notes.md');
    fx.evidence.releaseWorkingCopies();
    fx.evidence.resolve = () => null;
    expect(await fx.evidence.verifyAll(fx.project.id)).toEqual({ checked: 1, failed: [], unreachable: 1 });
  });

  it('starts with nothing left over from an earlier run', () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, 'evidence-working'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'evidence-working', 'leftover'), 'x');
    const store = new Store(dir);
    void new EvidenceStore(dir, store, new AuditLog(path.join(dir, 'audit.jsonl')));
    expect(fs.readdirSync(path.join(dir, 'evidence-working'))).toEqual([]);
  });
});

describe('text in any plain-text file', () => {
  it('reads scripts and source code, and still refuses binaries', async () => {
    const script = Buffer.from('#!/usr/bin/env python3\nimport sys\nprint("unlock", sys.argv[1])\n');
    expect(looksLikeText(script)).toBe(true);
    expect((await extractPages(script, 'unlock_bootloader.py')).pages[0]).toContain('print("unlock"');
    expect((await extractPages(Buffer.from('fastboot oem unlock\n'), 'flash.sh')).unit).toBe('section');
    expect((await extractPages(Buffer.from('package x;\nclass A {}\n'), 'A.java')).pages[0]).toContain('class A');
    const binary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 1, 2, 3, 0xff, 0xfe]);
    expect(looksLikeText(binary)).toBe(false);
    await expect(extractPages(binary, 'boot.img')).rejects.toThrow(/not supported/);
  });
});

describe('labels, links and uploaded files', () => {
  const setup = () => {
    const fx = fixture();
    const tools = createTools({
      project: fx.project, chatId: 'chat_1', memberId: 'mem_1', modelLabel: 'test / model', store: fx.store,
      evidence: fx.evidence, audit: fx.audit, connectorFor: () => fx.drive,
    });
    const run = async (name: string, input: unknown) => JSON.parse(await tools.find((t) => t.spec.name === name)!.execute(input)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    return { ...fx, run };
  };

  it('lets the reviewer label files with a category, tags and the date they were written', async () => {
    const { run, store, audit } = setup();
    const out = await run('label_files', { files: [
      { source_id: 'src_1', file_id: '/Case/contract.txt', category: 'Contract', add_tags: ['English', ' renewal '], authored_date: '2024-03-14', authored_basis: 'signing date on the last page' },
      { source_id: 'src_1', file_id: '/Case/notes.md', category: 'notes', add_tags: ['english'], authored_date: '14 March 2024' },
      { source_id: 'src_1', file_id: '/Private/secret.txt', category: 'x' },
    ] });
    expect(out.labelled).toEqual([{ path: '/Case/contract.txt', category: 'contract', tags: ['english', 'renewal'], authored_date: '2024-03-14' }]);
    // A date it cannot place, and a file outside the project's folder, are refused one by one.
    expect(out.not_labelled).toHaveLength(2);
    expect(out.not_labelled.join(' ')).toMatch(/not a date/);
    expect(out.not_labelled.join(' ')).toMatch(/outside the folder/);
    expect(store.db.fileNotes).toHaveLength(1);
    expect(audit.readAll().filter((e) => e.action === 'file.label')).toHaveLength(1);

    await run('label_files', { files: [{ source_id: 'src_1', file_id: '/Case/contract.txt', remove_tags: ['renewal'], add_tags: ['signed'] }] });
    expect(store.db.fileNotes[0]).toMatchObject({ category: 'contract', tags: ['english', 'signed'], authoredAt: '2024-03-14', authoredBasis: 'signing date on the last page' });
  });

  it('records how two files relate, once, and lists it back', async () => {
    const { run, store } = setup();
    const link = { from: { source_id: 'src_1', file_id: '/Case/notes.md' }, to: { source_id: 'src_1', file_id: '/Case/contract.txt' }, relation: 'refers to', note: 'Notes quote clause 4.' };
    const first = await run('link_files', link);
    expect((await run('link_files', link)).link_id).toBe(first.link_id);
    expect(store.db.fileLinks).toHaveLength(1);
    await expect(run('link_files', { ...link, to: link.from })).rejects.toThrow(/itself/);
    const listed = await run('list_file_labels', {});
    expect(listed.links).toEqual([{ from: '/Case/notes.md', relation: 'refers to', to: '/Case/contract.txt', note: 'Notes quote clause 4.' }]);
    expect(listed.files.map((f: { path: string }) => f.path).sort()).toEqual(['/Case/contract.txt', '/Case/notes.md']);
  });

  it('adds files from this computer to a project as their own source, edits labels by hand, and switches a review to another model', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const outside = tempDir();
    fs.writeFileSync(path.join(outside, 'memo.txt'), 'Meeting moved to 14 March.');
    const picked: { files: string[] } = { files: [] };
    const api = createApi({
      store, audit, secrets: new MemorySecretStore(), evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {}, emit: () => {}, chooseSavePath: async () => null, chooseFiles: async () => picked.files,
    });
    const project = await api.createProject({ name: 'Uploads', description: '' });
    expect(await api.uploadFiles(project.id)).toEqual([]);
    picked.files = [path.join(outside, 'memo.txt')];
    expect(await api.uploadFiles(project.id)).toEqual(['memo.txt']);
    expect(await api.uploadFiles(project.id)).toEqual(['memo (2).txt']);
    const [source] = (await api.getState()).projects[0].sources;
    expect(source).toMatchObject({ provider: 'local', uploads: true });
    expect(source.localPath!.startsWith(fs.realpathSync(dir))).toBe(true);
    expect((await api.listCloudFolder(source.connectionId, null)).entries.map((e) => e.name)).toEqual(['memo (2).txt', 'memo.txt']);
    await expect(api.removeSource(project.id, source.id)).rejects.toThrow(/stay with the project/);
    expect(audit.readAll().filter((e) => e.action === 'upload.add')).toHaveLength(2);

    // Labels made by the reviewer can be corrected by a person.
    const { noteFile } = await import('../src/main/fileindex');
    noteFile(store, audit, 'agent:x', store.db.projects[0], { sourceId: source.id, entry: { ref: '/memo.txt', name: 'memo.txt', path: '/memo.txt' } }, { category: 'memo', addTags: ['draft'] });
    const key = (await api.listFileIndex(project.id)).files[0].key;
    await api.saveFileNote(project.id, key, { tags: ['final'], authoredAt: '2024-03', category: '' });
    expect((await api.listFileIndex(project.id)).files[0]).toMatchObject({ tags: ['final'], authoredAt: '2024-03' });
    expect((await api.listFileIndex(project.id)).files[0].category).toBeUndefined();

    const first = store.db.settings.modelProfiles[0].id;
    const second = await api.saveModelProfile({ name: 'Local', kind: 'openai-compatible', model: 'llama', baseUrl: 'http://localhost:11434/v1', dataPolicy: '' });
    const chat = await api.createChat(project.id, first);
    await api.setChatModel(chat.id, second);
    expect(await api.getChat(chat.id)).toMatchObject({ modelProfileId: second, modelLabel: 'Local · llama' });
    expect(audit.readAll().find((e) => e.action === 'chat.model')?.detail).toMatchObject({ profile: 'Local', access: 'private' });
  });
});

describe('choosing among a provider\'s models', () => {
  it('lists what each provider offers, leaves out models that cannot hold a conversation, and runs a review on the one picked', async () => {
    const { vi } = await import('vitest');
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      asked.push(url);
      if (url.startsWith('http://localhost:11434')) return new Response(JSON.stringify({ data: [{ id: 'llama-big' }, { id: 'nomic-embed-text' }, { id: 'llama-small' }, { id: 'whisper-large' }] }));
      return new Response('nope', { status: 500 });
    }));
    const used: string[] = [];
    const fx = fixture();
    const api = createApi({
      store, audit, secrets: new MemorySecretStore(), evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {}, emit: () => {}, chooseSavePath: async () => null, connectorFor: () => fx.drive, publicIp: async () => null,
      modelProviderFor: (profile) => ({ async run() { used.push(profile.model); return { text: 'ok', toolCalls: [], stop: 'end', servedModel: profile.model }; } }),
    });
    const local = await api.saveModelProfile({ name: 'Ollama', kind: 'openai-compatible', model: 'llama-small', baseUrl: 'http://localhost:11434/v1', dataPolicy: '' });
    const broken = await api.saveModelProfile({ name: 'Gateway', kind: 'openai-compatible', model: 'house-model', baseUrl: 'http://10.0.0.5:9/v1', dataPolicy: '' });
    const claude = store.db.settings.modelProfiles[0].id;

    const offered = Object.fromEntries((await api.listProviderModels()).map((o) => [o.profileId, o]));
    // The profile's own model first; embedding and speech models are not offered.
    expect(offered[local].models).toEqual(['llama-small', 'llama-big']);
    // A provider that cannot be asked still offers the model it was set up with, and says why.
    expect(offered[broken]).toMatchObject({ models: ['house-model'] });
    expect(offered[broken].error).toMatch(/500/);
    // No key for Claude on this computer: nothing is asked of it.
    expect(offered[claude].models).toEqual(['claude-opus-5-5']);
    expect(asked.some((u) => u.includes('anthropic'))).toBe(false);
    // A good list is remembered; a failure is asked again.
    await api.listProviderModels();
    expect(asked.filter((u) => u.startsWith('http://localhost:11434'))).toHaveLength(1);
    expect(asked.filter((u) => u.startsWith('http://10.0.0.5'))).toHaveLength(2);

    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const chat = await api.createChat(project.id, local, 'llama-big');
    expect(chat).toMatchObject({ modelId: 'llama-big', modelLabel: 'Ollama · llama-big' });
    const done = async () => { for (let i = 0; i < 200 && used.length === 0; i++) await new Promise((r) => setTimeout(r, 5)); await new Promise((r) => setTimeout(r, 30)); };
    await api.sendMessage(chat.id, 'hello');
    await done();
    expect(used).toEqual(['llama-big']);
    expect(audit.readAll().find((e) => e.action === 'model.request')?.detail).toMatchObject({ requestedModel: 'llama-big', profile: 'Ollama' });
    // Back to the profile's own model: no override is kept.
    await api.setChatModel(chat.id, local, 'llama-small');
    expect((await api.getChat(chat.id)).modelId).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
