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
    const md = '# Memorandum\n\n| Name | Amount |\n| --- | --- |\n| Smith | $1,200 |\n\n- [x] **Approved**\n\n[stamp: "DX 2"]';
    expect(wordsOf(md, true)).toEqual(['Memorandum', 'Name', 'Amount', 'Smith', '1', '200', 'Approved', 'DX', '2']);
  });

  it('finds words the model added and words it left out, in order', () => {
    const source = wordsOf('The commitee met on March 3 to discuss the rating', false);
    const made = wordsOf('The Committee met on March 3, 2012 to discuss the rating', true);
    const diff = compareWords(source, made);
    expect(diff).toEqual({ added: ['Committee', '2012'], missing: ['commitee'] });
    expect(differenceNote(diff)).toBe('[Check: the model\'s version of this page differs from the OCR text. It added "Committee", "2012" and left out "commitee".]');
  });

  it('finds nothing when only the formatting changed', () => {
    const source = wordsOf('MEMORANDUM\nTo: Admissions Committee\nRe: the personal rating', false);
    const made = wordsOf('# MEMORANDUM\n\n**To:** Admissions Committee  \n**Re:** the personal rating', true);
    expect(compareWords(source, made)).toEqual({ added: [], missing: [] });
  });
});

describe('formatting without thinking', () => {
  const sse = (text: string) => new Response(
    `data: ${JSON.stringify({ model: 'm', choices: [{ index: 0, delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
  const profile = (id: string, baseUrl: string) => ({ id, name: id, kind: 'openai-compatible' as const, model: 'm', baseUrl, dataPolicy: '' });
  const req = (thinking?: 'off') => ({ system: 's', turns: [], tools: [], signal: new AbortController().signal, onText: () => {}, ...(thinking ? { thinking } : {}) });

  it('sends each provider its own setting, only when asked', async () => {
    const { OpenAICompatProvider } = await import('../src/main/models/openaiCompat');
    const { PROVIDER_PRESETS } = await import('../src/shared/providers');
    const url = (id: string) => PROVIDER_PRESETS.find((p) => p.id === id)!.baseUrl ?? PROVIDER_PRESETS.find((p) => p.id === id)!.regions![0].baseUrl;
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return sse('ok'); });
    try {
      for (const id of ['deepseek', 'qwen', 'openrouter']) await new OpenAICompatProvider(profile(`p-${id}`, url(id)), 'k').run(req('off'));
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
      return 'reasoning_effort' in body ? new Response('{"error":"Unrecognized request argument: reasoning_effort"}', { status: 400 }) : sse('formatted');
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
});
