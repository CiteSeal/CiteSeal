import { describe, expect, it } from 'vitest';
import { compactAt } from '../src/main/agent/compact';
import { assumedContext, contextKey, contextSource, parseTokens } from '../src/shared/context';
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
    ['deepseek-chat', 128_000],
    ['deepseek-r1', 128_000],
    ['deepseek-v4-flash-0731', 500_000],
    ['deepseek-v4.1-flash', 500_000],
    ['deepseek-v4.1-flash-1017', 500_000],
    ['deepseek-v4-pro', 500_000],
    ['deepseek-ai/DeepSeek-V4.1-Flash-1017', 500_000],
    ['deepseek-flash', 500_000],
    ['deepseek-pro', 500_000],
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
  it('takes 128,000 tokens when nothing is known', () => expect(compactAt(profile('acme-chat-7b'))).toBe(89_600));
  it('prefers what the provider reported over the assumption', () => {
    const p = profile('deepseek-chat');
    expect(compactAt(p, { [contextKey(p)]: 32_768 })).toBe(22_937);
    expect(compactAt(p, { [contextKey({ ...p, baseUrl: 'https://other/v1' })]: 32_768 })).toBe(89_600);
  });
});

describe('a context size and summary level set on the profile', () => {
  it('follows the size set over what the provider listed and what the name suggests', () => {
    const p = { ...profile('deepseek-chat'), contextWindow: 64_000 };
    expect(contextSource(p, { [contextKey(p)]: 32_768 })).toEqual({ tokens: 64_000, from: 'set' });
    expect(compactAt(p, { [contextKey(p)]: 32_768 })).toBe(44_800);
    expect(contextSource(profile('deepseek-chat'), { [contextKey(p)]: 32_768 })).toEqual({
      tokens: 32_768,
      from: 'listed',
    });
    expect(contextSource(profile('deepseek-chat'))?.from).toBe('assumed');
    expect(contextSource(profile('acme-chat-7b'))).toBeUndefined();
  });

  it('summarizes at the share set, without the cap the default share has', () => {
    expect(compactAt({ ...profile('glm-4.6'), compactPercent: 50 })).toBe(100_000);
    expect(compactAt({ ...profile('claude-fable-5-2', 'anthropic'), compactPercent: 80 })).toBe(800_000);
    expect(compactAt({ ...profile('acme-chat-7b'), compactPercent: 50 })).toBe(64_000);
    expect(compactAt({ ...profile('acme-chat-7b'), contextWindow: 32_000, compactPercent: 90 })).toBe(28_800);
  });

  it('reads a size as people write it', () => {
    expect(['128000', '128,000', '128k', '128K', ' 1m ', '1.5m', '', 'lots'].map(parseTokens)).toEqual([
      128_000,
      128_000,
      128_000,
      128_000,
      1_000_000,
      1_500_000,
      undefined,
      NaN,
    ]);
  });
});
