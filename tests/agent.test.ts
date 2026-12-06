import { afterEach, describe, expect, it, vi } from 'vitest';
import { inProcessRunner, MAX_MODEL_CALLS, runAgentTurn } from '../src/main/agent/loop';
import { type AgentHost, localHost } from '../src/main/agent/host';
import { createTools } from '../src/main/agent/tools';
import { DROP_RETRY } from '../src/main/models';
import type { ModelProvider, ModelRequest, ModelResponse } from '../src/main/models/types';
import type { AgentEvent, ModelProfile, ToolCall } from '../src/shared/types';
import { fixture } from './helpers';

const profile: ModelProfile = {
  id: 'model_1',
  name: 'Scripted',
  kind: 'openai-compatible',
  model: 'test-model',
  baseUrl: 'http://localhost:1/v1',
  dataPolicy: 'self-hosted',
};

function setup() {
  const f = fixture();
  const tools = createTools({
    project: f.project,
    chatId: 'chat_1',
    memberId: 'mem_1',
    modelLabel: 'Scripted / test-model',
    store: f.store,
    evidence: f.evidence,
    audit: f.audit,
    connectorFor: () => f.drive,
  });
  const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
  return { ...f, tools, tool };
}

describe('agent tools', () => {
  it('exposes JSON-schema tool specs', () => {
    const { tools } = setup();
    expect(tools.map((t) => t.spec.name)).toEqual([
      'list_sources',
      'list_folder',
      'search_files',
      'open_document',
      'read_pages',
      'search_document',
      'record_finding',
      'list_findings',
      'list_evidence',
      'cross_check_files',
      'inspect_metadata',
      'compare_documents',
      'extract_facts',
      'view_image',
      'transcribe_document',
      'transcribe_speech',
      'video_overview',
      'label_files',
      'link_files',
      'list_file_labels',
      'highlight_passage',
      'freeze_document',
      'save_document',
      'ask_reviewer',
      'search_project',
      'search_conversation',
      'read_finding',
      'list_highlights',
      'reply_in_thread',
      'add_to_chronology',
      'list_chronology',
      'list_reading',
      'add_person',
      'add_person_names',
      'list_people',
      'read_review_table',
      'answer_review_cell',
      'add_review_rows',
      'create_review_table',
      'save_spreadsheet',
      'open_attachment',
      'find_document_parts',
      'split_document',
      'amend_chronology_event',
      'amend_person',
      'withdraw_entry',
      'open_archive_entry',
      'chronology_coverage',
    ]);
    for (const t of tools) expect(t.spec.inputSchema.type).toBe('object');
  });

  it('lists what is on record a page at a time, so one answer is never more than a model can take in', async () => {
    const { tool, store, project } = setup();
    for (let i = 0; i < 650; i++) {
      store.db.findings.push({
        id: `fnd_${i}`,
        projectId: project.id,
        chatId: 'chat_1',
        title: `Finding ${i}`,
        summary: '',
        severity: 'info',
        citations: [],
        status: 'proposed',
        createdAt: '',
        proposedBy: '',
        reviewedBy: null,
        reviewedAt: null,
      });
    }
    const first = JSON.parse(await tool('list_findings').execute({}));
    expect(first.findings).toHaveLength(300);
    expect(first.next_start).toBe(300);
    expect(first.note).toMatch(/1 to 300 of 650/);
    const last = JSON.parse(await tool('list_findings').execute({ start: 600 }));
    expect(last.findings.map((f: { title: string }) => f.title)).toEqual(
      Array.from({ length: 50 }, (_, i) => `Finding ${600 + i}`),
    );
    expect(last.next_start).toBeUndefined();
  });

  it('reads what the reviewers put on record: their notes and findings in full, their highlights and comments, notes on frames, and who made each link', async () => {
    const { tool, store, project } = setup();
    const me = store.db.workspace.currentMemberId;
    const mine = store.db.workspace.members.find((m) => m.id === me)!.name;
    const opened = JSON.parse(
      (await tool('open_document').execute({ source_id: project.sources[0].id, file_id: '/Case/contract.txt' })).split(
        '\n',
      )[0],
    );
    const cite = {
      evidenceId: opened.evidence_id,
      page: 1,
      quote: 'renews automatically',
      fileName: 'contract.txt',
      filePath: '/Case/contract.txt',
      sha256: opened.sha256,
      version: 'v1',
      unit: 'page' as const,
    };
    store.db.findings.push(
      {
        id: 'fnd_a',
        projectId: project.id,
        chatId: 'chat_1',
        title: 'Renewal',
        summary: 'S'.repeat(400),
        severity: 'low',
        citations: [cite],
        status: 'confirmed',
        createdAt: '2026-01-02',
        proposedBy: 'Scripted / test-model',
        reviewedBy: me,
        reviewedAt: '2026-01-03',
      },
      {
        id: 'fnd_b',
        projectId: project.id,
        chatId: '',
        title: 'Unsigned',
        summary: 'No signature block is filled in.',
        severity: 'info',
        citations: [],
        status: 'confirmed',
        createdAt: '2026-01-04',
        proposedBy: '',
        author: me,
        about: {
          evidenceId: opened.evidence_id,
          fileName: 'contract.txt',
          filePath: '/Case/contract.txt',
          sha256: opened.sha256,
        },
        reviewedBy: me,
        reviewedAt: '2026-01-04',
      },
      {
        id: 'fnd_other',
        projectId: 'proj_other',
        chatId: '',
        title: 'Elsewhere',
        summary: 'x',
        severity: 'info',
        citations: [],
        status: 'proposed',
        createdAt: '',
        proposedBy: '',
        reviewedBy: null,
        reviewedAt: null,
      },
    );
    const listed = JSON.parse(await tool('list_findings').execute({})).findings;
    expect(listed).toMatchObject([
      {
        finding_id: 'fnd_a',
        kind: 'finding',
        by: 'the AI assistant (Scripted / test-model)',
        documents: ['contract.txt'],
      },
      {
        finding_id: 'fnd_b',
        kind: 'note',
        by: mine,
        about_document: 'contract.txt',
        summary: 'No signature block is filled in.',
      },
    ]);
    expect(listed[0].summary).toHaveLength(301);
    expect(JSON.parse(await tool('read_finding').execute({ finding_id: 'fnd_a' }))).toMatchObject({
      summary: 'S'.repeat(400),
      reviewed_by: mine,
      quotations: [
        { evidence_id: opened.evidence_id, document: 'contract.txt', page: 1, quote: 'renews automatically' },
      ],
    });
    expect(JSON.parse(await tool('read_finding').execute({ finding_id: 'fnd_b' }))).toMatchObject({
      kind: 'note',
      by: mine,
      about_document: { evidence_id: opened.evidence_id },
      quotations: [],
    });
    await expect(tool('read_finding').execute({ finding_id: 'fnd_other' })).rejects.toThrow(/No finding/);

    // A reviewer's highlight with a comment, an area the assistant marked, one in another project, and a frame with notes.
    store.db.annotations.push(
      {
        id: 'ann_1',
        projectId: project.id,
        evidenceId: opened.evidence_id,
        sha256: opened.sha256,
        page: 1,
        quote: 'renews automatically',
        color: 'yellow',
        comment: 'Check against @[notes.md](ev_0123456789ab).',
        by: me,
        at: '2026-01-05',
      },
      {
        id: 'ann_2',
        projectId: project.id,
        evidenceId: opened.evidence_id,
        sha256: opened.sha256,
        page: 2,
        quote: '',
        region: { x0: 0, y0: 0, x1: 1, y1: 1 },
        color: 'pink',
        comment: '',
        by: `agent:${me}`,
        at: '2026-01-06',
      },
      {
        id: 'ann_x',
        projectId: 'proj_other',
        evidenceId: 'ev_x',
        sha256: '',
        page: 1,
        quote: 'not ours',
        color: 'yellow',
        comment: '',
        by: me,
        at: '',
      },
    );
    store.db.frameGrabs.push({
      id: 'grab_1',
      projectId: project.id,
      evidenceId: 'ev_video',
      sha256: '',
      frameEvidenceId: 'ev_frame',
      atSeconds: 12.5,
      comment: 'The door is open.',
      notes: [
        { id: 'fn_1', x: 0.5, y: 0.5, text: 'handle' },
        { id: 'fn_2', x: 0, y: 0, text: '' },
      ],
      by: me,
      at: '2026-01-07',
    });
    const all = JSON.parse(await tool('list_highlights').execute({}));
    expect(all.highlights).toMatchObject([
      {
        highlight_id: 'ann_1',
        document: 'contract.txt',
        page: 1,
        quote: 'renews automatically',
        comment: 'Check against @[notes.md](ev_0123456789ab).',
        by: mine,
      },
      { highlight_id: 'ann_2', page: 2, marks: 'an area of the page', by: 'the AI assistant' },
    ]);
    expect(all.frames).toMatchObject([
      { evidence_id: 'ev_video', at_seconds: 12.5, comment: 'The door is open.', notes: ['handle'], by: mine },
    ]);
    const one = JSON.parse(await tool('list_highlights').execute({ evidence_id: opened.evidence_id }));
    expect([one.highlights.map((h: { highlight_id: string }) => h.highlight_id), one.frames]).toEqual([
      ['ann_1', 'ann_2'],
      [],
    ]);
    await expect(tool('list_highlights').execute({ evidence_id: 'ev_nope' })).rejects.toThrow(/No document/);

    // A link a reviewer made from the review screen is listed with their name; the assistant's own says so.
    store.db.fileLinks.push(
      { id: 'lnk_1', projectId: project.id, from: 'a', to: 'b', relation: 'replies to', by: me, at: '' },
      { id: 'lnk_2', projectId: project.id, from: 'b', to: 'a', relation: 'refers to', by: `agent:${me}`, at: '' },
    );
    expect(JSON.parse(await tool('list_file_labels').execute({})).links.map((l: { by: string }) => l.by)).toEqual([
      mine,
      'the AI assistant',
    ]);
  });

  it('cuts a result that is still too long, and says so', async () => {
    const { tool, store, project } = setup();
    for (let i = 0; i < 300; i++) {
      store.db.findings.push({
        id: `fnd_${i}`,
        projectId: project.id,
        chatId: 'chat_1',
        title: 'x'.repeat(1000),
        summary: '',
        severity: 'info',
        citations: [],
        status: 'proposed',
        createdAt: '',
        proposedBy: '',
        reviewedBy: null,
        reviewedAt: null,
      });
    }
    const out = await tool('list_findings').execute({});
    expect(out.length).toBeLessThan(200_200);
    expect(out).toMatch(/cut here: \d+ more characters are not shown/);
  });

  it('confines listing and search to the source folder', async () => {
    const { tool } = setup();
    const listing = JSON.parse(await tool('list_folder').execute({ source_id: 'src_1' }));
    expect(listing.entries.map((e: { name: string }) => e.name).sort()).toEqual(['contract.txt', 'notes.md']);
    const hits = JSON.parse(await tool('search_files').execute({ source_id: 'src_1', query: 'secret' }));
    expect(hits.matches).toEqual([]);
    await expect(tool('list_folder').execute({ source_id: 'src_1', folder_id: '/Private' })).rejects.toThrow(
      /outside the folder/,
    );
    await expect(tool('open_document').execute({ source_id: 'src_1', file_id: '/Private/secret.txt' })).rejects.toThrow(
      /outside the folder/,
    );
  });

  it('rejects malformed input before running', async () => {
    const { tool, drive } = setup();
    await expect(tool('open_document').execute({ source_id: 'src_1' })).rejects.toThrow(/Invalid input/);
    await expect(tool('open_document').execute({ INVALID_JSON: '{"source_id": "src' })).rejects.toThrow(
      /Invalid input/,
    );
    expect(drive.downloads).toBe(0);
  });

  it('records a finding only when every quote appears verbatim on the cited page', async () => {
    const { tool, store, audit } = setup();
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/contract.txt' });
    const head = JSON.parse(opened.split('\n')[0]);
    expect(head).toMatchObject({ name: 'contract.txt', unit: 'section', total: 1 });

    const base = { title: 'Auto-renewal', summary: 'Renews yearly.', severity: 'medium' };
    await expect(
      tool('record_finding').execute({
        ...base,
        citations: [
          { evidence_id: head.evidence_id, page: 1, quote: 'renews automatically for successive two-year terms' },
        ],
      }),
    ).rejects.toThrow(/does not appear word for word/);
    await expect(
      tool('record_finding').execute({
        ...base,
        citations: [{ evidence_id: head.evidence_id, page: 4, quote: 'renews automatically' }],
      }),
    ).rejects.toThrow(/has no section 4/);
    expect(store.db.findings).toHaveLength(0);
    expect(audit.readAll().filter((e) => e.action === 'finding.rejected_unverified')).toHaveLength(2);

    // Whitespace differences (line wraps) are tolerated; wording is not.
    const out = JSON.parse(
      await tool('record_finding').execute({
        ...base,
        citations: [
          { evidence_id: head.evidence_id, page: 1, quote: 'renews automatically for   successive\none-year terms' },
        ],
      }),
    );
    expect(out.status).toBe('proposed');
    expect(store.db.findings[0].citations[0]).toMatchObject({
      sha256: head.sha256,
      page: 1,
      fileName: 'contract.txt',
      version: 'v1',
    });
  });
});

