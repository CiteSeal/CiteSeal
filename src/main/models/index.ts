import Anthropic from '@anthropic-ai/sdk';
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
    case 'anthropic':
      return new AnthropicProvider(profile, apiKey);
    case 'openai-compatible':
      return new OpenAICompatProvider(profile, apiKey);
  }
}

/**
 * Whether a model call failed because the conversation is longer than the model can take in. Every provider
 * words this its own way and few give it a code, so it is read from the status and the message.
 */
export function isContextOverflow(err: unknown): boolean {
  if (!(err instanceof Anthropic.APIError) && !(err instanceof OpenAICompatError)) return false;
  if (err.status === 413) return true;
  return /prompt is too long|input is too long|context[ _-]?(length|window|size)|maximum context|too many (input |prompt )?tokens|exceeds? [^.]{0,60}(tokens?|context)|reduce the length/i.test(
    err.message,
  );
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
