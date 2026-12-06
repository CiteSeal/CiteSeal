import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore, IntegrityError } from '../src/main/evidence';
import { extractPages, looksLikeText } from '../src/main/extract';
import { createFullText } from '../src/main/fullText';
import { readWorkbook } from '../src/main/spreadsheet';
import { createSearch } from '../src/main/search';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import { mentionOf } from '../src/shared/mentions';
import { fixture, tempDir } from './helpers';
import type { AgentEvent } from '../src/shared/types';

describe('reading documents without keeping copies', () => {
  const streaming = () => {
    const fx = fixture();
    fx.evidence.keepCopies = () => false;
    fx.evidence.resolve = () => ({ connector: fx.drive });
    const acquire = (p: string) =>
      fx.evidence.acquire({
        projectId: fx.project.id,
        source: fx.source,
        connector: fx.drive,
        fileRef: p,
        actor: 'mem_1',
      });
    const onDisk = () =>
      fs
        .readdirSync(fx.dir, { recursive: true })
        .map(String)
        .filter((f) => /evidence/.test(f) && !/evidence(-working)?$/.test(f));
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

  it('keeps a document while it is open on screen, and lets it go when it is closed', async () => {
    const fx = streaming();
    const rec = await fx.acquire('/Case/contract.txt');
    await fx.evidence.text(rec);
    fx.evidence.hold(rec, true);
    fx.evidence.releaseWorkingCopies();
    // Open on screen: reading it again does not fetch it from its source.
    const before = fx.drive.downloads;
    expect((await fx.evidence.text(rec)).pages[0]).toContain('renews automatically');
    expect(fx.evidence.hasCopy(rec)).toBe(true);
    expect(fx.drive.downloads).toBe(before);
    // Closed: gone with the other working copies, once the short grace for the next screen has passed.
    fx.evidence.hold(rec, false);
    fx.evidence.graceMs = 0;
    fx.evidence.hold(rec, true);
    fx.evidence.hold(rec, false);
    fx.evidence.releaseWorkingCopies();
    expect(fx.onDisk()).toEqual([]);
    // One just fetched for a screen about to open it survives a release in between.
    await fx.evidence.ensure(rec);
    fx.evidence.holdBriefly(rec);
    fx.evidence.releaseWorkingCopies();
    expect(fx.evidence.hasCopy(rec)).toBe(true);
  });

  it('lets a closed document go only after a short grace, so moving between screens on it does not read it again', async () => {
    vi.useFakeTimers();
    try {
      const fx = streaming();
      const released = vi.fn(() => fx.evidence.releaseWorkingCopies());
      fx.evidence.afterGrace = released;
      const rec = await fx.acquire('/Case/contract.txt');
      await fx.evidence.text(rec);
      fx.evidence.hold(rec, true);
      // The screen closes, and the next one on the same document opens a moment later.
      fx.evidence.hold(rec, false);
      fx.evidence.releaseWorkingCopies();
      expect(fx.evidence.hasCopy(rec)).toBe(true);
      const before = fx.drive.downloads;
      fx.evidence.hold(rec, true);
      vi.advanceTimersByTime(fx.evidence.graceMs + 100);
      expect(fx.evidence.hasCopy(rec)).toBe(true);
      expect(fx.drive.downloads).toBe(before);
      // Closed with nothing opening after: gone when the grace ends, on its own.
      fx.evidence.hold(rec, false);
      vi.advanceTimersByTime(fx.evidence.graceMs - 100);
      expect(fx.evidence.hasCopy(rec)).toBe(true);
      vi.advanceTimersByTime(200);
      expect(fx.evidence.hasCopy(rec)).toBe(false);
      expect(fx.onDisk()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses to read past a file that changed at its source, and says so in the log', async () => {
    const fx = streaming();
    const rec = await fx.acquire('/Case/contract.txt');
    fx.evidence.releaseWorkingCopies();
    // Same version label, different bytes: the worst case, a silent change.
    fx.drive.files.get('/Case/contract.txt')!.bytes = Buffer.from(
      'This Agreement renews automatically for successive five-year terms.',
    );
    await expect(fx.evidence.text(rec)).rejects.toThrow(IntegrityError);
    await expect(fx.evidence.text(rec)).rejects.toThrow(/changed at its source/);
    expect(
      fx.audit.readAll().some((e) => e.action === 'evidence.changed_at_source' && e.detail.evidenceId === rec.id),
    ).toBe(true);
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
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
    });
    const run = async (name: string, input: unknown) =>
      JSON.parse(await tools.find((t) => t.spec.name === name)!.execute(input)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the JSON reply is read loosely by the test
    return { ...fx, run };
  };

  it('refuses to label or link a folder, which would be listed as a file that cannot be opened', async () => {
    const { run, drive, store } = setup();
    drive.put('/Case/Letters/reply.txt', 'Dear Sir');
    const out = await run('label_files', {
      files: [{ source_id: 'src_1', file_id: '/Case/Letters', title: 'Letters' }],
    });
    expect(out.labeled).toEqual([]);
    expect(out.not_labeled[0]).toMatch(/is a folder\. Labels and links are for files/);
    expect(store.db.fileNotes).toEqual([]);
    await expect(
      run('link_files', {
        from: { source_id: 'src_1', file_id: '/Case/Letters' },
        to: { source_id: 'src_1', file_id: '/Case/contract.txt' },
        relation: 'contains',
      }),
    ).rejects.toThrow(/is a folder/);
  });

  it('lets the reviewer label files with a category, tags and the date they were written', async () => {
    const { run, store, audit } = setup();
    const out = await run('label_files', {
      files: [
        {
          source_id: 'src_1',
          file_id: '/Case/contract.txt',
          category: 'Contract',
          add_tags: ['English', ' renewal '],
          authored_date: '2024-03-14',
          authored_basis: 'signing date on the last page',
        },
        {
          source_id: 'src_1',
          file_id: '/Case/notes.md',
          category: 'notes',
          add_tags: ['english'],
          authored_date: '14 March 2024',
        },
        { source_id: 'src_1', file_id: '/Private/secret.txt', category: 'x' },
      ],
    });
    expect(out.labeled).toEqual([
      { path: '/Case/contract.txt', category: 'contract', tags: ['english', 'renewal'], authored_date: '2024-03-14' },
    ]);
    // A date it cannot place, and a file outside the project's folder, are refused one by one.
    expect(out.not_labeled).toHaveLength(2);
    expect(out.not_labeled.join(' ')).toMatch(/not a date/);
    expect(out.not_labeled.join(' ')).toMatch(/outside the folder/);
    expect(store.db.fileNotes).toHaveLength(1);
    expect(audit.readAll().filter((e) => e.action === 'file.label')).toHaveLength(1);

    await run('label_files', {
      files: [{ source_id: 'src_1', file_id: '/Case/contract.txt', remove_tags: ['renewal'], add_tags: ['signed'] }],
    });
    expect(store.db.fileNotes[0]).toMatchObject({
      category: 'contract',
      tags: ['english', 'signed'],
      authoredAt: '2024-03-14',
      authoredBasis: 'signing date on the last page',
    });
  });

  it('records how two files relate, once, and lists it back', async () => {
    const { run, store } = setup();
    const link = {
      from: { source_id: 'src_1', file_id: '/Case/notes.md' },
      to: { source_id: 'src_1', file_id: '/Case/contract.txt' },
      relation: 'refers to',
      note: 'Notes quote clause 4.',
    };
    const first = await run('link_files', link);
    expect((await run('link_files', link)).link_id).toBe(first.link_id);
    expect(store.db.fileLinks).toHaveLength(1);
    await expect(run('link_files', { ...link, to: link.from })).rejects.toThrow(/itself/);
    const listed = await run('list_file_labels', {});
    expect(listed.links).toEqual([
      {
        from: '/Case/notes.md',
        relation: 'refers to',
        to: '/Case/contract.txt',
        note: 'Notes quote clause 4.',
        by: 'the AI assistant',
      },
    ]);
    expect(listed.files.map((f: { path: string }) => f.path).sort()).toEqual(['/Case/contract.txt', '/Case/notes.md']);
  });

  it('lists the links mentions make for the assistant, said to be worked out and not recorded', async () => {
    const { run, store, project, evidence, audit, drive } = setup();
    const rec = (id: string, name: string) =>
      ({
        id,
        projectId: project.id,
        sourceId: 'src_1',
        fileRef: `/Case/${name}`,
        name,
        path: `/Case/${name}`,
      }) as never;
    store.db.evidence.push(rec('ev_a', 'a.pdf'), rec('ev_b', 'b.pdf'));
    store.db.annotations.push({
      id: 'ann_1',
      projectId: project.id,
      evidenceId: 'ev_a',
      sha256: '',
      page: 3,
      quote: 'x',
      color: 'yellow',
      comment: 'See @[b.pdf](ev_b)',
      by: 'mem_1',
      at: '2024-01-02T00:00:00Z',
    });
    const listed = await run('list_file_labels', {});
    expect(listed.links).toEqual([
      {
        from: '/Case/a.pdf',
        relation: 'mentions',
        to: '/Case/b.pdf',
        note: 'Worked out from mentions: highlight, page 3',
        by: expect.any(String),
      },
    ]);
    expect(store.db.fileLinks).toEqual([]);
    const spec = createTools({
      project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'm',
      store,
      evidence,
      audit,
      connectorFor: () => drive,
    }).find((t) => t.spec.name === 'list_file_labels')!.spec;
    expect(spec.description).toMatch(/"mentions".*worked out/);
  });

  it('adds files from this computer to a project as their own source, edits labels by hand, and switches a review to another model', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const outside = tempDir();
    fs.writeFileSync(path.join(outside, 'memo.txt'), 'Meeting moved to 14 March.');
    const picked: { files: string[] } = { files: [] };
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      chooseFiles: async () => picked.files,
    });
    const project = await api.createProject({ name: 'Uploads', description: '' });
    expect(await api.uploadFiles(project.id)).toEqual([]);
    picked.files = [path.join(outside, 'memo.txt')];
    expect(await api.uploadFiles(project.id)).toEqual(['memo.txt']);
    expect(await api.uploadFiles(project.id)).toEqual(['memo (2).txt']);
    const [source] = (await api.getState()).projects[0].sources;
    expect(source).toMatchObject({ provider: 'local', uploads: true });
    expect(source.localPath!.startsWith(fs.realpathSync(dir))).toBe(true);
    expect((await api.listCloudFolder(source.connectionId, null)).entries.map((e) => e.name)).toEqual([
      'memo (2).txt',
      'memo.txt',
    ]);
    await expect(api.removeSource(project.id, source.id)).rejects.toThrow(/stay with the project/);
    expect(audit.readAll().filter((e) => e.action === 'upload.add')).toHaveLength(2);

    // A folder in it, with a file of its own (used below).
    fs.mkdirSync(path.join(source.localPath!, 'Letters'));
    fs.writeFileSync(path.join(source.localPath!, 'Letters', 'reply.txt'), 'Dear Sir');
    // Labels made by the reviewer can be corrected by a person.
    const { noteFile } = await import('../src/main/fileindex');
    noteFile(
      store,
      audit,
      'agent:x',
      store.db.projects[0],
      { sourceId: source.id, entry: { ref: '/memo.txt', name: 'memo.txt', path: '/memo.txt' } },
      { category: 'memo', addTags: ['draft'] },
    );
    const key = (await api.listFileIndex(project.id)).files[0].key;
    await api.saveFileNote(project.id, key, { tags: ['final'], authoredAt: '2024-03', category: '' });
    expect((await api.listFileIndex(project.id)).files[0]).toMatchObject({ tags: ['final'], authoredAt: '2024-03' });
    expect((await api.listFileIndex(project.id)).files[0].category).toBeUndefined();

    // A label saved on a folder (as the reviewer could once make) is not listed as a file, nor are its links.
    noteFile(
      store,
      audit,
      'agent:x',
      store.db.projects[0],
      { sourceId: source.id, entry: { ref: '/Letters', name: 'Letters', path: '/Letters' } },
      { title: 'Letters' },
    );
    const listed = await api.listFileIndex(project.id);
    expect(listed.files.map((f) => f.path)).toEqual(['/memo.txt']);
    expect(listed.others.map((f) => f.path)).toContain('/Letters/reply.txt');
    // Each file carries the size its folder reports, labeled or not; the size is not kept with the labels.
    for (const f of [...listed.files, ...listed.others]) expect(f.size).toBeGreaterThan(0);
    expect(store.db.fileNotes.every((n) => n.size === undefined)).toBe(true);

    const first = store.db.settings.modelProfiles[0].id;
    const second = await api.saveModelProfile({
      name: 'Local',
      kind: 'openai-compatible',
      model: 'llama',
      baseUrl: 'http://localhost:11434/v1',
      dataPolicy: '',
    });
    const chat = await api.createChat(project.id, first);
    await api.setChatModel(chat.id, second);
    expect(await api.getChat(chat.id)).toMatchObject({ modelProfileId: second, modelLabel: 'Local · llama' });
    expect(audit.readAll().find((e) => e.action === 'chat.model')?.detail).toMatchObject({
      profile: 'Local',
      access: 'private',
    });
  });
});

