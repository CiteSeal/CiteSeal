import { describe, expect, it } from 'vitest';
import { runDelegated } from '../src/main/agent/delegate';
import { withholdOneResult } from '../src/main/agent/withhold';
import { describeModelError } from '../src/main/models';
import { InputRefusedError, inputRefusalOf } from '../src/main/models/refusal';
import type { ModelResponse } from '../src/main/models/types';
import type { DelegatedRun, Turn } from '../src/shared/types';

const qwen = () =>
  new InputRefusedError(
    'Qwen Token Plan',
    400,
    'data_inspection_failed',
    'Input text data may contain inappropriate content.',
  );

describe('a provider refusing what it was sent', () => {
  it('is told apart from other bad requests, as plain JSON or as a streamed event line', () => {
    // As Qwen sent it in a real run: a 400 whose body is an event line.
    expect(
      inputRefusalOf(
        400,
        'data: {"error":{"code":"data_inspection_failed","param":null,"message":"Input text data may contain inappropriate content.","type":"data_inspection_failed"},"id":"chatcmpl-1"}',
      ),
    ).toEqual({ code: 'data_inspection_failed', message: 'Input text data may contain inappropriate content.' });
    // Azure OpenAI, with the code in an inner error.
    expect(
      inputRefusalOf(
        400,
        '{"error":{"code":"BadRequest","message":"filtered","innererror":{"code":"ResponsibleAIPolicyViolation"}}}',
      ),
    ).toEqual({ code: 'BadRequest', message: 'filtered' });
    expect(inputRefusalOf(400, '{"error":{"code":"content_filter","message":"The prompt was filtered."}}')?.code).toBe(
      'content_filter',
    );
    // Not refusals: an unknown parameter, a busy server, a body that is not JSON.
    expect(inputRefusalOf(400, '{"error":{"code":"invalid_parameter","message":"enable_thinking"}}')).toBeNull();
    expect(inputRefusalOf(503, '{"error":{"code":"content_filter"}}')).toBeNull();
    expect(inputRefusalOf(400, 'Bad Request')).toBeNull();
  });

  it('is described in plain words, saying that sending it again is refused again', () => {
    const text = describeModelError(qwen());
    expect(text).toContain("Qwen Token Plan's content filter refused");
    expect(text).toContain('data_inspection_failed');
    expect(text).toContain('refused again');
    expect(text).not.toContain('{"error"');
  });
});

describe('taking out what was refused', () => {
  it('takes out the longest result of the last step first, one at a time, and nothing outside that step', () => {
    const turns: Turn[] = [
      { role: 'user', text: 'Read the report.', by: 'm', at: '' },
      { role: 'tool', results: [{ id: 'old', name: 'read_pages', content: 'x'.repeat(9000), isError: false }] },
      {
        role: 'tool',
        results: [
          { id: 'short', name: 'list_chronology', content: '[]', isError: false },
          { id: 'long', name: 'read_pages', content: 'pages 561-615 '.repeat(500), isError: false },
        ],
      },
    ];
    const before = Object.freeze(turns[2]);
    const original = (before as Extract<Turn, { role: 'tool' }>).results[1].content;
    expect(withholdOneResult(turns, qwen())?.id).toBe('long');
    // A saved turn is frozen and known by its identity: it is replaced, so the change is saved, and left as it was.
    expect(turns[2]).not.toBe(before);
    expect((before as Extract<Turn, { role: 'tool' }>).results[1].content).toBe(original);
    const last = (turns[2] as Extract<Turn, { role: 'tool' }>).results;
    expect(last[1]).toMatchObject({
      isError: true,
      withheld: { profile: 'Qwen Token Plan', code: 'data_inspection_failed' },
    });
    expect(last[1].content).toContain('was not sent to you');
    expect(last[0].withheld).toBeUndefined();
    expect(withholdOneResult(turns, qwen())?.id).toBe('short');
    expect(withholdOneResult(turns, qwen())).toBeNull();
    expect((turns[1] as Extract<Turn, { role: 'tool' }>).results[0].withheld).toBeUndefined();
  });
});

