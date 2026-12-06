import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { sessionLedger } from '../src/main/agent/compact';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store, upgradeReviewTables } from '../src/main/store';
import { columnName } from '../src/main/xlsx';
import { describeAudit } from '../src/shared/auditText';
import type { ReviewCell, ReviewRow } from '../src/shared/types';
import { tableFields } from '../src/main/reviewTables';
import { TABLE_STARTERS } from '../src/shared/reviewTable';
import { answerLabel, cellState, normalAnswer, tableProgress } from '../src/shared/reviewTable';
import { fixture, tempDir } from './helpers';

describe('answers in a review table', () => {
  it('are kept in the form the question asks for, or refused with how to write them', () => {
    expect(normalAnswer('yes-no', ' yes ')).toBe('Yes');
    expect(normalAnswer('yes-no', 'N')).toBe('No');
    expect(() => normalAnswer('yes-no', 'maybe')).toThrow(/Yes or No/);
    expect(normalAnswer('date', '2019-3-4')).toBe('2019-03-04');
    expect(() => normalAnswer('date', '4 March 2019')).toThrow(/not a date/);
    expect(normalAnswer('number', '48,500')).toBe('48500');
    expect(normalAnswer('number', '+2.5')).toBe('2.5');
    expect(() => normalAnswer('number', '48,500 USD')).toThrow(/not a number/);
    expect(normalAnswer('text', '  New   York law ')).toBe('New York law');
    expect(() => normalAnswer('text', '   ')).toThrow(/not stated/);
    expect(answerLabel({ answer: '2019-03', kind: 'date' })).toBe('March 2019');
    expect(answerLabel({ answer: '', kind: 'text', notStated: true })).toBe('Not stated');
    expect(['18400', '2.5', '-1250.75', '1000000'].map((answer) => answerLabel({ answer, kind: 'number' }))).toEqual([
      '18,400',
      '2.5',
      '-1,250.75',
      '1,000,000',
    ]);
  });

  it('name spreadsheet columns as Excel does', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });
});

