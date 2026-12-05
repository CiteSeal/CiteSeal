// The assistant's one write: a document it wrote in a session, saved as a new file in the app's own
// folder and recorded like every other copy the app makes. And exporting a whole session.
import { readDocx } from '../src/main/docx';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { checkedNote } from '../src/shared/citations';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { createDerivedStore, DERIVED_FOLDER, numberedName, type DerivedStore } from '../src/main/connectors/derived';
import { saveLocalNew } from '../src/main/connectors/localDerived';
import { frozenHtml } from '../src/main/forensics/freeze';
import { EvidenceStore } from '../src/main/evidence';
import type { ModelResponse } from '../src/main/models/types';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { readWorkbook } from '../src/main/spreadsheet';
import { sha256Hex } from '../src/main/util';
import type { AgentEvent, ToolCall } from '../src/shared/types';
import { fixture, tempDir } from './helpers';

const TIMELINE =
  '# Timeline\n\n| Date | Event |\n|---|---|\n| 3 March 2022 | Agreement signed ("renews automatically", contract.txt p. 1) |\n';
/** The timeline as saved: it quotes nothing in a citation, so the note at its end says nothing was checked. */
const SAVED = `${TIMELINE}\n---\n\n${checkedNote(0, 0)}\n`;

async function setup(opts: { store?: (saved: Map<string, Buffer>) => DerivedStore } = {}) {
  const dir = tempDir();
  const store = new Store(dir);
  const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
  const evidence = new EvidenceStore(dir, store, audit);
  const fx = fixture();
  const originals = new Map([...fx.drive.files].map(([k, v]) => [k, Buffer.from(v.bytes)]));
  const saved = new Map<string, Buffer>();
  const events: AgentEvent[] = [];
  const out = path.join(dir, 'session.pdf');
  const printed: string[] = [];
  let script: ((n: number, ids: string[]) => Partial<ModelResponse>)[] = [];
  let calls = 0;
  const api = createApi({
    store,
    audit,
    secrets: new MemorySecretStore(),
    evidence,
    openUrl: async () => {},
    emit: (e) => events.push(e),
    chooseSavePath: async () => out,
    connectorFor: () => fx.drive,
    publicIp: async () => null,
    derivedStoreFor: () =>
      opts.store?.(saved) ?? {
        // Behaves as the providers are told to: add, never replace.
        save: async (_root, name, bytes) => {
          if (!saved.has(name)) saved.set(name, bytes);
        },
        saveNew: async (_root, name, bytes) => {
          for (let n = 1; ; n++) {
            const tried = numberedName(name, n);
            if (!saved.has(tried)) {
              saved.set(tried, bytes);
              return tried;
            }
          }
        },
        fetch: async (_root, name) => saved.get(name) ?? null,
      },
    freeze: async (html) => {
      printed.push(html);
      return Buffer.from(`%PDF ${html.length}`);
    },
    modelProviderFor: () => ({
      async run(req) {
        // The first call names the session; the rest follow the script.
        if (req.tools.length === 0) return { text: 'Timeline', toolCalls: [], stop: 'end', servedModel: 'test-model' };
        const ids = store.db.evidence.filter((e) => !e.derivedFrom).map((e) => e.id);
        const step = script[calls++]?.(calls, ids) ?? { text: 'Done.' };
        const toolCalls = step.toolCalls ?? [];
        return { text: '', toolCalls, stop: toolCalls.length ? 'tool_use' : 'end', servedModel: 'test-model', ...step };
      },
    }),
  });
  store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
  const project = await api.createProject({ name: 'Vendor review', description: '' });
  await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
  const run = async (steps: typeof script, prompt = 'Make me a timeline and save it.') => {
    script = steps;
    calls = 0;
    const chat = await api.createChat(project.id, store.db.settings.modelProfiles[0].id);
    const from = events.length;
    await api.sendMessage(chat.id, prompt);
    for (
      let i = 0;
      i < 400 && !events.slice(from).some((e) => e.chatId === chat.id && (e.type === 'done' || e.type === 'error'));
      i++
    )
      await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 20));
    return chat.id;
  };
  return { api, store, audit, evidence, drive: fx.drive, originals, saved, project, run, out, printed };
}

