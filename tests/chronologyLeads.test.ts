import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import { fixture, tempDir } from './helpers';
import { chronologyDocx, chronologyTable } from '../src/main/chronologyReport';
import { readDocx } from '../src/main/docx';
import { missingDocuments } from '../src/main/missingDocuments';
import { chronologyConflicts } from '../src/shared/chronology';
import type { Fact } from '../src/shared/types';

const fact = (id: string, date: string, statement: string, more: Partial<Fact> = {}): Fact => ({
  id,
  projectId: 'p',
  chatId: '',
  date,
  statement,
  people: [],
  issues: [],
  citations: [],
  status: 'confirmed',
  createdAt: '',
  proposedBy: 'm',
  reviewedBy: null,
  reviewedAt: null,
  ...more,
});

describe('facts that may contradict each other', () => {
  it('flags the same event dated apart, and the same event with different figures, and nothing else', () => {
    const facts = [
      fact('a', '2023-03-14', 'Acme paid Northwind the deposit for the warehouse lease.'),
      fact('b', '2023-04-02', 'Acme paid Northwind the deposit for the warehouse lease.'),
      fact('c', '2023-05', 'Northwind invoiced Acme 4,500 for the May delivery of steel.'),
      fact('d', '2023-05-10', 'Northwind invoiced Acme 5,000 for the May delivery of steel.'),
      fact('e', '2023-05-10', 'Northwind invoiced Acme 4,500 for the May delivery of steel.'),
      fact('f', '2023-06-01', 'The board met to discuss the audit.'),
      fact('g', '2023-06-09', 'Acme paid Northwind the deposit for the warehouse lease.', { status: 'rejected' }),
    ];
    expect(chronologyConflicts(facts)).toEqual([
      { a: 'a', b: 'b', kind: 'date' },
      { a: 'c', b: 'd', kind: 'figure', figures: [['4500'], ['5000']] },
      { a: 'd', b: 'e', kind: 'figure', figures: [['5000'], ['4500']] },
    ]);
  });
});

describe('documents referred to but not in the project', () => {
  it('finds file names and exhibits the documents mention that the folders do not hold', () => {
    const texts = [
      {
        evidenceId: 'ev_brief',
        name: 'brief.docx',
        unit: 'section',
        pages: [
          'As shown in Exhibit 12 and Exhibit 3, and in the attached Invoice 2023-114.pdf, the price was agreed. ' +
            'See also contract.pdf, Annex B and Schedule 2. The report (Expert Report.docx) says otherwise.',
        ],
      },
      {
        evidenceId: 'ev_ex3',
        name: 'EX 3 - Letter.pdf',
        unit: 'page',
        pages: ['EXHIBIT 3\nDear Sir, see Exhibit 12.'],
      },
    ];
    const known = ['contract.pdf', 'EX 3 - Letter.pdf', 'Schedule_02.xlsx', 'Expert Report.docx', 'brief.docx'];
    const found = missingDocuments(texts, known);
    expect(found.map((m) => [m.reference, m.kind, m.mentions.map((x) => x.name)])).toEqual([
      ['Exhibit 12', 'label', ['brief.docx', 'EX 3 - Letter.pdf']],
      ['Annex B', 'label', ['brief.docx']],
      ['Invoice 2023-114.pdf', 'file', ['brief.docx']],
    ]);
    expect(found[2].mentions[0].snippet).toContain('the attached Invoice 2023-114.pdf, the price');
  });
});