describe("choosing among a provider's models", () => {
  it('lists what each provider offers, leaves out models that cannot hold a conversation, and runs a review on the one picked', async () => {
    const { vi } = await import('vitest');
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        asked.push(url);
        if (url.startsWith('http://localhost:11434'))
          return new Response(
            JSON.stringify({
              data: [{ id: 'llama-big' }, { id: 'nomic-embed-text' }, { id: 'llama-small' }, { id: 'whisper-large' }],
            }),
          );
        return new Response('nope', { status: 500 });
      }),
    );
    const used: string[] = [];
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
      modelProviderFor: (profile) => ({
        async run() {
          used.push(profile.model);
          return { text: 'ok', toolCalls: [], stop: 'end', servedModel: profile.model };
        },
      }),
    });
    const local = await api.saveModelProfile({
      name: 'Ollama',
      kind: 'openai-compatible',
      model: 'llama-small',
      baseUrl: 'http://localhost:11434/v1',
      dataPolicy: '',
    });
    const broken = await api.saveModelProfile({
      name: 'Gateway',
      kind: 'openai-compatible',
      model: 'house-model',
      baseUrl: 'http://10.0.0.5:9/v1',
      dataPolicy: '',
    });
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
    const done = async () => {
      for (let i = 0; i < 200 && used.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 30));
    };
    await api.sendMessage(chat.id, 'hello');
    await done();
    // Two calls: one naming the new review, one answering. Both go to the model that was picked.
    expect(used).toEqual(['llama-big', 'llama-big']);
    expect(audit.readAll().find((e) => e.action === 'model.request')?.detail).toMatchObject({
      requestedModel: 'llama-big',
      profile: 'Ollama',
    });
    // Back to the profile's own model: no override is kept.
    await api.setChatModel(chat.id, local, 'llama-small');
    expect((await api.getChat(chat.id)).modelId).toBeUndefined();
    vi.unstubAllGlobals();
  });
});

