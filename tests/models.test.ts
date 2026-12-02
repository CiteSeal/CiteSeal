import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { describeModelError, DROPPED_CONNECTION_MESSAGE, isDroppedConnection } from '../src/main/models';
import { toAnthropicMessages } from '../src/main/models/anthropic';
import {
  BUSY_RETRY,
  listAnthropicModelInfo,
  OpenAICompatProvider,
  retryAfterMs,
  toWireMessages,
} from '../src/main/models/openaiCompat';
import type { ModelTurn as Turn } from '../src/main/models/types';

const turns: Turn[] = [
  { role: 'user', text: 'Review it', by: 'm', at: '' },
  {
    role: 'assistant',
    text: 'Opening.',
    toolCalls: [{ id: 'c1', name: 'open_document', input: { source_id: 's', file_id: 'f' } }],
    profileId: 'p_claude',
    model: 'claude-opus-5-5',
    at: '',
    raw: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: 'Opening.' },
      { type: 'tool_use', id: 'c1', name: 'open_document', input: { source_id: 's', file_id: 'f' } },
    ],
  },
  { role: 'tool', results: [{ id: 'c1', name: 'open_document', content: 'page text', isError: false }] },
];

describe('anthropic message mapping', () => {
  it('replays native content for the same profile', () => {
    const msgs = toAnthropicMessages(turns, 'p_claude');
    expect(msgs[1].content).toBe(turns[1].role === 'assistant' ? turns[1].raw : null);
    expect(msgs[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'page text', is_error: false }],
    });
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
      {
        role: 'assistant',
        content: 'Opening.',
        tool_calls: [
          {
            id: 'c1',
            type: 'function',
            function: { name: 'open_document', arguments: '{"source_id":"s","file_id":"f"}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'c1', content: 'page text' },
    ]);
  });

  it('assembles streamed text and tool calls, and flags unparseable arguments', async () => {
    const chunks = [
      { model: 'private-llm', choices: [{ delta: { content: 'Let me ' } }] },
      { choices: [{ delta: { content: 'look.' } }] },
      {
        choices: [
          { delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'list_folder', arguments: '{"source' } }] } },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { arguments: '_id":"s1"}' } },
                { index: 1, id: 'b', function: { name: 'open_document', arguments: '{"source_id": "s1", "file' } },
              ],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 11, completion_tokens: 7 } },
    ];
    // Split mid-line to exercise buffering across network reads.
    const sse = `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`;
    const pieces = [sse.slice(0, 37), sse.slice(37, 200), sse.slice(200)];
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(
          new ReadableStream({
            start(c) {
              for (const p of pieces) c.enqueue(new TextEncoder().encode(p));
              c.close();
            },
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAICompatProvider(
      {
        id: 'p',
        name: 'Private',
        kind: 'openai-compatible',
        model: 'private-llm',
        baseUrl: 'https://llm.internal.test/v1/',
        dataPolicy: '',
      },
      'k',
    );
    let streamed = '';
    const res = await provider.run({
      system: 'SYS',
      turns: [turns[0]],
      signal: new AbortController().signal,
      onText: (d) => {
        streamed += d;
      },
      tools: [{ name: 'list_folder', description: 'd', inputSchema: { type: 'object' } }],
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://llm.internal.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    expect(JSON.parse(init.body as string).tools[0]).toEqual({
      type: 'function',
      function: { name: 'list_folder', description: 'd', parameters: { type: 'object' } },
    });
    expect(streamed).toBe('Let me look.');
    expect(res).toMatchObject({
      text: 'Let me look.',
      stop: 'tool_use',
      servedModel: 'private-llm',
      usage: { inputTokens: 11, outputTokens: 7 },
    });
    expect(res.toolCalls[0]).toEqual({ id: 'a', name: 'list_folder', input: { source_id: 's1' } });
    expect(res.toolCalls[1]).toEqual({
      id: 'b',
      name: 'open_document',
      input: { INVALID_JSON: '{"source_id": "s1", "file' },
    });
  });

  it('surfaces HTTP errors with the endpoint name, once asking again while it stays busy has not helped', async () => {
    const waited: number[] = [];
    vi.spyOn(BUSY_RETRY, 'sleep').mockImplementation(async (ms) => {
      waited.push(ms);
    });
    const fetchMock = vi.fn(async () => new Response('model not loaded', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const provider = new OpenAICompatProvider(
      { id: 'p', name: 'Private', kind: 'openai-compatible', model: 'm', baseUrl: 'http://x/v1', dataPolicy: '' },
      null,
    );
    await expect(
      provider.run({ system: '', turns: [], tools: [], signal: new AbortController().signal, onText: () => {} }),
    ).rejects.toThrow(/Private returned 503: model not loaded/);
    expect(waited).toEqual(BUSY_RETRY.waits);
    expect(fetchMock).toHaveBeenCalledTimes(BUSY_RETRY.waits.length + 1);
    vi.restoreAllMocks();
  });

  it('waits out a rate limit, as long as the provider asks, and carries on', async () => {
    const waited: number[] = [];
    vi.spyOn(BUSY_RETRY, 'sleep').mockImplementation(async (ms) => {
      waited.push(ms);
    });
    const ok = `data: ${JSON.stringify({ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`;
    const answers = [
      () => new Response('{"error":{"code":"1302","message":"Rate limit reached for requests"}}', { status: 429 }),
      () => new Response('slow down', { status: 429, headers: { 'Retry-After': '7' } }),
      () => new Response(ok, { status: 200 }),
    ];
    const fetchMock = vi.fn(async () => answers.shift()!());
    vi.stubGlobal('fetch', fetchMock);
    const provider = new OpenAICompatProvider(
      { id: 'p', name: 'Z', kind: 'openai-compatible', model: 'm', baseUrl: 'http://x/v1', dataPolicy: '' },
      null,
    );
    const res = await provider.run({
      system: '',
      turns: [],
      tools: [],
      signal: new AbortController().signal,
      onText: () => {},
    });
    expect(res.text).toBe('Done.');
    expect(waited).toEqual([BUSY_RETRY.waits[0], 7000]);
    // A provider asking for longer than is worth waiting, or a request already stopped, is not waited on.
    expect(retryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('Wed, 21 Oct 2015 07:27:30 GMT'))).toBe(30_000);
    answers.push(() => new Response('later', { status: 429, headers: { 'Retry-After': '3600' } }));
    await expect(
      provider.run({ system: '', turns: [], tools: [], signal: new AbortController().signal, onText: () => {} }),
    ).rejects.toThrow(/Z returned 429/);
    const stopped = new AbortController();
    stopped.abort();
    answers.push(() => new Response('busy', { status: 429 }));
    await expect(
      provider.run({ system: '', turns: [], tools: [], signal: stopped.signal, onText: () => {} }),
    ).rejects.toThrow(/Z returned 429/);
    expect(waited).toHaveLength(2);
    vi.restoreAllMocks();
  });
});