const call = (id: string, name: string, input: unknown): ToolCall => ({ id, name, input });
const openThenSave = (title = 'Timeline of events'): ((n: number, ids: string[]) => Partial<ModelResponse>)[] => [
  () => ({ toolCalls: [call('t1', 'open_document', { source_id: 'src_x', file_id: '/Case/contract.txt' })] }),
  (_n, ids) => ({ toolCalls: [call('t2', 'save_document', { title, markdown: TIMELINE, based_on: ids })] }),
];

describe('the assistant saving a document it wrote', () => {
  it("adds a new Markdown file to the app's folder, with its own fingerprint, an audit entry, the session, and a place under Files", async () => {
    const f = await setup();
    const source = f.store.db.projects[0].sources[0];
    const steps = openThenSave();
    steps[0] = () => ({
      toolCalls: [call('t1', 'open_document', { source_id: source.id, file_id: '/Case/contract.txt' })],
    });
    const chatId = await f.run(steps);

    const original = f.store.db.evidence.find((e) => !e.derivedFrom)!;
    const doc = f.store.db.evidence.find((e) => e.derivedFrom?.method === 'assistant-document')!;
    expect(doc).toMatchObject({
      name: 'Timeline of events.md',
      sha256: sha256Hex(SAVED),
      size: Buffer.byteLength(SAVED),
      // A document of its own: no original it was made from, only the ones it is based on.
      derivedFrom: { evidenceId: '', method: 'assistant-document', chatId, basedOn: [original.id] },
      path: `/Case/${DERIVED_FOLDER}/Timeline of events.md`,
    });
    expect(f.evidence.parentOf(doc)).toBeUndefined();
    expect(f.evidence.readVerified(doc).toString('utf8')).toBe(SAVED);

    // Saved once, under its own title with no id in front, in the app's folder; nothing else was written.
    expect([...f.saved.keys()]).toEqual(['Timeline of events.md']);
    expect(f.saved.get('Timeline of events.md')!.toString('utf8')).toBe(SAVED);
    expect(new Map([...f.drive.files].map(([k, v]) => [k, v.bytes]))).toEqual(f.originals);

    const log = f.audit.readAll();
    expect(log.find((e) => e.action === 'evidence.derive')).toMatchObject({
      actor: expect.stringMatching(/^agent:/),
      detail: { evidenceId: doc.id, sha256: doc.sha256, method: 'assistant-document', chatId, basedOn: [original.id] },
    });
    expect(log.find((e) => e.action === 'evidence.save_derived')).toMatchObject({
      detail: { evidenceId: doc.id, folder: DERIVED_FOLDER, sha256: doc.sha256 },
    });
    expect(log.find((e) => e.action === 'agent.tool_call' && e.detail.tool === 'save_document')).toBeTruthy();

    const files = await f.api.listFileIndex(f.project.id);
    // Listed on its own, not under contract.txt, with what it is based on.
    expect(files.derived.find((d) => d.record.id === doc.id)).toMatchObject({
      parentKey: null,
      basedOn: ['contract.txt'],
    });
    // The assistant is told where it went in words, with no internal id.
    const result = f.store
      .loadChat(chatId)
      .turns.flatMap((t) => (t.role === 'tool' ? t.results : []))
      .find((r) => r.content.includes('saved_in'))!;
    const where = (JSON.parse(result.content) as { saved_in: string }).saved_in;
    expect(where).toContain('"Timeline of events.md"');
    expect(where).toContain(DERIVED_FOLDER);
    expect(where).not.toMatch(/ev_/);
    // Reading it again on another computer fetches it by that name and checks its fingerprint.
    f.evidence.releaseWorkingCopies();
    expect((await f.api.viewDocument(f.project.id, doc.id)).kind).toBeTruthy();
  });

  it('only ever adds: saving again, under the same title, makes a second file and leaves the first as it was', async () => {
    const f = await setup();
    const source = f.store.db.projects[0].sources[0];
    const steps = openThenSave('Notes');
    steps[0] = () => ({
      toolCalls: [call('t1', 'open_document', { source_id: source.id, file_id: '/Case/contract.txt' })],
    });
    await f.run(steps);
    const first = [...f.saved.entries()];
    await f.run([
      (_n, ids) => ({
        toolCalls: [call('t3', 'save_document', { title: 'Notes', markdown: 'second version', based_on: ids })],
      }),
    ]);
    const docs = f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'assistant-document');
    expect(docs.map((d) => d.name)).toEqual(['Notes.md', 'Notes (2).md']);
    expect([...f.saved.keys()]).toEqual(['Notes.md', 'Notes (2).md']);
    for (const [name, bytes] of first) expect(f.saved.get(name)).toEqual(bytes);
  });

  it('saves a spreadsheet as a new workbook: numbers, dates and formulas as Excel keeps them, each quotation checked and listed', async () => {
    const f = await setup();
    const source = f.store.db.projects[0].sources[0];
    const open = () => ({
      toolCalls: [call('t1', 'open_document', { source_id: source.id, file_id: '/Case/contract.txt' })],
    });
    const sheets = (id: string, quote: string) => [
      {
        name: 'Terms',
        columns: ['Date', 'Term', 'Notice (days)'],
        rows: [
          [{ date: '2022-03-03' }, `Renewal: [[${id} s.1 "${quote}"]]`, 90],
          [null, 'Total', { formula: '=SUM(C2:C2)' }],
        ],
      },
    ];
    // A quotation that is not on the page: nothing is saved.
    const refused = await f.run([
      open,
      (_n, ids) => ({
        toolCalls: [
          call('t2', 'save_spreadsheet', {
            title: 'Terms',
            sheets: sheets(ids[0], 'renews automatically for successive two-year terms'),
            based_on: ids,
          }),
        ],
      }),
    ]);
    const error = f.store
      .loadChat(refused)
      .turns.flatMap((t) => (t.role === 'tool' ? t.results : []))
      .find((r) => r.isError)!;
    expect(error.content).toMatch(/sheet "Terms", cell B2.*does not appear verbatim/);
    expect(f.saved.size).toBe(0);

    const chatId = await f.run([
      open,
      (_n, ids) => ({
        toolCalls: [
          call('t2', 'save_spreadsheet', {
            title: 'Terms',
            sheets: sheets(ids[0], 'renews automatically for successive one-year terms'),
            based_on: ids,
          }),
        ],
      }),
    ]);
    const doc = f.store.db.evidence.find((e) => e.derivedFrom?.method === 'assistant-document')!;
    expect(doc).toMatchObject({ name: 'Terms.xlsx', derivedFrom: { chatId } });
    expect([...f.saved.keys()]).toEqual(['Terms.xlsx']);
    expect(new Map([...f.drive.files].map(([k, v]) => [k, v.bytes]))).toEqual(f.originals);

    // Read back as the app reads any workbook.
    const [terms, sources] = await readWorkbook(f.saved.get('Terms.xlsx')!);
    expect(terms).toContain(
      '2\t2022-03-03\tRenewal: “renews automatically for successive one-year terms” (contract.txt, section 1)\t90',
    );
    expect(terms).toContain('C3\t=SUM(C2:C2)');
    expect(sources).toContain('Sheet "Sources"');
    expect(sources).toContain('Terms\tB2\trenews automatically for successive one-year terms\tcontract.txt\tsection 1');
    expect(f.audit.readAll().find((e) => e.action === 'evidence.derive')).toMatchObject({
      detail: { name: 'Terms.xlsx', quotationsChecked: 1 },
    });
    const view = await f.api.viewDocument(f.project.id, doc.id);
    expect(view).toMatchObject({ kind: 'text', unit: 'sheet' });
  });

  it("on Box, sends nothing but a new file into the app's folder", async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    const f = await setup({
      store: () =>
        createDerivedStore(
          'box',
          async () => 't',
          async (url, init) => {
            sent.push({ method: (init?.method ?? 'GET').toUpperCase(), url, body: init?.body });
            if (url.includes('/folders/') && url.includes('/items'))
              return Response.json({ entries: [{ type: 'folder', id: '77', name: DERIVED_FOLDER }], total_count: 1 });
            return Response.json({});
          },
        ),
    });
    const source = f.store.db.projects[0].sources[0];
    // A Box folder id, as Box gives them; the fake drive finds files by path.
    source.root = { ...source.root!, ref: 'd_12' };
    const steps = openThenSave('../../Case/contract.txt');
    steps[0] = () => ({
      toolCalls: [call('t1', 'open_document', { source_id: source.id, file_id: '/Case/contract.txt' })],
    });
    await f.run(steps);
    for (let i = 0; i < 100 && !sent.some((s) => s.method === 'POST'); i++) await new Promise((r) => setTimeout(r, 5));
    const writes = sent.filter((s) => s.method !== 'GET');
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toBe('https://upload.box.com/api/2.0/files/content');
    const attributes = JSON.parse(String((writes[0].body as FormData).get('attributes'))) as {
      name: string;
      parent: { id: string };
    };
    // Into the app's folder, under a name of its own that cannot climb out of it or match the original.
    expect(attributes.parent.id).toBe('77');
    expect(attributes.name).not.toMatch(/[\\/]/);
    expect(attributes.name.endsWith('.md')).toBe(true);
    expect(attributes.name).toBe('.._.._Case_contract.txt.md');
  });

  it('refuses a document not on record in this project, and cannot save where saving is not set up', async () => {
    const fx = fixture();
    const base = {
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'm',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
    };
    const without = createTools(base).find((t) => t.spec.name === 'save_document')!;
    await expect(without.execute({ title: 'x', markdown: 'y', based_on: ['ev_1'] })).rejects.toThrow(/cannot be saved/);

    const savedFor: string[][] = [];
    const tools = createTools({
      ...base,
      saveDocument: async ({ basedOn }) => {
        savedFor.push(basedOn.map((b) => b.id));
        return { record: basedOn[0], location: 'x' };
      },
    });
    const save = tools.find((t) => t.spec.name === 'save_document')!;
    await expect(save.execute({ title: 'x', markdown: 'y', based_on: ['ev_nope'] })).rejects.toThrow(
      /No evidence record/,
    );
    await expect(save.execute({ title: 'x', markdown: 'y', based_on: [] })).rejects.toThrow(/Invalid input/);
    const other = await fx.evidence.acquire({
      projectId: 'proj_other',
      source: fx.source,
      connector: fx.drive,
      fileRef: '/Case/contract.txt',
      actor: 'mem_1',
    });
    await expect(save.execute({ title: 'x', markdown: 'y', based_on: [other.id] })).rejects.toThrow(
      /No evidence record/,
    );
    expect(savedFor).toEqual([]);
  });
});