describe('highlights, comments and frozen copies', () => {
  const AGREEMENT =
    'MASTER SERVICES AGREEMENT between Acme Corp and Northwind Logistics Ltd, dated 3 March 2022.\n\n' +
    '4. Term. This Agreement renews automatically for successive one-year terms unless either party gives written notice at least 90 days before the end of the then-current term.\n\n' +
    '7. Fees. Acme shall pay Northwind a monthly fee of 48,500 USD.\n';
  // A real frozen copy of that text, made once by the app's own print engine.
  const frozenPdf = fs.readFileSync(path.join(__dirname, 'fixtures', 'frozen.pdf'));

  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put('/Case/Master services agreement.txt', AGREEMENT);
    let printed = 0;
    const changes: unknown[] = [];
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      changed: (change) => changes.push(change),
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
      freeze: async (html) => {
        printed += 1;
        expect(html).toContain('renews automatically');
        return frozenPdf;
      },
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    const original = await evidence.acquire({
      projectId: project.id,
      source,
      connector: fx.drive,
      fileRef: '/Case/Master services agreement.txt',
      actor: store.db.workspace.currentMemberId,
    });
    return { api, store, audit, evidence, project, original, printed: () => printed, drive: fx.drive, changes };
  };

  it('highlights words selected in a Markdown file as it reads formatted, without its marks', async () => {
    const { api, store, evidence, project, drive } = await setup();
    drive.put(
      '/Case/timeline.md',
      '# Timeline\n\n- **22 Apr 2013**: OIR results on [P21](https://example.test/p21).\n- 1 May 2013: *draft* circulated.\n',
    );
    const md = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: drive,
      fileRef: '/Case/timeline.md',
      actor: store.db.workspace.currentMemberId,
    });
    // What the screen shows, and so what a person selects: no asterisks, bullets or link target.
    const mark = await api.saveAnnotation(project.id, {
      evidenceId: md.id,
      page: 1,
      quote: '22 Apr 2013: OIR results on P21.\n1 May 2013: draft circulated.',
      color: 'yellow',
      comment: '',
    });
    expect(mark.quote).toContain('OIR results on P21');
    await expect(
      api.saveAnnotation(project.id, {
        evidenceId: md.id,
        page: 1,
        quote: 'results on P99',
        color: 'yellow',
        comment: '',
      }),
    ).rejects.toThrow(/do not appear/);
  });

  it('freezes a text document into a PDF that is kept, linked to the original, and made only once', async () => {
    const { api, store, evidence, project, original, printed } = await setup();
    const before = await api.viewDocument(project.id, original.id);
    expect(before).toMatchObject({ kind: 'text', annotations: [] });
    expect(before.pdf).toBeUndefined();
    expect(before.unit).toBe('section');
    expect(before.sections!.join('\n')).toContain('renews automatically');

    // Highlighted in place, by section, with no frozen copy.
    const words = before.sections![0].match(/renews automatically/)![0];
    const mark = await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: words,
      color: 'yellow',
      comment: '',
    });
    expect(mark).toMatchObject({ evidenceId: original.id, page: 1, quote: words });
    expect(printed()).toBe(0);
    // Listed across the project with its document's name and the unit it is in.
    expect(await api.listHighlights(project.id)).toMatchObject([
      { id: mark.id, evidenceId: original.id, fileName: original.name, unit: 'section', page: 1 },
    ]);
    await api.removeAnnotation(project.id, mark.id);
    expect(await api.listHighlights(project.id)).toEqual([]);

    const frozenId = await api.freezeDocument(project.id, original.id);
    expect(await api.freezeDocument(project.id, original.id)).toBe(frozenId);
    expect(printed()).toBe(1);
    const frozen = store.db.evidence.find((e) => e.id === frozenId)!;
    expect(frozen).toMatchObject({
      name: 'Master services agreement.txt.frozen.pdf',
      derivedFrom: { evidenceId: original.id, sha256: original.sha256, method: 'frozen-pdf' },
    });
    // Unlike a working copy, the frozen PDF stays: it is what gets marked up.
    evidence.releaseWorkingCopies();
    expect(evidence.isKept(frozen)).toBe(true);
    const view = await api.viewDocument(project.id, frozenId);
    expect(view.kind).toBe('pdf');
    expect(Buffer.from(view.pdf!, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    expect((await api.viewDocument(project.id, original.id)).frozenId).toBe(frozenId);
  });

  it('labels a document from its review screen, a frozen copy counting as the file it was made from, and takes a finding about the whole document', async () => {
    const { api, audit, project, original } = await setup();
    expect((await api.viewDocument(project.id, original.id)).note).toBeNull();
    await api.saveDocumentNote(project.id, original.id, {
      title: '  Master services agreement,   Acme and Northwind ',
      category: 'Contract',
      tags: ['Renewal', 'acme'],
      authoredAt: '2021-03-04',
      authoredBasis: 'date on the first page',
    });
    const frozenId = await api.freezeDocument(project.id, original.id);
    // The labels are the file's: the copy made from it shows the same ones, and editing there edits them.
    await api.saveDocumentNote(project.id, frozenId, { category: '' });
    const view = await api.viewDocument(project.id, frozenId);
    expect(view.note).toMatchObject({
      title: 'Master services agreement, Acme and Northwind',
      tags: ['acme', 'renewal'],
      authoredAt: '2021-03-04',
      authoredBasis: 'date on the first page',
      fileRef: original.fileRef,
    });
    expect(view.note!.category).toBeUndefined();
    expect((await api.listFileIndex(project.id)).files).toHaveLength(1);
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'file.label')
        .at(-1)!.detail,
    ).toMatchObject({ title: 'Master services agreement, Acme and Northwind', category: null });
    await expect(api.saveDocumentNote(project.id, original.id, { authoredAt: 'last spring' })).rejects.toThrow(
      /not a date/,
    );

    const about = await api.addFinding(project.id, {
      title: 'Unsigned',
      summary: 'No signature block is filled in.',
      severity: 'low',
      citations: [],
      aboutEvidenceId: original.id,
    });
    expect(about).toMatchObject({
      citations: [],
      about: { evidenceId: original.id, fileName: original.name, sha256: original.sha256 },
    });
    expect((await api.viewDocument(project.id, original.id)).about).toEqual([
      { findingId: about.id, title: 'Unsigned', status: 'confirmed' },
    ]);
    await expect(
      api.addFinding(project.id, {
        title: 'x',
        summary: 'y',
        severity: 'info',
        citations: [],
        aboutEvidenceId: 'ev_nope',
      }),
    ).rejects.toThrow(/not in this project/);
  });

  it("links a document's file to another from its review screen, shows the link on both files, and removes it", async () => {
    const { api, audit, project, original, drive } = await setup();
    drive.put('/Case/Renewal notice.txt', 'Notice of non-renewal under clause 4 of the Master Services Agreement.');
    expect(await api.viewDocument(project.id, original.id)).toMatchObject({
      links: [],
      fileKey: `${original.sourceId}:${original.fileRef}`,
    });
    // The other file is one nobody has opened or labeled: it is named by its key in the file list.
    const notice = (await api.listFileIndex(project.id)).others.find((f) => f.name === 'Renewal notice.txt')!;
    // A frozen copy counts as the file it was made from, so the link is the original's.
    const frozenId = await api.freezeDocument(project.id, original.id);
    const link = await api.addFileLink(
      project.id,
      frozenId,
      notice.key,
      ' is the agreement ended by ',
      ' The notice cites clause 4. ',
    );
    expect(link).toMatchObject({
      from: `${original.sourceId}:${original.fileRef}`,
      to: notice.key,
      relation: 'is the agreement ended by',
      note: 'The notice cites clause 4.',
    });
    expect((await api.addFileLink(project.id, original.id, notice.key, 'is the agreement ended by')).id).toBe(link.id);
    expect((await api.viewDocument(project.id, original.id)).links).toMatchObject([
      { link: { id: link.id }, outgoing: true, other: { key: notice.key, name: 'Renewal notice.txt' } },
    ]);
    // Both ends are now in the labeled files, and the other end shows the same link the other way round.
    const index = await api.listFileIndex(project.id);
    expect([index.files.map((f) => f.name).sort(), index.links.map((l) => l.id)]).toEqual([
      ['Master services agreement.txt', 'Renewal notice.txt'],
      [link.id],
    ]);
    const noticeId = await api.openSourceFile(project.id, notice.sourceId, notice.fileRef);
    expect((await api.viewDocument(project.id, noticeId)).links).toMatchObject([
      { link: { id: link.id }, outgoing: false, other: { name: 'Master services agreement.txt' } },
    ]);
    expect(audit.readAll().filter((e) => e.action === 'file.link')).toMatchObject([
      {
        detail: {
          fromName: 'Master services agreement.txt',
          toName: 'Renewal notice.txt',
          relation: 'is the agreement ended by',
        },
      },
    ]);

    await expect(
      api.addFileLink(project.id, original.id, `${original.sourceId}:${original.fileRef}`, 'refers to'),
    ).rejects.toThrow(/itself/);
    await expect(api.addFileLink(project.id, original.id, notice.key, ' a ')).rejects.toThrow(
      /how the two files relate/,
    );
    await expect(
      api.addFileLink(project.id, original.id, `${original.sourceId}:/Case/nothing.txt`, 'refers to'),
    ).rejects.toThrow(/not in the project's file list/);

    await api.removeFileLink(project.id, link.id);
    expect((await api.viewDocument(project.id, original.id)).links).toEqual([]);
  });

  it('counts a mention of a document in a highlight, a reply or a finding as a link between their files, kept nowhere', async () => {
    const { api, store, audit, evidence, project, original, drive, changes } = await setup();
    drive.put('/Case/Renewal notice.txt', 'Notice of non-renewal under clause 4 of the Master Services Agreement.');
    drive.put('/Case/Side letter.txt', 'The side letter waives clause 4.');
    const open = async (name: string) =>
      evidence.acquire({
        projectId: project.id,
        source: store.db.projects[0].sources[0],
        connector: drive,
        fileRef: `/Case/${name}`,
        actor: store.db.workspace.currentMemberId,
      });
    const a = original;
    const b = await open('Renewal notice.txt');
    const c = await open('Side letter.txt');
    const key = (r: { sourceId: string; fileRef: string }) => `${r.sourceId}:${r.fileRef}`;
    const mention = (r: { id: string; name: string }) => mentionOf(r);
    const links = async () => (await api.listFileIndex(project.id)).links;
    const auditedBefore = audit.readAll().length;
    changes.length = 0;

    // A has a finding that mentions C; B has a highlight that mentions A.
    await api.addFinding(project.id, {
      title: 'The letter',
      summary: `See ${mention(c)}.`,
      severity: 'low',
      citations: [],
      aboutEvidenceId: a.id,
    });
    const mark = await api.saveAnnotation(project.id, {
      evidenceId: b.id,
      page: 1,
      quote: 'Notice of non-renewal',
      color: 'yellow',
      comment: `Ends ${mention(a)}`,
    });
    expect((await links()).map((l) => [l.id, l.relation, l.mentions!.map((m) => m.where)])).toEqual([
      [`mention:${key(a)}→${key(c)}`, 'mentions', ['finding']],
      [`mention:${key(b)}→${key(a)}`, 'mentions', ['highlight']],
    ]);
    // Told to the screens as the files changing, so the Files tab and the document's links are read again.
    expect(changes).toContainEqual({ scope: 'files', projectId: project.id });

    // Both ends are named though no file has a label; nothing is stored, synced or audited as a link.
    const index = await api.listFileIndex(project.id);
    expect(index.files).toEqual([]);
    expect(index.mentioned.map((f) => f.name).sort()).toEqual([a.name, b.name, c.name].sort());
    expect(store.db.fileLinks).toEqual([]);
    expect(store.db.fileNotes).toEqual([]);
    expect(audit.readAll().filter((e) => /file\.link|file\.label/.test(e.action))).toEqual([]);
    expect(audit.readAll().length - auditedBefore).toBeGreaterThan(0);

    // Each file shows the link on its own side, and the mark it was written in.
    expect((await api.viewDocument(project.id, a.id)).links).toMatchObject([
      { link: { from: key(a), to: key(c) }, outgoing: true, other: { name: c.name } },
      { link: { from: key(b), to: key(a), mentions: [{ where: 'highlight', id: mark.id, page: 1 }] }, outgoing: false },
    ]);
    expect(await api.documentLinks(project.id, c.id)).toMatchObject([{ link: { from: key(a) }, outgoing: false }]);

    // A reply counts; a mention of a copy is a mention of its original; a mention of the file itself is none.
    const frozenId = await api.freezeDocument(project.id, a.id);
    const reply = await api.replyToThread(
      project.id,
      { kind: 'annotation', id: mark.id },
      `${mention({ id: frozenId, name: 'copy' })} and ${mention(b)} and ${mention({ id: 'ev_nope', name: 'gone' })}`,
    );
    expect(await links()).toMatchObject([
      { from: key(a), to: key(c) },
      { from: key(b), to: key(a), mentions: [{ where: 'highlight' }, { where: 'reply', id: reply.id, page: 1 }] },
    ]);

    // Editing the mention out removes the link. A rejected finding no longer counts.
    await api.editThreadReply(project.id, reply.id, 'Nothing to add.');
    await api.saveAnnotation(project.id, {
      id: mark.id,
      evidenceId: b.id,
      page: 1,
      quote: mark.quote,
      color: 'yellow',
      comment: 'No mention now',
    });
    expect((await links()).map((l) => l.id)).toEqual([`mention:${key(a)}→${key(c)}`]);
    const finding = store.db.findings[0];
    await api.setFindingStatus(finding.id, 'rejected');
    expect(await links()).toEqual([]);
    expect(store.db.fileLinks).toEqual([]);
  });

  it('shows a mention link beside a stated one between the same files, and cannot remove it', async () => {
    const { api, store, evidence, project, original, drive } = await setup();
    drive.put('/Case/Renewal notice.txt', 'Notice of non-renewal under clause 4 of the Master Services Agreement.');
    const b = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: drive,
      fileRef: '/Case/Renewal notice.txt',
      actor: store.db.workspace.currentMemberId,
    });
    const stated = await api.addFileLink(project.id, original.id, `${b.sourceId}:${b.fileRef}`, 'is ended by');
    await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: 'renews automatically',
      color: 'yellow',
      comment: `Ended by ${mentionOf(b)}`,
    });
    const index = await api.listFileIndex(project.id);
    expect(index.links.map((l) => [l.relation, l.mentions !== undefined])).toEqual([
      ['is ended by', false],
      ['mentions', true],
    ]);
    // Both files are labeled by the stated link, so the mention adds no unlabeled file.
    expect(index.mentioned).toEqual([]);
    const derived = index.links[1].id;
    await api.removeFileLink(project.id, derived);
    expect((await api.listFileIndex(project.id)).links).toHaveLength(2);
    await api.removeFileLink(project.id, stated.id);
    expect((await api.listFileIndex(project.id)).links.map((l) => l.relation)).toEqual(['mentions']);
  });

  it('lists every file in the folders, labeled or not, with what the app made from each', async () => {
    const { api, project, original } = await setup();
    const fx = (await api.getState()).projects[0].sources[0];
    // Nothing labeled yet: the folder's files are listed all the same.
    let index = await api.listFileIndex(project.id);
    expect(index.files).toEqual([]);
    const agreement = () => index.others.find((f) => f.path === '/Case/Master services agreement.txt')!;
    expect(index.others.map((f) => f.path)).toContain('/Case/Master services agreement.txt');
    const count = index.others.length;
    expect(index).toMatchObject({ unreachable: [], truncated: false, derived: [] });

    // A copy the app makes is listed under the file it came from.
    const frozenId = await api.freezeDocument(project.id, original.id);
    index = await api.listFileIndex(project.id);
    expect(index.derived).toMatchObject([
      { record: { id: frozenId }, parentKey: agreement().key, parentName: original.name },
    ]);

    // Labeling a file from the list moves it to the labeled ones.
    await api.saveFileNote(project.id, agreement().key, { category: 'Contract' });
    index = await api.listFileIndex(project.id);
    expect(index.files).toMatchObject([
      { path: '/Case/Master services agreement.txt', category: 'contract', sourceId: fx.id },
    ]);
    expect(index.others).toHaveLength(count - 1);
  });

  it('fetches a document once to open it from the file list, and not again while it is open', async () => {
    const { api, project, drive, evidence } = await setup();
    const source = (await api.getState()).projects[0].sources[0];
    drive.put('/Case/second.txt', 'Another agreement, renewing yearly.');
    const before = drive.downloads;
    const id = await api.openSourceFile(project.id, source.id, '/Case/second.txt');
    await api.keepOpen(project.id, id, true);
    await api.viewDocument(project.id, id);
    await api.viewDocument(project.id, id);
    expect(drive.downloads).toBe(before + 1);
    // Closed: the copy goes once the short grace is over, and the next opening fetches it again.
    evidence.graceMs = 0;
    await api.keepOpen(project.id, id, false);
    expect(evidence.hasCopy((await api.listEvidence(project.id)).find((r) => r.id === id)!)).toBe(false);
    await api.viewDocument(project.id, id);
    expect(drive.downloads).toBe(before + 2);
  });

  it('keeps frames captured from a video as pictures of their own with the moment, and carry a comment and notes placed on the picture', async () => {
    const { api, audit, store, project, original } = await setup();
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a still picture')]).toString(
      'base64',
    );
    await expect(
      api.captureFrame(project.id, {
        evidenceId: original.id,
        atSeconds: 5,
        jpeg: Buffer.from('not a picture').toString('base64'),
      }),
    ).rejects.toThrow(/not a picture the app can keep/);

    const grab = await api.captureFrame(project.id, { evidenceId: original.id, atSeconds: 83.4, jpeg });
    const frame = store.db.evidence.find((e) => e.id === grab.frameEvidenceId)!;
    expect(grab).toMatchObject({
      evidenceId: original.id,
      sha256: original.sha256,
      atSeconds: 83.4,
      comment: '',
      notes: [],
    });
    expect(frame).toMatchObject({
      name: `${original.name}.frame-1-23.jpg`,
      derivedFrom: { evidenceId: original.id, sha256: original.sha256, method: 'video-frame', atSeconds: 83.4 },
    });
    // The same moment again is the same frame, not a second one.
    expect((await api.captureFrame(project.id, { evidenceId: original.id, atSeconds: 83.4, jpeg })).id).toBe(grab.id);
    expect(await api.frameImage(project.id, grab.id)).toBe(`data:image/jpeg;base64,${jpeg}`);

    const noted = await api.saveFrameGrab(project.id, {
      id: grab.id,
      comment: '  The whiteboard behind the speaker. ',
      notes: [{ id: '', x: 0.25, y: 1.7, text: ' Date written top left ' }],
    });
    expect(noted).toMatchObject({
      comment: 'The whiteboard behind the speaker.',
      notes: [{ x: 0.25, y: 1, text: 'Date written top left' }],
    });
    expect(noted.notes[0].id).toMatch(/^fn_/);
    // The video's screen lists it; the frame's own page shows the one capture it is.
    expect((await api.viewDocument(project.id, original.id)).grabs.map((g) => g.id)).toEqual([grab.id]);
    const page = await api.viewDocument(project.id, frame.id);
    expect(page).toMatchObject({ kind: 'image', grabs: [{ id: grab.id }] });
    expect(page.image).toBe(`data:image/jpeg;base64,${jpeg}`);

    await api.removeFrameGrab(project.id, grab.id);
    expect((await api.viewDocument(project.id, original.id)).grabs).toEqual([]);
    // Removing it does not erase that it was captured or what was written; the picture stays on record.
    expect(
      audit
        .readAll()
        .filter((e) => e.action.startsWith('frame.'))
        .map((e) => e.action),
    ).toEqual(['frame.capture', 'frame.note', 'frame.remove']);
    expect(audit.readAll().find((e) => e.action === 'frame.remove')!.detail).toMatchObject({
      comment: 'The whiteboard behind the speaker.',
      atSeconds: 83.4,
    });
    expect(store.db.evidence.some((e) => e.id === frame.id)).toBe(true);
  });

  it("saves a person's own finding only when its quote is on the page, and a note without one", async () => {
    const { api, audit, project, original } = await setup();
    const wrong = {
      title: 'Renewal',
      summary: 'Renews by itself.',
      severity: 'medium' as const,
      citations: [{ evidenceId: original.id, page: 1, quote: 'renews automatically for successive five-year terms' }],
    };
    await expect(api.addFinding(project.id, wrong)).rejects.toThrow(/does not appear word for word on section 1/);
    await expect(api.addFinding(project.id, { ...wrong, title: ' ' })).rejects.toThrow(/title/);
    expect(await api.listFindings(project.id)).toEqual([]);

    const found = await api.addFinding(project.id, {
      ...wrong,
      citations: [{ evidenceId: original.id, page: 1, quote: 'renews automatically for successive one-year terms' }],
    });
    expect(found).toMatchObject({
      status: 'confirmed',
      author: found.reviewedBy,
      chatId: '',
      citations: [{ evidenceId: original.id, page: 1, sha256: original.sha256, unit: 'section' }],
    });
    const note = await api.addFinding(project.id, {
      title: 'Call with counsel',
      summary: 'Counsel says the 2022 amendment was never signed.',
      severity: 'info',
      citations: [],
    });
    expect(note).toMatchObject({ status: 'confirmed', citations: [] });
    expect(note.author).toBeTruthy();

    const logged = audit.readAll().filter((e) => e.action === 'finding.record');
    expect(logged.map((e) => [e.actor, e.detail.by, (e.detail.citations as unknown[]).length])).toEqual([
      [found.author, 'person', 1],
      [note.author, 'person', 0],
    ]);
    // Someone can still reject what a person wrote.
    await api.setFindingStatus(note.id, 'rejected');
    expect((await api.listFindings(project.id)).find((f) => f.id === note.id)?.status).toBe('rejected');
  });

  it('accepts a highlight only on words that are really on the page, and records it against the original as well', async () => {
    const { api, audit, project, original } = await setup();
    const frozenId = await api.freezeDocument(project.id, original.id);
    await expect(
      api.saveAnnotation(project.id, {
        evidenceId: frozenId,
        page: 1,
        quote: 'renews automatically for successive five-year terms',
        color: 'yellow',
        comment: '',
      }),
    ).rejects.toThrow(/do not appear on page 1/);
    await expect(
      api.saveAnnotation(project.id, {
        evidenceId: frozenId,
        page: 9,
        quote: 'renews automatically',
        color: 'yellow',
        comment: '',
      }),
    ).rejects.toThrow(/no page 9/);

    // Selected across a line break in the viewer: spacing differs, the words do not.
    const saved = await api.saveAnnotation(project.id, {
      evidenceId: frozenId,
      page: 1,
      quote: 'renews automatically for  successive\none-year terms',
      color: 'green',
      comment: 'The renewal term.',
    });
    expect(saved).toMatchObject({
      evidenceId: frozenId,
      page: 1,
      color: 'green',
      comment: 'The renewal term.',
      origin: { evidenceId: original.id, name: 'Master services agreement.txt', unit: 'section', page: 1 },
    });

    // Opening the original shows the comment made on its copy, and the Evidence list counts it on both.
    const onOriginal = await api.viewDocument(project.id, original.id);
    expect(onOriginal.annotations.map((a) => a.id)).toEqual([saved.id]);
    const listed = Object.fromEntries((await api.listEvidence(project.id)).map((r) => [r.id, r.annotations]));
    expect([listed[original.id], listed[frozenId]]).toEqual([1, 1]);
    // Marking the copy was logged as touching the original.
    const touches = audit
      .readAll()
      .filter((e) => e.action === 'evidence.access' && e.detail.via === 'annotate')
      .map((e) => [e.detail.evidenceId, e.detail.throughDerivative ?? null]);
    expect(touches).toEqual(
      expect.arrayContaining([
        [frozenId, null],
        [original.id, frozenId],
      ]),
    );

    const edited = await api.saveAnnotation(project.id, {
      id: saved.id,
      evidenceId: frozenId,
      page: 1,
      quote: saved.quote,
      color: 'pink',
      comment: 'Checked with counsel.',
    });
    expect(edited).toMatchObject({ id: saved.id, color: 'pink', comment: 'Checked with counsel.', at: saved.at });
    expect(edited.updatedAt).toBeDefined();
    await api.removeAnnotation(project.id, saved.id);
    expect((await api.viewDocument(project.id, frozenId)).annotations).toEqual([]);
    // What was said stays in the log after the highlight is removed.
    expect(audit.readAll().find((e) => e.action === 'annotation.remove')?.detail).toMatchObject({
      comment: 'Checked with counsel.',
      quote: saved.quote,
    });
  });

  it('highlights an area of a page without needing words there, and keeps the area when it is edited', async () => {
    const { api, audit, project, original } = await setup();
    await expect(
      api.saveAnnotation(project.id, {
        evidenceId: original.id,
        page: 1,
        quote: '',
        region: { x0: 0.2, y0: 0.2, x1: 0.201, y1: 0.3 },
        color: 'yellow',
        comment: '',
      }),
    ).rejects.toThrow(/larger area/);
    // Drawn from the bottom right to the top left, and partly off the page: stored as a box on the page.
    const saved = await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: 'ignored',
      region: { x0: 0.6, y0: 0.5, x1: 0.1, y1: -0.2 },
      color: 'blue',
      comment: 'Signature block.',
    });
    expect(saved).toMatchObject({
      page: 1,
      quote: '',
      region: { x0: 0.1, y0: 0, x1: 0.6, y1: 0.5 },
      color: 'blue',
      comment: 'Signature block.',
    });
    const edited = await api.saveAnnotation(project.id, {
      id: saved.id,
      evidenceId: original.id,
      page: 1,
      quote: '',
      color: 'pink',
      comment: 'Not signed.',
    });
    expect(edited).toMatchObject({ id: saved.id, region: saved.region, color: 'pink', comment: 'Not signed.' });
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'annotation.save')
        .map((e) => e.detail.region),
    ).toEqual([saved.region, saved.region]);
  });

  it('places numbered points that keep their numbers when one is removed or edited', async () => {
    const { api, audit, project, original } = await setup();
    await expect(
      api.saveAnnotation(project.id, {
        evidenceId: original.id,
        page: 1,
        quote: '',
        point: { x: 1.2, y: 0.5 },
        color: 'teal',
        comment: '',
      }),
    ).rejects.toThrow(/not on the page/);
    const one = await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: 'ignored',
      point: { x: 0.25, y: 0.5 },
      color: 'teal',
      comment: 'Initials.',
    });
    const two = await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: '',
      point: { x: 0.5, y: 0.5 },
      color: 'orange',
      comment: '',
    });
    expect(one).toMatchObject({ quote: '', point: { x: 0.25, y: 0.5, n: 1 }, color: 'teal' });
    expect(two.point?.n).toBe(2);
    expect(two.region).toBeUndefined();
    await api.removeAnnotation(project.id, one.id);
    const three = await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: '',
      point: { x: 0.7, y: 0.2 },
      color: 'purple',
      comment: '',
    });
    expect(three.point?.n).toBe(3);
    const edited = await api.saveAnnotation(project.id, {
      id: two.id,
      evidenceId: original.id,
      page: 1,
      quote: '',
      color: 'yellow',
      comment: 'Stamp.',
    });
    expect(edited).toMatchObject({ point: two.point, color: 'yellow', comment: 'Stamp.' });
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'annotation.save')
        .at(-1)?.detail,
    ).toMatchObject({ point: two.point });
    // Removing the highest-numbered point does not free its number either.
    await api.removeAnnotation(project.id, three.id);
    const four = await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: '',
      point: { x: 0.1, y: 0.1 },
      color: 'teal',
      comment: '',
    });
    expect(four.point?.n).toBe(4);
  });

  it('highlights an area of a picture file the same way, and shows it with the picture', async () => {
    const { api, project, drive } = await setup();
    drive.put('/Case/photo.jpg', fs.readFileSync(path.join(__dirname, 'fixtures', 'photo.jpg')));
    const source = (await api.getState()).projects[0].sources[0];
    const id = await api.openSourceFile(project.id, source.id, '/Case/photo.jpg');
    const area = await api.saveAnnotation(project.id, {
      evidenceId: id,
      page: 1,
      quote: '',
      region: { x0: 0.25, y0: 0.1, x1: 0.5, y1: 0.4 },
      color: 'green',
      comment: 'The date on the stamp.',
    });
    expect(area).toMatchObject({ evidenceId: id, page: 1, region: { x0: 0.25, y0: 0.1, x1: 0.5, y1: 0.4 } });
    const view = await api.viewDocument(project.id, id);
    expect(view.kind).toBe('image');
    expect(view.annotations).toMatchObject([{ id: area.id, region: area.region, comment: 'The date on the stamp.' }]);
  });

  it('shows the passages findings quote alongside the highlights', async () => {
    const { api, store, project, original } = await setup();
    store.db.findings.push({
      id: 'fnd_1',
      projectId: project.id,
      chatId: 'c',
      title: 'Auto-renewal',
      summary: 's',
      severity: 'medium',
      status: 'confirmed',
      createdAt: '',
      proposedBy: 'm',
      reviewedBy: null,
      reviewedAt: null,
      citations: [
        {
          evidenceId: original.id,
          page: 1,
          quote: 'renews automatically',
          fileName: original.name,
          filePath: original.path,
          sha256: original.sha256,
          version: null,
          unit: 'section',
        },
      ],
    });
    expect((await api.viewDocument(project.id, original.id)).citations).toEqual([
      { findingId: 'fnd_1', title: 'Auto-renewal', status: 'confirmed', page: 1, quote: 'renews automatically' },
    ]);
  });
  it('keeps a thread of replies under a highlight and a captured frame: each its own, changed only by its writer', async () => {
    const { api, audit, store, project, original } = await setup();
    const mark = await api.saveAnnotation(project.id, {
      evidenceId: original.id,
      page: 1,
      quote: 'renews automatically',
      color: 'yellow',
      comment: 'Is 90 days the notice we were given?',
    });
    const owner = store.db.workspace.currentMemberId;
    await api.saveMember({ name: 'Rita Reviewer', email: '', role: 'reviewer' });
    await api.saveMember({ name: 'Vic Viewer', email: '', role: 'viewer' });
    const rita = store.db.workspace.members.find((m) => m.name === 'Rita Reviewer')!.id;
    const vic = store.db.workspace.members.find((m) => m.name === 'Vic Viewer')!.id;
    await api.updateProject(project.id, { memberIds: [owner, rita, vic] });
    const on = { kind: 'annotation' as const, id: mark.id };

    const first = await api.replyToThread(project.id, on, '  Yes, by the letter of 2 May. ');
    expect(first).toMatchObject({ body: 'Yes, by the letter of 2 May.', by: owner, target: on });
    await expect(api.replyToThread(project.id, on, '   ')).rejects.toThrow(/Write a reply/);
    await api.updateWorkspace({ currentMemberId: rita });
    const second = await api.replyToThread(project.id, on, 'The letter is dated 4 May.');
    // Someone else's reply cannot be changed or deleted.
    await expect(api.editThreadReply(project.id, first.id, 'No.')).rejects.toThrow(/Only the person who wrote/);
    await expect(api.deleteThreadReply(project.id, first.id)).rejects.toThrow(/Only the person who wrote/);
    expect(await api.editThreadReply(project.id, second.id, 'The letter is dated 4 May 2023.')).toMatchObject({
      body: 'The letter is dated 4 May 2023.',
      editedAt: expect.any(String),
    });
    await api.resolveThread(project.id, on, true);
    // A viewer reads the thread but cannot add to it or settle it.
    await api.updateWorkspace({ currentMemberId: vic });
    await expect(api.replyToThread(project.id, on, 'Me too')).rejects.toThrow(/owner or reviewer/);
    await expect(api.resolveThread(project.id, on, false)).rejects.toThrow(/owner or reviewer/);
    await api.updateWorkspace({ currentMemberId: owner });

    // Changing the highlight's color leaves its thread resolved.
    await api.saveAnnotation(project.id, { ...mark, color: 'pink' });
    let view = await api.viewDocument(project.id, original.id);
    expect(view.annotations[0]).toMatchObject({ color: 'pink', resolved: { by: rita } });
    expect(view.replies.map((r) => r.body)).toEqual([
      'Yes, by the letter of 2 May.',
      'The letter is dated 4 May 2023.',
    ]);
    expect((await api.listHighlights(project.id))[0].replies).toBe(2);

    // A deleted reply keeps its place, empty; what it said stays in the log.
    await api.deleteThreadReply(project.id, first.id);
    view = await api.viewDocument(project.id, original.id);
    expect(view.replies[0]).toMatchObject({ id: first.id, body: '', deletedAt: expect.any(String) });
    expect((await api.listHighlights(project.id))[0].replies).toBe(1);
    expect(audit.readAll().find((e) => e.action === 'thread.delete')?.detail).toMatchObject({
      body: 'Yes, by the letter of 2 May.',
    });
    expect(audit.readAll().map((e) => e.action)).toEqual(
      expect.arrayContaining(['thread.reply', 'thread.edit', 'thread.resolve', 'thread.delete']),
    );

    // A captured frame has a thread of its own.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a still')]).toString('base64');
    const grab = await api.captureFrame(project.id, { evidenceId: original.id, atSeconds: 12, jpeg });
    await api.replyToThread(project.id, { kind: 'frame', id: grab.id }, 'Whose handwriting is this?');
    await api.saveFrameGrab(project.id, { id: grab.id, comment: 'The whiteboard' });
    expect((await api.viewDocument(project.id, original.id)).replies.map((r) => r.target.kind)).toEqual([
      'annotation',
      'annotation',
      'frame',
    ]);

    // Removing the highlight or the frame removes its thread.
    await api.removeAnnotation(project.id, mark.id);
    await api.removeFrameGrab(project.id, grab.id);
    expect(store.db.threadReplies).toEqual([]);
    expect(audit.readAll().find((e) => e.action === 'annotation.remove')?.detail).toMatchObject({ replies: 2 });
    await expect(api.replyToThread(project.id, on, 'Too late')).rejects.toThrow(/no longer exists/);
  });
});