describe('provider presets and model lookup', () => {
  it('lists model ids from an OpenAI-compatible endpoint, sending the key and stripping prefixes', async () => {
    const { listModels } = await import('../src/main/models/openaiCompat');
    let seen: { url: string; auth?: string } | null = null;
    const fake = (async (url: string, init?: RequestInit) => {
      seen = { url, auth: (init?.headers as Record<string, string>).Authorization };
      return new Response(
        JSON.stringify({ data: [{ id: 'models/b-model' }, { id: 'a-model' }, { id: 'a-model' }, { nope: 1 }] }),
      );
    }) as unknown as typeof fetch;
    expect(await listModels('https://host.example/v1/', 'k', fake)).toEqual(['a-model', 'b-model']);
    expect(seen).toEqual({ url: 'https://host.example/v1/models', auth: 'Bearer k' });
  });

  it('reports the status when the endpoint refuses', async () => {
    const { listModels } = await import('../src/main/models/openaiCompat');
    const fake = (async () => new Response('bad key', { status: 401 })) as unknown as typeof fetch;
    await expect(listModels('https://host.example/v1', null, fake)).rejects.toThrow(/401/);
  });

  it('asks OpenRouter for zero-retention hosts only when the profile says so', async () => {
    const body = async (zdrOnly?: boolean, baseUrl = 'https://openrouter.ai/api/v1') => {
      const fetchMock = vi.fn(
        async (_url: string, _init: RequestInit) => new Response('data: [DONE]\n\n', { status: 200 }),
      );
      vi.stubGlobal('fetch', fetchMock);
      const provider = new OpenAICompatProvider(
        { id: 'p', name: 'OpenRouter', kind: 'openai-compatible', model: 'qwen/x', baseUrl, dataPolicy: '', zdrOnly },
        'k',
      );
      await provider.run({ system: '', turns: [], tools: [], signal: new AbortController().signal, onText: () => {} });
      return JSON.parse(fetchMock.mock.calls[0][1].body as string) as { provider?: unknown; store?: unknown };
    };
    expect((await body(true)).provider).toEqual({ data_collection: 'deny', zdr: true });
    // Without the switch, hosts that store or train on data are still ruled out.
    expect((await body()).provider).toEqual({ data_collection: 'deny' });
    // Each provider gets only the settings it understands: others refuse unknown fields.
    expect(await body(true, 'https://api.openai.com/v1')).toMatchObject({ store: false });
    expect(await body(true, 'https://api.openai.com/v1')).not.toHaveProperty('provider');
    const groq = await body(true, 'https://api.groq.com/openai/v1');
    expect(groq).not.toHaveProperty('provider');
    expect(groq).not.toHaveProperty('store');
  });

  it('lists zero-retention hosts first, then US frontier models, Europe, Chinese model makers, own hardware', async () => {
    const { PROVIDER_PRESETS, TIERS, regionOf, zdrOf } = await import('../src/shared/providers');
    const tierOf = (id: string) => PROVIDER_PRESETS.find((p) => p.id === id)!.tier;
    expect(TIERS.map((t) => t.id)).toEqual(['zdr', 'frontier', 'eu', 'china', 'own']);
    expect(PROVIDER_PRESETS.filter((p) => p.tier === 'zdr').map((p) => p.id)).toEqual([
      'fireworks',
      'cerebras',
      'deepinfra',
      'groq',
      'together',
      'openrouter',
    ]);
    for (const p of PROVIDER_PRESETS.filter((x) => x.tier === 'zdr')) expect(['default', 'setting']).toContain(p.zdr);
    expect(['anthropic', 'openai', 'gemini', 'azure-openai'].map(tierOf)).toEqual([
      'frontier',
      'frontier',
      'frontier',
      'frontier',
    ]);
    expect(tierOf('mistral')).toBe('eu');
    expect(['zai', 'zai-coding', 'qwen', 'qwen-token', 'deepseek', 'moonshot'].map(tierOf)).toEqual(
      Array(6).fill('china'),
    );
    // The flag follows the region the address belongs to, and nothing private gets one.
    expect(
      regionOf({ kind: 'openai-compatible', baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1' }),
    ).toBe('US');
    expect(
      regionOf({ kind: 'openai-compatible', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' }),
    ).toBe('SG');
    expect(regionOf({ kind: 'openai-compatible', baseUrl: 'https://api.mistral.ai/v1' })).toBe('EU');
    expect(regionOf({ kind: 'anthropic' })).toBe('US');
    expect(regionOf({ kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1' })).toBeUndefined();
    expect(zdrOf({ kind: 'openai-compatible', baseUrl: 'https://api.fireworks.ai/inference/v1' })).toBe('default');
    expect(zdrOf({ kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com' })).toBeUndefined();
  });

  it('classifies where a profile sends data, and says so for every preset', async () => {
    const { PROVIDER_PRESETS, accessOf } = await import('../src/shared/providers');
    for (const p of PROVIDER_PRESETS) {
      expect(p.policy.length).toBeGreaterThan(20);
      if (p.access === 'public') expect(p.termsUrl).toMatch(/^https:\/\//);
    }
    const compat = (baseUrl: string) => accessOf({ kind: 'openai-compatible', baseUrl });
    expect(compat('http://localhost:11434/v1')).toBe('private');
    expect(compat('http://10.2.3.4:8000/v1')).toBe('private');
    expect(compat('https://api.z.ai/api/coding/paas/v4')).toBe('public');
    expect(compat('https://openrouter.ai/api/v1')).toBe('public');
    // An address the app has never heard of is not assumed to be safe.
    expect(compat('https://llm.example.com/v1')).toBe('unknown');
    expect(accessOf({ kind: 'anthropic' })).toBe('public');
  });

  it('counts what a model call discloses', async () => {
    const { disclosure } = await import('../src/main/agent/loop');
    const d = disclosure(
      'SYS',
      [
        { role: 'user', text: 'hello', memberId: 'm', at: '' },
        {
          role: 'tool',
          results: [
            { id: 't1', name: 'open_document', content: '{"evidence_id":"ev_0123456789abcdef"}\ntext', isError: false },
            {
              id: 't2',
              name: 'compare_documents',
              content: '{"a":{"evidence_id":"ev_aaaaaaaaaaaaaaaa"},"b":{"evidence_id":"ev_0123456789abcdef"}}',
              isError: false,
            },
          ],
        },
      ] as never,
      new Map([['ev_bbbbbbbbbbbbbbbb#@6', {}]]),
    );
    expect(d.evidenceSent).toEqual(['ev_0123456789abcdef', 'ev_aaaaaaaaaaaaaaaa']);
    expect(d.picturesSent).toEqual(['ev_bbbbbbbbbbbbbbbb']);
    expect(d.charsSent).toBeGreaterThan(100);
  });

  it('knows when a hosted model has no key to call with', async () => {
    const { missingKey, usableModel } = await import('../src/shared/providers');
    const qwen = {
      kind: 'openai-compatible' as const,
      baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
    };
    expect(missingKey(qwen)).toBe(true);
    expect(missingKey({ ...qwen, hasKey: true })).toBe(false);
    expect(usableModel(qwen)).toBe(false);
    // A model on this computer needs none, and Claude may take its key from the environment.
    expect(missingKey({ kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1' })).toBe(false);
    expect(missingKey({ kind: 'anthropic' })).toBe(false);
    expect(usableModel({ kind: 'anthropic' })).toBe(false);
    expect(usableModel({ kind: 'anthropic', hasKey: true })).toBe(true);
  });

  it('every preset has a usable address', async () => {
    const { PROVIDER_PRESETS } = await import('../src/shared/providers');
    const ids = PROVIDER_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PROVIDER_PRESETS) {
      for (const url of [p.baseUrl, ...(p.regions ?? []).map((r) => r.baseUrl)]) {
        if (url) expect(url).toMatch(/^https?:\/\/[^\s]+[^/]$/);
      }
      if (p.kind === 'openai-compatible' && p.id !== 'custom') expect(p.baseUrl ?? p.regions?.[0].baseUrl).toBeTruthy();
    }
  });
});

describe('reading context windows from model lists', () => {
  it('takes the figure each provider names it by', async () => {
    const { listModels } = await import('../src/main/models/openaiCompat');
    const fake = (async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'or', context_length: 262144 },
            { id: 'groq', context_window: 131072 },
            { id: 'mistral', max_context_length: 32768 },
            { id: 'vllm', max_model_len: 65536 },
            { id: 'deepinfra', metadata: { context_length: 163840 } },
            { id: 'routed', top_provider: { context_length: 200000 } },
            { id: 'silent' },
            { id: 'odd', context_length: 'big' },
          ],
        }),
      )) as unknown as typeof fetch;
    const got: Record<string, number> = {};
    await listModels('https://host/v1', null, fake, {
      window: (id, n) => {
        got[id] = n;
      },
    });
    expect(got).toEqual({ or: 262144, groq: 131072, mistral: 32768, vllm: 65536, deepinfra: 163840, routed: 200000 });
  });
  it("reads Anthropic's max_input_tokens", async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({ data: [{ id: 'claude-opus-5-5', max_input_tokens: 1000000 }] }),
      )) as unknown as typeof fetch;
    expect(await listAnthropicModelInfo(undefined, 'k', fetchImpl)).toEqual([
      { id: 'claude-opus-5-5', window: 1000000 },
    ]);
  });
});

describe('listing Claude models', () => {
  it('keeps the names Anthropic gives them, in its order', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }, { id: 'claude-x' }, { id: '' }],
          }),
        ),
    ) as unknown as typeof fetch;
    expect(await listAnthropicModelInfo(undefined, 'k', fetchImpl)).toEqual([
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-x' },
    ]);
    expect((fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][0]).toBe(
      'https://api.anthropic.com/v1/models?limit=100',
    );
  });
});

