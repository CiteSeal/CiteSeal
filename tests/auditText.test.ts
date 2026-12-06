import { describe, expect, it } from 'vitest';
import { auditFiles, auditStatus, describeAudit } from '../src/shared/auditText';

const names = {
  evidence: (id: string) =>
    (({ ev_7bec88d848b94ff2: '20181015-Day-1.pdf', ev_a: 'scan.png' }) as Record<string, string>)[id],
  member: (id: string) => (({ mem_1: 'Rey Rodrigues' }) as Record<string, string>)[id],
};
const say = (actor: string, action: string, detail: Record<string, unknown>) =>
  describeAudit({ actor, action, detail }, names);

describe('audit descriptions', () => {
  it('describes a model call: what was sent, where, and from which computer', () => {
    expect(
      say('agent:mem_1', 'model.request', {
        profile: 'Z.ai Coding Plan',
        requestedModel: 'glm-5.3-flash',
        endpoint: 'https://api.z.ai/api/coding/paas/v4',
        access: 'public',
        charsSent: 78552,
        evidenceSent: ['ev_1', 'ev_2', 'ev_3'],
        picturesSent: [],
        clientHost: 'laptop.local',
      }),
    ).toBe(
      'The AI assistant (for Rey Rodrigues) sent 78552 characters of conversation, including text from 3 documents to glm-5.3-flash (Z.ai Coding Plan) at https://api.z.ai/api/coding/paas/v4, a public endpoint from laptop.local.',
    );
  });

  it('accounts for thinking that was not read by its length and hash', () => {
    const text = say('agent:mem_1', 'model.response', {
      profile: 'SubQ',
      requestedModel: 'subq-savant-1.4',
      servedModel: 'subq-savant-1.4',
      toolCalls: [],
      reasoningSkipped: true,
      reasoningChars: 1246,
      reasoningSha256: '6a286104fb7323bbacb955eb0b0d5ca53b9330402c9b32b52676a8d503cc6217',
    });
    expect(text).toMatch(
      /Its thinking \(1246 characters, SHA-256 6a286104fb73…\) was not read, as the model's settings ask\.$/,
    );
  });

  it('names documents from their ids and describes tool calls, including failures', () => {
    expect(
      say('agent:mem_1', 'agent.tool_call', {
        tool: 'search_document',
        input: { evidence_id: 'ev_7bec88d848b94ff2', query: 'exhibit' },
        isError: false,
      }),
    ).toBe('The AI assistant (for Rey Rodrigues) searched “20181015-Day-1.pdf” for “exhibit”.');
    expect(
      say('agent:mem_1', 'agent.tool_call', {
        tool: 'open_document',
        input: { file_id: 'id:vZ2', source_id: 's' },
        isError: true,
        error: 'Dropbox /files/get_metadata failed (409)',
      }),
    ).toBe('The AI assistant (for Rey Rodrigues) opened “id:vZ2”. It failed: Dropbox /files/get_metadata failed (409)');
    expect(
      say('agent:mem_1', 'evidence.access', {
        evidenceId: 'ev_7bec88d848b94ff2',
        name: 'x.pdf',
        via: 'search_document',
        model: 'glm-5.3-flash',
        endpoint: 'https://api.z.ai',
      }),
    ).toBe(
      'The AI assistant (for Rey Rodrigues) opened “20181015-Day-1.pdf” (to search in it), for glm-5.3-flash at https://api.z.ai.',
    );
  });

  it("says a document was opened on the person's own phone or tablet, and why", () => {
    const opened = (device: Record<string, unknown>, reason?: string) =>
      say('mem_1', 'evidence.access', {
        evidenceId: 'ev_7bec88d848b94ff2',
        name: 'x.pdf',
        sha256: 'a'.repeat(64),
        via: 'device',
        device,
        ...(reason ? { reason } : {}),
      });
    expect(opened({ kind: 'phone', model: 'iPhone 16 Pro' }, 'to check a finding')).toBe(
      'Rey Rodrigues opened “20181015-Day-1.pdf” on an iPhone 16 Pro (to check a finding).',
    );
    expect(opened({ kind: 'tablet', model: 'Galaxy Tab S10' })).toBe(
      'Rey Rodrigues opened “20181015-Day-1.pdf” on a Galaxy Tab S10.',
    );
    expect(opened({ kind: 'tablet' })).toBe('Rey Rodrigues opened “20181015-Day-1.pdf” on a tablet.');
  });

  it('says a person had a document read again by text recognition', () => {
    expect(
      say('mem_1', 'evidence.access', { evidenceId: 'ev_7bec88d848b94ff2', name: 'x.pdf', via: 'read_again' }),
    ).toBe('Rey Rodrigues opened “20181015-Day-1.pdf” (to read it again with text recognition).');
  });

  it('says how many of the pictures a conversation call carried were small', () => {
    const detail = {
      charsSent: 900,
      evidenceSent: [],
      picturesSent: ['ev_a'],
      pictureCount: 6,
      smallPictureCount: 4,
      requestedModel: 'm',
      profile: 'P',
      endpoint: 'https://models.example.test/v1',
      access: 'public',
    };
    expect(say('mem_1', 'model.request', detail)).toContain('900 characters of conversation and 6 pictures (4 small)');
    expect(say('mem_1', 'model.request', { ...detail, smallPictureCount: 0 })).toContain(' and 6 pictures to ');
  });

  it('says a transcript call sent one page picture', () => {
    expect(
      say('mem_1', 'model.request', {
        purpose: 'transcribe',
        page: 2,
        picturesSent: ['ev_a'],
        requestedModel: 'llava',
        profile: 'Ollama',
        endpoint: 'http://localhost:11434/v1',
        access: 'private',
      }),
    ).toBe(
      'Rey Rodrigues sent page 2 of “scan.png” as a picture, to transcribe it to llava (Ollama) at http://localhost:11434/v1, a private endpoint.',
    );
  });

  it('says a model was sent a page picture to read its exhibit label, what it returned, and that a person used it', () => {
    expect(
      say('mem_1', 'model.request', {
        purpose: 'read-label',
        page: 164,
        picturesSent: ['ev_a'],
        requestedModel: 'qwen3-vl',
        profile: 'Vision Co',
        endpoint: 'https://models.example.test/v1',
        access: 'public',
      }),
    ).toBe(
      'Rey Rodrigues sent page 164 of “scan.png” as a picture, to read its exhibit label to qwen3-vl (Vision Co) at https://models.example.test/v1, a public endpoint.',
    );
    expect(
      say('mem_1', 'model.response', {
        purpose: 'read-label',
        page: 164,
        requestedModel: 'qwen3-vl',
        profile: 'Vision Co',
        endpoint: 'https://models.example.test/v1',
        usage: { inputTokens: 900, outputTokens: 12 },
      }),
    ).toMatch(
      /returned what it reads as the exhibit label on page 164 \(900 tokens in, 12 out\)\. It is a suggestion; a person decides whether to use it\.$/,
    );
    expect(
      say('mem_1', 'evidence.derive', {
        method: 'split-pdf',
        pages: [3, 5],
        title: "State's Exhibit 302",
        name: "State's Exhibit 302.pdf",
        sha256: '6a286104fb7323bbacb955eb0b0d5ca53b9330402c9b32b52676a8d503cc6217',
        parentEvidenceId: 'ev_7bec88d848b94ff2',
        proposedBy: 'person',
        titleReadBy: 'Vision Co · qwen3-vl',
      }),
    ).toMatch(
      /; the boundaries were drawn by a person; the title was read from the first page by Vision Co · qwen3-vl and accepted by a person\.$/,
    );
    expect(say('mem_1', 'evidence.access', { evidenceId: 'ev_a', name: 'scan.png', via: 'read_labels' })).toMatch(
      /\(to read exhibit labels from its page pictures\)/,
    );
  });

  it('is deterministic and falls back to the action name for anything it does not know', () => {
    const entry = { actor: 'system', action: 'something.new', detail: { a: 1 } };
    expect(describeAudit(entry, names)).toBe(describeAudit(entry, names));
    expect(describeAudit(entry, names)).toBe('The app: something.new.');
  });
});