describe('search across a project', () => {
  const setup = (cloud = false) => {
    const fx = fixture();
    // A folder on this computer: its files are read where they are and their text is kept for searching.
    if (!cloud) fx.source.provider = 'local';
    fx.evidence.keepCopies = () => false;
    fx.evidence.resolve = () => ({ connector: fx.drive });
    fx.drive.put(
      '/Case/Transcripts/day-1.txt',
      'THE COURT: Good morning.\nMR. LEE: The personal rating is assigned by the admissions officer.',
    );
    fx.drive.put(
      '/Case/Transcripts/day-2.txt',
      'Q. Did the reader guidelines mention the personal rating?\nA. They mention the overall rating and the Personal\nRating both.',
    );
    fx.drive.put('/Case/Exhibits/P001.bin', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 1, 2, 3, 0xff]));
    const search = createSearch({
      dataDir: fx.dir,
      evidence: fx.evidence,
      audit: fx.audit,
      fullText: createFullText(fx.store.database()),
      connectorFor: () => fx.drive,
    });
    const access = { actor: 'mem_1', via: 'search' };
    return { ...fx, search, access };
  };

  it('reads every file once, records each as evidence, and finds pages that hold all the words', async () => {
    const { search, project, store, audit, drive, access } = setup();
    const r = await search.search(project, 'personal rating', access);
    expect(r.terms).toEqual(['personal', 'rating']);
    expect(r.documents.map((d) => [d.name, d.pages]).sort()).toEqual([
      ['day-1.txt', 1],
      ['day-2.txt', 1],
    ]);
    expect(r.hits[0]).toMatchObject({ name: 'day-2.txt', unit: 'section', page: 1 }); // more mentions ranks first
    expect(r.hits[0].snippet).toContain('reader guidelines');
    // Everything under the project folder, in every subfolder, and nothing outside it.
    expect(r.searched).toEqual({ documents: 4, pages: 4, notSearchable: 1 });
    expect(store.db.evidence.map((e) => e.path).sort()).toEqual([
      '/Case/Exhibits/P001.bin',
      '/Case/Transcripts/day-1.txt',
      '/Case/Transcripts/day-2.txt',
      '/Case/contract.txt',
      '/Case/notes.md',
    ]);
    expect(audit.readAll().filter((e) => e.action === 'evidence.access' && e.detail.via === 'search')).toHaveLength(5);
    expect(audit.readAll().find((e) => e.action === 'project.search')?.detail).toMatchObject({
      query: 'personal rating',
      documentsMatching: 2,
      newlyRead: 4,
    });

    // A second search reads nothing again.
    const downloads = drive.downloads;
    const phrase = await search.search(project, '"overall rating" guidelines', access);
    expect(drive.downloads).toBe(downloads);
    expect(phrase.terms).toEqual(['overall rating', 'guidelines']);
    expect(phrase.documents.map((d) => d.name)).toEqual(['day-2.txt']);
    // A phrase that spans a line break in the document still matches; one that is not there does not.
    expect((await search.search(project, '"the Personal Rating both"', access)).totalPages).toBe(1);
    expect((await search.search(project, '"personal score"', access)).totalPages).toBe(0);
    expect(search.status(project)).toMatchObject({ files: 5, searchable: 4, pages: 4, skipped: 1 });
  });

  it('reads a file again only when it has changed, forgets files that are gone, and can delete what it keeps', async () => {
    const { search, project, drive, access, dir } = setup();
    await search.search(project, 'rating', access);
    const before = drive.downloads;
    drive.put('/Case/Transcripts/day-1.txt', 'MR. LEE: The athletic rating is separate.');
    drive.files.delete('/Case/Transcripts/day-2.txt');
    const r = await search.search(project, 'rating', access);
    expect(drive.downloads).toBe(before + 1);
    expect(r.documents.map((d) => d.name)).toEqual(['day-1.txt']);
    expect(r.hits[0].snippet).toContain('athletic');

    // The text is kept in the app's database, one row per page, for the files still in the folder.
    expect(search.status(project)).toMatchObject({ files: 4, searchable: 3, skipped: 1 });
    expect(fs.existsSync(path.join(dir, 'index'))).toBe(false);
    search.clear(project.id, 'mem_1');
    expect(search.status(project)).toMatchObject({ files: 0, pages: 0, builtAt: null });
  });

  it('searches cloud storage through the provider and downloads nothing', async () => {
    const { search, project, store, audit, drive, access } = setup(true);
    const asked: unknown[][] = [];
    const native = drive.search.bind(drive);
    drive.search = async (...args: Parameters<typeof native>) => {
      asked.push(args);
      return native(...args);
    };
    const r = await search.search(project, 'day', access);
    // The provider was asked, inside the project's folder, and its answer is a list of files.
    expect(asked).toEqual([['day', project.sources[0].root, 50]]);
    expect(r.files.map((f) => f.path).sort()).toEqual(['/Case/Transcripts/day-1.txt', '/Case/Transcripts/day-2.txt']);
    expect(r.files[0]).toMatchObject({ sourceId: 'src_1', provider: 'box', fileRef: expect.any(String) });
    expect(r.providers).toEqual([{ sourceId: 'src_1', provider: 'box', folder: '/Case', matches: 2 }]);
    expect(r.hits).toEqual([]);
    // Nothing was fetched, recorded as evidence or kept.
    expect(drive.downloads).toBe(0);
    expect(store.db.evidence).toEqual([]);
    expect(search.status(project)).toMatchObject({ files: 0, builtAt: null });
    // The audit log says where the words went.
    expect(audit.readAll().find((e) => e.action === 'project.search')?.detail).toMatchObject({
      query: 'day',
      newlyRead: 0,
      sentTo: [{ sourceId: 'src_1', provider: 'box', folder: '/Case', filesMatching: 2 }],
    });
  });

  it('leaves out what the provider returns from outside the folder, and reports a provider that fails', async () => {
    const { search, project, drive, access } = setup(true);
    expect((await search.search(project, 'secret', access)).files).toEqual([]);
    drive.search = async () => {
      throw new Error('Box request failed (503)');
    };
    const r = await search.search(project, 'day', access);
    expect(r.providers[0]).toMatchObject({ matches: 0, error: 'Box request failed (503)' });
  });

  it('downloads every cloud file for the automated checks, once a version, and then searches their words', async () => {
    const { search, project, store, drive, access } = setup(true);
    const steps: string[] = [];
    const first = await search.readAll(project, access, (done, total, name) => steps.push(`${done}/${total} ${name}`));
    // Two files of the shared fixture are in the folder too.
    expect(first).toMatchObject({ files: 5, read: 4, unchanged: 0, unreachable: [], truncated: false });
    expect(first.failed).toEqual([{ name: 'P001.bin', path: '/Case/Exhibits/P001.bin', reason: expect.any(String) }]);
    expect(steps.at(-1)).toMatch(/^4\/5 /);
    // Each was downloaded, fingerprinted and recorded as evidence.
    expect(store.db.evidence.map((e) => e.name)).toEqual(
      expect.arrayContaining(['P001.bin', 'day-1.txt', 'day-2.txt']),
    );
    const downloads = drive.downloads;
    // Its words are found where the provider's own search would give only file names.
    const r = await search.search(project, '"personal rating"', access);
    expect(r.documents.map((d) => d.name).sort()).toEqual(['day-1.txt', 'day-2.txt']);
    expect(r.hits[0].snippet.toLowerCase()).toContain('personal rating');
    // Asked again, nothing unchanged is downloaded again; a changed file is, and a file gone is forgotten.
    expect(await search.readAll(project, access)).toMatchObject({ read: 0, unchanged: 5 });
    expect(drive.downloads).toBe(downloads);
    drive.put('/Case/Transcripts/day-1.txt', 'MR. LEE: The athletic rating is separate.');
    drive.files.delete('/Case/Transcripts/day-2.txt');
    expect(await search.readAll(project, access)).toMatchObject({ files: 4, read: 1 });
    expect((await search.search(project, 'rating', access)).documents.map((d) => d.name)).toEqual(['day-1.txt']);
  });

  it('narrows to the pages holding every word, and still checks phrases, letters inside words and accents itself', async () => {
    const { search, project, access, drive } = setup();
    drive.put('/Case/Transcripts/day-3.txt', 'The café served the résumé reviewers. Rating rationale was cooperative.');
    expect((await search.search(project, 'cafe', access)).documents.map((d) => d.name)).toEqual([]);
    expect((await search.search(project, 'café', access)).documents.map((d) => d.name)).toEqual(['day-3.txt']);
    expect((await search.search(project, 'ra*nale', access)).documents.map((d) => d.name)).toEqual(['day-3.txt']);
    expect((await search.search(project, '*ative', access)).documents.map((d) => d.name)).toEqual(['day-3.txt']);
    expect((await search.search(project, '"rating rationale"', access)).documents.map((d) => d.name)).toEqual([
      'day-3.txt',
    ]);
    expect((await search.search(project, '"rationale rating"', access)).documents).toEqual([]);
  });

  it('gives the reviewer cloud files to open, marked as not yet read', async () => {
    const { search, project, store, evidence, audit, drive } = setup(true);
    const tools = createTools({
      project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'm',
      store,
      evidence,
      audit,
      connectorFor: () => drive,
      search,
    });
    const out = JSON.parse(
      await tools.find((t) => t.spec.name === 'search_project')!.execute({ query: 'day-2' }),
    ) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the JSON reply is read loosely by the test
    expect(out.cloud_sources).toEqual([{ source_id: 'src_1', provider: 'box', folder: '/Case', files_matching: 1 }]);
    expect(out.cloud_files_matching).toMatchObject([{ source_id: 'src_1', path: '/Case/Transcripts/day-2.txt' }]);
    expect(out.cloud_note).toMatch(/have not been downloaded or read/);
    expect(out.best_matches).toBeUndefined();
    expect(drive.downloads).toBe(0);
    const opened = await tools
      .find((t) => t.spec.name === 'open_document')!
      .execute({ source_id: 'src_1', file_id: out.cloud_files_matching[0].file_id });
    expect(opened).toContain('reader guidelines');
    expect(drive.downloads).toBe(1);
  });

  it('gives the reviewer matches it can go and read', async () => {
    const { search, project, store, evidence, audit, drive } = setup();
    const tools = createTools({
      project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'm',
      store,
      evidence,
      audit,
      connectorFor: () => drive,
      search,
    });
    const out = JSON.parse(
      await tools.find((t) => t.spec.name === 'search_project')!.execute({ query: 'personal rating', max_results: 1 }),
    ) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the JSON reply is read loosely by the test
    expect(out).toMatchObject({
      looked_for: ['personal', 'rating'],
      pages_matching: 2,
      searched: '4 documents, 4 pages; 1 files have no readable text',
    });
    expect(out.best_matches).toHaveLength(1);
    expect(out.note).toMatch(/1 best of 2/);
    const read = await tools
      .find((t) => t.spec.name === 'read_pages')!
      .execute({ evidence_id: out.best_matches[0].evidence_id, start_page: out.best_matches[0].section });
    expect(read).toContain('reader guidelines');
  });
});