describe('exporting a session', () => {
  it('prints a saved document as it was saved, with its checked quotations marked, and logs how many were checked', async () => {
    const f = await setup();
    const source = f.store.db.projects[0].sources[0];
    const chatId = await f.run([
      () => ({ toolCalls: [call('t1', 'open_document', { source_id: source.id, file_id: '/Case/contract.txt' })] }),
      (_n, ids) => ({
        toolCalls: [
          call('t2', 'save_document', {
            title: 'Renewal',
            markdown: `| Date | Event |\n|---|---|\n| 2022 | Term [[${ids[0]} p.1 "renews automatically"]] |\n`,
            based_on: ids,
          }),
        ],
      }),
    ]);
    const doc = f.store.db.evidence.find((e) => e.derivedFrom?.method === 'assistant-document')!;
    const text = f.evidence.readVerified(doc).toString('utf8');
    expect(text).toContain(
      `“renews automatically” ([contract.txt, section 1](citeseal:${doc.derivedFrom!.basedOn![0]}/1 "Quotation checked word for word"))`,
    );
    expect(f.audit.readAll().find((e) => e.action === 'evidence.derive')!.detail).toMatchObject({
      quotationsChecked: 1,
      pageLinks: 0,
    });
    await f.api.exportChat(chatId);
    const html = f.printed.at(-1)!;
    expect(html).toContain('<td>Term “renews automatically” (contract.txt, section 1 ✓)</td>');
    expect(html).toContain('Quotations marked ✓ (1) were found word for word on the page cited when it was saved.');
    // What the assistant sent is only in the appendix.
    const main = html.split('Appendix: the steps as recorded')[0];
    expect(main).not.toContain('citeseal:');
    expect(main).not.toContain('[[');
  });

  it('prints every message, reply and step to a PDF where the person chooses, and logs its fingerprint', async () => {
    const f = await setup();
    const source = f.store.db.projects[0].sources[0];
    const steps = openThenSave();
    steps[0] = () => ({
      toolCalls: [call('t1', 'open_document', { source_id: source.id, file_id: '/Case/contract.txt' })],
    });
    steps.push(() => ({ text: 'Saved the timeline as "Timeline of events.md".' }));
    const chatId = await f.run(steps, 'Make me a timeline of the renewal.');

    const result = await f.api.exportChat(chatId);
    const bytes = fs.readFileSync(f.out);
    expect(result).toEqual({ file: f.out, sha256: sha256Hex(bytes), bytes: bytes.length });
    const html = f.printed.at(-1)!;
    expect(html).toContain('Make me a timeline of the renewal.');
    expect(html).toContain('Saved the timeline as');
    // In plain words, with the saved document laid out as a real table, and the raw detail only in the appendix.
    const [main, appendix] = html.split('Appendix: the steps as recorded');
    expect(main).toMatch(/Opened document contract\.txt, 2 lines?\.|Opened document contract\.txt, \d+ \w+\./);
    expect(main).toContain('Saved a document');
    expect(main).toContain('<th>Date</th>');
    expect(main).toContain('<td>3 March 2022</td>');
    expect(main).not.toContain('source_id');
    expect(main).not.toContain('|---|');
    expect(appendix).toContain('source_id');
    expect(appendix).toContain(
      sha256Hex(f.store.loadChat(chatId).turns.flatMap((t) => (t.role === 'tool' ? t.results : []))[0].content),
    );
    expect(html).toContain("default-src 'none'");
    expect(f.audit.readAll().at(-1)).toMatchObject({
      action: 'chat.export',
      detail: { chatId, format: 'pdf', sha256: sha256Hex(bytes), steps: 2 },
    });
    await expect(f.api.showExportedFile(f.out)).resolves.toBeUndefined();

    // As a Word document: the same session, written from the same pages, and logged as one.
    const printedBefore = f.printed.length;
    const word = await f.api.exportChat(chatId, 'docx');
    const docx = fs.readFileSync(f.out);
    expect(word).toEqual({ file: f.out, sha256: sha256Hex(docx), bytes: docx.length });
    expect(f.printed.length).toBe(printedBefore);
    const text = await readDocx(docx);
    expect(text).toContain('Make me a timeline of the renewal.');
    expect(text).toContain('3 March 2022');
    expect(text).toContain('Appendix: the steps as recorded');
    expect(f.audit.readAll().at(-1)).toMatchObject({
      action: 'chat.export',
      detail: { chatId, format: 'docx', sha256: sha256Hex(docx) },
    });
  });
});

