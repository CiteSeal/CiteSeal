import { describe, expect, it } from 'vitest';
import { compactAt } from '../src/main/agent/compact';
import { assumedContext, contextKey } from '../src/shared/context';
import type { ModelProfile } from '../src/shared/types';

const profile = (model: string, kind: ModelProfile['kind'] = 'openai-compatible'): ModelProfile => ({
  id: 'm',
  name: 'm',
  kind,
  model,
  baseUrl: 'https://host/v1',
  dataPolicy: '',
});

describe('assumedContext', () => {
  it.each([
    ['claude-fable-5-2', 1_000_000],
    ['claude-opus-5-5', 1_000_000],
    ['claude-sonnet-4-6', 1_000_000],
    ['claude-haiku-5-5', 1_000_000],
    ['claude-opus-4-5', 200_000],
    ['claude-opus-4-20250514', 200_000],
    ['claude-haiku-4-5', 200_000],
    ['claude-3-5-sonnet-latest', 200_000],
    ['deepseek-ai/DeepSeek-V3.1', 128_000],
    ['deepseek-reasoner', 128_000],
    ['Qwen/Qwen3-Coder-480B-A35B-Instruct', 256_000],
    ['qwen3-235b-a22b', 256_000],
    ['qwen-plus', 1_000_000],
    ['qwen2.5-72b-instruct', 128_000],
    ['glm-4.6', 200_000],
    ['glm-4.5-air', 128_000],
    ['zai-org/GLM-5', 200_000],
    ['kimi-k2-0905-preview', 256_000],
    ['moonshotai/Kimi-K2-Thinking', 256_000],
    ['openai/gpt-oss-120b', 128_000],
    ['llama-3.3-70b', 128_000],
  ])('%s', (model, expected) => expect(assumedContext(model)).toBe(expected));

  it('knows nothing about an unfamiliar model', () => expect(assumedContext('acme-chat-7b')).toBeUndefined());
});

describe('compactAt', () => {
  it('summarizes at 70% of the window', () => {
    expect(compactAt(profile('glm-4.6'))).toBe(140_000);
    expect(compactAt(profile('deepseek-chat'))).toBe(89_600);
  });
  it('caps a very long window', () => expect(compactAt(profile('claude-fable-5-2', 'anthropic'))).toBe(400_000));
  it('uses 90,000 when nothing is known', () => expect(compactAt(profile('acme-chat-7b'))).toBe(90_000));
  it('prefers what the provider reported over the assumption', () => {
    const p = profile('deepseek-chat');
    expect(compactAt(p, { [contextKey(p)]: 32_768 })).toBe(22_937);
    expect(compactAt(p, { [contextKey({ ...p, baseUrl: 'https://other/v1' })]: 32_768 })).toBe(89_600);
  });
});
