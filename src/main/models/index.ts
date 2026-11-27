import type { ModelProfile } from '../../shared/types';
import type { SecretStore } from '../secrets';
import { AnthropicProvider, describeAnthropicError } from './anthropic';
import { OpenAICompatError, OpenAICompatProvider } from './openaiCompat';
import type { ModelProvider } from './types';

export const modelKeyName = (profileId: string) => `model:${profileId}:apiKey`;

export function createModelProvider(profile: ModelProfile, secrets: SecretStore): ModelProvider {
  const apiKey = secrets.get(modelKeyName(profile.id));
  switch (profile.kind) {
    case 'anthropic': return new AnthropicProvider(profile, apiKey);
    case 'openai-compatible': return new OpenAICompatProvider(profile, apiKey);
  }
}

export function describeModelError(err: unknown): string {
  const anthropic = describeAnthropicError(err);
  if (anthropic) return anthropic;
  if (err instanceof OpenAICompatError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

export type { ModelProvider } from './types';