describe('saving a document from a folder on this computer', () => {
  const local = async () => {
    const dir = tempDir();
    const docs = path.join(dir, 'Matter');
    fs.mkdirSync(path.join(docs, DERIVED_FOLDER), { recursive: true });
    fs.writeFileSync(path.join(docs, 'contract.txt'), 'This Agreement renews automatically.');
    // Someone's own file of the same name is already there.
    fs.writeFileSync(path.join(docs, DERIVED_FOLDER, 'Timeline.md'), 'mine');
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const events: AgentEvent[] = [];
    const shown: string[] = [];
    const out = path.join(dir, 'copy.md');
    let step = 0;
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: (e) => events.push(e),
      chooseSavePath: async () => out,
      chooseFolder: async () => docs,
      showInFolder: (file) => shown.push(file),
      publicIp: async () => null,
      modelProviderFor: () => ({
        async run(req) {
          if (req.tools.length === 0) return { text: 'Timeline', toolCalls: [], stop: 'end', servedModel: 'm' };
          const src = store.db.projects[0].sources[0].id;
          const ids = store.db.evidence.map((e) => e.id);
          const script: Partial<ModelResponse>[] = [
            { toolCalls: [call('t1', 'open_document', { source_id: src, file_id: '/contract.txt' })] },
            { toolCalls: [call('t2', 'save_document', { title: 'Timeline', markdown: TIMELINE, based_on: ids })] },
            { text: 'Done.' },
          ];
          const s = script[step++] ?? { text: 'Done.' };
          return { text: '', toolCalls: [], stop: s.toolCalls?.length ? 'tool_use' : 'end', servedModel: 'm', ...s };
        },
      }),
    });
    const project = await api.createProject({ name: 'Local', description: '' });
    await api.addLocalFolder(project.id);
    const chat = await api.createChat(project.id, store.db.settings.modelProfiles[0].id);
    await api.sendMessage(chat.id, 'Save a timeline.');
    for (let i = 0; i < 400 && !events.some((e) => e.type === 'done' || e.type === 'error'); i++)
      await new Promise((r) => setTimeout(r, 5));
    return { api, store, audit, docs, project, chatId: chat.id, shown, out };
  };

  it('adds a new file to _CiteSeal in the folder, never over one that is there, and says where it went', async () => {
    const f = await local();
    const doc = f.store.db.evidence.find((e) => e.derivedFrom?.method === 'assistant-document')!;
    const file = path.join(fs.realpathSync(f.docs), DERIVED_FOLDER, 'Timeline (2).md');
    expect(doc).toMatchObject({ name: 'Timeline (2).md', path: `/${DERIVED_FOLDER}/Timeline (2).md`, savedTo: file });
    expect(fs.readFileSync(file, 'utf8')).toBe(SAVED);
    expect(fs.readFileSync(path.join(f.docs, DERIVED_FOLDER, 'Timeline.md'), 'utf8')).toBe('mine');
    expect(fs.readFileSync(path.join(f.docs, 'contract.txt'), 'utf8')).toBe('This Agreement renews automatically.');
    expect(f.audit.readAll().find((e) => e.action === 'evidence.save_derived')).toMatchObject({
      detail: { evidenceId: doc.id, provider: 'local', file, sha256: doc.sha256 },
    });
    // The assistant is told the true place, to repeat to the person.
    const result = f.store
      .loadChat(f.chatId)
      .turns.flatMap((t) => (t.role === 'tool' ? t.results : []))
      .find((r) => r.content.includes('saved_in'))!;
    expect(result.content).toContain(file.replace(/\\/g, '\\\\'));
    // From the Files tab: shown in its folder, or a copy saved where the person chooses.
    await f.api.showSavedFile(doc.id);
    expect(f.shown).toEqual([file]);
    expect(await f.api.saveCopyOf(f.project.id, doc.id)).toBe(f.out);
    expect(fs.readFileSync(f.out, 'utf8')).toBe(SAVED);
    expect(f.audit.readAll().at(-1)).toMatchObject({
      action: 'evidence.save_copy',
      detail: { evidenceId: doc.id, sha256: doc.sha256 },
    });
    // The folder is passed over when the project's files are listed: what is in it is not an original.
    const index = await f.api.listFileIndex(f.project.id);
    expect([...index.files, ...index.others].some((x) => x.path.includes(DERIVED_FOLDER))).toBe(false);
  });
});