describe('a mention of another document', () => {
  it("is kept in the text with the file's name and id, and reads as the name where it cannot link", async () => {
    const { mentionOf, plainMentions, splitMentions } = await import('../src/shared/mentions');
    const text = `Compare with ${mentionOf({ id: 'ev_0a1b2c', name: 'Side [letter].pdf' })} and the email.`;
    expect(text).toBe('Compare with @[Side  letter .pdf](ev_0a1b2c) and the email.');
    expect(splitMentions(text)).toEqual([
      { text: 'Compare with ' },
      { name: 'Side  letter .pdf', evidenceId: 'ev_0a1b2c' },
      { text: ' and the email.' },
    ]);
    expect(plainMentions(text)).toBe('Compare with Side  letter .pdf and the email.');
    // An address, or brackets that are not a mention, are left as they are.
    expect(splitMentions('mail a@b.org [see](note)')).toEqual([{ text: 'mail a@b.org [see](note)' }]);
  });

  it('can name a person, and is typed as "@name" and saved with what it names', async () => {
    const { mentionedMembers, mentionNames, shownMentions, splitMentions, storedMentions } =
      await import('../src/shared/mentions');
    const text = 'Ask @[Ann Lee](mem_a1) and @[Ann](mem_b2) about @[x.pdf](ev_c3).';
    expect(splitMentions(text)[1]).toEqual({ name: 'Ann Lee', memberId: 'mem_a1' });
    expect(mentionedMembers(text)).toEqual(['mem_a1', 'mem_b2']);
    const shown = shownMentions(text);
    expect(shown).toBe('Ask @Ann Lee and @Ann about @x.pdf.');
    expect(storedMentions(shown, mentionNames(text))).toBe(text);
    // The longer name is matched first; a name nobody chose stays as typed.
    expect(storedMentions('@Ann Lee, @Bob', mentionNames(text))).toBe('@[Ann Lee](mem_a1), @Bob');
  });
});

