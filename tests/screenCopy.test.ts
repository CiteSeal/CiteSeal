import { describe, expect, it } from 'vitest';
import {
  eventForScreen,
  liveStepForScreen,
  resultForScreen,
  SCREEN_RESULT_CHARS,
  turnsForScreen,
} from '../src/main/api/screenCopy';
import type { DelegatedRun, ToolResult, Turn } from '../src/shared/types';

const pages = (n: number) => `{"name":"Day-1.pdf","unit":"page","returned":"1-45","total":187}\n${'x'.repeat(n)}`;
const result = (name: string, content: string, over: Partial<ToolResult> = {}): ToolResult => ({
  id: 'c1',
  name,
  content,
  isError: false,
  ...over,
});

describe("a session's copy for the screen", () => {
  it("sends the start of a document's pages and their whole length, and long results of other kinds whole", () => {
    const long = pages(50_000);
    const sent = resultForScreen(result('read_pages', long));
    expect(sent.content).toBe(long.slice(0, SCREEN_RESULT_CHARS));
    expect(sent.contentChars).toBe(long.length);
    // The heading line the step's summary is read from is there whole.
    expect(JSON.parse(sent.content.split('\n')[0])).toMatchObject({ name: 'Day-1.pdf', total: 187 });
    // Short results, and long ones whose summary needs all of them, are as kept.
    expect(resultForScreen(result('read_pages', pages(10)))).toEqual(result('read_pages', pages(10)));
    const folder = JSON.stringify({ folder: '/Case', entries: 'y'.repeat(9000) });
    expect(resultForScreen(result('list_folder', folder)).content).toBe(folder);
  });

  it("keeps a helper's steps and report and leaves out its thinking and the pages it read", () => {
    const run: DelegatedRun = {
      id: 'dlg_1',
      title: 'Day 1',
      task: 'Read it',
      startedAt: 't',
      endedAt: 't',
      outcome: 'done',
      turns: [
        { role: 'user', text: 'Read it', by: 'm', at: 't' },
        {
          role: 'assistant',
          text: '',
          toolCalls: [{ id: 'r1', name: 'read_pages', input: {} }],
          reasoning: 'rt1.0.' + 'z'.repeat(20_000),
          profileId: 'p',
          model: 'm',
          at: 't',
        },
        { role: 'tool', results: [result('read_pages', pages(80_000), { id: 'r1' })] },
      ] as Turn[],
    };
    const turns: Turn[] = [
      { role: 'tool', results: [result('delegate_task', 'Twelve entries added.', { delegated: run })] },
    ];
    const [tool] = turnsForScreen(turns) as Extract<Turn, { role: 'tool' }>[];
    const sent = tool.results[0];
    expect(sent.content).toBe('Twelve entries added.');
    const [, answer, step] = sent.delegated!.turns;
    expect(answer.role === 'assistant' && answer.reasoning).toBeUndefined();
    expect(answer.role === 'assistant' && answer.toolCalls[0].id).toBe('r1');
    expect(step.role === 'tool' && step.results[0].content.length).toBe(SCREEN_RESULT_CHARS);
    // What is kept is untouched.
    expect(run.turns[2].role === 'tool' && run.turns[2].results[0].content.length).toBeGreaterThan(80_000);
    expect(JSON.stringify(sent).length).toBeLessThan(JSON.stringify(turns).length / 10);
  });

  it('does the same for a finished step as it happens, and for a screen opened mid-answer', () => {
    const ev = eventForScreen({ chatId: 'c', type: 'tool_end', result: result('read_pages', pages(30_000)) });
    expect(ev.type === 'tool_end' && ev.result.contentChars).toBeGreaterThan(30_000);
    expect(eventForScreen({ chatId: 'c', type: 'text', delta: 'Hi' })).toEqual({
      chatId: 'c',
      type: 'text',
      delta: 'Hi',
    });
    const step = liveStepForScreen({
      text: '',
      reasoning: '',
      call: null,
      helpers: [],
      results: [result('read_pages', pages(30_000))],
    });
    expect(step!.results[0].content.length).toBe(SCREEN_RESULT_CHARS);
    expect(liveStepForScreen(null)).toBeNull();
  });
});