describe('the code that adds a file to a folder on this computer', () => {
  it('makes only new files, only in _CiteSeal, and refuses a _CiteSeal that leads elsewhere', () => {
    const dir = tempDir();
    const a = saveLocalNew(dir, 'Notes.md', Buffer.from('one'));
    const b = saveLocalNew(dir, 'Notes.md', Buffer.from('two'));
    expect(path.dirname(a)).toBe(path.join(fs.realpathSync(dir), DERIVED_FOLDER));
    expect([path.basename(a), path.basename(b)]).toEqual(['Notes.md', 'Notes (2).md']);
    expect(fs.readFileSync(a, 'utf8')).toBe('one');
    for (const bad of ['../escape.md', 'a/b.md', '..', ''])
      expect(() => saveLocalNew(dir, bad, Buffer.from('x'))).toThrow(/not a file name/);
    expect(fs.existsSync(path.join(dir, 'escape.md'))).toBe(false);

    const other = tempDir();
    const linked = tempDir();
    fs.symlinkSync(other, path.join(linked, DERIVED_FOLDER));
    expect(() => saveLocalNew(linked, 'x.md', Buffer.from('x'))).toThrow(/not a plain folder/);
    expect(fs.readdirSync(other)).toEqual([]);
  });
});

describe('a new file under its own name in cloud storage', () => {
  it('takes the next free name when one is taken, and never asks to replace', async () => {
    const sent: { mode: unknown; path: unknown }[] = [];
    const store = createDerivedStore(
      'dropbox',
      async () => 't',
      async (_url, init) => {
        const arg = JSON.parse((init?.headers as Record<string, string>)['Dropbox-API-Arg']) as {
          mode: unknown;
          path: unknown;
        };
        sent.push(arg);
        return sent.length < 3
          ? new Response('{"error_summary":"path/conflict/file/."}', { status: 409 })
          : Response.json({});
      },
    );
    expect(
      await store.saveNew(
        { ref: 'id:1', kind: 'folder', name: 'D', path: '/Docs' },
        'Case Timeline.md',
        Buffer.from('x'),
      ),
    ).toBe('Case Timeline (3).md');
    expect(sent.map((s) => s.path)).toEqual([
      `/Docs/${DERIVED_FOLDER}/Case Timeline.md`,
      `/Docs/${DERIVED_FOLDER}/Case Timeline (2).md`,
      `/Docs/${DERIVED_FOLDER}/Case Timeline (3).md`,
    ]);
    expect(sent.every((s) => s.mode === 'add')).toBe(true);
  });
});

