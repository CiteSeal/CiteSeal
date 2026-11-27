import { afterEach, describe, expect, it, vi } from 'vitest';
import { toAnthropicMessages } from '../src/main/models/anthropic';
import { OpenAICompatProvider, toWireMessages } from '../src/main/models/openaiCompat';
import type { Turn } from '../src/shared/types';

const turns: Turn[] = [
  { role: 'user', text: 'Review it', by: 'm', at: '' },
  {
    role: 'assistant', text: 'Opening.', toolCalls: [{ id: 'c1', name: 'open_document', input: { source_id: 's', file_id: 'f' } }],
    profileId: 'p_claude', model: 'claude-opus-5-5', at: '',
    raw: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: 'Opening.' }, { type: 'tool_use', id: 'c1', name: 'open_document', input: { source_id: 's', file_id: 'f' } }],
  },
  { role: 'tool', results: [{ id: 'c1', name: 'open_document', content: 'page text', isError: false }] },
];

describe('anthropic message mapping', () => {
  it('replays native content for the same profile', () => {
    const msgs = toAnthropicMessages(turns, 'p_claude');
    expect(msgs[1].content).toBe(turns[1].role === 'assistant' ? turns[1].raw : null);
    expect(msgs[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'page text', is_error: false }] });
  });

  it('rebuilds neutral blocks, without thinking, when the turn came from another profile', () => {
    const msgs = toAnthropicMessages(turns, 'p_other');
    expect(msgs[1].content).toEqual([
      { type: 'text', text: 'Opening.' },
      { type: 'tool_use', id: 'c1', name: 'open_document', input: { source_id: 's', file_id: 'f' } },
    ]);
  });
});

describe('openai-compatible adapter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('maps the transcript to chat-completions messages', () => {
    expect(toWireMessages('SYS', turns)).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'Review it' },
      { role: 'assistant', content: 'Opening.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'open_document', arguments: '{"source_id":"s","file_id":"f"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'page text' },
    ]);
  });

  it('assembles streamed text and tool calls, and flags unparseable arguments', async () => {
    const chunks = [
      { model: 'private-llm', choices: [{ delta: { content: 'Let me ' } }] },
      { choices: [{ delta: { content: 'look.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'list_folder', arguments: '{"source' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '_id":"s1"}' } }, { index: 1, id: 'b', function: { name: 'open_document', arguments: '{"source_id": "s1", "file' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 11, completion_tokens: 7 } },
    ];
    // Split mid-line to exercise buffering across network reads.
    const sse = `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`;
    const pieces = [sse.slice(0, 37), sse.slice(37, 200), sse.slice(200)];
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(new ReadableStream({ start(c) { for (const p of pieces) c.enqueue(new TextEncoder().encode(p)); c.close(); } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAICompatProvider(
      { id: 'p', name: 'Private', kind: 'openai-compatible', model: 'private-llm', baseUrl: 'https://llm.internal.test/v1/', dataPolicy: '' }, 'k',
    );
    let streamed = '';
    const res = await provider.run({
      system: 'SYS', turns: [turns[0]], signal: new AbortController().signal, onText: (d) => { streamed += d; },
      tools: [{ name: 'list_folder', description: 'd', inputSchema: { type: 'object' } }],
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://llm.internal.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    expect(JSON.parse(init.body as string).tools[0]).toEqual({ type: 'function', function: { name: 'list_folder', description: 'd', parameters: { type: 'object' } } });
    expect(streamed).toBe('Let me look.');
    expect(res).toMatchObject({ text: 'Let me look.', stop: 'tool_use', servedModel: 'private-llm', usage: { inputTokens: 11, outputTokens: 7 } });
    expect(res.toolCalls[0]).toEqual({ id: 'a', name: 'list_folder', input: { source_id: 's1' } });
    expect(res.toolCalls[1]).toEqual({ id: 'b', name: 'open_document', input: { INVALID_JSON: '{"source_id": "s1", "file' } });
  });

  it('surfaces HTTP errors with the endpoint name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('model not loaded', { status: 503 })));
    const provider = new OpenAICompatProvider({ id: 'p', name: 'Private', kind: 'openai-compatible', model: 'm', baseUrl: 'http://x/v1', dataPolicy: '' }, null);
    await expect(provider.run({ system: '', turns: [], tools: [], signal: new AbortController().signal, onText: () => {} })).rejects.toThrow(/Private returned 503: model not loaded/);
  });
});
