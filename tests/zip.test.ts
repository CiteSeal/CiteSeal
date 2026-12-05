import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { extractPages, UnsupportedDocument } from '../src/main/extract';
import {
  archiveListing,
  entryName,
  MAX_ARCHIVE_FILES,
  MAX_ENTRY_BYTES,
  planArchive,
  unpackArchive,
  zipEntries,
} from '../src/main/forensics/zip';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import { sha256Hex } from '../src/main/util';
import { fixture, tempDir } from './helpers';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** A Word document: itself a ZIP container, which must keep being read as Word. */
async function docx(text: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/document.xml',
    `<w:document ${W}><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** A ZIP of the files given, deflated, with a fixed date so the same files make the same bytes. */
async function zipOf(files: Record<string, string | Buffer>, compression: 'DEFLATE' | 'STORE' = 'DEFLATE') {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content, { date: new Date(2024, 2, 1, 14, 22) });
  return zip.generateAsync({ type: 'nodebuffer', compression });
}

/** Each central directory record of a ZIP, with where its name starts. */
function centralRecords(bytes: Buffer): { at: number; name: string }[] {
  const out: { at: number; name: string }[] = [];
  for (let at = bytes.indexOf('PK\x01\x02'); at >= 0; at = bytes.indexOf('PK\x01\x02', at + 4)) {
    const n = bytes.readUInt16LE(at + 28);
    out.push({ at, name: bytes.toString('utf8', at + 46, at + 46 + n) });
  }
  return out;
}

/** The ZIP with one file marked as protected by a password, in its central directory and its local header. */
function markEncrypted(bytes: Buffer, name: string): Buffer {
  const out = Buffer.from(bytes);
  const rec = centralRecords(out).find((r) => r.name === name)!;
  out.writeUInt16LE(out.readUInt16LE(rec.at + 8) | 1, rec.at + 8);
  const local = out.readUInt32LE(rec.at + 42);
  out.writeUInt16LE(out.readUInt16LE(local + 6) | 1, local + 6);
  return out;
}

/** The ZIP with one file's stated unpacked size changed, as a hostile archive might state it. */
function stateSize(bytes: Buffer, name: string, size: number): Buffer {
  const out = Buffer.from(bytes);
  const rec = centralRecords(out).find((r) => r.name === name)!;
  out.writeUInt32LE(size, rec.at + 24);
  return out;
}

describe('ZIP archives, read on their own', () => {
  it('lists every file with its size and date, and says why each one not unpacked is not', async () => {
    let bytes = await zipOf({
      'Contracts/lease.txt': 'The lease ends on 31 March 2027.',
      'Contracts/': '',
      'secret.txt': 'Only with the password.',
      'huge.bin': 'small, but says it is not',
      '__MACOSX/Contracts/._lease.txt': 'resource fork',
      'Photos/.DS_Store': 'folder settings',
      'readme.txt': 'Read me.',
    });
    bytes = markEncrypted(bytes, 'secret.txt');
    bytes = stateSize(bytes, 'huge.bin', MAX_ENTRY_BYTES + 1);
    const kept: string[] = [];
    const listed = await unpackArchive(bytes, 1, (e, data) => {
      kept.push(`${e.path}=${data.toString('utf8')}`);
    });
    // Folders are not files; everything else is listed, in the archive's order.
    expect(listed.map((e) => e.path)).toEqual([
      'Contracts/lease.txt',
      'secret.txt',
      'huge.bin',
      '__MACOSX/Contracts/._lease.txt',
      'Photos/.DS_Store',
      'readme.txt',
    ]);
    expect(kept).toEqual(['Contracts/lease.txt=The lease ends on 31 March 2027.', 'readme.txt=Read me.']);
    const [page] = archiveListing('case.zip', listed);
    expect(page).toContain(
      'ZIP archive "case.zip": 6 files, 2 unpacked as documents of their own; 4 files are not, as said beside each.',
    );
    expect(page).toContain('Contracts/lease.txt · 32 bytes · 2024-03-01 14:22:00');
    expect(page).toMatch(/secret\.txt · \d+ bytes · 2024-03-01 14:22:00 · not unpacked: protected by a password/);
    expect(page).toContain('huge.bin · 200.0 MB · 2024-03-01 14:22:00 · not unpacked: larger than 200.0 MB');
    expect(page).toContain('__MACOSX/Contracts/._lease.txt');
    expect(page).toMatch(/Photos\/\.DS_Store · .* · not unpacked: clutter a Mac adds/);
  });

  it('stops at the most files and the most bytes it unpacks from one archive, and lists the rest', async () => {
    const many: Record<string, string> = {};
    for (let i = 0; i <= MAX_ARCHIVE_FILES; i++) many[`f${i}.txt`] = 'x';
    const plan = planArchive(await zipOf(many, 'STORE'));
    expect(plan.filter((e) => !e.skip)).toHaveLength(MAX_ARCHIVE_FILES);
    expect(plan.at(-1)!.skip).toMatch(/past the first 5,000 files/);

    // Eleven files each said to be 200 MB: the last would take the archive past 2 GB, and is never inflated.
    const big: Record<string, string> = {};
    for (let i = 0; i < 11; i++) big[`big${i}.bin`] = 'y';
    let bytes = await zipOf(big, 'STORE');
    for (let i = 0; i < 11; i++) bytes = stateSize(bytes, `big${i}.bin`, MAX_ENTRY_BYTES);
    const sized = planArchive(bytes);
    expect(sized.slice(0, 10).every((e) => !e.skip)).toBe(true);
    expect(sized[10].skip).toMatch(/past 2\.0 GB/);
  });

  it('refuses a file that unpacks to more, or other, than the archive states', async () => {
    const bytes = await zipOf({ 'a.txt': 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    // A bomb understates what it unpacks to: inflating stops at the stated size.
    const listed = await unpackArchive(stateSize(bytes, 'a.txt', 10), 1);
    expect(listed[0].skip).toMatch(/unpacks to more than the size the archive states/);
    // A changed byte in the stored data no longer matches the recorded checksum.
    const stored = await zipOf({ 'b.txt': 'hello there' }, 'STORE');
    const bad = Buffer.from(stored);
    bad[bad.indexOf('hello')] = 'j'.charCodeAt(0);
    expect((await unpackArchive(bad, 1))[0].skip).toMatch(/do not match the checksum/);
  });

  it('never takes a path from the archive as anything but a label', () => {
    expect(entryName('../../etc/passwd')).toBe('etc/passwd');
    expect(entryName('/abs/./x:y?.txt')).toBe('abs/x_y_.txt');
    expect(entryName('C:\\Users\\me\\a.txt')).toBe('C_/Users/me/a.txt');
    expect(entryName('a/\u0000b.txt')).toBe('a/_b.txt');
    expect(entryName('../..')).toBe('file');
  });

  it('reads names in the old DOS character set when they are not UTF-8', async () => {
    const bytes = await zipOf({ 'ab.txt': 'x' });
    const out = Buffer.from(bytes);
    // "ab" written as two code page 437 bytes: 0x80 is Ç and 0xFF a no-break space.
    for (const r of centralRecords(out)) {
      out[r.at + 46] = 0x80;
      out[r.at + 47] = 0xff;
    }
    expect(zipEntries(out)[0].path).toBe('Ç\u00a0.txt');
  });

  it('is only a ".zip": a Word document is read as Word, and a .zip that is not one says so', async () => {
    const word = await docx('Governed by the laws of Delaware.');
    expect((await extractPages(word, 'letter.docx')).pages.join('\n')).toContain('Governed by the laws of Delaware.');
    const listed = await extractPages(word, 'letter.zip');
    expect(listed.pages[0]).toContain('word/document.xml');
    await expect(extractPages(Buffer.from('not an archive at all'), 'fake.zip')).rejects.toThrow(UnsupportedDocument);
    await expect(extractPages(Buffer.from('not an archive at all'), 'fake.zip')).rejects.toThrow(
      /named as a ZIP archive but is not one/,
    );
    const empty = await new JSZip().generateAsync({ type: 'nodebuffer' });
    expect((await extractPages(empty, 'empty.zip')).pages).toEqual(['ZIP archive "empty.zip": it holds no files.']);
  });
});

describe('ZIP archives in a project', () => {
  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    const inner = await zipOf({ 'deep/note.txt': 'The shipment left Rotterdam on 2 May 2024.' });
    let outer = await zipOf({
      'Contracts/lease.txt': 'This lease is governed by the laws of the State of New York. The rent is 12,500 USD.',
      'Letters/letter.docx': await docx('We accept the offer of 4,500 euros.'),
      'inner.zip': inner,
      'locked.txt': 'hidden',
      '__MACOSX/._lease.txt': 'fork',
    });
    outer = markEncrypted(outer, 'locked.txt');
    fx.drive.put('/Case/bundle.zip', outer);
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
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    const tools = createTools({
      project: store.db.projects[0],
      chatId: 'chat_1',
      memberId: store.db.projects[0].memberIds[0],
      modelLabel: 'Scripted / test-model',
      store,
      evidence,
      audit,
      connectorFor: () => fx.drive,
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const acquire = () =>
      evidence.acquire({
        projectId: project.id,
        source,
        connector: fx.drive,
        fileRef: '/Case/bundle.zip',
        actor: store.db.workspace.currentMemberId,
      });
    const entries = (archiveId: string) =>
      store.db.evidence.filter(
        (e) => e.derivedFrom?.evidenceId === archiveId && e.derivedFrom.method === 'archive-entry',
      );
    return { dir, store, audit, evidence, fx, api, project, source, tool, acquire, entries, inner };
  };

  it('unpacks each file as a document of its own when the archive is read, once, with its fingerprint and an audit entry', async () => {
    const f = await setup();
    const archive = await f.acquire();
    // Acquired, not read: nothing is unpacked yet.
    expect(f.entries(archive.id)).toEqual([]);
    const text = await f.evidence.text(archive);
    expect(text.pages[0]).toContain('ZIP archive "bundle.zip": 5 files, 3 unpacked as documents of their own');
    expect(text.pages[0]).toContain('locked.txt');
    expect(text.pages[0]).toMatch(/locked\.txt · .* · not unpacked: protected by a password/);
    const made = f.entries(archive.id);
    expect(made.map((e) => [e.name, e.path, e.derivedFrom!.part])).toEqual([
      ['Contracts/lease.txt', '/Case/bundle.zip/Contracts/lease.txt', 'Contracts/lease.txt'],
      ['Letters/letter.docx', '/Case/bundle.zip/Letters/letter.docx', 'Letters/letter.docx'],
      ['inner.zip', '/Case/bundle.zip/inner.zip', 'inner.zip'],
    ]);
    const lease = made[0];
    const leaseBytes = f.evidence.readVerified(lease);
    expect(lease.sha256).toBe(sha256Hex(leaseBytes));
    expect(lease.derivedFrom).toMatchObject({
      evidenceId: archive.id,
      sha256: archive.sha256,
      method: 'archive-entry',
      engine: 'CiteSeal ZIP reader 1',
    });
    expect(lease.acquiredBy).toBe(archive.acquiredBy);
    const derives = f.audit.readAll().filter((e) => e.action === 'evidence.derive');
    expect(derives).toHaveLength(3);
    expect(derives[0]).toMatchObject({
      actor: 'system',
      detail: {
        method: 'archive-entry',
        entry: 'Contracts/lease.txt',
        sha256: lease.sha256,
        parentEvidenceId: archive.id,
        modified: '2024-03-01 14:22:00',
      },
    });
    const names = {
      evidence: (id: string) => f.store.db.evidence.find((e) => e.id === id)?.name,
      member: () => undefined,
    };
    expect(describeAudit(derives[0], names)).toContain(
      'unpacked “Contracts/lease.txt” from the archive “bundle.zip”, recorded as “Contracts/lease.txt”',
    );
    // Each reads as the file it is: a Word document inside an archive is read as Word.
    expect((await f.evidence.text(made[1])).pages.join('\n')).toContain('We accept the offer of 4,500 euros.');

    // Read again, after its kept text is gone: the same records, no second audit entry.
    fs.rmSync(path.join(f.dir, 'evidence', `${archive.sha256}.text.json`), { force: true });
    await f.evidence.text(archive);
    expect(f.entries(archive.id).map((e) => e.id)).toEqual(made.map((e) => e.id));
    expect(f.audit.readAll().filter((e) => e.action === 'evidence.derive')).toHaveLength(3);

    // Its copy lost, a file is taken from the archive again and checked against its fingerprint.
    fs.rmSync(path.join(f.dir, 'evidence', lease.sha256), { force: true });
    expect(f.evidence.hasCopy(lease)).toBe(false);
    await f.evidence.ensure(lease);
    expect(f.evidence.readVerified(lease).equals(leaseBytes)).toBe(true);
    // A record that does not match what the archive holds is refused, never read past.
    const forged = { ...lease, id: 'ev_forged', sha256: 'f'.repeat(64) };
    await expect(f.evidence.ensure(forged)).rejects.toThrow(
      /could not be taken from the archive "bundle.zip" again exactly/,
    );

    // Never queued to be saved beside the originals: they are in the archive.
    for (const e of made) {
      expect(f.store.db.dirtyDerived).not.toContain(e.id);
      expect(f.store.db.savedDerived).not.toContain(e.id);
    }
  });

  it('unpacks an archive inside an archive only when it is read in turn, and no deeper than three', async () => {
    const f = await setup();
    const archive = await f.acquire();
    await f.evidence.text(archive);
    const inner = f.entries(archive.id).find((e) => e.name === 'inner.zip')!;
    expect(f.entries(inner.id)).toEqual([]);
    expect(f.evidence.archiveDepth(inner)).toBe(2);
    const text = await f.evidence.text(inner);
    expect(text.pages[0]).toContain('deep/note.txt');
    const [note] = f.entries(inner.id);
    expect(note.name).toBe('deep/note.txt');
    expect((await f.evidence.text(note)).pages[0]).toContain('left Rotterdam');

    // Four deep: listed, nothing unpacked.
    const four = await zipOf({ 'x.txt': 'four deep' });
    const three = await zipOf({ 'four.zip': four });
    const listed = await extractPages(three, 'three.zip', { archive: { depth: 4 } });
    expect(listed.pages[0]).toMatch(/four\.zip · .* · not unpacked: the archive is inside 3 others/);
  });

  it('is read by the assistant as its listing, and each file opens with open_archive_entry', async () => {
    const f = await setup();
    const opened: string = await f
      .tool('open_document')
      .execute({ source_id: f.source.id, file_id: '/Case/bundle.zip' });
    const head = JSON.parse(opened.split('\n')[0]);
    expect(head).toMatchObject({ unit: 'section', total: 1, files_unpacked: 3 });
    expect(head.archive_note).toMatch(/open_archive_entry/);
    expect(opened).toContain('Contracts/lease.txt');

    const lease = JSON.parse(
      (
        await f.tool('open_archive_entry').execute({ evidence_id: head.evidence_id, entry: 'Contracts/lease.txt' })
      ).split('\n')[0],
    );
    expect(lease).toMatchObject({ name: 'Contracts/lease.txt', derived_from: head.evidence_id });
    expect(lease.derived_note).toMatch(/unpacked byte for byte from the ZIP archive "bundle.zip"/);
    // By its file name alone, when only one file has it.
    const byName: string = await f
      .tool('open_archive_entry')
      .execute({ evidence_id: head.evidence_id, entry: 'letter.docx' });
    expect(byName).toContain('We accept the offer of 4,500 euros.');
    await expect(
      f.tool('open_archive_entry').execute({ evidence_id: head.evidence_id, entry: 'locked.txt' }),
    ).rejects.toThrow(/has no unpacked file "locked.txt"/);
    // Opening it is logged for the file and for the archive it came from.
    const access = f.audit
      .readAll()
      .filter((e) => e.action === 'evidence.access' && e.detail.via === 'open_archive_entry');
    expect(access.map((e) => e.detail.evidenceId)).toEqual(
      expect.arrayContaining([lease.evidence_id, head.evidence_id]),
    );
  });

  it('reads every file of an archive into search in the normal course, and lists them under the archive', async () => {
    const f = await setup();
    const report = await f.api.crossCheckFiles(f.project.id, { download: true });
    expect(report.fetched?.failed).toEqual([]);
    const found = await f.api.searchProject(f.project.id, 'Rotterdam');
    // Found in the file of the archive inside the archive: unpacked because it was read in turn.
    expect(found.documents.map((d) => d.name)).toEqual(['deep/note.txt']);
    const lease = await f.api.searchProject(f.project.id, '"governed by the laws of the State of New York"');
    expect(lease.hits.map((h) => h.name)).toEqual(['Contracts/lease.txt']);
    // Run again: nothing new is unpacked.
    const before = f.audit.readAll().filter((e) => e.action === 'evidence.derive').length;
    await f.api.crossCheckFiles(f.project.id, { download: true });
    expect(f.audit.readAll().filter((e) => e.action === 'evidence.derive')).toHaveLength(before);

    const index = await f.api.listFileIndex(f.project.id);
    const archiveKey = `${f.source.id}:/Case/bundle.zip`;
    const listed = index.derived.filter((d) => d.record.derivedFrom?.method === 'archive-entry');
    expect(listed.map((d) => [d.record.name, d.parentKey])).toEqual([
      ['Contracts/lease.txt', archiveKey],
      ['Letters/letter.docx', archiveKey],
      ['inner.zip', archiveKey],
      ['deep/note.txt', archiveKey],
    ]);
  });

  it('can be a row of a review table, answered from its own text', async () => {
    const f = await setup();
    const archive = await f.acquire();
    await f.evidence.text(archive);
    const lease = f.entries(archive.id)[0];
    const key = `${lease.sourceId}:${lease.fileRef}`;
    const table = await f.api.createReviewTable(f.project.id, {
      name: 'Leases',
      columns: [{ label: 'Governing law', question: 'Which law governs the lease?', kind: 'text' }],
      rows: [key],
    });
    expect(table.rows).toEqual([
      { key, sourceId: lease.sourceId, fileRef: lease.fileRef, name: 'Contracts/lease.txt', path: lease.path },
    ]);
    const cell = await f.api.answerCell(table.id, table.columns[0].id, key, {
      answer: 'New York',
      citations: [{ page: 1, quote: 'governed by the laws of the State of New York' }],
    });
    expect(cell).toMatchObject({ evidenceId: lease.id, answer: 'New York' });
    expect(cell.citations[0]).toMatchObject({ evidenceId: lease.id, page: 1 });

    // The assistant adds one by its evidence_id, and answers for it.
    const docx = f.entries(archive.id)[1];
    const added = JSON.parse(await f.tool('add_review_rows').execute({ table_id: table.id, archive_files: [docx.id] }));
    expect(added).toEqual({ added: 1, rows: 2 });
    const read = JSON.parse(await f.tool('read_review_table').execute({ table_id: table.id }));
    expect(read.rows.map((r: { file: string; evidence_id: string }) => [r.file, r.evidence_id])).toEqual([
      ['Contracts/lease.txt', lease.id],
      ['Letters/letter.docx', docx.id],
    ]);
    await expect(
      f.tool('add_review_rows').execute({ table_id: table.id, archive_files: [archive.id] }),
    ).rejects.toThrow(/is not a file unpacked from an archive/);
  });

  it('is taken from the archive again on a teammate’s computer, which has only the records', async () => {
    const f = await setup();
    const archive = await f.acquire();
    await f.evidence.text(archive);
    // The teammate's computer: the same records, as the shared log carries them, and none of the copies.
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const theirs = new EvidenceStore(dir, store, audit);
    store.db.evidence = f.store.db.evidence.map((e) => ({ ...e }));
    theirs.resolve = () => ({ connector: f.fx.drive, source: f.source });
    // Asked for a saved copy beside the originals, there is none: a file from an archive is never looked for there.
    const looked: string[] = [];
    theirs.fetchShared = async (rec) => {
      looked.push(rec.id);
      return null;
    };
    const lease = store.db.evidence.find((e) => e.name === 'Contracts/lease.txt')!;
    await theirs.ensure(lease);
    expect(sha256Hex(theirs.readVerified(lease))).toBe(lease.sha256);
    expect(looked).toEqual([]);
    // Reading the archive there finds the files on record, and makes none again.
    await theirs.text(store.db.evidence.find((e) => e.id === archive.id)!);
    expect(store.db.evidence.filter((e) => e.derivedFrom?.method === 'archive-entry')).toHaveLength(3);
    expect(audit.readAll().filter((e) => e.action === 'evidence.derive')).toEqual([]);
  });
});
