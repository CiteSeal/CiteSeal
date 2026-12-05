import { readDocx } from '../src/main/docx';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { pageText, snapshotPage, type PageFetcher } from '../src/main/policyPages';
import { modelsUsed, policyUrls, reportHtml, type ReportInput } from '../src/main/report';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { sha256Hex } from '../src/main/util';
import { findingsSheets } from '../src/main/findingsExport';
import { readWorkbook } from '../src/main/spreadsheet';
import { describeAudit } from '../src/shared/auditText';
import type { AuditEntry } from '../src/shared/types';
import { tempDir } from './helpers';

const entry = (
  seq: number,
  action: string,
  detail: Record<string, unknown>,
  ts = `2026-11-28T10:0${seq}:00.000Z`,
): AuditEntry => ({
  seq,
  ts,
  actor: 'agent:mem_1',
  projectId: 'proj_1',
  action,
  detail,
  prevHash: 'p',
  hash: `hash${seq}`.padEnd(64, '0'),
});

const GROQ = {
  profile: 'Groq fast',
  endpoint: 'https://api.groq.com/openai/v1',
  access: 'public',
  requestedModel: 'qwen-3',
};

describe('policy page snapshots', () => {
  it('keeps the words of a page and drops scripts, styles and markup', () => {
    const html =
      '<html><head><title>x</title><style>p{}</style></head><body><h1>Your data</h1><script>track()</script><p>We keep prompts for 30&nbsp;days &amp; then delete them.</p><ul><li>One</li><li>Two</li></ul></body></html>';
    expect(pageText(html)).toBe('Your data\nWe keep prompts for 30 days & then delete them.\nOne\nTwo');
  });

  it('reads the policy itself, not the menus around it', () => {
    const policy = `<h1>Data retention</h1><p>${'Prompts are deleted after thirty days. '.repeat(20)}</p>`;
    const html = `<body><nav><a>Docs</a><a>Pricing</a></nav><header><a>Log in</a></header><main>${policy}</main><footer>© Provider</footer></body>`;
    const text = pageText(html);
    expect(text.startsWith('Data retention\nPrompts are deleted')).toBe(true);
    expect(text).not.toMatch(/Docs|Pricing|Log in|Provider/);
    // A page with no marked main part is read whole, minus its menus.
    expect(pageText('<body><nav>Menu</nav><div><p>We do not train on your data.</p></div></body>')).toBe(
      'We do not train on your data.',
    );
  });

  it('records the fingerprint of exactly what the server returned', async () => {
    const body = Buffer.from('<p>No retention.</p>');
    const ok = await snapshotPage(
      'https://provider.example/data',
      async () => ({ status: 200, finalUrl: 'https://provider.example/data/', contentType: 'text/html', body }),
      'T',
    );
    expect(ok).toMatchObject({
      ok: true,
      sha256: sha256Hex(body),
      bytes: body.length,
      text: 'No retention.',
      finalUrl: 'https://provider.example/data/',
    });
  });

  it('says why there is no copy instead of failing the export', async () => {
    expect(
      await snapshotPage(
        'https://provider.example/x',
        async () => {
          throw new Error('getaddrinfo ENOTFOUND');
        },
        'T',
      ),
    ).toMatchObject({ ok: false, error: 'getaddrinfo ENOTFOUND' });
    expect(
      await snapshotPage(
        'https://provider.example/x',
        async () => ({ status: 403, finalUrl: '', contentType: '', body: Buffer.from('no') }),
        'T',
      ),
    ).toMatchObject({ ok: false, error: 'the server answered 403' });
    expect(
      await snapshotPage(
        'http://provider.example/x',
        async () => {
          throw new Error('must not be asked');
        },
        'T',
      ),
    ).toMatchObject({ ok: false, error: 'not an https address' });
  });
});