describe('the review table', () => {
  const LEASE_A =
    'Lease agreement between Northwind Logistics Ltd and Acme Corp.\n\n' +
    'This lease is governed by the laws of the State of New York.\n\n' +
    'The monthly rent is 12,500 USD. The term ends on 31 March 2027.\n';
  const LEASE_C = 'Lease agreement between Fabrikam and Acme Corp.\n\nThe monthly rent is 3,300 USD.\n';
  const LEASE_B =
    'Lease agreement between Contoso Ltd and Acme Corp.\n\n' + 'The monthly rent is 9,000 USD, payable in advance.\n';

  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put('/Case/lease-a.txt', LEASE_A);
    fx.drive.put('/Case/lease-b.txt', LEASE_B);
    fx.drive.put('/Case/Older/lease-c.txt', LEASE_C);
    fx.drive.put('/Board/minutes.txt', 'Minutes of the board.');
    fx.drive.put('/Board/Sub/resolution.txt', 'A resolution of the board.');
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async (name) => path.join(dir, name),
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const acquire = (fileRef: string) =>
      evidence.acquire({
        projectId: project.id,
        source: store.db.projects[0].sources[0],
        connector: fx.drive,
        fileRef,
        actor: store.db.workspace.currentMemberId,
      });
    const a = await acquire('/Case/lease-a.txt');
    const b = await acquire('/Case/lease-b.txt');
    // Rows are files, by key: lease C is a row without anyone having opened it.
    const sourceId = store.db.projects[0].sources[0].id;
    const ka = `${sourceId}:/Case/lease-a.txt`;
    const kb = `${sourceId}:/Case/lease-b.txt`;
    const kc = `${sourceId}:/Case/Older/lease-c.txt`;
    const tools = createTools({
      project: store.db.projects[0],
      chatId: 'chat_1',
      memberId: store.db.workspace.currentMemberId,
      modelLabel: 'Claude / claude-opus-5-5',
      store,
      evidence,
      audit,
      connectorFor: () => fx.drive,
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const run = async (name: string, input: unknown) =>
      JSON.parse(await tool(name).execute(input)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the JSON reply is read loosely by the test
    const names = {
      evidence: (id: string) => store.db.evidence.find((e) => e.id === id)?.name,
      member: (id: string) => store.db.workspace.members.find((m) => m.id === id)?.name,
    };
    const sentences = () => audit.readAll().map((e) => describeAudit(e, names));
    const table = await api.createReviewTable(project.id, {
      name: ' Leases ',
      columns: [
        { label: 'Governing law', question: 'Which law governs the lease?', kind: 'text' },
        { label: 'Rent', question: 'What is the monthly rent, in USD?', kind: 'number' },
      ],
      rows: [ka, kb, ka],
    });
    const [law, rent] = table.columns;
    return { dir, api, store, audit, project, a, b, ka, kb, kc, sourceId, table, law, rent, run, tool, sentences };
  };

  it('is set up from questions and documents on record, each document once, and refuses what it cannot keep', async () => {
    const { api, project, ka, kb, table, sentences } = await setup();
    expect(table).toMatchObject({
      name: 'Leases',
      rows: [
        { key: ka, name: 'lease-a.txt', path: '/Case/lease-a.txt' },
        { key: kb, name: 'lease-b.txt' },
      ],
    });
    expect(table.columns.map((c) => c.id)).toEqual([expect.stringMatching(/^col_/), expect.stringMatching(/^col_/)]);
    const base = { name: 'T', columns: [{ label: 'X', question: 'Q?', kind: 'text' as const }], rows: [ka] };
    await expect(api.createReviewTable(project.id, { ...base, columns: [] })).rejects.toThrow(/at least one question/);
    await expect(
      api.createReviewTable(project.id, { ...base, columns: [base.columns[0], { ...base.columns[0], label: ' x ' }] }),
    ).rejects.toThrow(/Two questions are headed/);
    await expect(api.createReviewTable(project.id, { ...base, rows: ['src_x:/nowhere.txt'] })).rejects.toThrow(
      /not in the project's folders/,
    );
    expect(await api.listReviewTables(project.id)).toHaveLength(1);
    expect(sentences()).toContain('Owner set up the review table “Leases”, asking 2 questions of 2 documents.');
  });

  it("lets the assistant answer from the row's own document only, with checked quotes, and never over a confirmed cell", async () => {
    const { api, store, audit, a, b, ka, table, law, rent, run, tool, sentences } = await setup();
    const answer = (over: Record<string, unknown>) => ({
      table_id: table.id,
      column_id: law.id,
      evidence_id: a.id,
      answer: 'New York',
      citations: [{ page: 1, quote: 'governed by the laws of the State of New York' }],
      ...over,
    });
    // A quote from the other lease is not on this one's page.
    await expect(tool('answer_review_cell').execute(answer({ evidence_id: b.id }))).rejects.toThrow(
      /could not be verified[\s\S]*does not appear word for word/,
    );
    expect(audit.readAll().at(-1)).toMatchObject({ action: 'cell.rejected_unverified' });
    await expect(tool('answer_review_cell').execute(answer({ citations: [] }))).rejects.toThrow(/Quote the passage/);
    await expect(
      tool('answer_review_cell').execute(answer({ column_id: rent.id, answer: '12,500 USD' })),
    ).rejects.toThrow(/not a number/);

    const first = await run('answer_review_cell', answer({}));
    expect(first).toMatchObject({ answer: 'New York', status: 'proposed' });
    // Answering again replaces the answer in place: one cell per document and question.
    const again = await run('answer_review_cell', answer({ answer: 'State of New York' }));
    expect(again.cell_id).toBe(first.cell_id);
    expect(store.db.reviewCells).toHaveLength(1);
    // Lease B does not say which law governs it.
    await run('answer_review_cell', answer({ evidence_id: b.id, answer: undefined, not_stated: true, citations: [] }));
    await run(
      'answer_review_cell',
      answer({
        column_id: rent.id,
        answer: '12,500',
        citations: [{ page: 1, quote: 'The monthly rent is 12,500 USD' }],
      }),
    );

    const cells = await api.listReviewCells(table.id);
    expect(tableProgress(table, cells)).toMatchObject({ total: 4, proposed: 3, empty: 1 });
    expect(await api.setCellsStatus(table.id, [first.cell_id], 'confirmed')).toBe(1);
    await expect(tool('answer_review_cell').execute(answer({ answer: 'Delaware' }))).rejects.toThrow(
      /A reviewer has confirmed this cell/,
    );
    expect(store.db.reviewCells.find((c) => c.id === first.cell_id)).toMatchObject({
      answer: 'State of New York',
      status: 'confirmed',
      citations: [{ evidenceId: a.id, page: 1, sha256: a.sha256 }],
    });

    const rentA = store.db.reviewCells.find((c) => c.columnId === rent.id && c.rowKey === ka)!;
    await api.setCellsStatus(table.id, [rentA.id], 'confirmed');
    const read = await run('read_review_table', { table_id: table.id, open_only: true });
    expect(read.rows.map((r: { evidence_id: string }) => r.evidence_id)).toEqual([b.id]);
    expect(read.rows[0].cells[law.id]).toMatchObject({ status: 'proposed', answer: 'Not stated' });
    expect(read.rows[0].cells[rent.id]).toBe('empty');
    expect((await run('read_review_table', {})).tables).toEqual([
      expect.objectContaining({ name: 'Leases', files: 2, cells_open: 2 }),
    ]);

    expect(sentences()).toContain(
      `The AI assistant (for Owner) answered “lease-a.txt” in a review table: “State of New York”, citing p. 1.`,
    );
    expect(sentences()).toContain(
      `The AI assistant (for Owner) answered “lease-b.txt” in a review table: that it does not say.`,
    );
    expect(sessionLedger([], 'chat_1', store.db)).toMatch(
      new RegExp(`table ${table.id}: 3 cells across 2 documents \\(1 proposed, 2 confirmed, 0 rejected\\)`),
    );
  });

  it("starts a person's own answer confirmed, holds their quotes to the row's document, and keeps quotes already checked", async () => {
    const { api, store, a, ka, kc, table, law, run, sentences } = await setup();
    await run('answer_review_cell', {
      table_id: table.id,
      column_id: law.id,
      evidence_id: a.id,
      answer: 'New York',
      citations: [{ page: 1, quote: 'governed by the laws of the State of New York' }],
    });
    await expect(
      api.answerCell(table.id, law.id, ka, {
        answer: 'Delaware',
        citations: [{ page: 1, quote: 'laws of Delaware apply' }],
      }),
    ).rejects.toThrow(/Not saved/);
    const mine = await api.answerCell(table.id, law.id, ka, { answer: 'New York law', citations: [] });
    expect(mine).toMatchObject({
      answer: 'New York law',
      status: 'confirmed',
      author: mine.reviewedBy,
      citations: [{ quote: 'governed by the laws of the State of New York' }],
      edited: { by: mine.reviewedBy },
    });
    const bare = await api.answerCell(table.id, law.id, ka, { answer: 'New York', citations: [], dropQuotes: true });
    expect(bare.citations).toEqual([]);

    // A row nobody has opened: answering it opens the file (on record from then on) and checks the quote against it.
    await api.editReviewTable(table.id, { rows: [ka, kc] });
    expect(store.db.evidence.some((e) => e.name === 'lease-c.txt')).toBe(false);
    const c = await api.answerCell(table.id, law.id, kc, {
      answer: 'Not given',
      notStated: true,
      citations: [{ page: 1, quote: 'Lease agreement between Fabrikam' }],
    });
    const opened = store.db.evidence.find((e) => e.name === 'lease-c.txt')!;
    expect(c).toMatchObject({ rowKey: kc, evidenceId: opened.id, citations: [{ evidenceId: opened.id }] });
    expect(sentences().some((x) => x.includes('lease-c.txt'))).toBe(true);
    expect(a.id).not.toBe(opened.id);
  });

  it('keeps answers to a reworded question apart, and deletes the answers of questions and documents taken out', async () => {
    const { api, store, a, b, ka, table, law, rent, run, sentences } = await setup();
    const cite = [{ page: 1, quote: 'The monthly rent is 12,500 USD' }];
    const r = await run('answer_review_cell', {
      table_id: table.id,
      column_id: rent.id,
      evidence_id: a.id,
      answer: '12500',
      citations: cite,
    });
    await run('answer_review_cell', {
      table_id: table.id,
      column_id: law.id,
      evidence_id: b.id,
      not_stated: true,
      citations: [],
    });
    await api.setCellsStatus(table.id, [r.cell_id], 'confirmed');
    const reworded = await api.editReviewTable(table.id, {
      columns: [law, { ...rent, question: 'What is the yearly rent, in USD?' }],
    });
    const cell = store.db.reviewCells.find((c) => c.id === r.cell_id)!;
    expect(cellState(cell, reworded.columns[1])).toBe('changed');
    // An answer to the earlier question is answered again, not confirmed as it is.
    await api.setCellsStatus(table.id, [cell.id], 'proposed');
    expect(await api.setCellsStatus(table.id, [cell.id], 'confirmed')).toBe(0);
    // ...and the assistant may answer it again.
    await run('answer_review_cell', {
      table_id: table.id,
      column_id: rent.id,
      evidence_id: a.id,
      answer: '150000',
      citations: cite,
    });
    expect(
      cellState(
        store.db.reviewCells.find((c) => c.id === r.cell_id)!,
        reworded.columns[1],
      ),
    ).toBe('proposed');

    await api.editReviewTable(table.id, { columns: [reworded.columns[1]], rows: [ka] });
    expect(store.db.reviewCells.map((c) => c.columnId)).toEqual([rent.id]);
    expect(sentences()).toContain(
      'Owner changed the review table “Leases”: took out “Governing law” and took out 1 document; 1 answer went with them.',
    );
    await api.deleteReviewTable(table.id);
    expect(store.db.reviewCells).toEqual([]);
    expect(await api.listReviewTables(table.projectId)).toEqual([]);
  });

  it('exports the grid and every quotation to Excel, and the grid to CSV', async () => {
    const { api, audit, project, b, ka, table, law, rent, run } = await setup();
    await run('answer_review_cell', {
      table_id: table.id,
      column_id: rent.id,
      evidence_id: b.id,
      answer: '9000',
      citations: [{ page: 1, quote: 'The monthly rent is 9,000 USD' }],
    });
    await api.answerCell(table.id, law.id, ka, {
      answer: 'New York <state> & "co"',
      citations: [{ page: 1, quote: 'governed by the laws of the State of New York' }],
    });
    const xlsx = await api.exportReviewTable(table.id, 'xlsx');
    const zip = await JSZip.loadAsync(fs.readFileSync(xlsx!.file));
    const answers = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(answers).toContain('New York &lt;state&gt; &amp; &quot;co&quot;');
    // The rent is a number in the workbook, so it adds up.
    expect(answers).toMatch(/<c r="E3" s="2"><v>9000<\/v><\/c>/);
    expect(answers).toContain('Not answered');
    const quotes = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(quotes).toContain('The monthly rent is 9,000 USD');
    expect(quotes).toContain(b.sha256);
    expect(await zip.file('xl/workbook.xml')!.async('string')).toMatch(/Answers.*Quotations.*About/);
    // The same table makes the same file.
    expect((await api.exportReviewTable(table.id, 'xlsx'))!.sha256).not.toBe('');

    const csv = fs.readFileSync((await api.exportReviewTable(table.id, 'csv'))!.file, 'utf8');
    expect(csv.split('\r\n')[0]).toBe('\uFEFFDocument,Path,Governing law,Governing law: status,Rent,Rent: status');
    expect(csv).toContain('lease-b.txt,/Case/lease-b.txt,,Not answered,9000,Proposed');
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'table.export')
        .map((e) => e.detail.format),
    ).toEqual(['xlsx', 'xlsx', 'csv']);
    // The project's own export carries every table with its answers.
    const bundle = JSON.parse(fs.readFileSync((await api.exportProject(project.id, 'json'))!.file, 'utf8'));
    expect(bundle.reviewTables).toMatchObject([
      { name: 'Leases', cells: [{ answer: '9000' }, { answer: 'New York <state> & "co"', reviewedByName: 'Owner' }] },
    ]);
  });

  it('adds files from the folders as rows when the assistant is asked to, opened or not, and no file outside them', async () => {
    const { store, ka, kb, kc, sourceId, table, run } = await setup();
    store.db.reviewTables[0].rows.splice(1);
    const added = await run('add_review_rows', {
      table_id: table.id,
      files: [
        { source_id: sourceId, file_id: '/Case/lease-b.txt' },
        { source_id: sourceId, file_id: '/Case/Older/lease-c.txt' },
        { source_id: sourceId, file_id: '/Case/lease-a.txt' },
      ],
    });
    expect(added.added).toBe(2);
    expect(store.db.reviewTables[0].rows.map((r) => r.key)).toEqual([ka, kb, kc]);
    await expect(
      run('add_review_rows', { table_id: table.id, files: [{ source_id: sourceId, file_id: '/Elsewhere/x.txt' }] }),
    ).rejects.toThrow();
    // A row not yet opened says how to open it.
    const read = await run('read_review_table', { table_id: table.id });
    expect(read.rows[2]).toMatchObject({
      file: 'lease-c.txt',
      source_id: sourceId,
      file_id: '/Case/Older/lease-c.txt',
    });
    expect(read.rows[2].evidence_id).toMatch(/not opened yet/);
  });

  it('lets the assistant set up a table from whole folders or named files, empty, once per name', async () => {
    const { api, store, audit, project, sourceId, ka, kc, run, sentences } = await setup();
    const made = await run('create_review_table', {
      name: 'Older leases',
      questions: [
        { heading: 'Rent', question: 'What is the monthly rent, in USD?', answer_as: 'number' },
        { heading: 'Landlord', question: 'Who is the landlord?', answer_as: 'text' },
      ],
      folders: [{ source_id: sourceId, folder_id: '/Case/Older' }],
      files: [{ source_id: sourceId, file_id: '/Case/lease-a.txt' }],
    });
    expect(made).toMatchObject({
      name: 'Older leases',
      files: 2,
      questions: [{ heading: 'Rent' }, { heading: 'Landlord' }],
    });
    const table = (await api.listReviewTables(project.id)).find((t) => t.id === made.table_id)!;
    expect(table.rows.map((r) => r.key).sort()).toEqual([ka, kc].sort());
    expect(table.columns.map((c) => c.kind)).toEqual(['number', 'text']);
    expect(table.createdBy).toBe(store.db.workspace.currentMemberId);
    expect(await api.listReviewCells(table.id)).toEqual([]);
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'table.create',
      actor: `agent:${store.db.workspace.currentMemberId}`,
    });
    expect(sentences()).toContain(
      'The AI assistant (for Owner) set up the review table “Older leases”, asking 2 questions of 2 documents.',
    );

    // A whole source: every file in it, and in the folders inside it.
    const all = await run('create_review_table', {
      name: 'Every file',
      questions: [{ heading: 'Kind', question: 'What kind of document is it?', answer_as: 'text' }],
      folders: [{ source_id: sourceId }],
    });
    // The fixture's own two files in /Case count too; nothing from /Board, which is outside the project's folder.
    expect(store.db.reviewTables.find((t) => t.id === all.table_id)!.rows.map((r) => r.path)).toEqual([
      '/Case/contract.txt',
      '/Case/notes.md',
      '/Case/lease-a.txt',
      '/Case/lease-b.txt',
      '/Case/Older/lease-c.txt',
    ]);

    await expect(
      run('create_review_table', {
        name: ' older LEASES ',
        questions: [{ heading: 'X', question: 'Q?', answer_as: 'text' }],
      }),
    ).rejects.toThrow(/already has a table named "Older leases"/);
    await expect(
      run('create_review_table', {
        name: 'Elsewhere',
        questions: [{ heading: 'X', question: 'Q?', answer_as: 'text' }],
        folders: [{ source_id: sourceId, folder_id: '/Board' }],
      }),
    ).rejects.toThrow(/outside the folder/);
    await expect(
      run('create_review_table', {
        name: 'Doubled',
        questions: [
          { heading: 'Rent', question: 'A?', answer_as: 'text' },
          { heading: 'rent', question: 'B?', answer_as: 'text' },
        ],
      }),
    ).rejects.toThrow(/Two questions are headed/);
  });

  it('lists every file of a folder added to the project at once, and none of one taken out', async () => {
    const { api, project, store } = await setup();
    const files = async () =>
      (await api.listFileIndex(project.id)).others.map((f) => f.path).filter((p) => !p.startsWith('/Case/'));
    expect(await files()).toEqual([]);
    // The listing is kept for a minute; a folder added within it is still listed straight away.
    await api.addSource(project.id, 'conn_1', { ref: '/Board', kind: 'folder', name: 'Board', path: '/Board' });
    expect(await files()).toEqual(['/Board/minutes.txt', '/Board/Sub/resolution.txt']);
    const board = store.db.projects[0].sources.find((x) => x.root?.path === '/Board')!;
    await api.removeSource(project.id, board.id);
    expect(await files()).toEqual([]);
  });

  it('turns a table made with documents as rows into one with files as rows, keeping its answers', async () => {
    const { store, a, ka } = await setup();
    const db = {
      evidence: store.db.evidence,
      reviewTables: [{ ...store.db.reviewTables[0], id: 'tbl_old', rows: [a.id, a.id] as unknown as ReviewRow[] }],
      reviewCells: [
        { ...({} as ReviewCell), id: 'cel_old', tableId: 'tbl_old', columnId: 'col_x', evidenceId: a.id } as ReviewCell,
      ],
    };
    upgradeReviewTables(db);
    expect(db.reviewTables[0].rows).toEqual([
      { key: ka, sourceId: a.sourceId, fileRef: a.fileRef, name: 'lease-a.txt', path: '/Case/lease-a.txt' },
    ]);
    expect(db.reviewCells[0].rowKey).toBe(ka);
  });

  it('gives rows to a member of the project, shares and logs it, and forgets a row taken out of the table', async () => {
    const { api, store, project, table, ka, kb, sentences } = await setup();
    const me = store.db.workspace.currentMemberId;
    const given = await api.assignRows(table.id, [ka, kb, 'nowhere'], me);
    expect(given.assignments).toEqual({ [ka]: me, [kb]: me });
    expect(sentences().at(-1)).toMatch(/gave 2 documents of the review table “Leases” to .+ to answer and check\./);
    await api.assignRows(table.id, [kb], null);
    expect(store.db.reviewTables[0].assignments).toEqual({ [ka]: me });
    expect(sentences().at(-1)).toMatch(/took “lease-b.txt” of the review table “Leases” back from whoever had them\./);
    await expect(api.assignRows(table.id, [ka], 'mem_stranger')).rejects.toThrow(/someone on the project/);
    await expect(api.assignRows(table.id, ['nowhere'], me)).rejects.toThrow(/None of those rows/);
    // Lease A taken out of the table: it is given to nobody any more.
    await api.editReviewTable(table.id, { rows: [kb] });
    expect(store.db.reviewTables[0].assignments).toEqual({});
    expect(store.db.projects.find((p) => p.id === project.id)).toBeTruthy();
  });
});

describe('the questions a first table starts from', () => {
  it('each make a table as they are, with headings of their own', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    for (const st of TABLE_STARTERS) {
      const t = tableFields(store, 'proj_1', { name: st.name, columns: st.columns, rows: [] });
      expect(t.columns.map((c) => c.label)).toEqual(st.columns.map((c) => c.label));
    }
  });
});
