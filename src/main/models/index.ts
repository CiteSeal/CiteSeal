import { errorText } from '../../shared/text';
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
  if (err instanceof OpenAICompatError) {
    // The endpoint's own words follow, but the usual cause is said first, in plain terms.
    if (err.status === 401 || err.status === 403) {
      return `The endpoint refused the API key (${err.status}). Check or re-enter the key for this model under Settings › AI models. Its reply: ${err.message.replace(/^.*? returned \d+: /, '').slice(0, 200)}`;
    }
    return err.message;
  }
  return errorText(err);
}

export type { ModelProvider } from './types';
