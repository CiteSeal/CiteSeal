import type { ModelProfile, ToolCall } from '../../shared/types';
import { privacyParams } from '../../shared/providers';
import { imageKey } from '../forensics/images';
import { thinkingParams } from '../../shared/providers';
import { sha256Hex } from '../util';
import { InputRefusedError, inputRefusalOf } from './refusal';
import { IMAGE_DROPPED, type ModelProvider, type ModelRequest, type ModelResponse, type ModelTurn } from './types';

/**
 * Adapter for any endpoint that speaks the OpenAI Chat Completions wire format:
 * Azure OpenAI, vLLM, Ollama, LM Studio, private gateways and the like.
 * Claude is never routed through this; it uses the Anthropic SDK adapter.
 */

type WirePart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type WireMessage =
  | { role: 'system' | 'user'; content: string | WirePart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export function toWireMessages(system: string, turns: ModelTurn[], images?: ModelRequest['images']): WireMessage[] {
  const out: WireMessage[] = [{ role: 'system', content: system }];
  for (const turn of turns) {
    if (turn.role === 'user') {
      out.push({ role: 'user', content: turn.text });
    } else if (turn.role === 'assistant') {
      if (!turn.text && turn.toolCalls.length === 0) continue;
      out.push({
        role: 'assistant',
        content: turn.text || null,
        ...(turn.toolCalls.length > 0
          ? {
              tool_calls: turn.toolCalls.map((c) => ({
                id: c.id,
                type: 'function' as const,
                function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) },
              })),
            }
          : {}),
      });
    } else {
      // This format has no place for a picture in a tool message, so pictures follow in a user message.
      const pictures: WirePart[] = [];
      for (const r of turn.results) {
        let content = r.isError ? `ERROR: ${r.content}` : r.content;
        for (const ref of r.images ?? []) {
          const img = images?.get(imageKey(ref));
          if (img)
            pictures.push({ type: 'image_url', image_url: { url: `data:${img.mediaType};base64,${img.base64}` } });
          else content += `\n${IMAGE_DROPPED}`;
        }
        out.push({ role: 'tool', tool_call_id: r.id, content });
      }
      if (pictures.length > 0) {
        out.push({
          role: 'user',
          content: [{ type: 'text', text: 'The picture(s) returned by view_image:' }, ...pictures],
        });
      }
    }
  }
  return out;
}

