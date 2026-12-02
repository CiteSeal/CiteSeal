import { describe, expect, it, vi } from 'vitest';
import { compareWords, differenceNote, layoutText, wordsOf } from '../src/main/forensics/format';
import type { ScanWord } from '../src/shared/types';

/** A line of words of equal size, each word one unit of width per character, starting at x. */
function line(y: number, x: number, words: string[], height = 0.02, gap = 0.01): ScanWord[] {
  const out: ScanWord[] = [];
  let at = x;
  for (const text of words) {
    const w = text.length * 0.01;
    out.push({ text, x0: at, y0: y, x1: at + w, y1: y + height });
    at += w + gap;
  }
  return out;
}

describe('layoutText', () => {
  it('marks large lines, indents, blank space and column gaps', () => {
    const text = layoutText([
      line(0.05, 0.1, ['MEMORANDUM'], 0.04),
      line(0.15, 0.1, ['To:', 'Committee']),
      line(0.18, 0.2, ['indented', 'line']),
      [...line(0.21, 0.1, ['Name']), ...line(0.21, 0.5, ['Amount'])],
    ]);
    const rows = text.split('\n');
    expect(rows[0]).toBe('[large] MEMORANDUM');
    expect(rows[1]).toBe('');
    expect(rows[2].trimStart()).toBe('To: Committee');
    expect(rows[3].length - rows[3].trimStart().length).toBeGreaterThan(rows[2].length - rows[2].trimStart().length);
    expect(rows[4]).toMatch(/Name {3,}Amount/);
  });

  it('does not put blank lines between the lines of a double-spaced page', () => {
    const text = layoutText([0.1, 0.15, 0.2, 0.25].map((y) => line(y, 0.1, ['double', 'spaced'])));
    expect(text.split('\n')).toHaveLength(4);
  });
});

describe('word check', () => {
  it('ignores Markdown, tables, stamps and checkboxes', () => {
    const md =
      '# Memorandum\n\n| Name | Amount |\n| --- | --- |\n| Smith | $1,200 |\n\n- [x] **Approved**\n\n[stamp: "DX 2"]';
    expect(wordsOf(md, true)).toEqual(['Memorandum', 'Name', 'Amount', 'Smith', '1', '200', 'Approved', 'DX', '2']);
  });

  it('finds words the model added and words it left out, in order', () => {
    const source = wordsOf('The commitee met on March 3 to discuss the rating', false);
    const made = wordsOf('The Committee met on March 3, 2012 to discuss the rating', true);
    const diff = compareWords(source, made);
    expect(diff).toEqual({ added: ['Committee', '2012'], missing: ['commitee'] });
    expect(differenceNote(diff)).toBe(
      '[Check: the model\'s version of this page differs from the OCR text. It added "Committee", "2012" and left out "commitee".]',
    );
  });

  it('finds nothing when only the formatting changed', () => {
    const source = wordsOf('MEMORANDUM\nTo: Admissions Committee\nRe: the personal rating', false);
    const made = wordsOf('# MEMORANDUM\n\n**To:** Admissions Committee  \n**Re:** the personal rating', true);
    expect(compareWords(source, made)).toEqual({ added: [], missing: [] });
  });
});