/** A provider that replays a fixed script, so the loop can be tested without a model. */
function scripted(
  steps: ((req: ModelRequest) => Partial<ModelResponse>)[],
): ModelProvider & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async run(req) {
      requests.push({ ...req, turns: structuredClone(req.turns) });
      const step = steps[requests.length - 1](req);
      if (step.text) req.onText(step.text);
      const toolCalls = step.toolCalls ?? [];
      return { text: '', toolCalls, stop: toolCalls.length ? 'tool_use' : 'end', servedModel: 'test-model', ...step };
    },
  };
}

describe('agent loop', () => {
  it('pauses after 200 steps on one message, and says so', async () => {
    const f = setup();
    let calls = 0;
    const provider: ModelProvider = {
      async run() {
        calls++;
        return {
          text: '',
          toolCalls: [{ id: `s${calls}`, name: 'list_sources', input: {} }],
          stop: 'tool_use',
          servedModel: 'test-model',
        };
      },
    };
    const chat = f.store.loadChat('chat_1');
    await runAgentTurn({
      chat,
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'Read everything',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    expect(calls).toBe(MAX_MODEL_CALLS);
    expect(MAX_MODEL_CALLS).toBe(200);
    const last = f.store.loadChat('chat_1').turns.at(-1)!;
    expect(last).toMatchObject({ role: 'assistant', limitReached: true, note: 'Paused after 200 steps.' });
  }, 60_000);

  it('runs tools, feeds results back, saves the transcript and audits every step', async () => {
    const f = setup();
    let evidenceId = '';
    const call = (id: string, name: string, input: unknown): ToolCall => ({ id, name, input });
    const provider = scripted([
      () => ({
        text: 'Looking.',
        toolCalls: [
          call('t1', 'list_folder', { source_id: 'src_1' }),
          call('t2', 'open_document', { source_id: 'src_1', file_id: '/Case/contract.txt' }),
        ],
      }),
      (req) => {
        const last = req.turns[req.turns.length - 1];
        if (last.role !== 'tool') throw new Error('expected tool results');
        expect(last.results.map((r) => r.id)).toEqual(['t1', 't2']); // both results in one turn
        evidenceId = JSON.parse(last.results[1].content.split('\n')[0]).evidence_id;
        return {
          toolCalls: [
            call('t3', 'record_finding', {
              title: 'Termination',
              summary: '90 days.',
              severity: 'low',
              citations: [{ evidence_id: evidenceId, page: 1, quote: 'Either party may terminate on 90 days notice.' }],
            }),
            call('t4', 'no_such_tool', {}),
          ],
        };
      },
      () => ({ text: 'One finding recorded.' }),
    ]);
    const events: AgentEvent[] = [];
    const chat = f.store.loadChat('chat_1');
    await runAgentTurn({
      chat,
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'Check termination terms',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
    });

    expect(provider.requests).toHaveLength(3);
    expect(provider.requests[0].system).toContain('Test case');
    const saved = f.store.loadChat('chat_1');
    expect(saved.title).toBe('Check termination terms');
    expect(saved.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
    const second = saved.turns[4];
    expect(second.role === 'tool' && second.results.map((r) => r.isError)).toEqual([false, true]);
    expect(f.store.db.findings).toHaveLength(1);
    expect(events.filter((e) => e.type === 'tool_start')).toHaveLength(4);

    const actions = f.audit.readAll().map((e) => e.action);
    expect(actions).toEqual([
      'chat.user_message',
      'model.request',
      'model.response',
      'agent.tool_call',
      'evidence.acquire',
      'evidence.access',
      'agent.tool_call',
      'model.request',
      'model.response',
      'evidence.access',
      'finding.record',
      'agent.tool_call',
      'agent.tool_call',
      'model.request',
      'model.response',
    ]);
    // Each call is logged before it is made, with the documents whose content it carries.
    const requests = f.audit
      .readAll()
      .filter((e) => e.action === 'model.request')
      .map((e) => e.detail as { access: string; evidenceSent: string[] });
    expect(requests[0]).toMatchObject({ access: 'private', evidenceSent: [] });
    expect(requests[2].evidenceSent).toEqual([f.store.db.evidence[0].id]);
    const modelEntry = f.audit.readAll().find((e) => e.action === 'model.response')!;
    expect(modelEntry.detail).toMatchObject({
      profile: 'Scripted',
      servedModel: 'test-model',
      endpoint: 'http://localhost:1/v1',
      dataPolicy: 'self-hosted',
    });
    expect(f.audit.verify().ok).toBe(true);
  });

  it('summarizes a conversation that has grown too long, and sends the summary in its place from then on', async () => {
    const f = setup();
    const call = (id: string, name: string, input: unknown): ToolCall => ({ id, name, input });
    const provider = scripted([
      // The provider counts the conversation as larger than this model is trusted with.
      () => ({
        text: 'Looking.',
        toolCalls: [call('t1', 'list_folder', { source_id: 'src_1' })],
        usage: { inputTokens: 95_000, outputTokens: 10, contextTokens: 95_010 },
      }),
      (req) => {
        const last = req.turns[req.turns.length - 1];
        expect(last.role === 'user' && last.text).toMatch(/do not use any tools[\s\S]*<summary>/);
        expect(req.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'tool', 'user']);
        return { text: 'Noted.<summary>\nThe folder holds contract.txt and notes.md.\n</summary>' };
      },
      (req) => {
        expect(req.turns).toHaveLength(1);
        const only = req.turns[0];
        expect(only.role === 'user' && only.text).toContain('The folder holds contract.txt and notes.md.');
        expect(only.role === 'user' && only.text).toContain('<message>\nWhat is in the folder?\n</message>');
        return { text: 'Two files.' };
      },
    ]);
    const events: AgentEvent[] = [];
    const chat = f.store.loadChat('chat_1');
    await runAgentTurn({
      chat,
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'What is in the folder?',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
    });

    const saved = f.store.loadChat('chat_1');
    expect(saved.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'tool', 'summary', 'assistant']);
    expect(saved.turns[3]).toMatchObject({
      text: 'The folder holds contract.txt and notes.md.',
      pending: 'What is in the folder?',
      model: 'test-model',
    });
    // The summary is not shown as an answer while it is written.
    expect(events.filter((e) => e.type === 'text').map((e) => e.type === 'text' && e.delta)).toEqual([
      'Looking.',
      'Two files.',
    ]);
    const log = f.audit.readAll();
    expect(log.map((e) => e.action)).toEqual([
      'chat.user_message',
      'model.request',
      'model.response',
      'agent.tool_call',
      'model.request',
      'model.response',
      'chat.compact',
      'model.request',
      'model.response',
    ]);
    expect(log[4].detail).toMatchObject({ purpose: 'compact' });
    expect(log[6].detail).toMatchObject({ reason: 'size', turns: 3 });

    // The next message goes out after the summary, with nothing from before it.
    const next = scripted([
      (req) => {
        expect(req.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'user']);
        return { text: 'Yes.' };
      },
    ]);
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider: next,
      tools: f.tools,
      userText: 'Only two?',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    expect(next.requests).toHaveLength(1);
  });

  it('summarizes when the model refuses the conversation as too long, cutting tool results until the request fits', async () => {
    const f = setup();
    const { OpenAICompatError } = await import('../src/main/models/openaiCompat');
    const tooLong = () => {
      throw new OpenAICompatError(400, "Scripted returned 400: This model's maximum context length is 8192 tokens.");
    };
    const provider = scripted([
      () => ({
        toolCalls: [{ id: 't1', name: 'open_document', input: { source_id: 'src_1', file_id: '/Case/contract.txt' } }],
      }),
      tooLong,
      (req) => {
        // Asked again with the tool results cut, since whole they were just refused.
        expect(req.turns.at(-1)).toMatchObject({ role: 'user' });
        return { text: '<summary>Opened contract.txt.</summary>' };
      },
      (req) => {
        expect(req.turns).toHaveLength(1);
        return { text: 'Done.' };
      },
    ]);
    const chat = f.store.loadChat('chat_1');
    await runAgentTurn({
      chat,
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'Open the contract',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    expect(f.store.loadChat('chat_1').turns.map((t) => t.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'summary',
      'assistant',
    ]);
    expect(f.audit.readAll().find((e) => e.action === 'chat.compact')!.detail).toMatchObject({ reason: 'overflow' });

    // Any other failure, or a conversation with nothing left to summarize, is passed on as it is.
    const g = setup();
    const stuck = scripted([tooLong]);
    await expect(
      runAgentTurn({
        chat: g.store.loadChat('chat_1'),
        project: g.project,
        profile,
        provider: stuck,
        tools: g.tools,
        userText: 'Hello',
        memberId: 'mem_1',
        store: g.store,
        audit: g.audit,
        signal: new AbortController().signal,
        emit: () => {},
      }),
    ).rejects.toThrow(/maximum context length/);
    expect(stuck.requests).toHaveLength(1);
  });

  it('summarizes a session when the reviewer asks for it, and shows how full the session is', async () => {
    const f = setup();
    const { contextUse } = await import('../src/main/agent/loop');
    const run = (provider: ModelProvider, userText: string, events: AgentEvent[] = []) =>
      runAgentTurn({
        chat: f.store.loadChat('chat_1'),
        project: f.project,
        profile,
        provider,
        tools: f.tools,
        userText,
        memberId: 'mem_1',
        store: f.store,
        audit: f.audit,
        signal: new AbortController().signal,
        emit: (e) => events.push(e),
      }).then(() => events);

    // Nothing to summarize yet: said to the reviewer, with no call to the model and nothing added to the session.
    const idle = scripted([]);
    expect((await run(idle, '/compact')).map((e) => e.type)).toEqual(['compacting', 'error']);
    expect(idle.requests).toHaveLength(0);
    expect(f.store.loadChat('chat_1').turns).toEqual([]);

    await run(
      scripted([
        () => ({ text: 'Two files.', usage: { inputTokens: 30_000, outputTokens: 5, contextTokens: 30_005 } }),
      ]),
      'What is in the folder?',
    );
    const before = contextUse(f.store.loadChat('chat_1'), f.project, profile);
    expect(before).toEqual({ used: 30_005, limit: 89_600, window: 128_000, windowFrom: 'unknown' });

    const summarizer = scripted([
      (req) => {
        expect(req.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'user']);
        return { text: '<summary>The folder holds two files.</summary>' };
      },
    ]);
    const events = await run(summarizer, ' /compact ');
    expect(events.map((e) => e.type)).toEqual(['compacting', 'turn_saved']);
    const saved = f.store.loadChat('chat_1');
    expect(saved.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'summary']);
    expect(saved.turns[2]).not.toHaveProperty('pending');
    expect(saved.title).toBe('What is in the folder');
    expect(f.audit.readAll().find((e) => e.action === 'chat.compact')!.detail).toMatchObject({ reason: 'manual' });
    expect(f.audit.readAll().filter((e) => e.action === 'chat.user_message')).toHaveLength(1);
    expect(contextUse(saved, f.project, profile).used).toBeLessThan(before.used);

    // The next message reaches the model in one message with the summary, since nothing was open when it was made.
    const next = scripted([
      (req) => {
        expect(req.turns).toHaveLength(1);
        const only = req.turns[0];
        expect(only.role === 'user' && only.text).toMatch(
          /The folder holds two files\.[\s\S]*The reviewer's next message:\n\nOnly two\?$/,
        );
        return { text: 'Yes.' };
      },
    ]);
    await run(next, 'Only two?');
  });

  it("sends the reviewer's own words and the app's record of the work on with a summary, and summarizes sooner between messages", async () => {
    const f = setup();
    const { modelTurns, sessionLedger } = await import('../src/main/agent/compact');
    const call = (id: string, name: string, input: unknown): ToolCall => ({ id, name, input });
    let evidenceId = '';
    // One answer that opens a document and records a finding, ending at 78% of what this model is trusted with:
    // too little to summarize in the middle of an answer, enough to do it before the next one starts.
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      tools: f.tools,
      userText: 'Only the contract. Never the notes.',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
      provider: scripted([
        () => ({ toolCalls: [call('t1', 'open_document', { source_id: 'src_1', file_id: '/Case/contract.txt' })] }),
        (req) => {
          const last = req.turns.at(-1)!;
          evidenceId = last.role === 'tool' ? JSON.parse(last.results[0].content.split('\n')[0]).evidence_id : '';
          return {
            toolCalls: [
              call('t2', 'record_finding', {
                title: 'Termination',
                summary: '90 days.',
                severity: 'low',
                citations: [
                  { evidence_id: evidenceId, page: 1, quote: 'Either party may terminate on 90 days notice.' },
                ],
              }),
            ],
          };
        },
        () => ({ text: 'Recorded.', usage: { inputTokens: 70_000, outputTokens: 10, contextTokens: 70_010 } }),
      ]),
    });
    expect(f.store.loadChat('chat_1').turns.some((t) => t.role === 'summary')).toBe(false);

    const ledger = sessionLedger(f.store.loadChat('chat_1').turns, 'chat_1', f.store.db);
    expect(ledger).toContain(`- contract.txt (${evidenceId}): pages returned to you: 1`);
    expect(ledger).toMatch(
      /Findings this session recorded \(1\), with their status now:\n- fnd_\w+ \[low, proposed\] Termination \(cites contract\.txt \w+ 1\)/,
    );

    const provider = scripted([
      () => ({ text: '<summary>Opened the contract and recorded one finding.</summary>' }),
      (req) => {
        expect(req.turns).toHaveLength(1);
        const sent = req.turns[0].role === 'user' ? req.turns[0].text : '';
        // Nothing here rests on the summary: the records and the reviewer's words are the app's.
        expect(sent).toContain(`<records>\n${ledger}\n</records>`);
        expect(sent).toContain('<reviewer_messages>\n[1] Only the contract. Never the notes.\n</reviewer_messages>');
        expect(sent).toContain('<message>\nAnything else?\n</message>');
        return { text: 'No.' };
      },
    ]);
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'Anything else?',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    const saved = f.store.loadChat('chat_1');
    expect(saved.turns.map((t) => t.role).slice(-3)).toEqual(['user', 'summary', 'assistant']);
    expect(saved.turns.at(-2)).toMatchObject({ ledger, pending: 'Anything else?' });
    expect(f.audit.readAll().find((e) => e.action === 'chat.compact')!.detail).toMatchObject({
      reason: 'size',
      ledgerChars: ledger.length,
    });

    // A long history of messages is cut from its oldest end, and says so.
    const many = [
      ...Array.from({ length: 40 }, (_, i) => ({
        role: 'user' as const,
        text: `${i + 1}: ${'x'.repeat(1000)}`,
        by: 'mem_1',
        at: '',
      })),
      saved.turns.at(-2)!,
    ];
    const first = modelTurns(many)[0];
    expect(first.role === 'user' && first.text).toMatch(
      /\[11 earlier messages are not shown here for length; search_conversation finds them\.\]\n\n\[12\] 12: x/,
    );
  });

  it('lets the model look up what was said before a summary, word for word', async () => {
    const f = setup();
    const search = (input: unknown) =>
      f
        .tool('search_conversation')
        .execute(input)
        .then((out) => JSON.parse(out));
    const chat = f.store.loadChat('chat_1');
    chat.turns = [
      {
        role: 'user',
        text: 'Only look at invoices from Acme Ltd, never the Baker file.',
        by: 'mem_1',
        at: '2026-12-01T10:00:00Z',
      },
      {
        role: 'assistant',
        text: 'Reading.',
        toolCalls: [{ id: 't1', name: 'read_pages', input: { evidence_id: 'ev_12345678' } }],
        profileId: 'model_1',
        model: 'test-model',
        at: '2026-12-01T10:00:05Z',
      },
      {
        role: 'tool',
        results: [
          {
            id: 't1',
            name: 'read_pages',
            content: `--- page 1 ---\n${'x'.repeat(1000)} Invoice 4471 for 9,300 EUR, due 3 March. ${'y'.repeat(1000)}`,
            isError: false,
          },
        ],
      },
    ];
    f.store.saveChat(chat);
    expect((await search({ query: 'invoice' })).note).toMatch(/whole conversation is in front of you/);

    chat.turns.push({
      role: 'summary',
      text: 'Read one invoice.',
      at: '2026-12-01T10:01:00Z',
      profileId: 'model_1',
      model: 'test-model',
    });
    chat.turns.push({ role: 'user', text: 'What was the invoice number?', by: 'mem_1', at: '2026-12-01T10:02:00Z' });
    f.store.saveChat(chat);

    const hits = await search({ query: 'invoice 44*' });
    expect(hits.searched).toBe('3 messages from before the summary');
    expect(hits.matches).toHaveLength(1);
    expect(hits.matches[0]).toMatchObject({
      message: 3,
      from: 'result of read_pages with {"evidence_id":"ev_12345678"}',
    });
    expect(hits.matches[0].excerpts[0]).toMatch(/^…x+ Invoice 4471 for 9,300 EUR, due 3 March\. y+…$/);
    expect(hits.matches[0].excerpts[0].length).toBeLessThan(900);
    // Every word must be there; a phrase in quotes must be there as written; what came after the summary is not searched.
    expect((await search({ query: 'acme baker' })).matches.map((m: { message: number }) => m.message)).toEqual([1]);
    expect((await search({ query: '"Baker Ltd"' })).matches).toEqual([]);
    expect((await search({ query: 'number' })).matches).toEqual([]);
    // A step is found by what it was called with.
    expect((await search({ query: 'ev_12345678' })).matches.map((m: { message: number }) => m.message)).toEqual([2]);

    // Narrowed to whose it is or which tool it came from; with nothing to look for, each such message is listed.
    expect(
      (await search({ query: 'invoice', from: 'reviewer' })).matches.map((m: { message: number }) => m.message),
    ).toEqual([1]);
    expect((await search({ query: 'invoice', from: 'results' })).searched).toBe(
      '1 of 3 messages from before the summary',
    );
    expect((await search({ tool: 'read_pages' })).matches.map((m: { message: number }) => m.message)).toEqual([2, 3]);
    expect((await search({ from: 'reviewer' })).matches[0].excerpts).toEqual([
      'Only look at invoices from Acme Ltd, never the Baker file.',
    ]);
    expect((await search({ tool: 'view_image' })).note).toMatch(/No message of that kind/);

    const whole = await search({ message: 1 });
    expect(whole).toMatchObject({
      message: 1,
      from: 'reviewer',
      text: 'Only look at invoices from Acme Ltd, never the Baker file.',
    });
    await expect(search({ message: 9 })).rejects.toThrow(/no message 9/);
    await expect(search({})).rejects.toThrow(/Give query/);
  });

  it('names a review from the first message, briefly and uniquely', async () => {
    const { reviewTitle } = await import('../src/shared/title');
    expect(reviewTitle('Check the payment notice.')).toBe('Check the payment notice');
    expect(reviewTitle('Hi, can you please review the Acme vendor documents?')).toBe(
      'Review the Acme vendor documents',
    );
    expect(
      reviewTitle(
        "I'd like you to find clauses about renewal or termination and record a finding for each, with citations.",
      ),
    ).toBe('Find clauses about renewal or termination…');
    expect(
      reviewTitle('Flag anything that is inconsistent between documents: amounts, dates, names or signatures.'),
    ).toBe('Flag anything that is inconsistent between…');
    expect(reviewTitle("Build a timeline.\n\nI have just added this file to the project's uploaded files: a.pdf")).toBe(
      'Build a timeline',
    );
    expect(reviewTitle('\n- lease terms\n- deposits')).toBe('Lease terms');
    expect(reviewTitle('   ')).toBe('Session');
    // A second review that starts the same way is told apart.
    expect(reviewTitle('Check the payment notice.', ['Check the payment notice'])).toBe('Check the payment notice (2)');
    expect(reviewTitle('check the payment notice', ['Check the payment notice', 'Check the payment notice (2)'])).toBe(
      'Check the payment notice (3)',
    );
    for (const long of [
      'Summarize ' + 'supercalifragilistic'.repeat(6),
      'List every document in this project with a one-line description of each.',
    ]) {
      expect(reviewTitle(long).length).toBeLessThanOrEqual(49);
    }
  });

  it('asks the model to name a new review, and keeps the provisional name if that fails', async () => {
    const { titleFromModel } = await import('../src/shared/title');
    expect(titleFromModel('"Acme payment dispute: fees and dates."')).toBe('Acme payment dispute: fees and dates');
    expect(titleFromModel('Title: **renewal clauses in supplier contracts**\nHere is why…')).toBe(
      'Renewal clauses in supplier contracts',
    );
    expect(titleFromModel('Acme payment dispute', ['acme payment dispute'])).toBe('Acme payment dispute (2)');
    expect(titleFromModel('')).toBeNull();
    expect(
      titleFromModel('I cannot name this review because the message does not say enough about what it is for.'),
    ).toBeNull();

    const f = setup();
    const systems: string[] = [];
    const provider: typeof profile extends never ? never : ReturnType<typeof scripted> = {
      requests: [],
      async run(req) {
        systems.push(req.system);
        if (req.tools.length === 0) {
          // The naming call carries the first message only: no tools, no documents.
          expect(req.turns).toHaveLength(1);
          return { text: 'Termination terms in the contract', toolCalls: [], stop: 'end', servedModel: 'test-model' };
        }
        return { text: 'Done.', toolCalls: [], stop: 'end', servedModel: 'test-model' };
      },
    };
    const run = (p: typeof provider, userText: string) =>
      runAgentTurn({
        chat: f.store.loadChat('chat_1'),
        project: f.project,
        profile,
        provider: p,
        tools: f.tools,
        userText,
        memberId: 'mem_1',
        store: f.store,
        audit: f.audit,
        signal: new AbortController().signal,
        emit: () => {},
        nameWithModel: true,
      });
    await run(provider, 'Can you check the termination terms?');
    expect(f.store.loadChat('chat_1').title).toBe('Termination terms in the contract');
    expect(systems).toHaveLength(2);
    // Naming is not an audited call: the log holds the review's own request only.
    expect(f.audit.readAll().filter((e) => e.action === 'model.request')).toHaveLength(1);
    // Later messages do not rename it.
    await run(provider, 'And the notice period?');
    expect(systems).toHaveLength(3);
    expect(f.store.loadChat('chat_1').title).toBe('Termination terms in the contract');
  });

  it('stops and waits once it has put questions to the reviewer', async () => {
    const f = setup();
    const questions = [
      { question: 'Which years matter?', options: [{ label: '2019 to 2021' }, { label: 'Everything' }] },
    ];
    const provider = scripted([
      () => ({ text: 'Before I start:', toolCalls: [{ id: 't1', name: 'ask_reviewer', input: { questions } }] }),
      () => ({ text: 'Understood: 2019 to 2021.' }),
    ]);
    const run = (userText: string) =>
      runAgentTurn({
        chat: f.store.loadChat('chat_1'),
        project: f.project,
        profile,
        provider,
        tools: f.tools,
        userText,
        memberId: 'mem_1',
        store: f.store,
        audit: f.audit,
        signal: new AbortController().signal,
        emit: () => {},
      });
    await run('Review the contracts');
    // One model call: the answer has to come from the person, not from another call.
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0].system).toContain('ask_reviewer');
    const waiting = f.store.loadChat('chat_1').turns;
    expect(waiting.map((t) => t.role)).toEqual(['user', 'assistant', 'tool']);
    await run('Which years matter?\n→ 2019 to 2021');
    expect(f.store.loadChat('chat_1').turns.map((t) => t.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'user',
      'assistant',
    ]);
    // A question without real choices is refused, and the model carries on in the same turn.
    const bad = scripted([
      () => ({
        toolCalls: [{ id: 't9', name: 'ask_reviewer', input: { questions: [{ question: 'Ok?', options: [] }] } }],
      }),
      () => ({ text: 'x' }),
    ]);
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider: bad,
      tools: f.tools,
      userText: 'go',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    expect(bad.requests).toHaveLength(2);
  });

  it('keeps thinking that was not read out of the session and the log, recording only its length and hash', async () => {
    const f = setup();
    const provider = scripted([() => ({ text: 'Done.', reasoningSkipped: { chars: 44, sha256: 'ab'.repeat(32) } })]);
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile: { ...profile, skipReasoning: true },
      provider,
      tools: f.tools,
      userText: 'x',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    const answer = f.store.loadChat('chat_1').turns.at(-1)!;
    expect(answer.role === 'assistant' && answer.reasoning).toBeFalsy();
    const logged = f.audit.readAll().find((e) => e.action === 'model.response')!.detail;
    expect(logged).toMatchObject({ reasoningSkipped: true, reasoningChars: 44, reasoningSha256: 'ab'.repeat(32) });
    expect(logged).not.toHaveProperty('reasoning');
  });

  it('never runs the tools of a refused turn', async () => {
    const f = setup();
    const provider = scripted([
      () => ({
        stop: 'refusal',
        note: 'declined',
        toolCalls: [{ id: 't1', name: 'open_document', input: { source_id: 'src_1', file_id: '/Case/contract.txt' } }],
      }),
    ]);
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'x',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    expect(f.drive.downloads).toBe(0);
    expect(provider.requests).toHaveLength(1);
  });

  it('answers truncated tool calls with errors instead of executing them', async () => {
    const f = setup();
    const provider = scripted([
      () => ({
        stop: 'max_tokens',
        toolCalls: [{ id: 't1', name: 'open_document', input: { source_id: 'src_1', file_id: '/Case/contract.txt' } }],
      }),
      () => ({ text: 'done' }),
    ]);
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'x',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });
    expect(f.drive.downloads).toBe(0);
    const t = f.store.loadChat('chat_1').turns[2];
    expect(t.role === 'tool' && t.results[0].isError).toBe(true);
  });
});

