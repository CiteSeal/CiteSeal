import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { quoteAppears } from '../src/main/extract';
import { createFullText } from '../src/main/fullText';
import { createSearch } from '../src/main/search';
import { checkQuote } from '../src/main/quoteCheck';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { findTables, matchTables, pageTextWithTables } from '../src/main/forensics/tables';
import { lineText } from '../src/main/forensics/layout';
import { describeAudit } from '../src/shared/auditText';
import type { ScanWord } from '../src/shared/types';
import { fixture, scanPdf, tempDir } from './helpers';

const cell = (text: string, x: number, y: number): ScanWord => ({
  text,
  x0: x,
  y0: y,
  x1: x + text.length * 0.01,
  y1: y + 0.02,
});
const row = (cells: string[], y: number): ScanWord[] => cells.map((c, i) => cell(c, 0.1 + i * 0.3, y));
const words = (text: string, y: number): ScanWord[] => {
  let x = 0.1;
  return text.split(' ').map((t) => {
    const w = cell(t, x, y);
    x += t.length * 0.01 + 0.01;
    return w;
  });
};

/** A page with a paragraph line, a table of items, a line between, and a table of years under it. */
const page = (): ScanWord[][] => [
  words('Summary of results', 0.1),
  row(['Item', 'Note', 'Total'], 0.2),
  row(['Pens', 'plain', '0012'], 0.24),
  row(['Ink', 'blue', '45'], 0.28),
  row(['Pads', 'plain', '7'], 0.32),
  words('Between the two tables there is a sentence of running text', 0.4),
  row(['Year', 'Seen', 'Rate'], 0.5),
  row(['2023', '4', '9'], 0.54),
  row(['2024', '5', '7'], 0.58),
  row(['2025', '6', '8'], 0.62),
];
const plain = (n: number): ScanWord[][] => [words(`Ordinary words on page ${n} of the volume`, 0.2)];

describe('matching a dismissed table to the tables found again', () => {
  const found = findTables(page());

  it('finds the two tables of the page, apart from each other', () => {
    expect(found).toHaveLength(2);
  });

  it('takes the same table found again with an edge a little off, and not the other one', () => {
    const first = found[0];
    const nudged = { ...first, x1: first.x1 + 0.02, y1: first.y1 - 0.01 };
    expect([...matchTables(found, [nudged])]).toEqual([[0, 0]]);
    expect([...matchTables(found, [{ ...found[1] }])]).toEqual([[1, 0]]);
  });

  it('attaches to nothing where no table is found any more, or where the box is of another place', () => {
    expect(matchTables(found, [{ x0: 0.6, y0: 0.8, x1: 0.9, y1: 0.95 }]).size).toBe(0);
    expect(matchTables([], [found[0]]).size).toBe(0);
    // A box that only touches the table's corner is not the table.
    expect(matchTables(found, [{ x0: found[0].x1 - 0.01, y0: found[0].y1 - 0.01, x1: 0.9, y1: 0.45 }]).size).toBe(0);
  });

  it('gives a box to one table and a table to one box', () => {
    const both = matchTables(found, [found[0], found[0]]);
    expect(both.size).toBe(1);
  });
});

describe('the page without a table that is not one', () => {
  it('reads the lines of that table as lines, and leaves the other table and the other lines as they were', () => {
    const lines = page();
    const all = pageTextWithTables(lines, lineText);
    const [, second] = all.tables;
    const out = pageTextWithTables(lines, lineText, [second]);
    expect(out.tables).toHaveLength(1);
    expect(out.text).toContain('| Item | Note | Total |');
    expect(out.text).toContain(
      'Between the two tables there is a sentence of running text\nYear Seen Rate\n2023 4 9\n2024 5 7\n2025 6 8',
    );
    expect(out.text).not.toContain('| Year |');
    // With both dismissed there are only lines, exactly what the page would be had no table been found.
    const none = pageTextWithTables(lines, lineText, all.tables);
    expect(none.text).toBe(lines.map(lineText).join('\n'));
    expect(none.tables).toEqual([]);
  });
});

