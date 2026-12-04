import { describe, expect, it } from 'vitest';
import { runDelegated } from '../src/main/agent/delegate';
import { takeBackupReading, withholdOneResult } from '../src/main/agent/withhold';
import { pagesRead, unreadPassages } from '../src/main/gaps';
import { InputRefusedError } from '../src/main/models/refusal';
import type { ChatMeta, ToolResult, Turn } from '../src/shared/types';

const qwen = () => new InputRefusedError('Qwen Token Plan', 400, 'data_inspection_failed', 'inappropriate');
const meta = (id: string, label: string): ChatMeta => ({
  id,
  projectId: 'p',
  title: `Session ${id}`,
  createdAt: '2026-12-04T17:00:00.000Z',
  createdBy: 'm',
  modelProfileId: id,
  modelLabel: label,
});
const pages = (id: string, from: number, to: number, at: string): ToolResult => ({
  id,
  name: 'read_pages',
  content: `${JSON.stringify({ evidence_id: 'ev_caso', name: 'CASO.pdf', returned: `${from}-${to}`, total: 1116 })}\n--- page ${from} ---\n…`,
  isError: false,
  startedAt: at,
});
const step = (id: string, model: string): Turn => ({
  role: 'assistant',
  text: '',
  toolCalls: [{ id, name: 'read_pages', input: { evidence_id: 'ev_caso', start_page: 561 } }],
  profileId: 'x',
  model,
  at: '',
});

describe('the pages a provider refused', () => {
  it('are kept with the document and pages, and listed as not read until another reading covers them', () => {
    const qwenTurns: Turn[] = [
      step('r1', 'qwen3.8-flash'),
      { role: 'tool', results: [pages('r1', 561, 615, '2026-12-04T18:00:00Z')] },
    ];
    expect(withholdOneResult(qwenTurns, qwen())?.withheld).toEqual({
      profile: 'Qwen Token Plan',
      code: 'data_inspection_failed',
      evidenceId: 'ev_caso',
      name: 'CASO.pdf',
      pages: '561-615',
    });
    const qwenSession = { meta: meta('c1', 'Qwen Token Plan · qwen3.8-flash'), turns: qwenTurns };
    expect(unreadPassages([qwenSession])).toEqual([
      expect.objectContaining({ evidenceId: 'ev_caso', pages: '561-615', refusedBy: 'Qwen Token Plan', chatId: 'c1' }),
    ]);
    expect(unreadPassages([qwenSession])[0].readLater).toBeUndefined();

    // DeepSeek, later, in another session, reads 561 to 700 inside a helper: the gap is closed.
    const deepseek: Turn[] = [
      { role: 'assistant', text: '', toolCalls: [], profileId: 'd', model: 'deepseek-flash', at: '' },
      {
        role: 'tool',
        results: [
          {
            id: 'd1',
            name: 'delegate_task',
            content: 'report',
            isError: false,
            delegated: {
              id: 'dlg',
              title: 'CASO 561-700',
              task: '…',
              startedAt: '',
              endedAt: '',
              outcome: 'done',
              turns: [
                step('h1', 'deepseek-flash'),
                { role: 'tool', results: [pages('h1', 561, 700, '2026-12-04T19:00:00Z')] },
              ],
            },
          },
        ],
      },
    ];
    const both = [qwenSession, { meta: meta('c2', 'DeepSeek · deepseek-flash'), turns: deepseek }];
    expect(unreadPassages(both)[0].readLater).toEqual({
      by: 'deepseek-flash',
      chatId: 'c2',
      at: '2026-12-04T19:00:00Z',
    });
    expect(pagesRead(both, 'ev_caso')).toEqual([{ pages: '561-700', by: ['deepseek-flash'] }]);
  });

  it('are read by the backup reader in their place, which closes the gap', () => {
    const turns: Turn[] = [
      step('r1', 'qwen3.8-flash'),
      { role: 'tool', results: [pages('r1', 561, 615, '2026-12-04T18:00:00Z')] },
    ];
    const out = withholdOneResult(turns, qwen())!;
    const read = takeBackupReading(turns, out.id, 'DeepSeek', 'Added 4 events from pages 561-615.');
    expect(read).toMatchObject({ isError: false, withheld: { readBy: 'DeepSeek', pages: '561-615' } });
    expect(read!.content).toContain('DeepSeek, read "CASO.pdf", pages 561-615 instead');
    expect(read!.content).toContain('Added 4 events');
    const gaps = unreadPassages([{ meta: meta('c1', 'Qwen Token Plan · qwen3.8-flash'), turns }]);
    expect(gaps[0].readLater?.by).toBe('DeepSeek');
  });
});

describe('a helper with a backup reader', () => {
  it('has the refused pages read by the backup reader for its task, and goes on with its report', async () => {
    let call = 0;
    const asked: { task: string; pages?: string }[] = [];
    const out = await runDelegated(
      { title: 'CASO pages 561-840', task: 'Read pages 561 to 840 and add dated events.' },
      {
        callModel: async () => {
          call++;
          if (call === 1)
            return {
              text: '',
              toolCalls: [{ id: 'r1', name: 'read_pages', input: { evidence_id: 'ev_caso', start_page: 561 } }],
              stop: 'tool_use',
              servedModel: 'm',
            };
          if (call === 2) throw qwen();
          return { text: 'Done; the backup reader covered 561-615.', toolCalls: [], stop: 'end', servedModel: 'm' };
        },
        runTool: async (c) => pages(c.id, 561, 615, '2026-12-04T18:00:00Z'),
        readRefused: async (c, w, task) => {
          asked.push({ task, pages: w.pages });
          return { reader: 'DeepSeek', report: `Read ${c.name} ${w.pages}; added 3 events.` };
        },
        tools: [{ name: 'read_pages', description: '', inputSchema: {} }],
        signal: new AbortController().signal,
        memberId: 'm',
        profileId: 'p',
        progress: () => {},
        ask: async () => '',
        started: () => {},
        ended: () => {},
      },
    );
    expect(asked).toEqual([{ task: 'Read pages 561 to 840 and add dated events.', pages: '561-615' }]);
    expect(out.run?.outcome).toBe('done');
    const tool = out.run!.turns.find((t) => t.role === 'tool') as Extract<Turn, { role: 'tool' }>;
    expect(tool.results[0]).toMatchObject({ isError: false, withheld: { readBy: 'DeepSeek' } });
    expect(tool.results[0].content).toContain('added 3 events');
  });
});
