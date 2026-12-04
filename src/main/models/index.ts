import Anthropic from '@anthropic-ai/sdk';
import { errorText } from '../../shared/text';
import type { ModelProfile } from '../../shared/types';
import type { SecretStore } from '../secrets';
import { AnthropicProvider, describeAnthropicError } from './anthropic';
import { OpenAICompatError, OpenAICompatProvider } from './openaiCompat';
import { isInputRefused } from './refusal';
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

/** Error codes Node and its fetch give when the network or the other side closed the connection, or it never opened. */
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

/**
 * Whether a model call failed because the connection dropped, or could not be made, rather than because the
 * model's service refused it. Node's fetch says only "terminated" when a response is cut off partway, and
 * "fetch failed" when it cannot connect; the reason is in the error's cause.
 */
export function isDroppedConnection(err: unknown): boolean {
  if (err instanceof Anthropic.APIUserAbortError) return false;
  if (err instanceof Anthropic.APIConnectionError) return true;
  let e: unknown = err;
  for (let depth = 0; e instanceof Error && depth < 5; depth++, e = e.cause) {
    if (e instanceof TypeError && (e.message === 'terminated' || e.message === 'fetch failed')) return true;
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && NETWORK_CODES.has(code)) return true;
  }
  return false;
}

/**
 * How long to wait before sending a model call again when its connection dropped: a moment for the network to
 * come back, as when the computer moves to another Wi-Fi network or a VPN reconnects. After the last wait the error stands.
 */
export const DROP_RETRY = {
  waits: [3_000, 10_000],
  sleep: (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const t = setTimeout(resolve, ms);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          resolve();
        },
        { once: true },
      );
    }),
};

export const DROPPED_CONNECTION_MESSAGE =
  "The connection to the model's service dropped before its answer was complete, and sending it again did not get through. Check the network connection, then send a follow-up to carry on: the steps already taken are kept.";

export function describeModelError(err: unknown): string {
  if (isDroppedConnection(err)) return DROPPED_CONNECTION_MESSAGE;
  if (err instanceof Error && err.name === 'TimeoutError')
    return 'The model did not answer in time, so the request was given up. Try again, or choose another model.';
  if (err instanceof Error && err.name === 'AbortError')
    return 'The request to the model was cancelled before it answered.';
  if (isInputRefused(err))
    return `${err.message} The provider screened the text before the model read it, so sending the same text to this model is refused again. Another model, from another provider, may read it.`;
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
export { InputRefusedError, isInputRefused } from './refusal';