describe('a dropped connection', () => {
  afterEach(() => vi.restoreAllMocks());

  const run = (f: ReturnType<typeof setup>, provider: ModelProvider, events: AgentEvent[]) =>
    runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'x',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
    });

  it('sends the step again after a pause, takes back what was shown of the cut-off answer, and logs each try', async () => {
    const f = setup();
    const waited: number[] = [];
    vi.spyOn(DROP_RETRY, 'sleep').mockImplementation(async (ms) => {
      waited.push(ms);
    });
    let calls = 0;
    const provider: ModelProvider = {
      async run(req) {
        calls++;
        if (calls === 1) {
          req.onText('Half an ans');
          throw new TypeError('terminated', {
            cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
          });
        }
        req.onText('The whole answer.');
        return { text: 'The whole answer.', toolCalls: [], stop: 'end', servedModel: 'test-model' };
      },
    };
    const events: AgentEvent[] = [];
    await run(f, provider, events);

    expect(calls).toBe(2);
    expect(waited).toEqual([DROP_RETRY.waits[0]]);
    const types = events.map((e) => e.type);
    expect(types.indexOf('retrying')).toBeGreaterThan(types.indexOf('text'));
    const last = f.store.loadChat('chat_1').turns.at(-1)!;
    expect(last.role === 'assistant' && last.text).toBe('The whole answer.');
    const actions = f.audit.readAll().map((e) => e.action);
    expect(actions.filter((a) => a === 'model.request')).toHaveLength(2);
    const retry = f.audit.readAll().find((e) => e.action === 'model.retry')!;
    expect(retry.detail).toMatchObject({ attempt: 1, message: 'terminated', cause: 'other side closed' });
  });

  it('gives up after the last wait, with the error for the screen to describe', async () => {
    const f = setup();
    vi.spyOn(DROP_RETRY, 'sleep').mockImplementation(async () => {});
    let calls = 0;
    const provider: ModelProvider = {
      async run() {
        calls++;
        throw new TypeError('terminated');
      },
    };
    await expect(run(f, provider, [])).rejects.toThrow('terminated');
    expect(calls).toBe(DROP_RETRY.waits.length + 1);
  });

  it('does not send again a call the service itself refused', async () => {
    const f = setup();
    const sleep = vi.spyOn(DROP_RETRY, 'sleep').mockImplementation(async () => {});
    let calls = 0;
    const provider: ModelProvider = {
      async run() {
        calls++;
        throw new Error('Scripted returned 400: bad request');
      },
    };
    await expect(run(f, provider, [])).rejects.toThrow('400');
    expect(calls).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('delegated tasks', () => {
  it('queues tasks beyond the four that work at once, starting each as one finishes, and refuses none', async () => {
    const f = setup();
    const isHelper = (req: ModelRequest) => req.system.includes('working as a helper');
    let main = 0;
    let atOnce = 0;
    let most = 0;
    const provider: ModelProvider = {
      async run(req) {
        const base = { text: '', toolCalls: [] as ToolCall[], stop: 'end' as const, servedModel: 'test-model' };
        if (isHelper(req)) {
          atOnce++;
          most = Math.max(most, atOnce);
          await new Promise((r) => setTimeout(r, 15));
          atOnce--;
          return { ...base, text: `Report for ${JSON.stringify(req.turns[0]).match(/part (\d)/)?.[1]}` };
        }
        main++;
        if (main === 1)
          return {
            ...base,
            stop: 'tool_use',
            toolCalls: Array.from({ length: 6 }, (_, i) => ({
              id: `d${i + 1}`,
              name: 'delegate_task',
              input: { title: `Part ${i + 1}`, task: `Report on part ${i + 1}.` },
            })),
          };
        return { ...base, text: 'All six parts are in.' };
      },
    };
    const events: AgentEvent[] = [];
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'Go through all six parts.',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
    });
    expect(most).toBe(4);
    const saved = f.store.loadChat('chat_1').turns[2];
    expect(saved.role === 'tool' && saved.results.map((r) => [r.id, r.isError, r.content])).toEqual(
      Array.from({ length: 6 }, (_, i) => [`d${i + 1}`, false, `Report for ${i + 1}`]),
    );
    // The two that waited said so first, then worked like the others.
    const queued = events.flatMap((e) => (e.type === 'helper' && e.status.queued ? [e.status.callId] : []));
    expect(queued).toEqual(['d5', 'd6']);
    const d5 = events.filter((e) => e.type === 'helper' && e.status.callId === 'd5');
    const last = d5.at(-1);
    expect(last?.type === 'helper' && last.status.queued).toBeFalsy();
    expect(last).toMatchObject({ status: { startedAt: expect.any(String) } });
  });
  it("sends each helper's report to the screen as soon as it is written, before the helpers handed work before it", async () => {
    const f = setup();
    const provider: ModelProvider = {
      async run(req) {
        const base = { text: '', toolCalls: [] as ToolCall[], stop: 'end' as const, servedModel: 'test-model' };
        if (req.system.includes('working as a helper')) {
          // The first part takes longest.
          const part = JSON.stringify(req.turns[0]).match(/part (\d)/)![1];
          await new Promise((r) => setTimeout(r, part === '1' ? 60 : 5));
          return { ...base, text: `Report for ${part}` };
        }
        if (req.turns.some((t) => t.role === 'tool')) return { ...base, text: 'Both are in.' };
        return {
          ...base,
          stop: 'tool_use',
          toolCalls: [1, 2].map((i) => ({
            id: `d${i}`,
            name: 'delegate_task',
            input: { title: `Part ${i}`, task: `Report on part ${i}.` },
          })),
        };
      },
    };
    const events: AgentEvent[] = [];
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'Go through both parts.',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
    });
    expect(events.flatMap((e) => (e.type === 'tool_end' ? [e.result.id] : []))).toEqual(['d2', 'd1']);
    // The session still keeps them in the order they were handed out.
    const saved = f.store.loadChat('chat_1').turns[2];
    expect(saved.role === 'tool' && saved.results.map((r) => r.id)).toEqual(['d1', 'd2']);
  });

  it('runs a helper to its report, audits its every step, keeps its history out of the session the model sees, and lets search_conversation find it', async () => {
    const f = setup();
    const isHelper = (req: ModelRequest) => req.system.includes('working as a helper');
    let main = 0;
    let helper = 0;
    const requests: ModelRequest[] = [];
    const provider: ModelProvider = {
      async run(req) {
        requests.push({ ...req, turns: structuredClone(req.turns) });
        const base = { text: '', toolCalls: [] as ToolCall[], stop: 'end' as const, servedModel: 'test-model' };
        if (isHelper(req)) {
          helper++;
          if (helper === 1)
            return {
              ...base,
              stop: 'tool_use',
              toolCalls: [
                { id: 'h1', name: 'open_document', input: { source_id: 'src_1', file_id: '/Case/contract.txt' } },
              ],
            };
          return { ...base, text: 'Report: the contract allows termination on 90 days notice (contract.txt, page 1).' };
        }
        main++;
        if (main === 1)
          return {
            ...base,
            stop: 'tool_use',
            toolCalls: [
              {
                id: 'd1',
                name: 'delegate_task',
                input: {
                  title: 'Termination terms',
                  task: 'Read /Case/contract.txt in src_1 and report its termination terms.',
                },
              },
            ],
          };
        return { ...base, text: 'Ninety days.' };
      },
    };
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'How can the contract be ended?',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: () => {},
    });

    // The helper got the brief alone, without delegating or asking tools; the main model got only the report.
    const helperReqs = requests.filter(isHelper);
    expect(helperReqs[0].turns).toHaveLength(1);
    expect(helperReqs[0].tools.map((t) => t.name)).not.toContain('delegate_task');
    expect(helperReqs[0].tools.map((t) => t.name)).not.toContain('ask_reviewer');
    const mainReqs = requests.filter((r) => !isHelper(r));
    expect(mainReqs[0].tools.map((t) => t.name)).toContain('delegate_task');
    const back = mainReqs[1].turns;
    expect(back).toHaveLength(3);
    const report = back[2];
    expect(report.role === 'tool' && report.results[0].content).toMatch(/^Report: the contract allows/);
    expect(JSON.stringify(back)).not.toContain('Either party may terminate'); // the page text the helper read

    // Its history is kept on the result.
    const saved = f.store.loadChat('chat_1').turns[2];
    const run = saved.role === 'tool' ? saved.results[0].delegated : undefined;
    expect(run).toMatchObject({ title: 'Termination terms', outcome: 'done' });
    expect(run!.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);

    // Every step is audited, tied to the run.
    const entries = f.audit.readAll();
    const tied = entries.filter((e) => (e.detail as { delegatedRun?: string }).delegatedRun === run!.id);
    expect(tied.map((e) => e.action)).toEqual([
      'agent.delegate',
      'model.request',
      'model.response',
      'agent.tool_call',
      'model.request',
      'model.response',
      'agent.delegate',
    ]);
    expect(f.audit.verify().ok).toBe(true);

    // search_conversation reaches the helper's reading, though nothing was summarized.
    const hits = JSON.parse(await f.tool('search_conversation').execute({ query: 'terminate', from: 'delegated' }));
    expect(hits.matches.length).toBeGreaterThan(0);
    expect(hits.matches[0].from).toMatch(/^helper on "Termination terms": result of open_document/);
    const own = JSON.parse(await f.tool('search_conversation').execute({ query: 'contract', from: 'reviewer' }));
    expect(own.matches).toEqual([]); // the reviewer's message is in front of the model, so it is not looked up
  });
});