describe('a table dismissed on a document', () => {
  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    const pages = [plain(1), plain(2), page(), plain(4)];
    let call = 0;
    evidence.ocr = async () => {
      const lines = pages[call++ % pages.length];
      return { text: lines.map(lineText).join('\n'), confidence: 90, lines };
    };
    fx.drive.put('/Case/volume.pdf', await scanPdf([{}, {}, {}, {}]));
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => path.join(dir, 'out.xlsx'),
      connectorFor: () => fx.drive,
      publicIp: async () => null,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const me = store.db.workspace.currentMemberId;
    const volume = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/volume.pdf',
      actor: me,
    });
    await evidence.text(volume);
    const fullText = createFullText(store.database());
    const search = createSearch({ dataDir: dir, evidence, audit, fullText, connectorFor: () => fx.drive });
    return { dir, store, audit, evidence, api, project, volume, me, fullText, search };
  };

  it('is told for the page, reads as lines there, and is logged in a sentence, and can be shown as a table again', async () => {
    const f = await setup();
    const { api, evidence, project, volume } = f;
    expect((await evidence.text(volume)).pages[2]).toContain('| Year | Seen | Rate |');
    expect(await api.pageTables(project.id, volume.id, 3)).toHaveLength(2);
    const asRead = (await evidence.text(volume)).pages[2];
    const version = evidence.textVersionOf(volume)!;
    const versionBytes = evidence.readVerified(version);

    await api.dismissTable(project.id, volume.id, 3, 1);

    const text = await evidence.text(volume);
    expect(text.pages[2]).toContain('| Item | Note | Total |');
    expect(text.pages[2]).toContain('Year Seen Rate\n2023 4 9\n2024 5 7\n2025 6 8');
    expect(text.pages[2]).not.toContain('| Year |');
    expect(text.tables).toEqual({ 3: 1 });
    expect(text.pages[0]).toBe((await evidence.text(volume)).pages[0]);
    // The other pages are not touched.
    expect(text.pages.filter((_, i) => i !== 2)).toEqual(
      asRead && (await evidence.text(volume)).pages.filter((_, i) => i !== 2),
    );

    const left = await api.pageTables(project.id, volume.id, 3);
    expect(left).toHaveLength(1);
    expect(left[0].rows[0]).toEqual(['Item', 'Note', 'Total']);
    const gone = await api.dismissedTables(project.id, volume.id, 3);
    expect(gone).toEqual([{ id: expect.any(String), rows: 4, columns: 3, heading: 'Year, Seen, Rate', applied: true }]);
    expect(await api.documentHints(project.id, volume.id)).toMatchObject({
      tablePages: { 3: 1 },
      dismissedTablePages: { 3: 1 },
    });

    // The dismissed table cannot be copied or saved; the other still can.
    await expect(api.pageTableCsv(project.id, volume.id, 3, 1)).rejects.toThrow(/no such table/);
    await expect(api.exportPageTable(project.id, volume.id, 3, 1)).rejects.toThrow(/no such table/);
    expect(await api.pageTableCsv(project.id, volume.id, 3, 0)).toContain('Pens,plain,0012');

    // The plain-text version is evidence written when the document was read: it is the same bytes.
    expect(evidence.readVerified(evidence.textVersionOf(volume)!).equals(versionBytes)).toBe(true);
    expect((await evidence.text(version)).pages[2]).toBe(asRead);

    // It is logged, in a sentence.
    const logged = f.audit.readAll().filter((e) => e.action === 'document.table_dismiss');
    expect(logged).toHaveLength(1);
    const names = {
      evidence: (id: string) => f.store.db.evidence.find((e) => e.id === id)?.name,
      member: () => 'Rey Rodrigues',
    };
    expect(describeAudit(logged[0], names)).toBe(
      'Rey Rodrigues said the table found on page 3 of “volume.pdf” is not a table.',
    );

    // Shown as a table again: the page reads as it did.
    await api.restoreTable(project.id, volume.id, gone[0].id);
    expect((await evidence.text(volume)).pages[2]).toBe(asRead);
    expect(await api.pageTables(project.id, volume.id, 3)).toHaveLength(2);
    expect(await api.dismissedTables(project.id, volume.id, 3)).toEqual([]);
    const back = f.audit.readAll().filter((e) => e.action === 'document.table_restore');
    expect(describeAudit(back[0], names)).toBe(
      'Rey Rodrigues showed the table dismissed on page 3 of “volume.pdf” as a table again.',
    );
    expect(f.store.db.tableDismissals).toEqual([]);
  });

  it('is kept when the document is read again, and applies to the table found again', async () => {
    const f = await setup();
    await f.api.dismissTable(f.project.id, f.volume.id, 3, 1);
    await f.api.readAgain(f.project.id, f.volume.id);
    const text = await f.evidence.text(f.volume);
    expect(text.pages[2]).not.toContain('| Year |');
    expect(text.pages[2]).toContain('| Item |');
    expect(f.evidence.textVersionOf(f.volume)).toBeDefined();
    expect(await f.api.pageTables(f.project.id, f.volume.id, 3)).toHaveLength(1);
  });

  it('waits when the words are not kept, and applies when the document is read again', async () => {
    const f = await setup();
    await f.api.dismissTable(f.project.id, f.volume.id, 3, 1);
    // The working copy is let go and with it the text and words kept beside it.
    f.evidence.releaseWorkingCopies();
    expect(f.evidence.textIfRead(f.volume)).toBeNull();
    const text = await f.evidence.text(f.volume);
    expect(text.pages[2]).not.toContain('| Year |');
    expect(f.store.db.tableDismissals).toHaveLength(1);
  });

  it('is refused for a viewer, and when the words the page was read from are not kept', async () => {
    const f = await setup();
    await f.api.saveMember({ name: 'Vic Viewer', email: '', role: 'viewer' });
    const vic = f.store.db.workspace.members.find((m) => m.name === 'Vic Viewer')!.id;
    await f.api.updateProject(f.project.id, { memberIds: [f.me, vic] });
    f.store.db.workspace.currentMemberId = vic;
    await expect(f.api.dismissTable(f.project.id, f.volume.id, 3, 0)).rejects.toThrow(/owner or reviewer/);
    await expect(f.api.restoreTable(f.project.id, f.volume.id, 'x')).rejects.toThrow(/owner or reviewer/);
    // A viewer sees what was dismissed.
    expect(await f.api.pageTables(f.project.id, f.volume.id, 3)).toHaveLength(2);
    f.store.db.workspace.currentMemberId = f.me;
    await expect(f.api.dismissTable(f.project.id, f.volume.id, 3, 5)).rejects.toThrow(/no such table/);
    await expect(f.api.restoreTable(f.project.id, f.volume.id, 'nope')).rejects.toThrow(/not dismissed/);
    expect(f.store.db.tableDismissals).toEqual([]);
  });

  it('is one decision against the file, seen on a part of it and from the part', async () => {
    const f = await setup();
    const [part] = await f.api.splitDocument(f.project.id, f.volume.id, [{ from: 2, to: 4, title: 'Exhibit' }]);
    const partRec = f.store.db.evidence.find((e) => e.id === part.id)!;
    expect((await f.evidence.text(partRec)).pages[1]).toContain('| Year |');
    expect(await f.api.pageTables(f.project.id, partRec.id, 2)).toHaveLength(2);
    // Dismissed on the part's page 2, which is the file's page 3.
    await f.api.dismissTable(f.project.id, partRec.id, 2, 1);
    expect(f.store.db.tableDismissals).toMatchObject([{ evidenceId: f.volume.id, page: 3 }]);
    expect((await f.evidence.text(partRec)).pages[1]).not.toContain('| Year |');
    expect((await f.evidence.text(f.volume)).pages[2]).not.toContain('| Year |');
    // The file's working copy was let go after the split, so its reading came back from its text version, which keeps
    // no tables' grids: the dismissal holds all the same, from the lines kept with it.
    expect(await f.api.dismissedTables(f.project.id, f.volume.id, 3)).toMatchObject([{ applied: true }]);
    expect(await f.api.documentHints(f.project.id, partRec.id)).toMatchObject({ dismissedTablePages: { 2: 1 } });
    // Restored from the file.
    const [mark] = await f.api.dismissedTables(f.project.id, f.volume.id, 3);
    await f.api.restoreTable(f.project.id, f.volume.id, mark.id);
    expect((await f.evidence.text(partRec)).pages[1]).toContain('| Year |');
    // And the other way round: dismissed on the file, restored from the part. Dismissing one needs the words' places,
    // which a reading from the text version does not have: the file is read again, as a person would be asked to.
    await f.evidence.readAgain(f.volume);
    await f.api.dismissTable(f.project.id, f.volume.id, 3, 1);
    expect((await f.evidence.text(partRec)).pages[1]).not.toContain('| Year |');
    const [again] = await f.api.dismissedTables(f.project.id, partRec.id, 2);
    await f.api.restoreTable(f.project.id, partRec.id, again.id);
    expect((await f.evidence.text(f.volume)).pages[2]).toContain('| Year |');
    expect(
      describeAudit(f.audit.readAll().filter((e) => e.action === 'document.table_restore')[1], {
        evidence: () => 'Exhibit',
        member: () => 'Me',
      }),
    ).toContain('page 2 of “Exhibit”');
  });

  it('is told to the assistant: the pages read as lines, the tables still found, and that a person dismissed one', async () => {
    const f = await setup();
    const tools = createTools({
      project: f.store.db.projects[0],
      chatId: 'chat_1',
      memberId: f.me,
      modelLabel: 'Scripted / test-model',
      store: f.store,
      evidence: f.evidence,
      audit: f.audit,
      connectorFor: () => ({}) as never,
    });
    const read = async () => {
      const out = await tools
        .find((t) => t.spec.name === 'read_pages')!
        .execute({ evidence_id: f.volume.id, start_page: 3 });
      return { head: JSON.parse(out.split('\n')[0]) as Record<string, unknown>, out };
    };
    const before = await read();
    expect(before.head.table_pages).toEqual([3]);
    expect(before.head.dismissed_tables_note).toBeUndefined();
    await f.api.dismissTable(f.project.id, f.volume.id, 3, 1);
    const after = await read();
    expect(after.out).toContain('Year Seen Rate\n2023 4 9');
    expect(after.out).not.toContain('| Year |');
    expect(after.head.table_pages).toEqual([3]);
    expect(after.head.dismissed_table_pages).toEqual([3]);
    expect(after.head.dismissed_tables_note).toMatch(/a person looked at a table .* is not a table/);
    await f.api.dismissTable(f.project.id, f.volume.id, 3, 0);
    // No table is left on the page, so it is no longer one of the pages with tables.
    expect((await read()).head.table_pages).toBeUndefined();
  });

  it('is in what a search finds, as lines, once it is dismissed and again as a table once it is shown', async () => {
    const f = await setup();
    const project = f.store.db.projects[0];
    await f.search.search(project, 'Year Seen Rate', { actor: f.me, via: 'search' });
    await f.api.dismissTable(f.project.id, f.volume.id, 3, 1);
    const body = () =>
      f.fullText
        .pages(project.id, ['year'])
        .map((p) => p.body)
        .join('\n');
    expect(body()).toContain('Year Seen Rate');
    expect(body()).not.toContain('| Year |');
    await f.api.restoreTable(f.project.id, f.volume.id, f.store.db.tableDismissals[0].id);
    expect(body()).toContain('| Year | Seen | Rate |');
  });

  it('keeps a quote of the table as it was written, and of its plain words, checking before and after', async () => {
    const f = await setup();
    const row = '| 2024 | 5 | 7 |';
    const plainWords = '2024 5 7';
    const ok = async (quote: string) => 'citation' in (await checkQuote(f.evidence, f.volume, 3, quote));
    expect(await ok(row)).toBe(true);
    expect(await ok(plainWords)).toBe(true);
    await f.api.dismissTable(f.project.id, f.volume.id, 3, 1);
    expect(await ok(row)).toBe(true);
    expect(await ok(plainWords)).toBe(true);
    // The whole table with its heading rule, as it was written.
    expect(await ok('| Year | Seen | Rate |\n| --- | --- | --- |\n| 2023 | 4 | 9 |')).toBe(true);
    // A highlight on the page's words is accepted too.
    const mark = await f.api.saveAnnotation(f.project.id, {
      evidenceId: f.volume.id,
      page: 3,
      quote: row,
      color: 'yellow',
      comment: '',
    });
    expect(mark.quote).toBe(row);
    // Words that are not on the page are still refused, with or without pipes.
    expect(await ok('| 2024 | 5 | 99 |')).toBe(false);
    expect(await ok('2024 5 99')).toBe(false);
    await f.api.restoreTable(f.project.id, f.volume.id, f.store.db.tableDismissals[0].id);
    expect(await ok(row)).toBe(true);
    expect(await ok(plainWords)).toBe(true);
  });
});