describe('audit status and files', () => {
  const st = (action: string, detail: Record<string, unknown> = {}) => auditStatus({ action, detail });

  it('reads failures, refusals and mismatches as problems', () => {
    expect(st('model.error', { message: 'boom' })).toBe('problem');
    expect(st('finding.rejected_unverified')).toBe('problem');
    expect(st('agent.tool_call', { tool: 'read_pages', isError: true })).toBe('problem');
    expect(st('model_profile.test', { ok: false })).toBe('problem');
    expect(st('evidence.acquire', { providerHashVerified: false })).toBe('problem');
    expect(st('evidence.verify', { checked: 3, failed: ['ev_1'], unreachable: 0 })).toBe('problem');
    expect(st('agent.delegate', { stage: 'end', outcome: 'failed' })).toBe('problem');
  });

  it('reads steps cut short or tried again as warnings, and the rest as completed', () => {
    expect(st('model.retry')).toBe('warning');
    expect(st('chat.cancel')).toBe('warning');
    expect(st('model.response', { stop: 'max_tokens' })).toBe('warning');
    expect(st('agent.delegate', { stage: 'end', outcome: 'limit' })).toBe('warning');
    expect(st('evidence.verify', { checked: 3, failed: [], unreachable: 1 })).toBe('warning');
    expect(st('evidence.access', { evidenceId: 'ev_1' })).toBe('ok');
    expect(st('agent.tool_call', { tool: 'read_pages', isError: false })).toBe('ok');
    expect(st('model_profile.test', { ok: true })).toBe('ok');
  });

  it('finds every document an entry names, once each, with the name it recorded', () => {
    expect(
      auditFiles({
        detail: {
          evidenceId: 'ev_1',
          name: 'contract.pdf',
          evidenceSent: ['ev_1', 'ev_2'],
          citations: [{ evidenceId: 'ev_3', page: 2 }],
          input: { evidence_id_a: 'ev_4', evidence_id_b: 'ev_2' },
        },
      }),
    ).toEqual([{ id: 'ev_1', name: 'contract.pdf' }, { id: 'ev_2' }, { id: 'ev_3' }, { id: 'ev_4' }]);
    expect(auditFiles({ detail: { query: 'exhibit' } })).toEqual([]);
  });

  it('says a table from a scanned page was saved as a workbook, and that its grid came from where the words sit', () => {
    const said = say('mem_1', 'document.table_export', {
      evidenceId: 'ev_a',
      name: 'scan.png',
      page: 4,
      sha256: 'ab'.repeat(32),
      bytes: 5120,
    });
    expect(said).toMatch(/^Rey Rodrigues saved a table from page 4 of “scan\.png” as an Excel workbook \(/);
    expect(said).toContain('worked out from where the words sit');
  });

  it('says a person called a table found on a page not a table, and showed it again', () => {
    expect(say('mem_1', 'document.table_dismiss', { evidenceId: 'ev_a', name: 'scan.png', page: 4 })).toBe(
      'Rey Rodrigues said the table found on page 4 of “scan.png” is not a table.',
    );
    expect(say('mem_1', 'document.table_restore', { evidenceId: 'ev_a', name: 'scan.png', page: 4 })).toBe(
      'Rey Rodrigues showed the table dismissed on page 4 of “scan.png” as a table again.',
    );
  });

  it('describes pages cut from a file as a document of their own, and who drew the boundaries', () => {
    const detail = {
      method: 'split-pdf',
      engine: 'CiteSeal PDF splitter 1',
      part: '3-5',
      pages: [3, 5],
      title: "State's Exhibit 302",
      name: "State's Exhibit 302.pdf",
      sha256: '6a286104fb7323bbacb955eb0b0d5ca53b9330402c9b32b52676a8d503cc6217',
      parentEvidenceId: 'ev_7bec88d848b94ff2',
    };
    const text = (extra: Record<string, unknown>) => say('mem_1', 'evidence.derive', { ...detail, ...extra });
    expect(text({ proposedBy: 'detector' })).toBe(
      "Rey Rodrigues made pages 3 to 5 of “20181015-Day-1.pdf” a document of its own, titled “State's Exhibit 302”, recorded as “State's Exhibit 302.pdf” (SHA-256 6a286104fb73…); the app's detector proposed the boundaries.",
    );
    expect(text({ proposedBy: 'person' })).toMatch(/; the boundaries were drawn by a person\.$/);
    expect(text({ proposedBy: 'assistant' })).toMatch(/; the assistant proposed the boundaries\.$/);
    expect(text({ pages: [7, 7], part: '7-7', proposedBy: 'person' })).toMatch(
      /made page 7 of “20181015-Day-1\.pdf” a document/,
    );
    expect(
      say('agent:mem_1', 'agent.tool_call', {
        tool: 'split_document',
        input: { evidence_id: 'ev_7bec88d848b94ff2', parts: [{}, {}] },
        isError: false,
      }),
    ).toBe('The AI assistant (for Rey Rodrigues) split “20181015-Day-1.pdf” into 2 documents.');
    expect(
      say('agent:mem_1', 'evidence.access', {
        evidenceId: 'ev_a',
        name: 'scan.png',
        via: 'split',
      }),
    ).toMatch(/to split it into documents/);
  });
});

describe('reading files the app does for someone', () => {
  const sha256 = 'b767006b768a'.padEnd(64, '0');
  const userOf = { userId: 'mem_1', userName: 'Rey Rodrigues' };

  it('says the app opened a file for the person, not that the person opened it', () => {
    expect(
      say('system', 'evidence.access', {
        evidenceId: 'ev_a',
        name: 'scan.png',
        via: 'cross_check',
        ...userOf,
        clientHost: 'laptop.local',
      }),
    ).toBe('The app opened “scan.png” for Rey Rodrigues (to check it against the other files) on laptop.local.');
    expect(say('system', 'evidence.access', { evidenceId: 'ev_a', name: 'scan.png', via: 'search', ...userOf })).toBe(
      'The app opened “scan.png” for Rey Rodrigues (to read it into the search index).',
    );
  });

  it('reads an entry written before then as it was recorded', () => {
    expect(
      say('mem_1', 'evidence.access', {
        evidenceId: 'ev_a',
        name: 'scan.png',
        via: 'cross_check',
        ...userOf,
        clientHost: 'laptop.local',
      }),
    ).toBe('Rey Rodrigues opened “scan.png” (to check it against the other files) from laptop.local.');
    expect(
      say('mem_1', 'evidence.acquire', {
        provider: 'local',
        path: '/a.pdf',
        size: 435200,
        sha256,
        providerHashVerified: true,
      }),
    ).toBe(
      'Rey Rodrigues read “/a.pdf” from a folder on this computer and recorded it (425.0 KB, SHA-256 b767006b768a…); it read the same both times it was read.',
    );
  });

  it('says a file in a folder on this computer was read, with no provider hash claimed', () => {
    const local = say('system', 'evidence.acquire', {
      provider: 'local',
      path: '/07/51-Affidavit.pdf',
      size: 435200,
      sha256,
      providerHashVerified: true,
      ...userOf,
    });
    expect(local).toBe(
      'The app read “/07/51-Affidavit.pdf” from a folder on this computer for Rey Rodrigues and recorded it (425.0 KB, SHA-256 b767006b768a…); it read the same both times it was read.',
    );
    expect(local).not.toMatch(/provider|download/i);
    expect(say('system', 'evidence.integrity_failure', { provider: 'local', path: '/a.pdf' })).not.toMatch(/provider/);
  });

  it("names a cloud provider and keeps the provider's own hash for a cloud file", () => {
    expect(
      say('system', 'evidence.acquire', {
        provider: 'dropbox',
        path: '/Case/a.pdf',
        size: 2048,
        sha256,
        providerHashVerified: true,
        ...userOf,
      }),
    ).toBe(
      "The app acquired “/Case/a.pdf” from Dropbox for Rey Rodrigues (2.0 KB, SHA-256 b767006b768a…); it matched the provider's own hash.",
    );
  });
});

describe('audit action labels', () => {
  it('gives each action shown in the log a plain label, and falls back to the code', async () => {
    const { auditActionLabel } = await import('../src/shared/auditActions');
    expect(auditActionLabel('evidence.access')).toBe('Opened');
    expect(auditActionLabel('evidence.acquire')).toBe('Added');
    expect(auditActionLabel('evidence.derive')).toBe('Made from a document');
    expect(auditActionLabel('something.new')).toBe('something.new');
  });
});