describe('models read from the audit trail', () => {
  it('groups calls by model endpoint and keeps each data-handling note with when it applied', () => {
    const used = modelsUsed([
      entry(1, 'model.request', { ...GROQ, dataPolicy: '' }),
      entry(2, 'model.response', { ...GROQ, kind: 'openai-compatible', servedModel: 'qwen-3-0915' }),
      entry(3, 'model.request', { ...GROQ, dataPolicy: 'ZDR switched on 2026-11-28' }),
      entry(4, 'model.request', {
        profile: 'Local',
        endpoint: 'http://localhost:11434/v1',
        access: 'private',
        requestedModel: 'llama',
        dataPolicy: 'on this computer',
      }),
      entry(5, 'finding.record', {}),
    ]);
    expect(used).toHaveLength(2);
    expect(used[0]).toMatchObject({
      profile: 'Groq fast',
      calls: 2,
      models: ['qwen-3', 'qwen-3-0915'],
      access: 'public',
    });
    expect(used[0].preset.id).toBe('groq');
    expect(used[0].notes.map((n) => n.text)).toEqual(['', 'ZDR switched on 2026-11-28']);
    // Only hosted providers the app knows have pages to copy; a private model has none.
    expect(policyUrls(used)).toEqual(['https://console.groq.com/docs/your-data', 'https://groq.com/terms-of-use']);
  });
});

describe('the report page', () => {
  const base: ReportInput = {
    project: {
      id: 'proj_1',
      name: 'Acme <vendor> contracts',
      description: '',
      createdAt: 'T',
      createdBy: 'mem_1',
      memberIds: ['mem_1'],
      sources: [],
    },
    workspace: 'My workspace',
    members: [{ id: 'mem_1', name: 'Olive Owner', role: 'owner' } as never],
    exportedAt: '2026-11-28T12:00:00.000Z',
    exportedBy: 'Olive Owner',
    recordSource: 'this computer',
    findings: [],
    facts: [],
    people: [],
    evidence: [],
    chats: [],
    audit: [],
    verification: { ok: true, count: 3 },
    models: [],
    pages: [],
  };

  it('shows findings with their quotes, status and who decided', () => {
    const html = reportHtml({
      ...base,
      findings: [
        {
          id: 'f1',
          projectId: 'proj_1',
          chatId: 'c1',
          title: 'Renews automatically',
          summary: 'Clause 4 renews the term.',
          severity: 'medium',
          status: 'confirmed',
          createdAt: '2026-11-28T10:00:00.000Z',
          proposedBy: 'Groq fast / qwen-3',
          reviewedBy: 'mem_1',
          reviewedAt: '2026-11-28T11:00:00.000Z',
          citations: [
            {
              evidenceId: 'e1',
              page: 2,
              quote: 'renews automatically',
              fileName: 'msa.pdf',
              filePath: '/msa.pdf',
              sha256: 'a'.repeat(64),
              version: 'v7',
              unit: 'page',
              ocr: true,
            },
          ],
        },
      ],
    });
    expect(html).toContain('Acme &lt;vendor&gt; contracts');
    expect(html).toContain('“renews automatically”');
    expect(html).toContain('msa.pdf · page 2 · <b>read by OCR</b> · version v7');
    expect(html).toContain('Confirmed by Olive Owner on 2026-11-28 11:00:00 UTC');
    expect(html).toContain('1 confirmed, 0 proposed, 0 rejected');
  });

  it('prints the audit log as sentences, leaving each entry’s recorded fields to the JSON export', () => {
    const fields = {
      chatId: 'c1',
      profile: 'Qwen',
      model: 'qwen3',
      charsSent: 223774,
      evidenceSent: ['e1'],
      note: 'x'.repeat(3000),
    };
    const html = reportHtml({
      ...base,
      audit: [
        {
          seq: 7,
          ts: '2026-11-28T10:00:00.000Z',
          actor: 'agent:mem_1',
          projectId: 'proj_1',
          action: 'model.request',
          detail: fields,
          prevHash: '0'.repeat(64),
          hash: 'b'.repeat(64),
        } as never,
      ],
    });
    expect(html).toContain('223774 characters of conversation');
    expect(html).toContain('bbbbbbbbbbbb');
    expect(html).not.toContain('x'.repeat(3000));
    expect(html).not.toContain('&quot;charsSent&quot;');
    expect(html).toContain('are in the review’s JSON export'.replace('’', "'"));
  });

  it('prints conversations in full but only the start of what each step returned', () => {
    const long = `{"name":"msa.pdf"}\n${'The whole text of the agreement. '.repeat(200)}`;
    const html = reportHtml({
      ...base,
      chats: [
        {
          id: 'c1',
          projectId: 'proj_1',
          title: 'Renewal clauses',
          createdAt: '2026-11-28T10:00:00.000Z',
          createdBy: 'mem_1',
          modelProfileId: 'm',
          modelLabel: 'Groq fast · qwen-3',
          turns: [
            { role: 'user', text: 'Find renewal clauses <b>now</b>', by: 'mem_1', at: '2026-11-28T10:00:00.000Z' },
            {
              role: 'assistant',
              text: 'I will open the agreement.',
              toolCalls: [{ id: 't1', name: 'open_document', input: { path: '/msa.pdf' } }],
              profileId: 'm',
              model: 'qwen-3',
              at: '2026-11-28T10:00:05.000Z',
            },
            { role: 'tool', results: [{ id: 't1', name: 'open_document', content: long, isError: false }] },
          ],
        },
      ],
    });
    expect(html).toContain('Find renewal clauses &lt;b&gt;now&lt;/b&gt;');
    expect(html).toContain('<b>Opened document</b>');
    expect(html).toContain(`First 400 of ${long.length.toLocaleString('en-US')} characters`);
    expect(html).toContain(sha256Hex(long));
    expect(html).not.toContain('The whole text of the agreement. '.repeat(20));
  });

  it("sets the app's dated summary beside the copy of the provider's own page", () => {
    const models = modelsUsed([entry(1, 'model.request', { ...GROQ, dataPolicy: 'ZDR on' })]);
    const html = reportHtml({
      ...base,
      models,
      audit: [entry(1, 'model.request', { ...GROQ, dataPolicy: 'ZDR on' })],
      pages: [
        {
          url: 'https://console.groq.com/docs/your-data',
          fetchedAt: '2026-11-28T12:00:00.000Z',
          ok: true,
          status: 200,
          bytes: 2048,
          sha256: 'b'.repeat(64),
          text: 'Groq does not retain customer data by default.',
        },
        {
          url: 'https://groq.com/terms-of-use',
          fetchedAt: '2026-11-28T12:00:00.000Z',
          ok: false,
          error: 'the server answered 403',
        },
      ],
    });
    expect(html).toContain('“ZDR on”');
    expect(html).toContain("last read against the provider's pages in");
    expect(html).toContain('b'.repeat(64));
    expect(html).toContain('could not be copied on 2026-11-28 12:00:00 UTC: the server answered 403');
    expect(html).toContain('Groq does not retain customer data by default.');
    expect(html).toContain('AI assistant (for Olive Owner)');
    // Nothing in the page can run or load anything.
    expect(html).toContain("default-src 'none'");
  });
});

