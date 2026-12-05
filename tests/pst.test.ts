import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { FolderDrive } from '../src/main/connectors/demo';
import { LARGE_FILE_KINDS } from '../src/main/connectors/types';
import { isOutlookDataFile } from '../src/main/email/read';
import { firstDate, itemKind, PST_LIMITS, pstAttachment, readPst, rtfToText } from '../src/main/email/pst';
import { splitThread } from '../src/shared/thread';
import { EvidenceStore } from '../src/main/evidence';
import { UnsupportedDocument } from '../src/main/extract';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import type { OcrJob } from '../src/shared/types';
import { sha256Hex } from '../src/main/util';
import { fixture, tempDir } from './helpers';

/**
 * Outlook data files, read with the sample files pst-extractor ships (an Enron .pst and two .ost files from
 * Outlook.com, with the attachments one of them holds saved beside them). They are read where they are installed and
 * never copied into the repository; without them these tests are skipped.
 */
const SAMPLES = path.resolve('node_modules/pst-extractor/example/testdata');
const have = fs.existsSync(path.join(SAMPLES, 'enron.pst'));
if (!have) console.warn(`Skipping the Outlook data file tests: pst-extractor's sample files are not at ${SAMPLES}.`);
const sample = (name: string) => path.join(SAMPLES, name);
const ENRON = sample('enron.pst');
const OST = sample('pstextractortest@outlook.com.ost');
const OST_PDF = sample('pstextractortestpdf@outlook.com.ost');