describe('formatting without thinking', () => {
  const sse = (text: string) =>
    new Response(
      `data: ${JSON.stringify({ model: 'm', choices: [{ index: 0, delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  const profile = (id: string, baseUrl: string) => ({
    id,
    name: id,
    kind: 'openai-compatible' as const,
    model: 'm',
    baseUrl,
    dataPolicy: '',
  });
  const req = (thinking?: 'off' | 'low' | 'medium' | 'high') => ({
    system: 's',
    turns: [],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
    ...(thinking ? { thinking } : {}),
  });

  it('sends each provider its own setting, only when asked', async () => {
    const { OpenAICompatProvider } = await import('../src/main/models/openaiCompat');
    const { PROVIDER_PRESETS } = await import('../src/shared/providers');
    const url = (id: string) =>
      PROVIDER_PRESETS.find((p) => p.id === id)!.baseUrl ??
      PROVIDER_PRESETS.find((p) => p.id === id)!.regions![0].baseUrl;
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return sse('ok');
    });
    try {
      for (const id of ['deepseek', 'qwen', 'openrouter'])
        await new OpenAICompatProvider(profile(`p-${id}`, url(id)), 'k').run(req('off'));
      await new OpenAICompatProvider(profile('p-plain', url('deepseek')), 'k').run(req());
    } finally {
      vi.unstubAllGlobals();
    }
    expect(bodies[0].thinking).toEqual({ type: 'disabled' });
    expect(bodies[1].enable_thinking).toBe(false);
    expect(bodies[2].reasoning).toEqual({ enabled: false });
    expect(bodies[3]).not.toHaveProperty('thinking');
  });

  it('asks again without the setting when the provider refuses it, and does not send it again', async () => {
    const { OpenAICompatProvider } = await import('../src/main/models/openaiCompat');
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      return 'reasoning_effort' in body
        ? new Response('{"error":"Unrecognized request argument: reasoning_effort"}', { status: 400 })
        : sse('formatted');
    });
    try {
      const p = new OpenAICompatProvider(profile('p-openai', 'https://api.openai.com/v1'), 'k');
      expect((await p.run(req('off'))).text).toBe('formatted');
      await p.run(req('off'));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(bodies.map((b) => 'reasoning_effort' in b)).toEqual([true, false, false]);
  });

  it('sends an effort level where the provider takes one, and nothing where it only has on and off', async () => {
    const { OpenAICompatProvider } = await import('../src/main/models/openaiCompat');
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return sse('ok');
    });
    try {
      await new OpenAICompatProvider(profile('lv-deepinfra', 'https://api.deepinfra.com/v1/openai'), 'k').run(
        req('medium'),
      );
      await new OpenAICompatProvider(profile('lv-openrouter', 'https://openrouter.ai/api/v1'), 'k').run(req('high'));
      await new OpenAICompatProvider(profile('lv-deepseek', 'https://api.deepseek.com'), 'k').run(req('high'));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(bodies[0].reasoning_effort).toBe('medium');
    expect(bodies[1].reasoning).toEqual({ effort: 'high' });
    expect(bodies[2]).toMatchObject({ thinking: { type: 'enabled' }, reasoning_effort: 'high' });
  });

  it('offers each model only the levels it takes, and fits a chosen level to them', async () => {
    const { thinkingStops, fitThinking, thinkingParams } = await import('../src/shared/providers');
    const at = (baseUrl: string, model: string) => ({ kind: 'openai-compatible' as const, baseUrl, model });
    const levels = (p: Parameters<typeof thinkingStops>[0]) => thinkingStops(p).map((s) => s.level);
    const claude = (model: string) => ({ kind: 'anthropic' as const, model });
    expect(levels(claude('claude-opus-5-5'))).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(levels(claude('claude-sonnet-5-5'))).toEqual(['off', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(fitThinking(claude('claude-opus-5-5'), 'off')).toBe('low');
    const groq = 'https://api.groq.com/openai/v1';
    expect(levels(at(groq, 'openai/gpt-oss-120b'))).toEqual(['low', 'medium', 'high']);
    expect(fitThinking(at(groq, 'openai/gpt-oss-120b'), 'max')).toBe('high');
    expect(levels(at('https://api.deepseek.com', 'deepseek-v4-pro'))).toEqual(['off', 'low', 'high', 'max']);
    expect(fitThinking(at('https://api.deepseek.com', 'deepseek-v4-pro'), 'medium')).toBe('low');
    expect(thinkingStops(at('https://api.z.ai/api/paas/v4', 'glm-5.3'))).toEqual([
      { level: 'high', label: 'Always on' },
    ]);
    expect(thinkingParams(at('https://api.z.ai/api/paas/v4', 'glm-5.3'), 'off')).toEqual({});
    const qwen = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
    expect(levels(at(qwen, 'qwen3.8-flash'))).toEqual(['off', 'low', 'medium', 'high']);
    expect(thinkingParams(at(qwen, 'qwen3.8-flash'), 'low')).toEqual({ enable_thinking: true, thinking_budget: 2048 });
    expect(thinkingParams(at(qwen, 'qwen3.8-flash'), 'high')).toEqual({ enable_thinking: true });
    // A model takes its maker's levels on any host.
    const token = 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1';
    expect(levels(at(token, 'deepseek-v4.1-flash-1017'))).toEqual(['off', 'low', 'high', 'max']);
    expect(thinkingParams(at(token, 'deepseek-v4.1-flash-1017'), 'max')).toEqual({
      enable_thinking: true,
      reasoning_effort: 'max',
    });
    expect(thinkingParams(at(token, 'deepseek-v4.1-flash-1017'), 'off')).toEqual({ enable_thinking: false });
    expect(levels(at('https://api.deepinfra.com/v1/openai', 'deepseek-ai/DeepSeek-V4-Pro'))).toEqual([
      'off',
      'low',
      'high',
      'max',
    ]);
    expect(levels(at(token, 'kimi-k2-thinking'))).toEqual(['high']);
    expect(levels(at(groq, 'moonshotai/kimi-k2-instruct'))).toEqual(['off']);
    expect(thinkingStops(at('https://api.z.ai/api/paas/v4', 'glm-4.6')).map((s) => s.label)).toEqual(['Off', 'High']);
    expect(thinkingStops(at('https://api.moonshot.ai/v1', 'kimi-k3')).map((s) => s.level)).toEqual([
      'low',
      'high',
      'max',
    ]);
    expect(thinkingParams(at('https://api.moonshot.ai/v1', 'kimi-k3'), 'max')).toEqual({ reasoning_effort: 'max' });
  });

  it('keeps the thinking text the provider streams', async () => {
    const { OpenAICompatProvider } = await import('../src/main/models/openaiCompat');
    const chunk = (delta: object) => `data: ${JSON.stringify({ model: 'm', choices: [{ index: 0, delta }] })}\n\n`;
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          chunk({ reasoning_content: 'First, ' }) +
            chunk({ reasoning: 'then.' }) +
            chunk({ content: 'Answer' }) +
            'data: [DONE]\n\n',
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
    );
    try {
      const res = await new OpenAICompatProvider(profile('rs', 'https://api.deepseek.com'), 'k').run(req());
      expect(res.text).toBe('Answer');
      expect(res.reasoning).toBe('First, then.');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