describe('exporting from the app', () => {
  function desktop() {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const out = { file: path.join(dir, 'out.bin') };
    const printed: { html: string; footer: string }[] = [];
    const asked: string[] = [];
    const fetchPage: PageFetcher = async (url) => {
      asked.push(url);
      if (url.includes('terms')) throw new Error('offline');
      return {
        status: 200,
        finalUrl: url,
        contentType: 'text/html',
        body: Buffer.from('<p>Zero retention can be switched on.</p>'),
      };
    };
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => out.file,
      freeze: async (html, footer) => {
        printed.push({ html, footer });
        return Buffer.from(`%PDF ${html.length}`);
      },
      fetchPage,
    });
    return { api, audit, out, printed, asked };
  }

  it("makes a PDF report, copies the providers' pages and logs the file's fingerprint", async () => {
    const { api, audit, out, printed, asked } = desktop();
    const project = await api.createProject({ name: 'Vendor review', description: 'Renewals' });
    const me = (await api.getState()).workspace.currentMemberId;
    audit.append({
      actor: `agent:${me}`,
      projectId: project.id,
      action: 'model.request',
      detail: { ...GROQ, dataPolicy: 'ZDR on' },
    });

    const result = await api.exportProject(project.id, 'pdf');
    expect(result).toEqual({
      file: out.file,
      sha256: sha256Hex(fs.readFileSync(out.file)),
      bytes: fs.statSync(out.file).size,
    });
    expect(asked.sort()).toEqual(['https://console.groq.com/docs/your-data', 'https://groq.com/terms-of-use']);
    expect(printed).toHaveLength(1);
    expect(printed[0].html).toContain('Zero retention can be switched on.');
    expect(printed[0].html).toContain('could not be copied');
    // The copying is itself in the trail the report prints.
    expect(printed[0].html).toContain('policy.snapshot');

    const log = audit.readAll().filter((e) => e.projectId === project.id);
    expect(
      log
        .filter((e) => e.action === 'policy.snapshot')
        .map((e) => e.detail.ok)
        .sort(),
    ).toEqual([false, true]);
    const exported = log.at(-1)!;
    expect(exported).toMatchObject({
      action: 'project.export',
      detail: { format: 'pdf', sha256: sha256Hex(fs.readFileSync(out.file)), policyPages: 1, policyPagesFailed: 1 },
    });
  });

  it('writes the same report as a Word document, and logs it as one', async () => {
    const { api, audit, out, printed } = desktop();
    const project = await api.createProject({ name: 'Vendor review', description: 'Renewals' });
    const result = await api.exportProject(project.id, 'docx');
    const bytes = fs.readFileSync(out.file);
    expect(result).toEqual({ file: out.file, sha256: sha256Hex(bytes), bytes: bytes.length });
    // Nothing was printed: the document is written from the report's own pages.
    expect(printed).toHaveLength(0);
    const text = await readDocx(bytes);
    expect(text).toContain('Vendor review');
    expect(text).toContain('Renewals');
    const exported = audit
      .readAll()
      .filter((e) => e.projectId === project.id)
      .at(-1)!;
    expect(exported).toMatchObject({ action: 'project.export', detail: { format: 'docx', sha256: sha256Hex(bytes) } });
    expect(describeAudit(exported, { member: () => 'Ana', evidence: () => undefined })).toContain(
      "exported the project's review report as a Word document",
    );
  });

  it('still exports the records as JSON, without contacting anyone', async () => {
    const { api, audit, out, printed, asked } = desktop();
    const project = await api.createProject({ name: 'Vendor review', description: '' });
    const result = await api.exportProject(project.id, 'json');
    expect(result).toEqual({
      file: out.file,
      sha256: sha256Hex(fs.readFileSync(out.file)),
      bytes: fs.statSync(out.file).size,
    });
    await expect(api.showExportedFile('/etc/hosts')).rejects.toThrow('not exported');
    await expect(api.showExportedFile(out.file)).resolves.toBeUndefined();
    expect(JSON.parse(fs.readFileSync(out.file, 'utf8'))).toMatchObject({
      project: { name: 'Vendor review' },
      findings: [],
      auditChainVerification: { ok: true },
    });
    expect(asked).toEqual([]);
    expect(printed).toEqual([]);
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'project.export',
      detail: { format: 'json', sha256: sha256Hex(fs.readFileSync(out.file)) },
    });
  });

  it('is saved where the person chooses and noted in the audit log', async () => {
    const { api, audit, out, asked } = desktop();
    const project = await api.createProject({ name: 'Vendor review', description: '' });
    const result = await api.exportProject(project.id, 'xlsx');
    expect(result).toEqual({
      file: out.file,
      sha256: sha256Hex(fs.readFileSync(out.file)),
      bytes: fs.statSync(out.file).size,
    });
    const pages = await readWorkbook(fs.readFileSync(out.file));
    expect(pages[0]).toContain('Sheet "Findings"');
    expect(asked).toEqual([]);
    const entry = audit.readAll().at(-1)!;
    expect(entry).toMatchObject({ action: 'project.export', detail: { format: 'xlsx', findings: 0, quotations: 0 } });
    expect(describeAudit(entry, { evidence: () => undefined, member: () => 'Ana' })).toMatch(
      /exported the project's findings as an Excel workbook: 0 findings and 0 quotations/,
    );
  });
});