describe('transcribing a document from the Evidence tab', () => {
  it('uses the chosen model, keeps the transcript under the original, and records the access and each call', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    evidence.ocr = async () => ({ text: 'Invoice 7', confidence: 80 });
    const fx = fixture();
    fx.drive.put('/Case/invoice.png', fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')));
    const used: string[] = [];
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
      modelProviderFor: (profile) => ({
        async run() {
          used.push(profile.model);
          return { text: '# INVOICE 7', toolCalls: [], stop: 'end', servedModel: profile.model };
        },
      }),
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const local = await api.saveModelProfile({
      name: 'Ollama',
      kind: 'openai-compatible',
      model: 'llava',
      baseUrl: 'http://localhost:11434/v1',
      dataPolicy: '',
    });
    const original = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/invoice.png',
      actor: store.db.workspace.currentMemberId,
    });

    const id = await api.transcribeDocument(project.id, original.id, local);
    expect(used).toEqual(['llava']);
    const made = store.db.evidence.find((e) => e.id === id)!;
    expect(made).toMatchObject({
      name: 'invoice.png.transcript.md',
      derivedFrom: { evidenceId: original.id, method: 'model-transcript', engine: 'Ollama · llava' },
    });
    expect(evidence.readVerified(made).toString()).toContain('# INVOICE 7');
    const entries = audit.readAll();
    expect(
      entries.find((e) => e.action === 'evidence.access' && (e.detail as { via: string }).via === 'transcribe')?.detail,
    ).toMatchObject({ model: 'llava', clientHost: 'laptop' });
    expect(entries.find((e) => e.action === 'model.request')?.detail).toMatchObject({
      purpose: 'transcribe',
      endpoint: 'http://localhost:11434/v1',
      access: 'private',
      picturesSent: [original.id],
    });
    // Shown on the Evidence tab as sent to that model, with a picture.
    const listed = (await api.listEvidence(project.id)).find((e) => e.id === original.id)!;
    expect(listed.sentTo).toEqual([expect.objectContaining({ profile: 'Ollama', picture: true })]);
  });
});

