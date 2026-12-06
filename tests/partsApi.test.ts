import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import type { ScanWord } from '../src/shared/types';
import { PDFDocument } from 'pdf-lib';
import { fixture, freshStore, LAPTOP, scanPdf, testApi, textPdf } from './helpers';

/** The documents inside a file, from the review screen's calls and the assistant's tools. */
describe('child documents', () => {
  const STICKER = "STATE'S EXHIBIT 302";
  const setup = async (keepCopies = true) => {
    const { dir, store, audit, evidence } = freshStore();
    const fx = fixture();
    // Eight scanned pages. A recognizer that says "Body words page N" on each and counts how often it is asked; a
    // sticker is digital text laid over page 3 and another, whose number was lost, over page 6.
    const state = { calls: 0 };
    // What a model says of each page it is shown, by page, and the requests it was sent.
    const model = { says: (_page: number) => '{"label": ""}', sent: [] as { page: number; pictures: number }[] };
    const cell = (text: string, i: number): ScanWord => ({ text, x0: i * 0.1, y0: 0.2, x1: i * 0.1 + 0.08, y1: 0.22 });
    evidence.ocr = async () => {
      const n = ++state.calls;
      const text =
        n === 1
          ? 'Title page of a volume'
          : `Body words page ${n}. ${'Testimony about the events of that night, discussed at length by counsel. '.repeat(4)}`;
      return { text, confidence: 90, lines: [text.split(' ').map(cell)] };
    };
    fx.drive.put(
      '/Case/volume.pdf',
      await scanPdf([{}, {}, { text: STICKER }, {}, {}, { text: "STATE'S EXHIBIT" }, {}, {}]),
    );
    fx.drive.put('/Case/draft.md', '# Draft\n\nThe witness said "Body words page 4" in so many words (Ex. 302, p. 2).');
    fx.drive.put('/Case/plain.pdf', await textPdf(['One', 'Two']));
    const api = testApi({ store, audit, evidence }, fx.drive, {
      clientInfo: () => LAPTOP,
      modelProviderFor: () => ({
        async run(req) {
          const call = req.turns.find((t) => t.role === 'assistant')?.toolCalls?.[0];
          const page = Number((call?.input as { page?: number } | undefined)?.page);
          model.sent.push({ page, pictures: req.images?.size ?? 0 });
          return { text: model.says(page), toolCalls: [], stop: 'end', servedModel: 'vision-1' };
        },
      }),
      prepareImage: async (bytes) => ({ mediaType: 'image/png', bytes }),
    });
    store.db.settings.keepCopies = keepCopies;
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    store.db.chats.push({
      id: 'chat_1',
      projectId: project.id,
      title: 'New review',
      createdAt: '',
      createdBy: store.db.projects[0].memberIds[0],
      modelProfileId: 'model_1',
    });
    store.save();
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
    const acquire = (ref: string) =>
      evidence.acquire({
        projectId: project.id,
        source,
        connector: fx.drive,
        fileRef: ref,
        actor: store.db.projects[0].memberIds[0],
      });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const member = store.db.projects[0].memberIds[0];
    return { dir, store, audit, evidence, api, project, source, tool, acquire, state, fx, member, model };
  };

  it('proposes the parts of a PDF with their first words and what is already made, and changes nothing', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    await f.api.keepOpen(f.project.id, volume.id, true);
    const found = await f.api.findDocumentParts(f.project.id, volume.id);
    expect(found).toMatchObject({ evidenceId: volume.id, pages: 8, bookmarks: false, attachments: [] });
    expect(found.unavailable).toBeUndefined();
    const parts = found.parts.map((p) => [p.from, p.to, p.title]);
    expect(parts).toContainEqual([3, 5, "State's Exhibit 302"]);
    expect(parts).toContainEqual([6, 8, "State's Exhibit"]);
    const third = found.parts.find((p) => p.from === 3)!;
    expect(third.firstWords).toMatch(/^Body words page 3\. Testimony about the events/);
    expect(third.firstWords.length).toBeLessThanOrEqual(120);
    expect(third.reasons[0]).toContain(`carries the stamp "${STICKER}"`);
    expect(third.splitAs).toBeUndefined();
    expect(f.state.calls).toBe(8);
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toEqual([]);

    // The text was read once: asking again, or splitting, reads nothing.
    const [made] = await f.api.splitDocument(f.project.id, volume.id, [
      { from: 3, to: 5, title: "State's Exhibit 302" },
    ]);
    expect(f.state.calls).toBe(8);
    const again = await f.api.findDocumentParts(f.project.id, volume.id);
    expect(again.parts.find((p) => p.from === 3)!.splitAs).toEqual({
      evidenceId: made.id,
      name: "State's Exhibit 302.pdf",
    });
    expect(again.parts.find((p) => p.from === 6)!.splitAs).toBeUndefined();
  });

  it('lists the files attached inside a PDF by name and size, and does not unpack them', async () => {
    const f = await setup();
    const doc = await PDFDocument.load(await textPdf(['One', 'Two']));
    await doc.attach(Buffer.from('a,b\n1,2\n'), 'costs.xlsx', { mimeType: 'application/octet-stream' });
    await doc.attach(Buffer.from('From: someone'), 'note.msg', { mimeType: 'application/octet-stream' });
    f.fx.drive.put('/Case/portfolio.pdf', Buffer.from(await doc.save()));
    const portfolio = await f.acquire('/Case/portfolio.pdf');
    const found = await f.api.findDocumentParts(f.project.id, portfolio.id);
    expect(found.attachments).toEqual([
      { name: 'costs.xlsx', size: 8 },
      { name: 'note.msg', size: 13 },
    ]);
    // Nothing was made from them.
    expect(f.store.db.evidence.filter((e) => e.derivedFrom)).toHaveLength(0);
    const told = JSON.parse(await f.tool('find_document_parts').execute({ evidence_id: portfolio.id }));
    expect(told.files_attached_inside).toEqual([
      { name: 'costs.xlsx', bytes: 8 },
      { name: 'note.msg', bytes: 13 },
    ]);
    // A PDF with none says none.
    const plain = await f.acquire('/Case/plain.pdf');
    expect((await f.api.findDocumentParts(f.project.id, plain.id)).attachments).toEqual([]);
    expect(
      JSON.parse(await f.tool('find_document_parts').execute({ evidence_id: plain.id })).files_attached_inside,
    ).toBeUndefined();
  });

  it('opens a part with its pages’ reading when the file’s working copy has been let go, and reads nothing again', async () => {
    // Copies are not kept: a document is held only while a screen has it open.
    const f = await setup(false);
    const volume = await f.acquire('/Case/volume.pdf');
    await f.api.keepOpen(f.project.id, volume.id, true);
    await f.api.findDocumentParts(f.project.id, volume.id);
    const [part] = await f.api.splitDocument(f.project.id, volume.id, [{ from: 3, to: 5, title: 'Exhibit' }]);
    expect(f.state.calls).toBe(8);
    // Let go at once here: the short grace for a next screen is not what this is about.
    f.evidence.graceMs = 0;
    await f.api.keepOpen(f.project.id, volume.id, false);
    expect(f.evidence.hasCopy(volume)).toBe(false);
    // The part's own copy is kept, and so is what was read from its pages.
    expect(f.evidence.hasCopy(part)).toBe(true);
    expect((await f.evidence.text(part)).pages[0]).toMatch(/^Body words page 3\./);
    expect(await f.api.scanWords(f.project.id, part.id, 1)).not.toBeNull();
    expect((await f.api.viewDocument(f.project.id, part.id)).kind).toBe('pdf');
    expect(f.state.calls).toBe(8);
  });

  it('opens a part from its own kept reading, not by reading its whole file, when the file is back but its reading is gone', async () => {
    const f = await setup(false);
    const volume = await f.acquire('/Case/volume.pdf');
    await f.api.keepOpen(f.project.id, volume.id, true);
    await f.api.findDocumentParts(f.project.id, volume.id);
    const [part] = await f.api.splitDocument(f.project.id, volume.id, [{ from: 3, to: 5, title: 'Exhibit' }]);
    f.evidence.graceMs = 0;
    await f.api.keepOpen(f.project.id, volume.id, false);
    const readSoFar = f.state.calls;
    // The file is fetched again (its copy is at hand) but nothing of its reading is.
    await f.evidence.ensure(volume);
    expect(f.evidence.hasCopy(volume)).toBe(true);
    expect(f.evidence.textIfRead(volume)).toBeNull();
    expect((await f.evidence.text(part)).pages[0]).toMatch(/^Body words page 3\./);
    expect(await f.api.scanWords(f.project.id, part.id, 1)).not.toBeNull();
    expect((await f.api.viewDocument(f.project.id, part.id)).kind).toBe('pdf');
    expect(f.state.calls).toBe(readSoFar);
  });

  it('has a model read the label on pages, logs every picture sent, and records a title it read when the part is made', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    const profile = await f.api.saveModelProfile({
      name: 'Vision Co',
      kind: 'openai-compatible',
      model: 'vision-1',
      baseUrl: 'https://models.example.test/v1',
      dataPolicy: '',
    });
    f.model.says = (page) =>
      page === 3 ? 'Here it is: {"label": "State\'s Exhibit 302"}' : page === 4 ? 'no idea' : '{"label": null}';
    const read = await f.api.readPartLabels(f.project.id, volume.id, profile, [4, 3, 3, 5]);
    expect(read).toMatchObject({ by: 'Vision Co · vision-1', canceled: false });
    // Sent once each, each with its picture (a few at a time, so in no set order).
    expect([...f.model.sent].sort((a, b) => a.page - b.page)).toEqual([
      { page: 3, pictures: 1 },
      { page: 4, pictures: 1 },
      { page: 5, pictures: 1 },
    ]);
    // A page whose answer says nothing does not lose the others.
    expect(read.labels).toEqual([
      { page: 3, label: "State's Exhibit 302" },
      { page: 4, label: '', failed: 'The model’s answer could not be read.' },
      { page: 5, label: '' },
    ]);
    const entries = f.audit.readAll();
    const sent = entries.filter((e) => e.action === 'model.request');
    expect(sent).toHaveLength(3);
    expect(sent.find((e) => e.detail.page === 3)?.detail).toMatchObject({
      purpose: 'read-label',
      page: 3,
      picturesSent: [volume.id],
      endpoint: 'https://models.example.test/v1',
      clientHost: 'laptop',
    });
    expect(entries.filter((e) => e.action === 'model.response' && e.detail.purpose === 'read-label')).toHaveLength(3);
    expect(entries.find((e) => e.action === 'evidence.access' && e.detail.via === 'read_labels')?.detail).toMatchObject(
      {
        model: 'vision-1',
      },
    );
    // Nothing was changed by reading.
    expect(f.store.db.evidence.filter((e) => e.derivedFrom)).toHaveLength(0);
    // Using it is the person's: the split says a model read the title.
    await f.api.splitDocument(f.project.id, volume.id, [
      { from: 3, to: 5, title: "State's Exhibit 302", titleReadBy: read.by },
    ]);
    const made = f.audit.readAll().find((e) => e.action === 'evidence.derive' && e.detail.method === 'split-pdf');
    expect(made?.detail).toMatchObject({ proposedBy: 'person', titleReadBy: 'Vision Co · vision-1' });
  });

  it('shows the provider’s sentence when no page could be read, and sends nothing for a page with no picture', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    const profile = await f.api.saveModelProfile({
      name: 'Vision Co',
      kind: 'openai-compatible',
      model: 'vision-1',
      baseUrl: 'https://models.example.test/v1',
      dataPolicy: '',
    });
    f.model.says = () => {
      throw Object.assign(new Error('The key was refused.'), { status: 403 });
    };
    await expect(f.api.readPartLabels(f.project.id, volume.id, profile, [3, 4])).rejects.toThrow(/refused/);
    // A text PDF has no picture on its pages: each page says so, and no model is asked.
    f.model.sent.length = 0;
    const plain = await f.acquire('/Case/plain.pdf');
    const none = await f.api.readPartLabels(f.project.id, plain.id, profile, [1]).catch((e: Error) => e);
    expect(none).toBeInstanceOf(Error);
    expect(f.model.sent).toEqual([]);
  });

  it('says why a file that is not an original PDF has no proposal', async () => {
    const f = await setup();
    const draft = await f.acquire('/Case/draft.md');
    expect(await f.api.findDocumentParts(f.project.id, draft.id)).toMatchObject({
      parts: [],
      unavailable: expect.stringMatching(/is not a PDF/),
    });
    const volume = await f.acquire('/Case/volume.pdf');
    const [part] = await f.api.splitDocument(f.project.id, volume.id, [{ from: 3, to: 5, title: 'X' }]);
    expect((await f.api.findDocumentParts(f.project.id, part.id)).unavailable).toMatch(/copy the app made/);
  });

  it('splits when a reviewer asks, refuses overlaps and the export page, and gives back what exists', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    const made = await f.api.splitDocument(f.project.id, volume.id, [
      { from: 6, to: 8, title: "State's Exhibit", proposedBy: 'detector' },
      { from: 3, to: 5, title: "State's Exhibit 302" },
    ]);
    expect(made.map((m) => [m.name, m.derivedFrom!.part, m.derivedFrom!.proposedBy])).toEqual([
      ["State's Exhibit.pdf", '6-8', 'detector'],
      ["State's Exhibit 302.pdf", '3-5', 'person'],
    ]);
    const again = await f.api.splitDocument(f.project.id, volume.id, [{ from: 3, to: 5, title: 'Renamed' }]);
    expect(again[0].id).toBe(made[1].id);
    expect(again[0].name).toBe("State's Exhibit 302.pdf");
    await expect(
      f.api.splitDocument(f.project.id, volume.id, [
        { from: 1, to: 2, title: 'A' },
        { from: 2, to: 2, title: 'B' },
      ]),
    ).rejects.toThrow(/share a page/);
    await expect(f.api.splitDocument(f.project.id, volume.id, [{ from: 4, to: 7, title: 'C' }])).rejects.toThrow(
      /overlap/,
    );
    await expect(f.api.splitDocument(f.project.id, volume.id, [{ from: 1, to: 9, title: 'D' }])).rejects.toThrow(
      /not within the 8 pages/,
    );
    await expect(f.api.splitDocument(f.project.id, made[0].id, [{ from: 1, to: 1, title: 'E' }])).rejects.toThrow(
      /itself a copy/,
    );
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toHaveLength(2);
    // Every part is logged with who drew its boundaries.
    const logged = f.audit.readAll().filter((e) => e.action === 'evidence.derive' && e.detail.method === 'split-pdf');
    expect(logged.map((e) => e.detail.proposedBy)).toEqual(['detector', 'person']);
  });

  it('needs permission to change the project, as other calls that add documents do; finding does not', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    f.store.db.workspace.members.find((m) => m.id === f.store.db.workspace.currentMemberId)!.role = 'viewer';
    await expect(f.api.splitDocument(f.project.id, volume.id, [{ from: 3, to: 5, title: 'X' }])).rejects.toThrow(
      /needs the owner or reviewer role/,
    );
    expect((await f.api.findDocumentParts(f.project.id, volume.id)).parts.length).toBeGreaterThan(1);
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toEqual([]);
  });

  it('opens a part with the file’s reading, and a hint on the file only once it has been read', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    // Not read yet: no hint, and opening the document does not read it.
    expect((await f.api.viewDocument(f.project.id, volume.id)).holdsDocuments).toBeUndefined();
    expect(f.state.calls).toBe(0);
    await f.evidence.text(volume);
    const view = await f.api.viewDocument(f.project.id, volume.id);
    expect(view.holdsDocuments).toBeGreaterThanOrEqual(2);
    expect(view.partOf).toBeUndefined();
    const [part] = await f.api.splitDocument(f.project.id, volume.id, [{ from: 3, to: 5, title: 'Exhibit' }]);
    const shown = await f.api.viewDocument(f.project.id, part.id);
    expect(shown.kind).toBe('pdf');
    expect(shown.partOf).toEqual({ evidenceId: volume.id, name: 'volume.pdf', from: 3, to: 5 });
    expect(shown.holdsDocuments).toBeUndefined();
    expect(shown.unsurePages).toBeUndefined();
    expect(await f.api.scanWords(f.project.id, part.id, 1)).toEqual(await f.api.scanWords(f.project.id, volume.id, 3));
    expect(f.state.calls).toBe(8);
    // A plain PDF with nothing to go on is not offered.
    const plain = await f.acquire('/Case/plain.pdf');
    await f.evidence.text(plain);
    expect((await f.api.viewDocument(f.project.id, plain.id)).holdsDocuments).toBeUndefined();
  });

  it('makes a part a file of its own for labels and links, listed under its file in page order', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    const [late, early] = await f.api.splitDocument(f.project.id, volume.id, [
      { from: 6, to: 8, title: 'Later' },
      { from: 3, to: 5, title: 'Earlier' },
    ]);
    const key = (r: { sourceId: string; fileRef: string }) => `${r.sourceId}:${r.fileRef}`;
    await f.api.saveDocumentNote(f.project.id, early.id, { title: 'The witness’s résumé', tags: ['cv'] });
    await f.api.saveDocumentNote(f.project.id, volume.id, { title: 'Volume 13' });
    const notes = f.store.db.fileNotes.map((n) => [n.key, n.title]);
    expect(notes).toContainEqual([key(early), 'The witness’s résumé']);
    expect(notes).toContainEqual([key(volume), 'Volume 13']);
    expect(key(early)).not.toBe(key(volume));
    const viewed = await f.api.viewDocument(f.project.id, early.id);
    expect(viewed.fileKey).toBe(key(early));
    expect(viewed.note?.title).toBe('The witness’s résumé');
    expect((await f.api.viewDocument(f.project.id, volume.id)).note?.title).toBe('Volume 13');

    // A part is linked to its sibling by the sibling's key, though no folder lists it.
    await f.api.addFileLink(f.project.id, early.id, key(late), 'is followed by');
    const links = (await f.api.viewDocument(f.project.id, late.id)).links;
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ outgoing: false, link: { from: key(early), to: key(late) } });
    await f.api.saveFileNote(f.project.id, key(late), { tags: ['after'] });
    expect(f.store.db.fileNotes.find((n) => n.key === key(late))?.tags).toEqual(['after']);

    const index = await f.api.listFileIndex(f.project.id);
    const mine = index.derived.filter((d) => d.record.derivedFrom?.method === 'split-pdf');
    expect(mine.map((d) => d.record.derivedFrom!.part)).toEqual(['3-5', '6-8']);
    expect(mine.every((d) => d.parentKey === key(volume))).toBe(true);
  });

  it('searches the parts: a passage is listed once, in the part that holds its page, with where it came from', async () => {
    const f = await setup();
    const volume = await f.acquire('/Case/volume.pdf');
    const project = f.store.db.projects[0];
    await f.evidence.text(volume);
    const [part] = await f.api.splitDocument(f.project.id, volume.id, [{ from: 3, to: 5, title: 'Exhibit 302' }]);
    const found = await f.api.searchProject(project.id, '"Body words page 4"');
    expect(found.hits).toHaveLength(1);
    // Page 4 of the volume is page 2 of the part; the volume's own hit on that page is left out.
    expect(found.hits[0]).toMatchObject({
      evidenceId: part.id,
      name: 'Exhibit 302.pdf',
      page: 2,
      partOf: { evidenceId: volume.id, name: 'volume.pdf', from: 3, to: 5 },
    });
    // A page of the volume in no part is found in the volume.
    const outside = await f.api.searchProject(project.id, '"Body words page 7"');
    expect(outside.hits.map((h) => [h.evidenceId, h.page, h.partOf])).toEqual([[volume.id, 7, undefined]]);
    // The index keeps the part for as long as its file: another reading of the folder does not drop it.
    await f.api.searchProject(project.id, 'volume');
    expect((await f.api.searchProject(project.id, '"Body words page 5"')).hits[0].evidenceId).toBe(part.id);
    expect(found.documents.map((d) => d.evidenceId)).toContain(part.id);
  });

  describe('the assistant', () => {
    const answer = (f: Awaited<ReturnType<typeof setup>>, text: string) => {
      const chat = f.store.loadChat('chat_1');
      chat.turns.push({ role: 'user', text, by: f.member, at: '' });
      f.store.saveChat(chat);
    };

    it('lists the parts it can find, naming each by its pages, title and reasons', async () => {
      const f = await setup();
      const volume = await f.acquire('/Case/volume.pdf');
      const out = JSON.parse(await f.tool('find_document_parts').execute({ evidence_id: volume.id }));
      expect(out).toMatchObject({ evidence_id: volume.id, pages: 8, bookmarks_used: false });
      expect(out.parts).toContainEqual(
        expect.objectContaining({
          pages: '3-5',
          title: "State's Exhibit 302",
          first_words: expect.stringMatching(/^Body words page 3\./),
        }),
      );
      expect(out.note).toMatch(/only with split_document/);
      // What it takes to check the titles against the pictures cheaply: each part's first page, and where to look.
      expect(
        out.parts.every((p: { first_page: number; pages: string }) => p.pages.startsWith(`${p.first_page}-`)),
      ).toBe(true);
      expect(out.check).toMatch(/look at each listed first page ONCE.*in your reply text before looking at the next/);
      // Said as what to do first, and what to do after, where a model chooses a tool.
      const spec = f.tool('find_document_parts').spec.description;
      expect(spec).toMatch(/^START HERE/);
      expect(spec).toMatch(/where each document begins/);
      expect(spec).toMatch(/view_image/);
      const plain = await f.acquire('/Case/draft.md');
      expect(JSON.parse(await f.tool('find_document_parts').execute({ evidence_id: plain.id }))).toMatchObject({
        can_be_split: false,
        reason: expect.stringMatching(/not a PDF/),
      });
    });

    it('splits only the parts the reviewer agreed to, word for word, and records itself as the proposer', async () => {
      const f = await setup();
      const volume = await f.acquire('/Case/volume.pdf');
      const parts = [
        { from: 3, to: 5, title: "State's Exhibit 302" },
        { from: 6, to: 8, title: 'Exhibit 305' },
      ];
      const asked = JSON.parse(await f.tool('split_document').execute({ evidence_id: volume.id, parts }));
      expect(asked).toMatchObject({ started: false, needs_reviewer_choice: true, nothing_was_changed: true });
      expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toEqual([]);
      const label = /"(Split into 2 documents \([0-9a-f]{6}\))"/.exec(asked.note)![1];
      expect(asked.will_make).toEqual([
        { pages: 'pages 3 to 5', title: "State's Exhibit 302" },
        { pages: 'pages 6 to 8', title: 'Exhibit 305' },
      ]);

      // Not their answer: the assistant's own words, another question's answer, a different split's choice.
      await expect(f.tool('split_document').execute({ evidence_id: volume.id, parts })).resolves.toMatch(
        /needs_reviewer_choice/,
      );
      answer(f, 'Split into 2 documents (abcdef)');
      answer(f, 'Keep the pages?\n→ Do not split');
      expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toEqual([]);
      // The reviewer agrees to this split; a changed title is a different split and needs them again.
      answer(f, `Split the volume?\n→ ${label}`);
      const changed = await f.tool('split_document').execute({
        evidence_id: volume.id,
        parts: [{ ...parts[0], title: 'Exhibit 302 (corrected)' }, parts[1]],
      });
      expect(JSON.parse(changed).needs_reviewer_choice).toBe(true);
      expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toEqual([]);

      const made = JSON.parse(await f.tool('split_document').execute({ evidence_id: volume.id, parts }));
      expect(made.parts).toEqual([
        expect.objectContaining({ name: "State's Exhibit 302.pdf", pages: '3-5' }),
        expect.objectContaining({ name: 'Exhibit 305.pdf', pages: '6-8' }),
      ]);
      const rec = f.store.db.evidence.find((e) => e.id === made.parts[0].evidence_id)!;
      expect(rec.derivedFrom).toMatchObject({ method: 'split-pdf', proposedBy: 'assistant', pages: [3, 5] });
      expect(rec.acquiredBy).toBe(`agent:${f.member}`);
      // Read like any document, with its own page numbers; and cited by them.
      const read = await f.tool('read_pages').execute({ evidence_id: rec.id, start_page: 1 });
      expect(read.split('\n')[0]).toContain('"returned":"1-3"');
      expect(read).toContain('--- page 1 ---\nBody words page 3');
      expect(JSON.parse(read.split('\n')[0]).derived_note).toMatch(/pages 3 to 5 of "volume.pdf"/);
      await f.tool('record_finding').execute({
        title: 'The sticker names the exhibit',
        summary: 'The first page of the exhibit.',
        severity: 'low',
        citations: [{ evidence_id: rec.id, page: 1, quote: 'Body words page 3' }],
      });
      expect(f.store.db.findings[0].citations[0]).toMatchObject({ evidenceId: rec.id, page: 1 });
      // Asked again for the same parts, they are returned, and nobody needs to agree to that.
      const same = JSON.parse(await f.tool('split_document').execute({ evidence_id: volume.id, parts }));
      expect(same).toMatchObject({ already_existed: true });
      expect(same.parts.map((p: { evidence_id: string }) => p.evidence_id)).toEqual(
        made.parts.map((p: { evidence_id: string }) => p.evidence_id),
      );
    });

    it('says a long list of new documents is long, and a short one not', async () => {
      const f = await setup();
      const many = 301;
      f.fx.drive.put('/Case/bundle.pdf', await textPdf(Array.from({ length: many }, (_, i) => `Letter ${i + 1}`)));
      const bundle = await f.acquire('/Case/bundle.pdf');
      const split = async (n: number) => {
        const parts = Array.from({ length: n }, (_, i) => ({ from: i + 1, to: i + 1, title: `Letter ${i + 1}` }));
        const asked = JSON.parse(await f.tool('split_document').execute({ evidence_id: bundle.id, parts }));
        answer(f, `Split?\n→ ${/"(Split into [^"]+)"/.exec(asked.note)![1]}`);
        return JSON.parse(await f.tool('split_document').execute({ evidence_id: bundle.id, parts }));
      };
      const short = await split(2);
      expect(short.parts).toHaveLength(2);
      expect(short.note).not.toMatch(/long list/);
      expect(short.note).toMatch(/^Each is a document of its own now/);
      const long = await split(many);
      expect(long.parts).toHaveLength(many);
      expect(long.note).toMatch(/^A long list; read each with read_pages\. Each is a document of its own now/);
    });
  });

  it('gives the screen a scanned page’s words where the page as shown has them, not where its picture does', async () => {
    const f = await setup();
    // A scan as scanners often write one: the picture is the whole sheet, and the page shown is cropped inside it.
    const cropped = await PDFDocument.load(await scanPdf([{}]));
    const { width, height } = cropped.getPage(0).getSize();
    cropped.getPage(0).setCropBox(width * 0.01, height * 0.01, width * 0.98, height * 0.98);
    f.fx.drive.put('/Case/cropped.pdf', Buffer.from(await cropped.save()));
    const scan = await f.acquire('/Case/cropped.pdf');
    await f.evidence.text(scan);
    const [line] = (await f.api.scanWords(f.project.id, scan.id, 1))!;
    // The recognizer put the second word at 0.1 of the picture across and 0.2 down: on the page as shown, which
    // starts 0.01 of the picture in and is 0.98 of it wide, that is (0.1 - 0.01) / 0.98 across and likewise down.
    expect(line[1].x0).toBeCloseTo(0.09 / 0.98, 3);
    expect(line[1].y0).toBeCloseTo(0.19 / 0.98, 3);
    expect(line[1].x1 - line[1].x0).toBeCloseTo(0.08 / 0.98, 3);
    // What is kept beside the document is still the picture's own places, which everything else reads.
    expect(f.evidence.keptWords(scan, 1)![0][1].x0).toBe(0.1);
    // A scan whose picture fills its page is handed over as it is kept.
    const volume = await f.acquire('/Case/volume.pdf');
    await f.evidence.text(volume);
    expect((await f.api.scanWords(f.project.id, volume.id, 2))![0][1].x0).toBe(0.1);
  }, 60_000);
});
