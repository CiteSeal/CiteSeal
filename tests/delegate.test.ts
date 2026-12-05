import { describe, expect, it } from 'vitest';
import { harvestNames, runDelegated } from '../src/main/agent/delegate';
import type { HelperStatus } from '../src/shared/types';

describe('a helper at work', () => {
  it('reports each tool it calls, and what it returned, as it goes', async () => {
    const seen: Omit<HelperStatus, 'callId' | 'title'>[] = [];
    let call = 0;
    const out = await runDelegated(
      { title: 'Label jail records', task: 'Open the jail log and label it.' },
      {
        callModel: async () =>
          call++ === 0
            ? {
                text: '',
                toolCalls: [{ id: 't1', name: 'open_document', input: { source_id: 's', file_id: '/log.pdf' } }],
                stop: 'tool_use',
                servedModel: 'm',
              }
            : { text: 'Labeled it.', toolCalls: [], stop: 'end', servedModel: 'm' },
        runTool: async (c) => ({
          id: c.id,
          name: c.name,
          content: `{"evidence_id":"ev_1","name":"log.pdf"}\n${'page text '.repeat(5000)}`,
          isError: false,
        }),
        tools: [{ name: 'open_document', description: '', inputSchema: {} }],
        signal: new AbortController().signal,
        memberId: 'm',
        profileId: 'p',
        progress: (s) => seen.push(structuredClone(s)),
        ask: async () => '',
        started: () => {},
        ended: () => {},
      },
    );
    expect(out.report).toBe('Labeled it.');
    // While the tool ran, the step was there without a result; once it returned, with the start of its result.
    const running = seen.find((s) => s.doing?.id === 't1')!;
    expect(running.taken).toEqual([expect.objectContaining({ call: expect.objectContaining({ id: 't1' }) })]);
    expect(running.taken![0].result).toBeUndefined();
    const after = seen.at(-1)!;
    expect(after.taken![0].result!.content.startsWith('{"evidence_id":"ev_1","name":"log.pdf"}')).toBe(true);
    expect(after.taken![0].result!.content.length).toBeLessThan(500);
    expect(after.taken![0].done).toEqual(expect.any(String));
  });
});

describe('what a helper step is about', () => {
  it('is named from what was listed before, by the session or the helper, and from what the step returned', async () => {
    const seen: Omit<HelperStatus, 'callId' | 'title'>[] = [];
    let call = 0;
    const turns = [
      [{ id: 'l1', name: 'list_folder', input: { source_id: 's', folder_id: 'id:F' } }],
      [
        { id: 'o1', name: 'open_document', input: { source_id: 's', file_id: 'id:A' } },
        { id: 'o2', name: 'open_document', input: { source_id: 's', file_id: 'id:B' } },
      ],
    ];
    await runDelegated(
      { title: 'Label', task: 'Label the folder id:F.' },
      {
        callModel: async () =>
          call < turns.length
            ? { text: '', toolCalls: turns[call++], stop: 'tool_use', servedModel: 'm' }
            : { text: 'Done.', toolCalls: [], stop: 'end', servedModel: 'm' },
        runTool: async (c) => ({
          id: c.id,
          name: c.name,
          content:
            c.name === 'list_folder'
              ? JSON.stringify({
                  folder: '/Case/Civil',
                  entries: [
                    {
                      id: 'id:A',
                      kind: 'file',
                      name: 'Jury Questionnaire.pdf',
                      path: '/Case/Civil/Jury Questionnaire.pdf',
                    },
                    { id: 'id:B', kind: 'file', name: 'Arrest Report.pdf', path: '/Case/Civil/Arrest Report.pdf' },
                  ],
                })
              : `{"evidence_id":"ev_${c.id}","name":"${c.id === 'o1' ? 'Jury Questionnaire.pdf' : 'Arrest Report.pdf'}"}\npage`,
          isError: false,
        }),
        tools: [
          { name: 'list_folder', description: '', inputSchema: {} },
          { name: 'open_document', description: '', inputSchema: {} },
        ],
        // The session listed the folder the brief names.
        names: new Map([['id:F', 'Civil']]),
        signal: new AbortController().signal,
        memberId: 'm',
        profileId: 'p',
        progress: (s) => seen.push(structuredClone(s)),
        ask: async () => '',
        started: () => {},
        ended: () => {},
      },
    );
    // Before it ran, the listing was about the folder the session knew; after, the path it returned.
    expect(seen.find((s) => s.doing?.id === 'l1')!.taken![0].about).toBe('Civil');
    // Both files are named while the first is opened and the second waits, from the listing the helper made.
    const opening = seen.find((s) => s.doing?.id === 'o1')!;
    expect(opening.taken!.map((t) => t.about)).toEqual(['/Case/Civil', 'Jury Questionnaire.pdf', 'Arrest Report.pdf']);
  });

  it('reads names from a result cut anywhere, and leaves out what it cannot read', () => {
    const names = new Map<string, string>();
    harvestNames('{"evidence_id":"ev_1","name":"log.pdf","unit":"page"}\n--- page 1 ---', names);
    harvestNames('{"files":[{"source_id":"s","file_id":"/a/b/c.pdf","path":"/a/b/c.pdf"}]}', names);
    harvestNames('not json', names);
    expect([...names]).toEqual([
      ['ev_1', 'log.pdf'],
      ['/a/b/c.pdf', 'c.pdf'],
    ]);
  });
});