describe('the chronology as a Word document', () => {
  it('holds every fact with its sources, the gaps, the possible contradictions and the rejected', async () => {
    const facts = [
      fact('a', '2023-03-14', 'Acme paid Northwind the deposit for the warehouse lease.', {
        people: ['Ana Diaz'],
        citations: [
          {
            evidenceId: 'e',
            page: 2,
            quote: 'the deposit was paid on 14 March',
            fileName: 'ledger.pdf',
            filePath: '/ledger.pdf',
            sha256: 'b'.repeat(64),
            version: null,
            unit: 'page',
          },
        ],
      }),
      fact('b', '2023-04-02', 'Acme paid Northwind the deposit for the warehouse lease.'),
      fact('c', '2023-04-20', 'The keys were handed over.'),
      fact('d', '2024-09-01', 'The lease ended.'),
      fact('x', '2023-05-01', 'A wrong fact.', { status: 'rejected', reviewedBy: 'mem_1' }),
    ];
    const bytes = await chronologyDocx({
      project: { name: 'Acme' } as never,
      facts,
      members: [{ id: 'mem_1', name: 'Ana Reviewer' }] as never,
      exportedAt: '2026-12-03T23:00:00.000Z',
      exportedBy: 'Ana Reviewer',
    });
    const text = await readDocx(bytes);
    expect(text).toContain('Acme: chronology');
    expect(text).toContain('4 confirmed, 0 proposed and 1 rejected.');
    expect(text).toContain('“the deposit was paid on 14 March”');
    expect(text).toContain('ledger.pdf, page 2');
    expect(text).toContain(`SHA-256 ${'b'.repeat(64)}`);
    expect(text).toContain('People: Ana Diaz');
    expect(text).toMatch(/Nothing on record for about 16 months/);
    expect(text).toContain('Facts that may contradict each other');
    expect(text).toMatch(/Dated apart: March 14, 2023 and April 2, 2023/);
    expect(text).toMatch(/A wrong fact\.\s+Rejected by Ana Reviewer\./);
  });
});

describe('a day in the exported chronology', () => {
  const day = [
    fact('a', '2005-11-05', 'A sweep search of the trailer.'),
    fact('b', '2005-11-05T08:00', 'A laptop was handed to Det. Velie.'),
    fact('c', '2005-11-05T10:29', 'The RAV4 was found.'),
    fact('d', '2005-11-06', 'The search went on.'),
  ];
  it('is said once in the PDF, the facts after the first giving only their time', () => {
    const html = chronologyTable(day, () => 'Ana');
    const whens = [...html.matchAll(/<td class="when[^"]*">([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(whens).toEqual(['November 5, 2005', '08:00', '10:29', 'November 6, 2005']);
  });
  it('is said once in the Word document too', async () => {
    const text = await readDocx(
      await chronologyDocx({
        project: { name: 'Avery' } as never,
        facts: day,
        members: [] as never,
        exportedAt: '2026-12-05T00:00:00.000Z',
        exportedBy: 'Ana',
      }),
    );
    expect(text.match(/November 5, 2005/g)).toHaveLength(1);
    expect(text).toContain('10:29');
    expect(text).toContain('November 6, 2005');
  });
});

describe('the leads in a project', () => {
  it('looks for missing documents against the files in the folders, and exports the chronology to Word', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put(
      '/Case/memo.txt',
      'Under contract.txt and Exhibit 9 the notice period is 90 days. Unopened.txt agrees.',
    );
    fx.drive.put('/Case/unopened.txt', 'A file in the folder nobody has opened.');
    const out = path.join(dir, 'chronology.docx');
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => out,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    await api.viewDocument(project.id, await api.openSourceFile(project.id, source.id, '/Case/memo.txt'));

    const missing = await api.listMissingDocuments(project.id);
    // contract.txt and unopened.txt are in the folder (one never opened); Exhibit 9 is not.
    expect(missing.map((m) => m.reference)).toEqual(['Exhibit 9']);

    const saved = await api.exportChronology(project.id, 'docx');
    expect(saved?.file).toBe(out);
    expect(await readDocx(fs.readFileSync(out))).toContain('Acme: chronology');
    const entry = audit.readAll().at(-1)!;
    expect(describeAudit(entry, { evidence: () => undefined, member: () => 'Ana' })).toMatch(
      /exported the chronology as a Word document/,
    );
  });
});