describe('a model whose thinking is not read', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('passes none of it on and keeps only its length and hash, while the answer comes through as usual', async () => {
    const enc = new TextEncoder();
    const lines = [
      { choices: [{ delta: { reasoning: 'rt1.0.RAa+xvU/I4kLPmKy' } }] },
      { choices: [{ delta: { reasoning: 'bGqwArWTYP80FCCOYPg43S' } }] },
      { choices: [{ delta: { content: 'The answer.' }, finish_reason: 'stop' }] },
    ];
    const body = () =>
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const l of lines) c.enqueue(enc.encode(`data: ${JSON.stringify(l)}\n\n`));
          c.enqueue(enc.encode('data: [DONE]\n\n'));
          c.close();
        },
      });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body(), { status: 200 })),
    );
    const profile = {
      id: 'p',
      name: 'SubQ',
      kind: 'openai-compatible' as const,
      model: 'm',
      baseUrl: 'http://x/v1',
      dataPolicy: '',
    };
    const thoughts: string[] = [];
    const ask = (p: typeof profile & { skipReasoning?: boolean }) =>
      new OpenAICompatProvider(p, null).run({
        system: '',
        turns: [],
        tools: [],
        signal: new AbortController().signal,
        onText: () => {},
        onReasoning: (d) => thoughts.push(d),
      });

    const skipped = await ask({ ...profile, skipReasoning: true });
    expect(thoughts).toEqual([]);
    expect(skipped.text).toBe('The answer.');
    expect(skipped.reasoning).toBeUndefined();
    const all = 'rt1.0.RAa+xvU/I4kLPmKybGqwArWTYP80FCCOYPg43S';
    expect(skipped.reasoningSkipped).toEqual({
      chars: all.length,
      sha256: createHash('sha256').update(all).digest('hex'),
    });

    // Without the setting, the same thinking is read as before.
    const read = await ask(profile);
    expect(read.reasoning).toBe(all);
    expect(read.reasoningSkipped).toBeUndefined();
    expect(thoughts.join('')).toBe(all);
  });
});