describe('a helper that ends before its report', () => {
  const deps = (
    callModel: () => Promise<never | ReturnType<typeof stepOne>>,
    signal = new AbortController().signal,
  ) => ({
    callModel,
    runTool: async (c: { id: string; name: string }) => ({ id: c.id, name: c.name, content: 'ok', isError: false }),
    tools: [{ name: 'read_pages', description: '', inputSchema: {} }],
    signal,
    memberId: 'm',
    profileId: 'p',
    progress: () => {},
    ask: async () => '',
    started: () => {},
    ended: () => {},
  });
  const stepOne = () => ({
    text: '',
    toolCalls: [{ id: 'r1', name: 'read_pages', input: { evidence_id: 'ev', start_page: 1 } }],
    stop: 'tool_use' as const,
    servedModel: 'm',
  });

  it('says why it was stopped, by whom, and where it was', async () => {
    const stop = new AbortController();
    let call = 0;
    const out = await runDelegated(
      { title: 'Post-conviction filings', task: 'Read them.' },
      deps(async () => {
        if (call++ === 0) return stepOne();
        stop.abort('The reviewer stopped the assistant.');
        throw new DOMException('This operation was aborted', 'AbortError');
      }, stop.signal),
    );
    expect(out.run?.outcome).toBe('stopped');
    expect(out.report).toMatch(
      /^The reviewer stopped the assistant\. It was waiting \d+ seconds? for the model's answer to step 2, after 1 step\./,
    );
    expect(out.report).toContain('What it recorded before then');
    expect(out.report).not.toContain('This operation was aborted');
  });

  it('says what failed in plain words, and on which step', async () => {
    const out = await runDelegated(
      { title: 'Jail records', task: 'Read them.' },
      deps(async () => {
        throw new DOMException('signal timed out', 'TimeoutError');
      }),
    );
    expect(out.run?.outcome).toBe('failed');
    expect(out.report).toContain('The model did not answer in time');
    expect(out.report).toContain("for the model's answer to step 1.");
  });
});

describe('a helper at its step limit', () => {
  /** A helper that never finishes on its own: every step calls a tool, and its report is asked for at the end. */
  const endless = () => {
    const sent: string[] = [];
    let calls = 0;
    const callModel = async (turns: { role: string; results?: { content: string }[] }[]) => {
      calls++;
      const last = turns[turns.length - 1];
      const note = last.role === 'tool' ? (last.results?.at(-1)?.content ?? '') : '';
      if (note.includes('write your report now')) {
        sent.push(note);
        return { text: 'Read 200 pages; the rest is left.', toolCalls: [], stop: 'end' as const, servedModel: 'm' };
      }
      return {
        text: '',
        toolCalls: [{ id: `r${calls}`, name: 'read_pages', input: { evidence_id: 'ev', start_page: calls } }],
        stop: 'tool_use' as const,
        servedModel: 'm',
      };
    };
    const base = {
      callModel,
      runTool: async (c: { id: string; name: string }) => ({ id: c.id, name: c.name, content: 'ok', isError: false }),
      tools: [{ name: 'read_pages', description: '', inputSchema: {} }],
      signal: new AbortController().signal,
      memberId: 'm',
      profileId: 'p',
      progress: () => {},
      ask: async () => '',
      started: () => {},
      ended: () => {},
    };
    return { base, sent, calls: () => calls };
  };

  it('stops after 200 steps and reports, when no one can be asked', async () => {
    const { base, sent, calls } = endless();
    const out = await runDelegated({ title: 'Read the report', task: 'Read every page.' }, base);
    expect(out.run?.outcome).toBe('limit');
    expect(calls()).toBe(201);
    expect(sent[0]).toContain('You have used 200 steps');
    expect(out.report).toContain('[The helper reached its step limit; the task may be incomplete.]');
  });

  it('asks the reviewer at each limit, goes on while they say so, and reports when they say stop', async () => {
    const { base, calls } = endless();
    const asked: number[] = [];
    const answers = [true, false];
    const out = await runDelegated(
      { title: 'Read the report', task: 'Read every page.' },
      {
        ...base,
        askToGoOn: async (_run, steps) => {
          asked.push(steps);
          return answers.shift() ?? false;
        },
      },
    );
    expect(asked).toEqual([200, 400]);
    expect(calls()).toBe(401);
    expect(out.run?.outcome).toBe('limit');
  });
});