describe('deleting a transcript the app made', () => {
  it('takes the findings on it with it, is held by a highlight, and is recorded; new findings go to the original', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const events: AgentEvent[] = [];
    evidence.ocr = async () => ({ text: 'Invoice 7', confidence: 80 });
    const fx = fixture();
    fx.drive.put('/Case/invoice.png', fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')));
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: (ev) => events.push(ev),
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
      modelProviderFor: (profile) => ({
        async run() {
          return { text: '# lnv0ice ?? ?', toolCalls: [], stop: 'end', servedModel: profile.model };
        },
      }),
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const local = await api.saveModelProfile({
      name: 'Ollama',
      kind: 'openai-compatible',
      model: 'llava',
      baseUrl: 'http://localhost:11434/v1',
      dataPolicy: '',
    });
    const original = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/invoice.png',
      actor: store.db.workspace.currentMemberId,
    });
    // The model garbled the page: the transcript is a bad one.
    const id = await api.transcribeDocument(project.id, original.id, local);
    const made = store.db.evidence.find((e) => e.id === id)!;
    expect(evidence.hasCopy(made)).toBe(true);
    // While it was written it was listed for the sidebar, with the model writing it, and it ended there too.
    const listed = events.flatMap((e) => (e.type === 'ocr_job' && e.job.kind === 'transcribe' ? [e.job] : []));
    expect(listed[0]).toMatchObject({ id: `transcribe:${original.id}`, stage: 'reading', by: 'Ollama · llava' });
    expect(listed.at(-1)).toMatchObject({ stage: 'done' });
    expect(evidence.transcribeJobs.size).toBe(0);

    // The original is not a transcript, and cannot be deleted this way.
    await expect(api.deleteTranscript(project.id, original.id)).rejects.toThrow(/Only a transcript/);

    // A person's finding on the transcript is recorded on the original, where its quote reads the same...
    const moved = await api.addFinding(project.id, {
      title: 'Invoice number',
      summary: 'The invoice is number 7.',
      severity: 'low',
      citations: [{ evidenceId: id, page: 1, quote: 'Invoice 7' }],
    });
    expect(moved.citations[0]).toMatchObject({ evidenceId: original.id, page: 1, fileName: 'invoice.png' });
    // ...and refused where it does not: the transcript's own garbled words are not the evidence.
    await expect(
      api.addFinding(project.id, {
        title: 'Garbled',
        summary: 'x',
        severity: 'low',
        citations: [{ evidenceId: id, page: 1, quote: 'lnv0ice ?? ?' }],
      }),
    ).rejects.toThrow(/recorded on the original.*evidence_id/);
    // A note about the transcript is about the original.
    const note = await api.addFinding(project.id, {
      title: 'Note',
      summary: 'Check it.',
      severity: 'info',
      citations: [],
      aboutEvidenceId: id,
    });
    expect(note.about?.evidenceId).toBe(original.id);

    // A finding made on the transcript before this rule (as older projects hold) goes with it.
    const old = {
      ...moved,
      id: 'fnd_old',
      title: 'Read from the transcript',
      citations: [{ ...moved.citations[0], evidenceId: id, fileName: made.name, sha256: made.sha256 }],
    };
    store.db.findings.push(old);
    // A highlight on it still holds it, until it is removed.
    const mark = await api.saveAnnotation(project.id, {
      evidenceId: id,
      page: 1,
      quote: 'lnv0ice',
      color: 'yellow',
      comment: '',
    });
    await expect(api.deleteTranscript(project.id, id)).rejects.toThrow(/cited by 1 highlight\b/);
    expect(store.db.evidence.some((e) => e.id === id)).toBe(true);
    await api.removeAnnotation(project.id, mark.id);

    await api.deleteTranscript(project.id, id);
    expect(store.db.evidence.some((e) => e.id === id)).toBe(false);
    expect(store.db.evidence.some((e) => e.id === original.id)).toBe(true);
    expect(evidence.hasCopy(made)).toBe(false);
    const entry = audit.readAll().find((e) => e.action === 'evidence.delete');
    expect(entry).toMatchObject({
      projectId: project.id,
      detail: {
        evidenceId: id,
        name: made.name,
        sha256: made.sha256,
        method: 'model-transcript',
        engine: 'Ollama · llava',
        parentEvidenceId: original.id,
      },
    });
    expect(
      describeAudit(entry!, {
        evidence: (e) => (e === original.id ? 'invoice.png' : undefined),
        member: () => 'Ana',
      }),
    ).toMatch(
      /deleted the formatted transcript written by Ollama · llava, “invoice.png.transcript.md” \(SHA-256 .*\), of “invoice.png”/,
    );
    // The finding that cited it is gone, kept whole in the log; the ones on the original stay.
    expect(store.db.findings.map((f) => f.id).sort()).toEqual([moved.id, note.id].sort());
    const dropped = audit.readAll().find((e) => e.action === 'finding.delete');
    expect(dropped?.detail).toMatchObject({
      findingId: 'fnd_old',
      transcriptId: id,
      finding: { title: 'Read from the transcript' },
    });
    await expect(api.deleteTranscript(project.id, id)).rejects.toThrow();
  });
});