describe('findings exported as a workbook', () => {
  it('lists every finding, and every quotation with its document, place and fingerprint', async () => {
    const at = '2026-12-01T10:00:00.000Z';
    const members = [{ id: 'mem_1', name: 'Ana Reviewer' }] as never;
    const sheets = findingsSheets({
      members,
      findings: [
        {
          id: 'f1',
          projectId: 'p',
          chatId: 'c',
          title: 'Fee hidden from view',
          summary: 'A fee sits on a hidden row.',
          severity: 'medium',
          status: 'proposed',
          createdAt: at,
          proposedBy: 'Claude / claude-opus-5-5',
          reviewedBy: null,
          reviewedAt: null,
          citations: [
            {
              evidenceId: 'ev1',
              page: 1,
              quote: 'Consulting fee',
              fileName: 'ledger.xlsx',
              filePath: '/Case/ledger.xlsx',
              sha256: 'a'.repeat(64),
              version: 'v2',
              unit: 'sheet',
              cells: "'Bank 2023'!B3",
            },
          ],
        },
        {
          id: 'f2',
          projectId: 'p',
          chatId: '',
          title: 'Price agreed by phone',
          summary: 'Told so on a call.',
          severity: 'high',
          status: 'confirmed',
          createdAt: at,
          proposedBy: '',
          author: 'mem_1',
          reviewedBy: 'mem_1',
          reviewedAt: at,
          citations: [],
        },
      ],
    });
    expect(sheets.map((s) => s.name)).toEqual(['Findings', 'Quotations']);
    // Confirmed first, then those still to decide.
    expect(sheets[0].rows.slice(1).map((r) => r.slice(0, 7))).toEqual([
      [1, 'Price agreed by phone', 'Confirmed', 'High', 'Told so on a call.', 'None: a note', 'Ana Reviewer'],
      [
        2,
        'Fee hidden from view',
        'Proposed',
        'Medium',
        'A fee sits on a hidden row.',
        1,
        'AI assistant (Claude / claude-opus-5-5)',
      ],
    ]);
    expect(sheets[1].rows.slice(1)).toEqual([
      [
        2,
        'Fee hidden from view',
        'Proposed',
        'Consulting fee',
        'ledger.xlsx',
        "sheet 1, 'Bank 2023'!B3",
        '',
        'a'.repeat(64),
        'v2',
      ],
    ]);
  });
});

