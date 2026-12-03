import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import { fixture, tempDir } from './helpers';
import { citeCheck, draftQuotes, parseCitation, type SourceText } from '../src/main/citeCheck';

const SOURCES: SourceText[] = [
  {
    evidenceId: 'ev_contract',
    name: 'Supply Agreement.pdf',
    aliases: ['the Agreement'],
    unit: 'page',
    pages: [
      'SUPPLY AGREEMENT\nThis Agreement is made on 3 March 2022.',
      'Clause 4. The Supplier shall deliver the goods within thirty days of each order, at its own cost and risk.',
      'Clause 9. Either party may terminate this Agreement on ninety days’ written notice to the other party.',
    ],
  },
  {
    evidenceId: 'ev_ex12',
    name: 'Ex 12 - Email from J. Smith.eml',
    aliases: [],
    unit: 'section',
    pages: ['From: J. Smith\n\nWe never received the second shipment and will not pay for it.'],
  },
  {
    evidenceId: 'ev_depo',
    name: 'Smith Deposition.pdf',
    aliases: [],
    unit: 'page',
    pages: [
      'cover',
      ' 1  Q. Did you receive the goods?\n 2  A. Only the first shipment. The second\n 3  never arrived at the warehouse.',
    ],
  },
];

const BRIEF = [
  [
    'The Agreement required delivery "within thirty days of each order" (Supply Agreement, p. 2). ',
    'Either party could end it "on ninety days\' written notice" (the Agreement at 2). ',
    'Smith wrote that he "never received the second shipment" (Ex. 12). ',
    'At deposition he confirmed it "never arrived at the warehouse" (Smith Deposition 2:2-3). ',
    'The Supplier bore "the goods . . . at its own cost and risk" (Supply Agreement, p. 2). ',
    '"[T]he Supplier shall deliver" them (Id. at 2).',
  ].join(''),
  [
    'Smith also wrote that "we will never pay for it" (Ex. 12). ',
    'And that "the shipment was refused at the dock" (Ex. 12). ',
    'Termination is a "key" term, and the contract "is made on 3 March 2022" (Smith Deposition, p. 1).',
  ].join(''),
];

describe('cite-checking a draft', () => {
  it('finds the quotations, with the citation beside each, and leaves single quoted words alone', () => {
    const quotes = draftQuotes(BRIEF);
    expect(quotes.map((q) => [q.page, q.citedAs]).slice(0, 4)).toEqual([
      [1, 'Supply Agreement, p. 2'],
      [1, 'the Agreement at 2'],
      [1, 'Ex. 12'],
      [1, 'Smith Deposition 2:2-3'],
    ]);
    expect(quotes.map((q) => q.quote)).not.toContain('key');
  });

  it('reads the pages and documents a citation names', () => {
    expect(parseCitation('Supply Agreement, pp. 2–3', SOURCES)).toEqual({ pages: [2, 3], documents: ['ev_contract'] });
    expect(parseCitation('Ex. 12', SOURCES)).toEqual({ documents: ['ev_ex12'] });
    expect(parseCitation('Smith Deposition 2:2-3', SOURCES)).toEqual({ pages: [2, 2], documents: ['ev_depo'] });
    expect(parseCitation('Id. at 4', SOURCES)).toEqual({ pages: [4, 4], documents: [], same: true });
  });

  it('gives each quotation a verdict, and where the words are', () => {
    const results = citeCheck(BRIEF, SOURCES);
    expect(results.map((r) => [r.verdict, r.how, r.found[0] && `${r.found[0].evidenceId} ${r.found[0].page}`])).toEqual(
      [
        ['verified', 'exact', 'ev_contract 2'],
        // Cited at page 2, the words are on page 3.
        ['wrong-page', 'exact', 'ev_contract 3'],
        // An exhibit by its number, read in sections: the page is not checked.
        ['verified', 'exact', 'ev_ex12 1'],
        // A transcript's lines, found without the line numbers between them.
        ['verified', 'exact', 'ev_depo 2'],
        // An ellipsis for the words left out.
        ['verified', 'marked', 'ev_contract 2'],
        // "Id." is the document cited before it; "[T]he" a capital changed in brackets.
        ['verified', 'marked', 'ev_contract 2'],
        ['differs', undefined, 'ev_ex12 1'],
        ['not-found', undefined, undefined],
        // Found, but in the contract, not the deposition it cites.
        ['other-document', 'exact', 'ev_contract 1'],
      ],
    );
  });

  it('says how a quotation differs from the passage it was likely taken from', () => {
    const differs = citeCheck(BRIEF, SOURCES).find((r) => r.verdict === 'differs')!;
    expect(differs.closest).toEqual({
      passage: 'will not pay for it',
      changes: [
        { draft: 'we', document: '' },
        { draft: 'never', document: 'not' },
      ],
      share: 67,
    });
  });
});

describe('cite-checking a draft in a project', () => {
  it('checks the draft against the documents read, logs it, and saves the report as a PDF', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put(
      '/Case/memo.txt',
      'The contract "renews automatically for successive one-year terms" (contract.txt). It also says it "renews every two years" (contract.txt).',
    );
    const printed: string[] = [];
    const out = path.join(dir, 'memo-cite-check.pdf');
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
      freeze: async (html) => {
        printed.push(html);
        return Buffer.from('%PDF-1.7 cite-check');
      },
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    const contract = await api.openSourceFile(project.id, source.id, '/Case/contract.txt');
    await api.viewDocument(project.id, contract);
    const memo = await api.openSourceFile(project.id, source.id, '/Case/memo.txt');

    const report = await api.citeCheckDocument(project.id, memo);
    expect(report.documentsSearched).toBe(1);
    expect(report.results.map((r) => [r.verdict, r.found[0]?.name])).toEqual([
      ['verified', 'contract.txt'],
      ['not-found', undefined],
    ]);
    const entry = audit.readAll().find((e) => e.action === 'draft.cite_check')!;
    expect(describeAudit(entry, { evidence: () => 'memo.txt', member: () => 'Ana' })).toMatch(
      /cite-checked “memo.txt” .* against 1 document: of 2 quotations, 1 verified, 0 on another page, 0 in another document, 0 not word for word and 1 not found\./,
    );

    const saved = await api.exportCiteCheck(project.id, memo);
    expect(saved?.file).toBe(out);
    expect(printed[0]).toContain('2 quotations: 1 verified');
    expect(printed[0]).toContain('Not found in any document the project has read.');
    expect(audit.readAll().at(-1)).toMatchObject({ action: 'draft.cite_check_export', detail: { quotations: 2 } });
  });
});