describe('a helper asking for guidance', () => {
  it('asks the assistant first, the reviewer when the assistant cannot answer, and keeps both answers in its history', async () => {
    const f = setup();
    const isHelper = (req: ModelRequest) => req.system.includes('working as a helper');
    const guideReqs: ModelRequest[] = [];
    let helper = 0;
    let main = 0;
    const base = { text: '', toolCalls: [] as ToolCall[], stop: 'end' as const, servedModel: 'test-model' };
    const provider: ModelProvider = {
      async run(req) {
        if (isHelper(req)) {
          helper++;
          const ask = (q: string) => ({
            ...base,
            stop: 'tool_use' as const,
            toolCalls: [{ id: `q${helper}`, name: 'ask_assistant', input: { question: q } }],
          });
          if (helper === 1) return ask('Which folder holds the exhibits?');
          if (helper === 2) return ask('Should sealed exhibits be included?');
          return { ...base, text: 'Report: done.' };
        }
        const last = req.turns[req.turns.length - 1];
        if (last?.role === 'tool' && last.results.some((r) => r.content.includes('This helper is still working'))) {
          guideReqs.push(req);
          return { ...base, text: guideReqs.length === 1 ? 'TrialExhibits.' : 'ASK_REVIEWER' };
        }
        main++;
        if (main === 1)
          return {
            ...base,
            stop: 'tool_use',
            toolCalls: [
              { id: 'd1', name: 'delegate_task', input: { title: 'Exhibits', task: 'Describe the exhibits.' } },
            ],
          };
        return { ...base, text: 'All described.' };
      },
    };
    const events: AgentEvent[] = [];
    const asked: string[] = [];
    await runAgentTurn({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      provider,
      tools: f.tools,
      userText: 'Describe the exhibits.',
      memberId: 'mem_1',
      store: f.store,
      audit: f.audit,
      signal: new AbortController().signal,
      emit: (e) => void events.push(e),
      askReviewer: async (q) => {
        asked.push(q.question);
        return 'Leave sealed exhibits out.';
      },
    });

    expect(guideReqs).toHaveLength(2);
    expect(asked).toEqual(['Should sealed exhibits be included?']);
    const saved = f.store.loadChat('chat_1').turns[2];
    const run = saved.role === 'tool' ? saved.results[0].delegated : undefined;
    const answers = run!.turns.flatMap((t) => (t.role === 'tool' ? t.results.map((r) => r.content) : []));
    expect(answers).toEqual([
      'The assistant answers: TrialExhibits.',
      'The reviewer answers: Leave sealed exhibits out.',
    ]);
    // The screen heard where the helper was, including the question waiting on the reviewer.
    const statuses = events.flatMap((e) => (e.type === 'helper' ? [e.status] : []));
    expect(statuses.some((s) => s.question?.to === 'reviewer')).toBe(true);
    // Questions and answers are audited, by hash.
    const stages = f.audit
      .readAll()
      .filter((e) => e.action === 'agent.delegate')
      .map((e) => (e.detail as { stage: string; by?: string }).stage + ((e.detail as { by?: string }).by ?? ''));
    expect(stages).toEqual(['start', 'question', 'answerassistant', 'question', 'answerreviewer', 'end']);
    expect(f.audit.verify().ok).toBe(true);
  });
});