describe('freezing a Markdown file', () => {
  const rec = (name: string) =>
    ({
      id: 'ev_1',
      name,
      sha256: 'a'.repeat(64),
      version: null,
    }) as unknown as import('../src/shared/types').EvidenceRecord;
  const md =
    '# SFFA v. Harvard\n\n| Date | Event |\n|---|---|\n| 2014 | **Filed** |\n\n<script>alert(1)</script>\n\n![chart](https://example.test/x.png)\n';

  it('prints it rendered, says so, and loads or runs nothing', () => {
    const html = frozenHtml(rec('Timeline.md'), { unit: 'page', pages: [md] }, '2026-11-30');
    expect(html).toContain('<h1>SFFA v. Harvard</h1>');
    expect(html).toContain('<th>Date</th>');
    expect(html).toContain('<strong>Filed</strong>');
    expect(html).not.toContain('|---|');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('[picture: chart]');
    expect(html).toContain('rendered here for reading');
    expect(html).toContain(`SHA-256 ${'a'.repeat(64)}`);
    expect(html).toContain('The original is the evidence.');
    expect(html).toContain("default-src 'none'");
  });

  it('leaves a plain-text file as its text', () => {
    const html = frozenHtml(rec('notes.txt'), { unit: 'page', pages: [md] }, '2026-11-30');
    expect(html).toContain('# SFFA v. Harvard');
    expect(html).toContain('|---|');
    expect(html).not.toContain('rendered here for reading');
  });
});
