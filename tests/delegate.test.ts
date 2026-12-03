import { describe, expect, it } from 'vitest';
import { runDelegated } from '../src/main/agent/delegate';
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