interface StreamChunk {
  model?: string;
  choices?: {
    delta?: {
      content?: string | null;
      /** Thinking text: DeepSeek, Qwen, Z.ai, Moonshot and others use reasoning_content; OpenRouter, Groq, Together and Ollama use reasoning. */
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

export class OpenAICompatError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * How long to wait before asking again when a provider says it is busy or rate-limited (429, 503, 529): what it asks
 * for in Retry-After when it says, otherwise a few seconds more each time. After the last wait the error stands.
 */
export const BUSY_RETRY = {
  waits: [4_000, 10_000, 20_000, 40_000, 60_000],
  /** Retry-After is followed up to this long; a provider asking for longer is not waited on. */
  longest: 120_000,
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

/** The wait a Retry-After header asks for, in milliseconds: seconds, or an HTTP date. */
export function retryAfterMs(header: string | null, nowMs = Date.now()): number | null {
  if (!header) return null;
  const secs = Number(header.trim());
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs);
}

const BUSY = new Set([429, 503, 529]);

/** Profiles whose provider refused the thinking setting once, so it is not sent again this session. */
const refusesThinking = new Set<string>();

export class OpenAICompatProvider implements ModelProvider {
  constructor(
    private readonly profile: ModelProfile,
    private readonly apiKey: string | null,
  ) {
    if (!profile.baseUrl) throw new Error(`Model profile "${profile.name}" needs a base URL.`);
  }

  async run(req: ModelRequest): Promise<ModelResponse> {
    const key = `${this.profile.id}|${this.profile.model}`;
    const setting = req.thinking && !refusesThinking.has(key) ? thinkingParams(this.profile, req.thinking) : {};
    if (Object.keys(setting).length === 0) return this.send(req, {});
    try {
      return await this.send(req, setting);
    } catch (err) {
      // A provider or model that does not know the setting says so with a 400 or 422: ask again without it.
      if (!(err instanceof OpenAICompatError) || (err.status !== 400 && err.status !== 422) || req.signal.aborted)
        throw err;
      refusesThinking.add(key);
      return this.send(req, {});
    }
  }

  /** One request, asked again while the provider says it is busy or rate-limited, up to the waits in BUSY_RETRY. */
  private async post(url: string, signal: AbortSignal, init: RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, init);
      const wait = BUSY_RETRY.waits[attempt];
      if (!BUSY.has(res.status) || wait === undefined || signal.aborted) return res;
      const asked = retryAfterMs(res.headers.get('retry-after'));
      if (asked !== null && asked > BUSY_RETRY.longest) return res;
      await res.body?.cancel().catch(() => {});
      await BUSY_RETRY.sleep(asked ?? wait, signal);
      if (signal.aborted) return res;
    }
  }

  private async send(req: ModelRequest, extra: Record<string, unknown>): Promise<ModelResponse> {
    const url = `${this.profile.baseUrl!.replace(/\/+$/, '')}/chat/completions`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
      headers['api-key'] = this.apiKey; // Azure OpenAI key header
    }
    const res = await this.post(url, req.signal, {
      method: 'POST',
      headers,
      signal: req.signal,
      body: JSON.stringify({
        model: this.profile.model,
        stream: true,
        stream_options: { include_usage: true },
        messages: toWireMessages(req.system, req.turns, req.images),
        // Every privacy setting the provider takes on the request, e.g. OpenRouter's zero-retention routing.
        ...privacyParams(this.profile),
        // The thinking level for this call, in the provider's own words. OpenRouter's privacy and reasoning settings do not overlap.
        ...extra,
        // Several providers reject an empty tools list outright.
        ...(req.tools.length > 0
          ? {
              tools: req.tools.map((t) => ({
                type: 'function',
                function: { name: t.name, description: t.description, parameters: t.inputSchema },
              })),
            }
          : {}),
      }),
    });
    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '');
      // The provider turned the text away for its content: not a setting to drop or a fault to send again.
      const refused = inputRefusalOf(res.status, body);
      if (refused) throw new InputRefusedError(this.profile.name, res.status, refused.code, refused.message);
      throw new OpenAICompatError(res.status, `${this.profile.name} returned ${res.status}: ${body.slice(0, 400)}`);
    }

    let text = '';
    let reasoning = '';
    let finish: string | null = null;
    let servedModel = this.profile.model;
    let usage: ModelResponse['usage'];
    const partial = new Map<number, { id: string; name: string; args: string }>();

    const handle = (chunk: StreamChunk) => {
      if (chunk.model) servedModel = chunk.model;
      if (chunk.usage) {
        usage = { inputTokens: chunk.usage.prompt_tokens ?? 0, outputTokens: chunk.usage.completion_tokens ?? 0 };
        if (chunk.usage.prompt_tokens)
          usage.contextTokens = chunk.usage.prompt_tokens + (chunk.usage.completion_tokens ?? 0);
      }
      const choice = chunk.choices?.[0];
      if (!choice) return;
      const thought = choice.delta?.reasoning_content ?? choice.delta?.reasoning;
      if (typeof thought === 'string' && thought) {
        reasoning += thought;
        // Encrypted thinking is not passed on: it would show as a block of characters no one can read.
        if (!this.profile.skipReasoning) req.onReasoning?.(thought);
        else req.onHiddenReasoning?.();
      }
      if (choice.delta?.content) {
        text += choice.delta.content;
        req.onText(choice.delta.content);
      }
      for (const tc of choice.delta?.tool_calls ?? []) {
        const cur = partial.get(tc.index) ?? { id: '', name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        partial.set(tc.index, cur);
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    };

    const decoder = new TextDecoder();
    let buffer = '';
    for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(piece, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '' || data === '[DONE]') continue;
        try {
          handle(JSON.parse(data) as StreamChunk);
        } catch {
          // Ignore keep-alive or malformed lines; a truncated tool call is caught by input validation.
        }
      }
    }

    const toolCalls: ToolCall[] = [...partial.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, c]) => {
        return { id: c.id || `call_${index}`, name: c.name, input: parseToolArgs(c.args) };
      });

    let stop: ModelResponse['stop'] = 'end';
    let note: string | undefined;
    if (finish === 'length') stop = 'max_tokens';
    else if (finish === 'content_filter') {
      stop = 'refusal';
      note = "The provider's content filter stopped this response.";
    } else if (toolCalls.length > 0) stop = 'tool_use';

    const thought = !reasoning.trim()
      ? {}
      : this.profile.skipReasoning
        ? { reasoningSkipped: { chars: reasoning.length, sha256: sha256Hex(reasoning) } }
        : { reasoning };
    return { text, toolCalls, stop, servedModel, note, usage, ...thought };
  }
}

