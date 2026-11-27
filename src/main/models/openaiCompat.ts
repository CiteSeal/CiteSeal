import type { ModelProfile, ToolCall, Turn } from '../../shared/types';
import type { ModelProvider, ModelRequest, ModelResponse } from './types';

/**
 * Adapter for any endpoint that speaks the OpenAI Chat Completions wire format:
 * Azure OpenAI, vLLM, Ollama, LM Studio, private gateways and the like.
 * Claude is never routed through this; it uses the Anthropic SDK adapter.
 */

type WireMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export function toWireMessages(system: string, turns: Turn[]): WireMessage[] {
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
      for (const r of turn.results) {
        out.push({ role: 'tool', tool_call_id: r.id, content: r.isError ? `ERROR: ${r.content}` : r.content });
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
      tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

export class OpenAICompatError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export class OpenAICompatProvider implements ModelProvider {
  constructor(private readonly profile: ModelProfile, private readonly apiKey: string | null) {
    if (!profile.baseUrl) throw new Error(`Model profile "${profile.name}" needs a base URL.`);
  }

  async run(req: ModelRequest): Promise<ModelResponse> {
    const url = `${this.profile.baseUrl!.replace(/\/+$/, '')}/chat/completions`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
      headers['api-key'] = this.apiKey; // Azure OpenAI key header
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      signal: req.signal,
      body: JSON.stringify({
        model: this.profile.model,
        stream: true,
        stream_options: { include_usage: true },
        messages: toWireMessages(req.system, req.turns),
        tools: req.tools.map((t) => ({
          type: 'function',
          function: { name: t.name, description: t.description, parameters: t.inputSchema },
        })),
      }),
    });
    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '');
      throw new OpenAICompatError(res.status, `${this.profile.name} returned ${res.status}: ${body.slice(0, 400)}`);
    }

    let text = '';
    let finish: string | null = null;
    let servedModel = this.profile.model;
    let usage: ModelResponse['usage'];
    const partial = new Map<number, { id: string; name: string; args: string }>();

    const handle = (chunk: StreamChunk) => {
      if (chunk.model) servedModel = chunk.model;
      if (chunk.usage) {
        usage = { inputTokens: chunk.usage.prompt_tokens ?? 0, outputTokens: chunk.usage.completion_tokens ?? 0 };
      }
      const choice = chunk.choices?.[0];
      if (!choice) return;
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
        let input: unknown;
        try {
          input = c.args.trim() === '' ? {} : JSON.parse(c.args);
        } catch {
          // Left unparseable on purpose: schema validation rejects it and the model is told to retry.
          input = { INVALID_JSON: c.args };
        }
        return { id: c.id || `call_${index}`, name: c.name, input };
      });

    let stop: ModelResponse['stop'] = 'end';
    let note: string | undefined;
    if (finish === 'length') stop = 'max_tokens';
    else if (finish === 'content_filter') {
      stop = 'refusal';
      note = 'The provider\'s content filter stopped this response.';
    } else if (toolCalls.length > 0) stop = 'tool_use';

    return { text, toolCalls, stop, servedModel, note, usage };
  }
}
