import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { fileKey } from '../src/main/fileindex';
import { findTextCopies, textAgrees, textPrint } from '../src/main/forensics/textCopies';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { textCopiesIn, useIndexedPages } from '../src/main/textCopies';
import { fixture, tempDir } from './helpers';

/** A page of a complaint, as its original holds it. */
const COMPLAINT = [
  'Thomas Fassbender, Special Agent with the Wisconsin Department of Justice, Division of Criminal Investigation,',
  'being first duly sworn on oath, states that he is employed as a special agent and that the information',
  'contained herein is based upon his review of the official reports prepared by investigators of the',
  'Calumet County Sheriff Department, Manitowoc County Sheriff Department and the State Crime Laboratory.',
  'On November third the victim was reported missing by her family after she failed to return from an',
  'appointment to photograph a vehicle for a magazine. Her vehicle was later found concealed in a salvage yard',
  'covered with branches and a car hood, and blood was found inside the passenger compartment near the ignition.',
].join('\n');

/**
 * The same page as someone else's text recognition read it: line numbers down the margin, a few letters misread, a
 * header the original does not have. Runs of five words break; the words themselves are mostly there.
 */
const COMPLAINT_READ = COMPLAINT.split('\n')
  .map((line, i) => `${i + 1} ${line.replace(/Department/g, 'Departrnent').replace(/vehicle/, 'veh1cle')}`)
  .join('\n')
  .concat('\nCase 2:12-cv-00192 Filed 02/24/12 Page 1 of 7');

/** A different document of about the same length. */
const MINUTES = [
  'The court held a telephone scheduling conference with counsel for the plaintiff and for each defendant.',
  'Counsel agreed that initial disclosures would be exchanged within thirty days and that written discovery',
  'would close at the end of the following summer. The parties consented to a protective order governing',
  'medical and personnel records. No dispositive motions are pending. The final pretrial conference is set',
  'for the spring, and jury selection will begin the following week. The clerk will mail notice to all parties.',
].join('\n');

describe('a plain-text file that is a copy of another', () => {
  it('agrees with its original by its words, and not with another document of the same length', () => {
    const original = textPrint([COMPLAINT]);
    expect(textAgrees(original, textPrint([COMPLAINT_READ]))).toBeGreaterThan(0.8);
    expect(textAgrees(original, textPrint([MINUTES]))).toBeNull();
    // A short excerpt of it is not a copy of it.
    expect(textAgrees(original, textPrint([COMPLAINT.split('\n').slice(0, 2).join('\n')]))).toBeNull();
  });

  const prints = (texts: Record<string, string>) => {
    const made = new Map(Object.entries(texts).map(([k, t]) => [k, textPrint([t])]));
    return (key: string) => made.get(key) ?? null;
  };

  it('is paired with the file of its name in its folder or in the folder it mirrors, when the words agree', () => {
    const files = [
      { key: 'a', sourceId: 's', path: '/court/dassey/Complaint.pdf' },
      { key: 'a-copy', sourceId: 's', path: '/text/court/dassey/Complaint.txt' },
      { key: 'b', sourceId: 's', path: '/court/Minutes.pdf' },
      { key: 'b-copy', sourceId: 's', path: '/court/Minutes.txt' },
      // Same name, but its words are another document's: not a copy.
      { key: 'c', sourceId: 's', path: '/court/Order.pdf' },
      { key: 'c-txt', sourceId: 's', path: '/text/court/Order.txt' },
      // Same words, but another name: not a copy.
      { key: 'd-txt', sourceId: 's', path: '/text/court/dassey/Exhibit 4.txt' },
      // Same name, but a folder the original is not in.
      { key: 'e-txt', sourceId: 's', path: '/text/jail/Complaint.txt' },
      // In another source: not a copy.
      { key: 'f-txt', sourceId: 't', path: '/court/Minutes.txt' },
    ];
    const copies = findTextCopies(
      files,
      prints({
        a: COMPLAINT,
        'a-copy': COMPLAINT_READ,
        b: MINUTES,
        'b-copy': MINUTES,
        c: COMPLAINT,
        'c-txt': MINUTES,
        'd-txt': COMPLAINT,
        'e-txt': COMPLAINT,
        'f-txt': MINUTES,
      }),
    );
    expect(copies.map((c) => [c.copy, c.of])).toEqual([
      ['a-copy', 'a'],
      ['b-copy', 'b'],
    ]);
    expect(copies[1].alike).toBe(1);
  });

  it('is not paired before both texts are read, nor when two originals are equally close', () => {
    const files = [
      { key: 'pdf', sourceId: 's', path: '/a/Complaint.pdf' },
      { key: 'docx', sourceId: 's', path: '/a/Complaint.docx' },
      { key: 'txt', sourceId: 's', path: '/a/Complaint.txt' },
    ];
    expect(findTextCopies(files, prints({ pdf: COMPLAINT, docx: COMPLAINT }))).toEqual([]);
    expect(findTextCopies(files, prints({ pdf: COMPLAINT, docx: COMPLAINT, txt: COMPLAINT }))).toEqual([]);
    // With only one of them agreeing, that one is the original.
    expect(findTextCopies(files, prints({ pdf: COMPLAINT, docx: MINUTES, txt: COMPLAINT_READ }))).toMatchObject([
      { copy: 'txt', of: 'pdf' },
    ]);
  });
});