describe('a quote with pipes', () => {
  const lines = 'Year Seen Rate\n2023 4 9\n2024 5 7';
  it('is found on a page that reads those words as lines, in their order', () => {
    expect(quoteAppears(lines, '| 2024 | 5 | 7 |')).toBe(true);
    expect(quoteAppears(lines, '| Year | Seen | Rate |\n| --- | --- | --- |\n| 2023 | 4 | 9 |')).toBe(true);
    expect(quoteAppears(lines, '| 2023 | 4 | 9 |\n| 2024 | 5 | 7 |')).toBe(true);
  });

  it('is not found for other words, words out of order, or only dashes and pipes', () => {
    expect(quoteAppears(lines, '| 2024 | 5 | 8 |')).toBe(false);
    expect(quoteAppears(lines, '| 7 | 5 | 2024 |')).toBe(false);
    expect(quoteAppears(lines, '| 2024 | 6 | 7 |')).toBe(false);
    expect(quoteAppears(lines, '| --- | --- |')).toBe(false);
    expect(quoteAppears(lines, '|')).toBe(false);
    expect(quoteAppears('', '| a | b |')).toBe(false);
  });

  it('changes nothing for a quote without pipes: its words must still be there, in order', () => {
    expect(quoteAppears('a b c', 'a c')).toBe(false);
    expect(quoteAppears('a | b | c', 'a c')).toBe(false);
    expect(quoteAppears('Total 12 | 45', 'Total 12 45')).toBe(false);
    expect(quoteAppears('2024 5 7', '2024 5 70')).toBe(false);
  });

  it('is also checked against a table that was written before and is no longer', () => {
    const was = '| 2024 | 5 | 7 |\n| --- | --- | --- |';
    expect(quoteAppears('Rate', '| 2024 | 5 | 7 |', false, [was])).toBe(true);
    expect(quoteAppears('Rate', '2024 5 7', false, [was])).toBe(true);
    expect(quoteAppears('Rate', '2024 5 8', false, [was])).toBe(false);
    expect(quoteAppears('Rate', '2024 5 7', false, [])).toBe(false);
  });
});