/**
 * The body of one chat request, for a batch: what send() posts, with nothing streamed. The thinking setting is
 * left out, since a batch cannot be asked again without it if the provider refuses it.
 */
export function chatBody(profile: ModelProfile, req: Omit<ModelRequest, 'signal' | 'onText'>): Record<string, unknown> {
  return {
    model: profile.model,
    messages: toWireMessages(req.system, req.turns, req.images),
    ...privacyParams(profile),
    ...(req.tools.length > 0
      ? {
          tools: req.tools.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.inputSchema },
          })),
        }
      : {}),
  };
}

interface Completion {
  model?: string;
  choices?: {
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

/** A finished chat completion, as a batch returns it, in the harness's own terms. */
export function fromCompletion(body: unknown, requested: string): ModelResponse {
  const c = (body ?? {}) as Completion;
  const choice = c.choices?.[0];
  const msg = choice?.message ?? {};
  const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((tc, i) => {
    return {
      id: tc.id || `call_${i}`,
      name: tc.function?.name ?? '',
      input: parseToolArgs(tc.function?.arguments ?? ''),
    };
  });
  let stop: ModelResponse['stop'] = 'end';
  let note: string | undefined;
  if (choice?.finish_reason === 'length') stop = 'max_tokens';
  else if (choice?.finish_reason === 'content_filter') {
    stop = 'refusal';
    note = "The provider's content filter stopped this response.";
  } else if (toolCalls.length > 0) stop = 'tool_use';
  const reasoning = msg.reasoning_content ?? msg.reasoning ?? '';
  return {
    text: msg.content ?? '',
    toolCalls,
    stop,
    servedModel: c.model ?? requested,
    note,
    usage: c.usage
      ? { inputTokens: c.usage.prompt_tokens ?? 0, outputTokens: c.usage.completion_tokens ?? 0 }
      : undefined,
    ...(reasoning.trim() ? { reasoning } : {}),
  };
}

/** The model ids an OpenAI-compatible endpoint lists at GET <base>/models. */
type ModelRow = {
  id?: unknown;
  architecture?: { input_modalities?: unknown; modality?: unknown };
  capabilities?: { vision?: unknown };
  input_modalities?: unknown;
  modalities?: unknown;
  context_length?: unknown;
  context_window?: unknown;
  max_context_length?: unknown;
  max_model_len?: unknown;
  top_provider?: { context_length?: unknown };
  metadata?: { context_length?: unknown };
};

/** Whether a listed model takes pictures, where the provider says (OpenRouter, Together, LM Studio and others do). */
function rowSees(r: ModelRow): boolean | undefined {
  const list = r.architecture?.input_modalities ?? r.input_modalities ?? r.modalities;
  if (Array.isArray(list)) return list.includes('image');
  if (typeof r.architecture?.modality === 'string') return /image.*->/.test(r.architecture.modality);
  if (typeof r.capabilities?.vision === 'boolean') return r.capabilities.vision;
  return undefined;
}

/** How many tokens a listed model takes, where the provider says. Each names it differently: OpenRouter, Together, Fireworks and Moonshot `context_length`, Groq `context_window`, Mistral `max_context_length`, vLLM `max_model_len`, DeepInfra `metadata.context_length`. */
function rowWindow(r: ModelRow): number | undefined {
  const n =
    r.context_length ??
    r.context_window ??
    r.max_context_length ??
    r.max_model_len ??
    r.metadata?.context_length ??
    r.top_provider?.context_length;
  return typeof n === 'number' && Number.isFinite(n) && n >= 1_000 ? Math.floor(n) : undefined;
}

export async function listModels(
  baseUrl: string,
  apiKey: string | null,
  fetchImpl: typeof fetch = fetch,
  on: { vision?: (id: string, sees: boolean) => void; window?: (id: string, tokens: number) => void } = {},
): Promise<string[]> {
  const headers: Record<string, string> = {};
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
    headers['api-key'] = apiKey;
  }
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/models`, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new OpenAICompatError(
      res.status,
      `The endpoint returned ${res.status} when asked for its models: ${body.slice(0, 300)}`,
    );
  }
  const json = (await res.json()) as { data?: ModelRow[] } | ModelRow[];
  const rows = Array.isArray(json) ? json : (json.data ?? []);
  for (const r of rows) {
    if (typeof r.id !== 'string') continue;
    const id = r.id.replace(/^models\//, '');
    const sees = rowSees(r);
    if (sees !== undefined) on.vision?.(id, sees);
    const tokens = rowWindow(r);
    if (tokens !== undefined) on.window?.(id, tokens);
  }
  const ids = rows.map((r) => r.id).filter((id): id is string => typeof id === 'string' && id !== '');
  // Some providers prefix ids with "models/"; the chat endpoint wants the bare id.
  return [...new Set(ids.map((id) => id.replace(/^models\//, '')))].sort();
}

/**
 * Model ids that are plainly not for conversation: embeddings, speech, pictures, moderation.
 * Providers list everything they host; the picker shows only what could answer a review.
 */
const NOT_CHAT =
  /(embed|rerank|whisper|tts|speech|audio|transcri|moderation|dall-?e|image|imagen|veo|sora|video|ocr|guard|bge-|clip)/i;
export const chatModels = (ids: string[]): string[] => ids.filter((id) => !NOT_CHAT.test(id));

/** The models an Anthropic key can use, with the names it gives them and how many tokens each takes, newest first, as the API lists them. */
export async function listAnthropicModelInfo(
  baseUrl: string | undefined,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; label?: string; window?: number }[]> {
  const res = await fetchImpl(`${(baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '')}/v1/models?limit=100`, {
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok)
    throw new OpenAICompatError(res.status, `The endpoint returned ${res.status} when asked for its models.`);
  const json = (await res.json()) as { data?: { id?: unknown; display_name?: unknown; max_input_tokens?: unknown }[] };
  return (json.data ?? []).flatMap((r) =>
    typeof r.id === 'string' && r.id !== ''
      ? [
          {
            id: r.id,
            ...(typeof r.display_name === 'string' && r.display_name ? { label: r.display_name } : {}),
            ...(typeof r.max_input_tokens === 'number' && r.max_input_tokens >= 1_000
              ? { window: r.max_input_tokens }
              : {}),
          },
        ]
      : [],
  );
}

/** A tool call's arguments; empty means none. Unparseable JSON is kept on purpose: schema validation rejects it and the model is told to retry. */
function parseToolArgs(args: string): unknown {
  try {
    return args.trim() === '' ? {} : JSON.parse(args);
  } catch {
    return { INVALID_JSON: args };
  }
}