describe('reading a document again by text recognition', () => {
  it('reads a picture again on a person’s request, records who asked, and is refused for a viewer and for a copy', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    let said = 'Invoice 7';
    let calls = 0;
    evidence.ocr = async () => {
      calls += 1;
      return { text: said, confidence: 80 };
    };
    const fx = fixture();
    fx.drive.put('/Case/invoice.png', fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')));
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
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const original = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/invoice.png',
      actor: store.db.workspace.currentMemberId,
    });
    expect((await evidence.text(original)).pages[0]).toBe('Invoice 7');
    expect(calls).toBe(1);

    said = 'Invoice 7 (second reading)';
    await api.readAgain(project.id, original.id);
    expect(calls).toBe(2);
    expect((await evidence.text(original)).pages[0]).toBe('Invoice 7 (second reading)');
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'evidence.access' && (e.detail as { via: string }).via === 'read_again'),
    ).toHaveLength(1);

    // A copy the app made is not read; its original is.
    const [version] = evidence.textVersionsOf(original);
    await expect(api.readAgain(project.id, version.id)).rejects.toThrow(/copy the app made/);
    // A viewer cannot ask for it.
    await api.saveMember({ name: 'Vic Viewer', email: '', role: 'viewer' });
    const vic = store.db.workspace.members.find((m) => m.name === 'Vic Viewer')!.id;
    await api.updateProject(project.id, { memberIds: [store.db.workspace.currentMemberId, vic] });
    store.db.workspace.currentMemberId = vic;
    await expect(api.readAgain(project.id, original.id)).rejects.toThrow(/owner or reviewer/);
  });

  it('deletes a text version, and the original is then read afresh rather than given its words back', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    let said = 'Inv0ice 7';
    let calls = 0;
    evidence.ocr = async () => {
      calls += 1;
      return { text: said, confidence: 80 };
    };
    const fx = fixture();
    fx.drive.put('/Case/invoice.png', fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')));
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
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const original = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/invoice.png',
      actor: store.db.workspace.currentMemberId,
    });
    await evidence.text(original);
    const [bad] = evidence.textVersionsOf(original);
    expect(evidence.readVerified(bad).toString()).toContain('Inv0ice 7');
    // Kept as evidence, but not listed on the Files tab.
    expect((await api.listFileIndex(project.id)).derived.some((d) => d.record.id === bad.id)).toBe(false);

    await api.deleteTranscript(project.id, bad.id);
    expect(evidence.textVersionsOf(original)).toEqual([]);
    expect(audit.readAll().find((e) => e.action === 'evidence.delete')?.detail).toMatchObject({
      evidenceId: bad.id,
      method: 'ocr-text',
      parentEvidenceId: original.id,
    });

    // Read again by the recognizer, not from what was kept: a new version, of the new reading.
    said = 'Invoice 7';
    expect((await evidence.text(original)).pages[0]).toBe('Invoice 7');
    expect(calls).toBe(2);
    const [fresh] = evidence.textVersionsOf(original);
    expect(fresh.id).not.toBe(bad.id);
    expect(evidence.readVerified(fresh).toString()).toContain('Invoice 7');
  });
});

describe('the tables found on a page read by text recognition', () => {
  const cell = (text: string, x: number, y: number) => ({
    text,
    x0: x,
    y0: y,
    x1: x + text.length * 0.01,
    y1: y + 0.02,
  });
  const lines = [
    [cell('Item', 0.1, 0.2), cell('Note', 0.4, 0.2), cell('Total', 0.7, 0.2)],
    [cell('Pens', 0.1, 0.24), cell('a, "box"', 0.4, 0.24), cell('0012', 0.7, 0.24)],
    [cell('Ink', 0.1, 0.28), cell('', 0.4, 0.28), cell('45', 0.7, 0.28)],
    [cell('Pads', 0.1, 0.32), cell('plain', 0.4, 0.32), cell('7', 0.7, 0.32)],
  ].map((l) => l.filter((w) => w.text !== ''));

  it('are listed for the page, copied as CSV and saved as an Excel workbook, and the save is logged', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    evidence.ocr = async () => ({
      text: lines.map((l) => l.map((w) => w.text).join(' ')).join('\n'),
      confidence: 90,
      lines,
    });
    const fx = fixture();
    fx.drive.put('/Case/order.png', fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')));
    const saveTo = path.join(dir, 'order-table.xlsx');
    let asked: string | null = null;
    let cancel = false;
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async (name: string) => {
        asked = name;
        return cancel ? null : saveTo;
      },
      connectorFor: () => fx.drive,
      publicIp: async () => null,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const rec = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/order.png',
      actor: store.db.workspace.currentMemberId,
    });
    await evidence.text(rec);

    const [table] = await api.pageTables(project.id, rec.id, 1);
    expect(table.rows).toEqual([
      ['Item', 'Note', 'Total'],
      ['Pens', 'a, "box"', '0012'],
      ['Ink', '', '45'],
      ['Pads', 'plain', '7'],
    ]);
    expect(await api.pageTables(project.id, rec.id, 2)).toEqual([]);
    expect((await api.viewDocument(project.id, rec.id)).tablePages).toEqual({ 1: 1 });
    // A screen that opened it before it was read asks again afterwards, and reads nothing to be told.
    expect(await api.documentHints(project.id, rec.id)).toMatchObject({ tablePages: { 1: 1 } });

    // CSV for the clipboard: a quoted cell, an empty one, and a number's leading zeros kept.
    expect(await api.pageTableCsv(project.id, rec.id, 1, 0)).toBe(
      '\uFEFFItem,Note,Total\r\nPens,"a, ""box""",0012\r\nInk,,45\r\nPads,plain,7\r\n',
    );
    await expect(api.pageTableCsv(project.id, rec.id, 1, 1)).rejects.toThrow(/no such table/);

    cancel = true;
    expect(await api.exportPageTable(project.id, rec.id, 1, 0)).toBeNull();
    expect(fs.existsSync(saveTo)).toBe(false);
    cancel = false;
    const saved = await api.exportPageTable(project.id, rec.id, 1, 0);
    expect(asked).toBe('order-p1-table1.xlsx');
    expect(saved!.file).toBe(saveTo);
    const [sheet] = await readWorkbook(fs.readFileSync(saveTo));
    expect(sheet).toContain('Pens\ta, "box"\t0012');
    expect(sheet).toContain('Ink\t\t45');
    const logged = audit.readAll().filter((e) => e.action === 'document.table_export');
    expect(logged).toHaveLength(1);
    expect(logged[0].detail).toMatchObject({ evidenceId: rec.id, page: 1, rows: 4, columns: 3, sha256: saved!.sha256 });
  });
});

describe('a document being read by text recognition', () => {
  it('is in the app state while it is read and told to the screen as it starts, moves on and ends', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    evidence.ocr = async () => {
      await held;
      return { text: 'Invoice 7', confidence: 80 };
    };
    const fx = fixture();
    fx.drive.put('/Case/invoice.png', fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')));
    const events: AgentEvent[] = [];
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: (ev) => void events.push(ev),
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const rec = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/invoice.png',
      actor: store.db.workspace.currentMemberId,
    });

    const reading = evidence.text(rec);
    await new Promise((r) => setTimeout(r, 20));
    expect((await api.getState()).ocrJobs).toEqual([
      expect.objectContaining({ evidenceId: rec.id, projectId: project.id, name: 'invoice.png', stage: 'reading' }),
    ]);
    release();
    await reading;
    expect((await api.getState()).ocrJobs).toEqual([]);
    const told = events.filter((e) => e.type === 'ocr_job').map((e) => e.type === 'ocr_job' && e.job);
    expect(told.map((j) => j && [j.stage, j.done, j.total])).toEqual([
      ['reading', 0, 1],
      ['reading', 1, 1],
      ['done', 1, 1],
    ]);
    // Read from its cache the next time: nothing more is told.
    await evidence.text(rec);
    expect(events.filter((e) => e.type === 'ocr_job')).toHaveLength(3);
  });
});