describe.skipIf(!have)('reading an Outlook data file', () => {
  it('reads every item as a message, in the same order every time', async () => {
    const first = await readPst(ENRON, 'enron.pst');
    const again = await readPst(ENRON, 'enron.pst');
    expect(first.unit).toBe('message');
    // 71 items, and nothing left out to say: no note after them.
    expect(first.pages).toHaveLength(71);
    expect(again.pages).toEqual(first.pages);
    expect(again.at).toEqual(first.at);
    // The folder's own item comes before its subfolders; the subfolders follow in the order the file lists them.
    expect(first.pages[0]).toMatch(/^Subject: Power Mart '01 - Register online for your FREE exhibition pass!$/m);
    expect(first.pages[1]).toMatch(/^Subject: New OBA's$/m);
    expect(first.pages.at(-1)).toMatch(/^Subject: PPL EnergyPlus Golf Outing$/m);
    // Every message the library's own example lists for this file is here, each once.
    const listed = fs
      .readFileSync(sample('output.txt'), 'utf8')
      .split(/^\.\/testdata\//m)
      .find((part) => part.startsWith('enron.pst'))!
      .split(/\r?\n/)
      .flatMap((l) => /Sender: .*?, Subject:(.*)$/.exec(l)?.[1] ?? [])
      .map((s) => s.trim());
    const subjects = first.pages.map((p) => /^Subject: (.*)$/m.exec(p)![1].trim());
    expect(subjects.sort()).toEqual(listed.sort());
  });

  it('writes each message as its headers, its folder and its attachments, then its body', async () => {
    const { pages, attachments } = await readPst(ENRON, 'enron.pst');
    const last = pages[70];
    expect(last.split('\n\n')[0].split('\n')).toEqual([
      'From: tsschuler@pplweb.com@ENRON <IMCEANOTES-tsschuler+40pplweb+2Ecom+40ENRON@ENRON.com>',
      'To: Lokay  Michelle <Michelle.Lokay@ENRON.com>',
      'Date: Fri, 22 Jun 2001 08:22:12 -0700 (PDT) Fri, 22 Jun 2001 08:22:12 -0500',
      'Subject: PPL EnergyPlus Golf Outing',
      'Folder: Top of Personal Folders/lokay-m/MLOKAY (Non-Privileged)/Personal',
      'Attachments: AreaHotels.doc (20 KB); brooksidedirections.doc (88 KB)',
    ]);
    expect(last).toContain('I have attached the directions to the Brookside Country Club.');
    expect(attachments[70]).toEqual([
      { name: 'AreaHotels.doc', contentType: 'application/msword', size: 20480 },
      { name: 'brooksidedirections.doc', contentType: 'application/msword', size: 89600 },
    ]);
    expect(pages[0]).toMatch(/^From: Mailbox - Ftenergy1 <ftenergy1@FTENERGY.COM>$/m);
    expect(pages[0]).toMatch(/^Folder: Top of Personal Folders\/lokay-m\/MLOKAY \(Non-Privileged\)$/m);
  });

  it('reads an .ost, saying which items its folders list that it does not hold, and labels what is not mail', async () => {
    const { pages, attachments } = await readPst(OST, 'mailbox.ost');
    expect(pages).toHaveLength(48);
    const note = pages.at(-1)!;
    expect(note).toMatch(/^About this mailbox \(written by the app, not part of the file\)/);
    expect(note).toContain('47 messages were read from "mailbox.ost"');
    expect(note).toContain('135 items listed in its folders are not held in the file.');
    const appointment = pages.find((p) => p.startsWith('Item: Appointment'))!;
    expect(appointment).toMatch(/^Start: \d{4}-\d{2}-\d{2}T/m);
    expect(appointment).not.toMatch(/^From:/m);
    expect(appointment).toMatch(/^Folder: Root - Mailbox\/IPM_SUBTREE\/Calendar/m);
    // A picture the HTML shows is inline; a PDF with a content id is still an attachment to open.
    expect(attachments.flat().find((a) => a.name === 'colors.png')).toMatchObject({ inline: true });
    expect(attachments.flat().find((a) => a.name === 'Clinometer Usage.pdf')!.inline).toBeUndefined();
  });

  it('unpacks one attachment, byte for byte, by where its message is or by walking to it', async () => {
    const { attachments, at } = await readPst(OST_PDF, 'pdf.ost');
    expect(attachments[0][0].name).toBe('Clinometer Usage.pdf');
    const saved = fs.readFileSync(sample('attachments/Clinometer Usage.pdf'));
    const found = await pstAttachment(OST_PDF, 'pdf.ost', '0.0', at[0]);
    expect(found).toMatchObject({ name: 'Clinometer Usage.pdf', contentType: 'application/pdf' });
    expect(sha256Hex(found.data)).toBe(sha256Hex(saved));
    expect(sha256Hex((await pstAttachment(OST_PDF, 'pdf.ost', '0.0')).data)).toBe(sha256Hex(saved));
    await expect(pstAttachment(OST_PDF, 'pdf.ost', '0.9', at[0])).rejects.toThrow('"pdf.ost" has no attachment 0.9.');
  });

  it('says in the text what its caps leave out', async () => {
    const few = await readPst(ENRON, 'enron.pst', { limits: { messages: 5, messageChars: 200, textChars: 1e9 } });
    expect(few.pages).toHaveLength(6);
    expect(few.attachments).toHaveLength(5);
    expect(few.pages[0]).toMatch(
      /\[The rest of this message's text, [\d,]+ more characters, is not read: the app keeps at most 200 characters of one message of an Outlook data file\.\]/,
    );
    expect(few.pages[5]).toContain(
      'Reading stopped after message 5, because the app reads at most 5 messages of one Outlook data file.',
    );
    expect(few.pages[5]).toMatch(/messages are longer than 200 characters; each says where its text stops/);

    const short = await readPst(ENRON, 'enron.pst', { limits: { ...PST_LIMITS, textChars: 6000 } });
    expect(short.pages.length).toBeLessThan(71);
    expect(short.pages.at(-1)).toContain('the app keeps at most 6,000 characters of text of one Outlook data file');
  });

  it('says plainly when a file is not an Outlook data file', async () => {
    const file = path.join(tempDir(), 'mail.pst');
    fs.writeFileSync(file, 'This is a note someone named mail.pst.');
    const err = await readPst(file, 'mail.pst').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnsupportedDocument);
    expect((err as Error).message).toBe(
      '"mail.pst" is not an Outlook data file: it does not begin as a .pst or .ost file does. It may be another kind of file with that name, or damaged.',
    );
  });
});

describe('the pieces of the reader', () => {
  it('knows an Outlook data file by its name', () => {
    expect(['a.pst', 'B.OST'].map(isOutlookDataFile)).toEqual([true, true]);
    expect(['a.mbox', 'pst', '.pst'].map(isOutlookDataFile)).toEqual([false, false, false]);
    expect([...LARGE_FILE_KINDS].sort()).toEqual(['.ost', '.pst']);
  });

  it('gives a date once when the headers wrote it twice over', () => {
    expect(firstDate('Thu, 23 Aug 2001 15:49:51 -0700 (PDT),Thu, 23 Aug 2001 15:49:51 -0600')).toBe(
      'Thu, 23 Aug 2001 15:49:51 -0700 (PDT)',
    );
    // A date with its own comma, and one with none, are left as they are.
    expect(firstDate('Thu, 23 Aug 2001 15:49:51 -0700')).toBe('Thu, 23 Aug 2001 15:49:51 -0700');
    expect(firstDate('23 Aug 2001 15:49:51 -0700')).toBe('23 Aug 2001 15:49:51 -0700');
    expect(firstDate(undefined)).toBeUndefined();
  });

  it('keeps the folder and the attachments among a message’s header lines, not in its body', () => {
    const page =
      'From: Ana Diaz <ana@acme.example>\nTo: bo@acme.example\nDate: Thu, 23 Aug 2001 15:49:51 -0700\nSubject: Renewal\n' +
      'Folder: Top of Personal Folders/Inbox\nAttachments: terms.pdf (14 KB)\n\nThe renewal is attached.\n';
    const [message] = splitThread([page], 'email');
    const words = (spans: { start: number; end: number }[]) => spans.map((s) => page.slice(s.start, s.end)).join('');
    expect(words(message.head)).toContain('Folder: Top of Personal Folders/Inbox');
    expect(words(message.head)).toContain('Attachments: terms.pdf (14 KB)');
    expect(words(message.body).trim()).toBe('The renewal is attached.');
  });

  it('names the kinds of item that are not mail', () => {
    expect(itemKind('IPM.Appointment')).toBe('Appointment');
    expect(itemKind('IPM.Contact')).toBe('Contact');
    expect(itemKind('IPM.Task')).toBe('Task');
    expect(itemKind('IPM.StickyNote')).toBe('Note');
    expect(itemKind('IPM.Note')).toBeUndefined();
    expect(itemKind('IPM.Schedule.Meeting.Request')).toBeUndefined();
  });

  it('reads the words of an RTF body, leaving out what is not shown', () => {
    const rtf =
      '{\\rtf1\\ansi\\ansicpg1252\\fromhtml1 {\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red0\\green0\\blue0;}' +
      "{\\*\\htmltag64 <p>}Pre\\'e7o final: 4,500.\\par Caf\\u233?\\tab ok\\par{\\*\\generator Riched20;}Thanks\\}}";
    expect(rtfToText(rtf)).toBe('Preço final: 4,500.\nCafé\tok\nThanks}');
  });
});

describe.skipIf(!have)('an Outlook data file in a project', () => {
  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    // Anything over 1 MB is too large for memory here, so the 14 MB sample takes the path a 20 GB mailbox takes.
    evidence.limits = { inMemory: 1024 * 1024, large: 100 * 1024 * 1024, largeKinds: LARGE_FILE_KINDS };
    const whole = vi.spyOn(evidence, 'readVerified');
    const drive = new FolderDrive('box', SAMPLES);
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      connectorFor: () => drive,
      publicIp: async () => null,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const jobs: OcrJob[] = [];
    const told = evidence.onOcrJob;
    evidence.onOcrJob = (job) => {
      jobs.push(job);
      told?.(job);
    };
    const project = await api.createProject({ name: 'Enron', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/', kind: 'folder', name: 'testdata', path: '/' });
    const source = store.db.projects[0].sources[0];
    const tools = createTools({
      project: store.db.projects[0],
      chatId: 'chat_1',
      memberId: store.db.projects[0].memberIds[0],
      modelLabel: 'Scripted / test-model',
      store,
      evidence,
      audit,
      connectorFor: () => drive,
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const head = JSON.parse(
      (await tool('open_document').execute({ source_id: source.id, file_id: '/enron.pst' })).split('\n')[0],
    );
    const record = store.db.evidence.find((e) => e.id === head.evidence_id)!;
    /** Whether the mailbox itself was ever asked for as bytes in memory. */
    const readWhole = () => whole.mock.calls.some(([rec]) => rec.id === record.id);
    return { dir, store, audit, evidence, api, project, source, tool, head, record, readWhole, whole, jobs };
  };

  it('is acquired a piece at a time and read from disk, never whole into memory', async () => {
    const f = await setup();
    expect(f.record.size).toBe(fs.statSync(ENRON).size);
    expect(f.record.sha256).toBe(sha256Hex(fs.readFileSync(ENRON)));
    expect(f.head).toMatchObject({ unit: 'message', total: 71 });
    // Its reading is shown as one of messages, as it goes.
    expect(f.jobs[0]).toMatchObject({ name: 'enron.pst', stage: 'reading', counting: 'messages', total: 71 });
    expect(f.jobs.at(-1)).toMatchObject({ stage: 'done', done: 71 });
    expect(f.head.attachments).toContainEqual({ attachment: '70.1', name: 'brooksidedirections.doc', size: 89600 });
    expect(f.readWhole()).toBe(false);
    // Asked for whole, it refuses, saying why.
    expect(() => f.evidence.readVerified(f.record)).toThrow(/is read only from the copy on disk/);
    f.whole.mockClear();
    const view = await f.api.viewDocument(f.project.id, f.record.id);
    expect(view).toMatchObject({ kind: 'text', unit: 'message' });
    expect(view.sections).toHaveLength(71);
    expect(view.email!.thread[0]).toMatchObject({ how: 'file', from: 'Mailbox - Ftenergy1 <ftenergy1@FTENERGY.COM>' });
    expect(view.email!.attachments.find((a) => a.part === '70.1')).toMatchObject({
      message: 70,
      name: 'brooksidedirections.doc',
      size: 89600,
    });
    expect(f.readWhole()).toBe(false);
  });

  it('unpacks an attachment as a document of its own, and takes it from the mailbox again when its copy is gone', async () => {
    const f = await setup();
    const id = await f.api.openEmailAttachment(f.project.id, f.record.id, '70.1');
    const rec = f.store.db.evidence.find((e) => e.id === id)!;
    expect(rec.name).toBe('enron.pst.brooksidedirections.doc');
    expect(rec.derivedFrom).toMatchObject({ evidenceId: f.record.id, method: 'email-attachment', part: '70.1' });
    const bytes = fs.readFileSync(path.join(f.dir, 'evidence', rec.sha256));
    expect(bytes.subarray(0, 4).toString('hex')).toBe('d0cf11e0');
    expect(bytes.length).toBe(89600);
    fs.rmSync(path.join(f.dir, 'evidence', rec.sha256), { force: true });
    expect(f.evidence.hasCopy(rec)).toBe(false);
    await f.evidence.ensure(rec);
    expect(sha256Hex(fs.readFileSync(path.join(f.dir, 'evidence', rec.sha256)))).toBe(rec.sha256);
    const listed = (await f.api.viewDocument(f.project.id, f.record.id)).email!.attachments;
    expect(listed.find((a) => a.part === '70.1')!.evidenceId).toBe(rec.id);
    expect(f.readWhole()).toBe(false);
  });

  it('counts its messages in who wrote to whom, and its words are found by search', async () => {
    const f = await setup();
    const comms = await f.api.listCommunications(f.project.id);
    const mine = comms.messages.filter((m) => m.copies.some((c) => c.evidenceId === f.record.id && c.how === 'file'));
    expect(mine.length).toBeGreaterThanOrEqual(60);
    const golf = mine.find((m) => m.subject === 'PPL EnergyPlus Golf Outing')!;
    expect(golf.copies.find((c) => c.evidenceId === f.record.id)).toMatchObject({ page: 71, unit: 'message' });

    const found = await f.api.searchProject(f.project.id, 'Brookside');
    expect(found.hits.find((h) => h.evidenceId === f.record.id)).toMatchObject({ unit: 'message', page: 71 });
    expect(f.readWhole()).toBe(false);

    // Once its text is no longer beside its copy (a working copy let go, the app started again), the messages are
    // still counted, from the pages kept for search.
    f.evidence.textsOnRecord = () => [];
    const later = await f.api.listCommunications(f.project.id);
    expect(later.messages.length).toBe(comms.messages.length);
    expect(later.messages.find((m) => m.subject === 'PPL EnergyPlus Golf Outing')?.copies[0]).toMatchObject({
      evidenceId: f.record.id,
      page: 71,
      unit: 'message',
    });
  });
});

describe('a file named .pst that is not one', () => {
  it('is acquired, and its reading says what it is not', async () => {
    const f = fixture();
    f.drive.put('/Case/mail.pst', 'Not a mailbox at all.');
    const rec = await f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/mail.pst',
      actor: 'mem_1',
    });
    await expect(f.evidence.text(rec)).rejects.toThrow(/"mail.pst" is not an Outlook data file/);
  });
});