describe('a session exported as a PDF', () => {
  it('names a saved document whole, and lets the headings inside it flow instead of starting a page each', async () => {
    const { chatHtml } = await import('../src/main/report');
    const saved = {
      name: 'SFFA v Harvard - Timeline of Dated Events.md',
      saved_in: 'a new file named "SFFA v Harvard - Timeline of Dated Events.md" in the "_CiteSeal" folder',
    };
    const html = chatHtml({
      chat: {
        id: 'chat_1',
        projectId: 'prj_1',
        title: 'Timeline',
        createdBy: 'mem_1',
        createdAt: '2026-12-02T13:31:52Z',
        turns: [
          { role: 'user', text: 'Build a timeline.', by: 'mem_1', at: '2026-12-02T13:31:52Z' },
          {
            role: 'assistant',
            text: '',
            toolCalls: [
              {
                id: 's1',
                name: 'save_document',
                input: {
                  title: 'Timeline',
                  markdown: '# Timeline\n\n## How to read this\n\nText.\n\n## A. Master chronology',
                },
              },
            ],
            profileId: 'p',
            model: 'm',
            at: '2026-12-02T14:58:05Z',
          },
          {
            role: 'tool',
            results: [{ id: 's1', name: 'save_document', content: JSON.stringify(saved), isError: false }],
          },
        ],
      } as never,
      project: { id: 'prj_1', name: 'SFFA v Harvard v2' } as never,
      members: [{ id: 'mem_1', name: 'Rey', email: '', role: 'owner' }],
      evidence: [],
      exportedAt: '2026-12-02T15:12:28Z',
      exportedBy: 'Rey',
    });
    expect(html).toContain('Saved as a new file named &quot;SFFA v Harvard - Timeline of Dated Events.md&quot; in the');
    expect(html).toMatch(/\.doc h2, \.doc h3, \.reply h2, \.reply h3 \{ break-before: auto;/);
    expect(html).toContain('<h2>How to read this</h2>');
  });
});