const deps = (
  callModel: () => Promise<ModelResponse>,
  ended: (run: DelegatedRun, report: string) => void = () => {},
) => ({
  callModel,
  runTool: async (c: { id: string; name: string }) => ({
    id: c.id,
    name: c.name,
    content: 'page 561: …',
    isError: false,
  }),
  tools: [{ name: 'read_pages', description: '', inputSchema: {} }],
  signal: new AbortController().signal,
  memberId: 'm',
  profileId: 'p',
  progress: () => {},
  ask: async () => '',
  started: () => {},
  ended,
});

describe('a helper whose provider refuses a page', () => {
  it('goes on without that page, is told it was not sent, and finishes its task', async () => {
    let call = 0;
    const sent: string[] = [];
    const out = await runDelegated(
      { title: 'CASO pages 561-840', task: 'Read pages 561 to 840.' },
      deps(async () => {
        call++;
        if (call === 1)
          return {
            text: '',
            toolCalls: [{ id: 'r1', name: 'read_pages', input: { file_id: '/caso.pdf', pages: '561-615' } }],
            stop: 'tool_use',
            servedModel: 'm',
          };
        if (call === 2) throw qwen();
        sent.push('asked again');
        return {
          text: 'Pages 561-615 were not read: the provider refused them.',
          toolCalls: [],
          stop: 'end',
          servedModel: 'm',
        };
      }),
    );
    expect(out.isError).toBe(false);
    expect(out.run?.outcome).toBe('done');
    expect(sent).toHaveLength(1);
    const tool = out.run!.turns.find((t) => t.role === 'tool') as Extract<Turn, { role: 'tool' }>;
    expect(tool.results[0].withheld).toEqual({ profile: 'Qwen Token Plan', code: 'data_inspection_failed' });
  });

  it('stops as refused, in plain words, when what is refused is its brief', async () => {
    let ended: DelegatedRun | undefined;
    const out = await runDelegated(
      { title: 'Dassey interviews', task: 'Read the interview transcripts.' },
      deps(
        async () => {
          throw qwen();
        },
        (run) => {
          ended = run;
        },
      ),
    );
    expect(out.isError).toBe(true);
    expect(ended?.outcome).toBe('refused');
    expect(out.report).toContain("Qwen Token Plan's content filter refused");
    expect(out.report).toContain('another model is needed');
    expect(out.report).not.toContain('{"error"');
  });
});

describe('a refused request with a thinking setting', () => {
  it('is not taken for a provider that does not know the setting, so the text is not sent a second time', async () => {
    const { vi } = await import('vitest');
    const { OpenAICompatProvider } = await import('../src/main/models/openaiCompat');
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(
          'data: {"error":{"code":"data_inspection_failed","message":"Input text data may contain inappropriate content."}}',
          { status: 400 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const provider = new OpenAICompatProvider(
      {
        id: 'q',
        name: 'Qwen Token Plan',
        kind: 'openai-compatible',
        model: 'qwen3.8-flash',
        baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
        dataPolicy: '',
      },
      'k',
    );
    const run = () =>
      provider.run({
        system: '',
        turns: [],
        tools: [],
        thinking: 'high',
        signal: new AbortController().signal,
        onText: () => {},
      });
    await expect(run()).rejects.toBeInstanceOf(InputRefusedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The thinking setting is still sent on the next call: the refusal said nothing about it.
    await expect(run()).rejects.toBeInstanceOf(InputRefusedError);
    const body = JSON.parse(fetchMock.mock.calls[1]![1].body as string) as Record<string, unknown>;
    expect(Object.keys(body).some((k) => /thinking|reasoning/.test(k))).toBe(true);
    vi.unstubAllGlobals();
  });
});