describe('text copies in a project', () => {
  const setup = async () => {
    const fx = fixture();
    fx.drive.put('/Case/court/Complaint.md', COMPLAINT);
    fx.drive.put('/Case/text/court/Complaint.txt', COMPLAINT_READ);
    fx.drive.put('/Case/court/Minutes.md', MINUTES);
    // Its name is the minutes', its words the complaint's (not the same bytes as the complaint's file).
    fx.drive.put('/Case/text/court/Minutes.txt', `${COMPLAINT}\nPage 2`);
    for (const ref of [
      '/Case/court/Complaint.md',
      '/Case/text/court/Complaint.txt',
      '/Case/court/Minutes.md',
      '/Case/text/court/Minutes.txt',
    ]) {
      const rec = await fx.evidence.acquire({
        projectId: fx.project.id,
        source: fx.source,
        connector: fx.drive,
        fileRef: ref,
        actor: 'mem_1',
      });
      await fx.evidence.text(rec);
    }
    // A stand-in search: no word matches, and the copy and its original near in meaning.
    const recordAt = (ref: string) => fx.store.db.evidence.find((e) => e.fileRef === ref && !e.derivedFrom)!;
    const nearPage = (ref: string, score: number) => {
      const rec = recordAt(ref);
      return {
        evidenceId: rec.id,
        name: rec.name,
        path: rec.path,
        unit: 'page' as const,
        page: 1,
        snippet: 'The complaint.',
        score,
      };
    };
    const search = {
      search: async () => ({
        terms: ['what', 'was', 'claimed'],
        searched: { documents: 4, pages: 4 },
        totalPages: 0,
        documents: [],
        hits: [],
        providers: [],
        meaning: [nearPage('/Case/text/court/Complaint.txt', 0.81), nearPage('/Case/court/Complaint.md', 0.8)],
        meaningCoverage: { documents: 4, total: 4, working: false },
      }),
    };
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      search: search as never,
    });
    const run = async (name: string, input: unknown) =>
      JSON.parse(await tools.find((t) => t.spec.name === name)!.execute(input)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the JSON reply is read loosely by the test
    return { ...fx, run };
  };

  it('pairs only the copy whose words agree, and tells the assistant to quote the original', async () => {
    const fx = await setup();
    expect(textCopiesIn(fx.store.db, fx.evidence, fx.project.id)).toMatchObject([
      { copy: fileKey('src_1', '/Case/text/court/Complaint.txt'), of: fileKey('src_1', '/Case/court/Complaint.md') },
    ]);

    const listed = await fx.run('list_folder', { source_id: 'src_1', folder_id: '/Case/text/court' });
    const byName = Object.fromEntries((listed.entries as { name: string }[]).map((e) => [e.name, e]));
    expect(byName['Complaint.txt']).toMatchObject({ text_copy_of: { path: '/Case/court/Complaint.md' } });
    expect(byName['Minutes.txt']).not.toHaveProperty('text_copy_of');
    expect(listed.text_copy_note).toMatch(/Quote and cite the original/);
    const originals = await fx.run('list_folder', { source_id: 'src_1', folder_id: '/Case/court' });
    expect((originals.entries as { name: string }[]).find((e) => e.name === 'Complaint.md')).toMatchObject({
      has_text_copy: '/Case/text/court/Complaint.txt',
    });
    expect(originals).not.toHaveProperty('text_copy_note');

    const labels = await fx.run('list_file_labels', {});
    expect(labels.links).toEqual([
      {
        from: '/Case/text/court/Complaint.txt',
        relation: 'is a text copy of',
        to: '/Case/court/Complaint.md',
        note: expect.stringMatching(/^Same name; its text matches \(\d+% alike\)\.$/),
        by: 'the app',
      },
    ]);
    // Nothing is stored: the pair is worked out from the texts.
    expect(fx.store.db.fileLinks).toEqual([]);
  });

  it('marks the copy and its original among the pages near in meaning', async () => {
    const fx = await setup();
    const found = await fx.run('search_project', { query: 'what was claimed' });
    const [copy, original] = found.near_in_meaning as Record<string, unknown>[];
    expect(copy).toMatchObject({
      path: '/Case/text/court/Complaint.txt',
      text_copy_of: { path: '/Case/court/Complaint.md' },
    });
    expect(original).toMatchObject({
      path: '/Case/court/Complaint.md',
      has_text_copy: '/Case/text/court/Complaint.txt',
    });
    expect(found.text_copy_note).toMatch(/Quote and cite the original/);
    expect(found.near_in_meaning_covers).toMatch(/^All 4 documents/);
  });
});

