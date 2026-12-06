import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { communications, phoneKey, type MailSource, sourceMessages } from '../src/main/communications';
import { EvidenceStore } from '../src/main/evidence';
import { docReviewHtml } from '../src/main/forensics/docReport';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import type { Person } from '../src/shared/types';
import { fixture, tempDir } from './helpers';

const LRM = '\u200e';

/** A one-to-one chat as an iPhone exports it, inside its ZIP with a photo beside it. */
const iphoneChat = [
  `[12/03/2023, 09:30:12] Ana Diaz: ${LRM}Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.`,
  '[12/03/2023, 09:31:05] Ana Diaz: Did you sign the lease for the warehouse?',
  '[12/03/2023, 09:32:40] Bo Chen: Yes, this morning.',
  'The deposit was 12,500 USD.',
  `[12/03/2023, 09:33:00] Bo Chen: ${LRM}<attached: 00000012-PHOTO-2023-03-12-09-33-00.jpg>`,
  `[13/03/2023, 18:02:00] Ana Diaz: ${LRM}<attached: 00000013-PHOTO-2023-03-13-18-02-00.jpg>`,
  '[13/03/2023, 18:03:00] Ana Diaz: ok',
  '[13/03/2023, 18:03:30] Ana Diaz: ok',
].join('\n');

/** A group chat as an Android phone exports it, one member known only by phone number. */
const androidGroup = [
  '14/03/2023, 09:30 - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them. Tap to learn more.',
  '14/03/2023, 09:30 - Ana Diaz created group "Warehouse"',
  '14/03/2023, 09:31 - Ana Diaz: The keys are with the porter',
  '14/03/2023, 09:32 - +1 555-123-4567: IMG-20230314-WA0003.jpg (file attached)',
  '14/03/2023, 09:33 - Bo Chen: Thanks',
].join('\n');

async function zipOf(files: Record<string, string | Buffer>) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content, { date: new Date(2024, 2, 1, 14, 22) });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const person = (id: string, name: string, aliases: string[] = []): Person => ({
  id,
  projectId: 'p',
  chatId: '',
  name,
  kind: 'person',
  aliases,
  citations: [],
  status: 'confirmed',
  createdAt: '',
  proposedBy: '',
  reviewedBy: null,
  reviewedAt: null,
});

describe('who wrote to whom in a chat', () => {
  const chatSource = (evidenceId: string, name: string, text: string, container?: string): MailSource => ({
    evidenceId,
    name,
    unit: 'section',
    pages: [text],
    kind: 'chat',
    ...(container ? { container } : {}),
  });

  it('counts each message someone sent, to everyone else who wrote in the chat, and no system line', () => {
    const one = sourceMessages(chatSource('ev_1', '_chat.txt', iphoneChat, 'WhatsApp Chat - Ana Diaz.zip'));
    expect(one).toHaveLength(6);
    expect(one[0]).toMatchObject({
      how: 'chat',
      from: 'Ana Diaz',
      date: '2023-03-12T09:31',
      subject: 'WhatsApp chat: Ana Diaz',
      chat: { to: ['Bo Chen'] },
    });
    const group = sourceMessages(chatSource('ev_2', 'WhatsApp Chat with Warehouse.txt', androidGroup));
    expect(group.map((m) => [m.from, m.chat!.to])).toEqual([
      ['Ana Diaz', ['+1 555-123-4567', 'Bo Chen']],
      ['+1 555-123-4567', ['Ana Diaz', 'Bo Chen']],
      ['Bo Chen', ['Ana Diaz', '+1 555-123-4567']],
    ]);
    // An ordinary text file gives none.
    expect(sourceMessages(chatSource('ev_3', 'notes.txt', 'Meeting at 9:30: bring the lease.'))).toEqual([]);
  });

  it('matches senders to the who’s who by name and by phone number however it is spaced, and counts a chat exported twice once', () => {
    const got = communications(
      [
        chatSource('ev_1', '_chat.txt', iphoneChat, 'WhatsApp Chat - Ana Diaz.zip'),
        chatSource('ev_2', 'WhatsApp Chat with Ana Diaz.txt', iphoneChat),
        chatSource('ev_3', 'WhatsApp Chat with Warehouse.txt', androidGroup),
      ],
      [person('per_ana', 'Ana Diaz'), person('per_carl', 'Carl Ross', ['+1 (555) 123 4567'])],
    );
    // Six messages in the one-to-one chat, found in two places; the two alike "ok"s stay two. Three in the group.
    expect(got.messages).toHaveLength(9);
    const pair = got.messages.filter((m) => m.copies.length === 2);
    expect(pair).toHaveLength(6);
    expect(pair[0].copies.map((c) => [c.evidenceId, c.how])).toEqual([
      ['ev_1', 'chat'],
      ['ev_2', 'chat'],
    ]);
    const party = (k: string | null) => got.parties.find((p) => p.key === k)!;
    const carl = got.messages.find((m) => party(m.from).personName === 'Carl Ross')!;
    expect(party(carl.from).label).toBe('+1 555-123-4567');
    expect(party(got.messages[0].from).personId).toBe('per_ana');
    // One conversation for each chat, named for it.
    expect(got.conversations.map((c) => [c.subject, c.messages.length]).sort()).toEqual([
      ['WhatsApp chat: Ana Diaz', 6],
      ['WhatsApp chat: Warehouse', 3],
    ]);
    // Sender to recipient, every message counted as sent to them directly: two in the one-to-one chat, one in the group.
    const link = got.links.find((l) => party(l.from).label === 'Bo Chen' && party(l.to).label === 'Ana Diaz')!;
    expect(link).toMatchObject({ direct: 3, copied: 0 });
    expect(phoneKey('+1 555-123-4567')).toBe(phoneKey('+15551234567'));
    expect(phoneKey('Ana Diaz')).toBeNull();
  });

  it('keeps a date as written when the chat does not say which way round its dates are', () => {
    const unsure = ['01/02/2023, 09:30 - Ana: a', '01/02/2023, 09:31 - Bo: b', '03/04/2023, 09:30 - Ana: c'].join('\n');
    const got = communications([chatSource('ev_1', 'chat.txt', unsure)], []);
    expect(got.messages[0]).toMatchObject({ dateText: '01/02/2023, 09:30' });
    expect(got.messages[0].date).toBeUndefined();
  });
});