describe('agent runner boundary', () => {
  // The loop is meant to be able to move to a process of its own: what crosses to and from it must survive JSON.
  it('reaches the app only through the host, with plain data both ways', async () => {
    const f = setup();
    const provider = scripted([
      () => ({ text: 'Looking.', toolCalls: [{ id: 't1', name: 'list_sources', input: {} }] }),
      () => ({ text: 'Done.' }),
    ]);
    const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    const local = localHost({ store: f.store, audit: f.audit, tools: f.tools, emit: () => {}, chatId: 'chat_1' });
    const crossed: string[] = [];
    const host: AgentHost = {
      emit: (e) => void crossed.push(`emit:${wire(e).type}`),
      saveChat: (chat) => {
        crossed.push('saveChat');
        return local.saveChat(wire(chat));
      },
      audit: (entry) => {
        crossed.push(`audit:${entry.action}`);
        return local.audit(wire(entry));
      },
      runTool: async (call) => {
        crossed.push(`tool:${call.name}`);
        return wire(await local.runTool(wire(call)));
      },
      ledger: async (turns) => wire(await local.ledger(wire(turns))),
    };
    const req = wire({
      chat: f.store.loadChat('chat_1'),
      project: f.project,
      profile,
      tools: f.tools.map((t) => t.spec),
      userText: 'Which sources?',
      memberId: 'mem_1',
      otherTitles: [],
    });
    await inProcessRunner(() => provider).start(req, host).done;

    expect(crossed).toContain('tool:list_sources');
    expect(crossed.filter((c) => c === 'audit:model.request')).toHaveLength(2);
    expect(f.store.loadChat('chat_1').turns.map((t) => t.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
  });
});