describe('text copies once the documents are no longer kept', () => {
  it('are compared by the pages the search index keeps', async () => {
    const fx = fixture();
    fx.drive.put('/Case/court/Complaint.md', COMPLAINT);
    fx.drive.put('/Case/text/court/Complaint.txt', COMPLAINT_READ);
    const pagesByKey = new Map<string, string[]>();
    const recs = [];
    for (const ref of ['/Case/court/Complaint.md', '/Case/text/court/Complaint.txt']) {
      const rec = await fx.evidence.acquire({
        projectId: fx.project.id,
        source: fx.source,
        connector: fx.drive,
        fileRef: ref,
        actor: 'mem_1',
      });
      pagesByKey.set(fileKey('src_1', ref), (await fx.evidence.text(rec)).pages);
      recs.push(rec);
    }
    // As with sealed copies off: the text kept beside each document is gone once it has been read.
    const gone = { textIfRead: () => null, keptTextStamp: () => null };
    expect(textCopiesIn(fx.store.db, gone, fx.project.id)).toEqual([]);
    useIndexedPages((_p, key) => (pagesByKey.has(key) ? { indexedAt: 'then', pages: pagesByKey.get(key)! } : null));
    try {
      expect(textCopiesIn(fx.store.db, gone, fx.project.id)).toMatchObject([
        { copy: fileKey('src_1', '/Case/text/court/Complaint.txt'), of: fileKey('src_1', '/Case/court/Complaint.md') },
      ]);
    } finally {
      useIndexedPages(null);
    }
    expect(recs).toHaveLength(2);
  });
});

describe('the Files tab', () => {
  it('lists a text copy with its original, and the review screen shows the link between them', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const picked: { folder: string | null } = { folder: null };
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      chooseFolder: async () => picked.folder,
    });
    const docs = fs.realpathSync(tempDir());
    fs.mkdirSync(path.join(docs, 'court'));
    fs.mkdirSync(path.join(docs, 'text', 'court'), { recursive: true });
    fs.writeFileSync(path.join(docs, 'court', 'Complaint.md'), COMPLAINT);
    fs.writeFileSync(path.join(docs, 'text', 'court', 'Complaint.txt'), COMPLAINT_READ);
    const project = await api.createProject({ name: 'Local case', description: '' });
    picked.folder = docs;
    await api.addLocalFolder(project.id);
    // Adding the folder reads its files; the pair is found once both are read.
    let report = null;
    for (let i = 0; i < 400 && !report; i++) {
      await new Promise((r) => setTimeout(r, 10));
      report = await api.lastCrossCheck(project.id);
    }
    const index = await api.listFileIndex(project.id);
    expect(index.others.map((f) => f.path).sort()).toEqual(['/court/Complaint.md', '/text/court/Complaint.txt']);
    const keyOf = (p: string) => index.others.find((f) => f.path === p)!.key;
    expect(index.textCopies).toMatchObject([
      { copy: keyOf('/text/court/Complaint.txt'), of: keyOf('/court/Complaint.md') },
    ]);
    // The map of links people stated is not filled with copies.
    expect(index.links).toEqual([]);

    const copy = store.db.evidence.find((e) => e.name === 'Complaint.txt')!;
    const links = await api.documentLinks(project.id, copy.id);
    expect(links).toMatchObject([
      { outgoing: true, link: { relation: 'is a text copy of', textCopy: {} }, other: { path: '/court/Complaint.md' } },
    ]);
    const original = store.db.evidence.find((e) => e.name === 'Complaint.md')!;
    expect(await api.documentLinks(project.id, original.id)).toMatchObject([
      { outgoing: false, other: { path: '/text/court/Complaint.txt' } },
    ]);
  });
});