describe('WhatsApp chats in a project', () => {
  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put(
      '/Case/WhatsApp Chat - Ana Diaz.zip',
      await zipOf({ '_chat.txt': iphoneChat, '00000012-PHOTO-2023-03-12-09-33-00.jpg': Buffer.from('jpeg bytes') }),
    );
    fx.drive.put('/Case/WhatsApp Chat with Warehouse.txt', androidGroup);
    fx.drive.put('/Case/IMG-20230314-WA0003.jpg', Buffer.from('another photo'));
    fx.drive.put(
      '/Case/lee.txt',
      ['01/02/2023, 09:30 - Lee: a', '01/02/2023, 09:31 - Bo Chen: b', '03/04/2023, 09:30 - Lee: c'].join('\n'),
    );
    fx.drive.put('/Case/server.log.txt', '2023-03-14 09:30:12 INFO server: listening on port 8080\n');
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
    return { store, evidence, api, project, source, tool };
  };

  it('opens a chat from a ZIP with its photo linked to the file beside it, and leaves one not in the archive unlinked', async () => {
    const f = await setup();
    const archiveId = await f.api.openSourceFile(f.project.id, f.source.id, '/Case/WhatsApp Chat - Ana Diaz.zip');
    await f.api.viewDocument(f.project.id, archiveId);
    const entries = f.store.db.evidence.filter((e) => e.derivedFrom?.evidenceId === archiveId);
    const chatRec = entries.find((e) => e.name === '_chat.txt')!;
    const photo = entries.find((e) => e.name.endsWith('.jpg'))!;
    const view = await f.api.viewDocument(f.project.id, chatRec.id);
    expect(view.kind).toBe('text');
    expect(view.sections!.join('\n')).toBe(iphoneChat);
    expect(view.chat).toMatchObject({
      title: 'WhatsApp chat: Ana Diaz',
      order: 'day-first',
      messages: 7,
      participants: ['Ana Diaz', 'Bo Chen'],
      first: '2023-03-12T09:30',
      last: '2023-03-13T18:03',
      attachments: [{ name: '00000012-PHOTO-2023-03-12-09-33-00.jpg', evidenceId: photo.id }],
    });
    // An ordinary text file is shown as text, not as a chat.
    const logId = await f.api.openSourceFile(f.project.id, f.source.id, '/Case/server.log.txt');
    expect((await f.api.viewDocument(f.project.id, logId)).chat).toBeUndefined();
  });

  it('links a file of the same name in the chat’s folder once the folder is listed', async () => {
    const f = await setup();
    const id = await f.api.openSourceFile(f.project.id, f.source.id, '/Case/WhatsApp Chat with Warehouse.txt');
    await f.api.listFileIndex(f.project.id);
    const view = await f.api.viewDocument(f.project.id, id);
    expect(view.chat!.attachments).toEqual([
      { name: 'IMG-20230314-WA0003.jpg', file: { sourceId: f.source.id, fileRef: '/Case/IMG-20230314-WA0003.jpg' } },
    ]);
    const photo = await f.api.openSourceFile(f.project.id, f.source.id, '/Case/IMG-20230314-WA0003.jpg');
    // Opened, it is the document itself that is linked.
    expect((await f.api.viewDocument(f.project.id, id)).chat!.attachments).toEqual([
      { name: 'IMG-20230314-WA0003.jpg', evidenceId: photo },
    ]);
  });

  it('counts the chats on the People tab and finds their words in search, at their section', async () => {
    const f = await setup();
    const report = await f.api.crossCheckFiles(f.project.id, { download: true });
    // Only the photos, which cannot be read for text here.
    expect(report.fetched?.failed.map((x) => x.name)).toEqual(['IMG-20230314-WA0003.jpg']);
    const found = await f.api.searchProject(f.project.id, 'porter');
    expect(found.hits.map((h) => [h.name, h.page])).toEqual([['WhatsApp Chat with Warehouse.txt', 1]]);
    const lease = await f.api.searchProject(f.project.id, '"deposit was 12,500 USD"');
    expect(lease.hits.map((h) => h.name)).toEqual(['_chat.txt']);
    const got = await f.api.listCommunications(f.project.id);
    expect(got.conversations.map((c) => c.subject).sort()).toEqual([
      'WhatsApp chat: Ana Diaz',
      // Its file's name does not say who it is with: it is named for who wrote in it.
      'WhatsApp chat: Lee, Bo Chen',
      'WhatsApp chat: Warehouse',
    ]);
    // Nine in the two chats (the archive's and the group), three in the one whose dates are kept as written.
    expect(got.messages).toHaveLength(12);
  });

  it('tells the assistant it is reading a chat, who wrote in it, when, and how its dates were read', async () => {
    const f = await setup();
    const opened: string = await f
      .tool('open_document')
      .execute({ source_id: f.source.id, file_id: '/Case/WhatsApp Chat with Warehouse.txt' });
    const head = JSON.parse(opened.split('\n')[0]);
    expect(head.chat_note).toMatch(/^A WhatsApp chat export\./);
    expect(head.chat).toEqual({
      with: 'Warehouse',
      participants: ['Ana Diaz', '+1 555-123-4567', 'Bo Chen'],
      messages: 5,
      first: '2023-03-14T09:30',
      last: '2023-03-14T09:33',
      date_order: 'day-first',
      date_order_note: 'The dates are day first: "14/03/2023" starts with 14, which can only be a day.',
    });
    // A chat whose dates could be read either way: the assistant is told not to read them one way.
    const unsure = JSON.parse(
      (await f.tool('open_document').execute({ source_id: f.source.id, file_id: '/Case/lee.txt' })).split('\n')[0],
    );
    expect(unsure.chat).toMatchObject({ date_order: 'unknown', first: '01/02/2023, 09:30' });
    expect(unsure.chat.date_order_note).toMatch(/does not say which.*say it could be either/);
    // A plain text file has no such note.
    const log = JSON.parse(
      (await f.tool('open_document').execute({ source_id: f.source.id, file_id: '/Case/server.log.txt' })).split(
        '\n',
      )[0],
    );
    expect(log.chat_note).toBeUndefined();
  });

  it('exports a chat’s highlights with the words of the message as they stand', async () => {
    const f = await setup();
    const id = await f.api.openSourceFile(f.project.id, f.source.id, '/Case/WhatsApp Chat with Warehouse.txt');
    const quote = '14/03/2023, 09:31 - Ana Diaz: The keys are with the porter';
    const saved = await f.api.saveAnnotation(f.project.id, {
      evidenceId: id,
      page: 1,
      quote,
      color: 'yellow',
      comment: 'Who held the keys',
    });
    const record = f.store.db.evidence.find((e) => e.id === id)!;
    const html = docReviewHtml({
      record,
      note: null,
      annotations: [saved],
      findings: [],
      pictures: {},
      memberName: () => 'Rey',
      exportedAt: '2026-12-06T00:00:00.000Z',
      exportedBy: 'Rey',
    });
    expect(html).toContain(`“${quote}”`);
    expect(html).toContain('Who held the keys');
  });
});