describe('a dropped connection', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is told apart from a refusal by the service, through the cause Node gives', async () => {
    const socket = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' });
    expect(isDroppedConnection(new TypeError('terminated', { cause: socket }))).toBe(true);
    expect(isDroppedConnection(new TypeError('terminated'))).toBe(true);
    const reset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    expect(isDroppedConnection(new TypeError('fetch failed', { cause: reset }))).toBe(true);
    expect(isDroppedConnection(new Anthropic.APIConnectionError({ message: 'Connection error.' }))).toBe(true);
    expect(isDroppedConnection(new Anthropic.APIUserAbortError())).toBe(false);
    expect(isDroppedConnection(new DOMException('This operation was aborted', 'AbortError'))).toBe(false);
    expect(isDroppedConnection(new Error('Private returned 503: model not loaded'))).toBe(false);
    expect(isDroppedConnection('terminated')).toBe(false);
  });

  it('is described in plain words, not as "terminated"', async () => {
    expect(describeModelError(new TypeError('terminated'))).toBe(DROPPED_CONNECTION_MESSAGE);
    expect(DROPPED_CONNECTION_MESSAGE).toMatch(/connection .* dropped/);
  });

  it('cuts off a streamed answer with the error Node gives, so the loop can send it again', async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Half"}}]}\n\n'));
        c.error(new TypeError('terminated', { cause: Object.assign(new Error('closed'), { code: 'UND_ERR_SOCKET' }) }));
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { status: 200 })),
    );
    const provider = new OpenAICompatProvider(
      { id: 'p', name: 'Private', kind: 'openai-compatible', model: 'm', baseUrl: 'http://x/v1', dataPolicy: '' },
      null,
    );
    const err = await provider
      .run({ system: '', turns: [], tools: [], signal: new AbortController().signal, onText: () => {} })
      .catch((e: unknown) => e);
    expect(isDroppedConnection(err)).toBe(true);
  });
});
