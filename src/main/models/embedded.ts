import { randomUUID } from 'node:crypto';
import type { ChatHistoryItem, ChatModelFunctions, ChatModelResponse, GbnfJsonSchema } from 'node-llama-cpp';
import type { ModelProfile, ToolCall } from '../../shared/types';
import { localRuntime } from '../localModel';
import type { ModelProvider, ModelRequest, ModelResponse, ModelTurn } from './types';

/** The most one step may write. A model this small sometimes repeats itself without end; this stops it. */
const MAX_TOKENS = 4096;

/** Said in place of a picture: the built-in model is run for text only. */
const NO_PICTURE = '[A picture was returned here, but this model reads text only and cannot see it.]';

/** The built-in model ran out of room: the conversation no longer fits its window. Handled like a provider's "too long". */
export class LocalContextOverflow extends Error {
  constructor() {
    super('The conversation is longer than the context window of the built-in model.');
  }
}

type ModelItem = Extract<ChatHistoryItem, { type: 'model' }>;

/**
 * The conversation as node-llama-cpp is given it. An assistant step and the results of the tools it called
 * become one model response, the calls carrying their results; the steps of one answer join into a single
 * response, as the model wrote them.
 */
export function toChatHistory(system: string, turns: ModelTurn[]): ChatHistoryItem[] {
  const out: ChatHistoryItem[] = [{ type: 'system', text: system }];
  const results = new Map<string, string>();
  for (const turn of turns) {
    if (turn.role !== 'tool') continue;
    for (const r of turn.results) {
      const pictures = (r.images ?? []).map(() => NO_PICTURE).join('\n');
      results.set(r.id, `${r.isError ? 'ERROR: ' : ''}${r.content}${pictures ? `\n${pictures}` : ''}`);
    }
  }
  for (const turn of turns) {
    if (turn.role === 'user') {
      out.push({ type: 'user', text: turn.text });
    } else if (turn.role === 'assistant') {
      if (!turn.text && turn.toolCalls.length === 0) continue;
      const last = out[out.length - 1];
      const item: ModelItem = last.type === 'model' ? last : { type: 'model', response: [] };
      if (item !== last) out.push(item);
      const response: ChatModelResponse['response'][number][] = [];
      if (turn.text) response.push(turn.text);
      turn.toolCalls.forEach((c, i) =>
        response.push({
          type: 'functionCall',
          name: c.name,
          params: c.input ?? {},
          // A call whose result never came (the answer was stopped) is shown as having none.
          result: results.get(c.id) ?? '',
          startsNewChunk: i === 0,
        }),
      );
      item.response.push(...response);
    }
  }
  return out;
}

/** The keys node-llama-cpp's grammar understands, by kind of schema. Anything else (minimum, default, pattern) is left out. */
const KEEP = new Set([
  'type',
  'description',
  'enum',
  'const',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'minItems',
  'maxItems',
  'minLength',
  'maxLength',
]);

/**
 * A tool's JSON Schema, as zod writes it, reduced to what node-llama-cpp can turn into a grammar. The model is
 * then held to the schema's shape as it writes a call; the tool still checks the call in full.
 */
export function grammarSchema(schema: unknown): GbnfJsonSchema {
  if (!schema || typeof schema !== 'object') return {} as GbnfJsonSchema;
  const s = schema as Record<string, unknown>;
  const alternatives = (s.anyOf ?? s.oneOf) as unknown[] | undefined;
  if (Array.isArray(alternatives)) {
    return {
      oneOf: alternatives.map(grammarSchema),
      ...(typeof s.description === 'string' ? { description: s.description } : {}),
    } as GbnfJsonSchema;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(s)) {
    if (!KEEP.has(key)) continue;
    if (key === 'properties' && value && typeof value === 'object')
      out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, grammarSchema(v)]));
    else if (key === 'items' || (key === 'additionalProperties' && typeof value === 'object'))
      out[key] = grammarSchema(value);
    else out[key] = value;
  }
  if (s.format === 'date-time' || s.format === 'date' || s.format === 'time') out.format = s.format;
  // A schema that says nothing of its type accepts any JSON value.
  if (!('type' in out) && !('enum' in out) && !('const' in out)) out.type = ['string', 'number', 'boolean', 'null'];
  return out as GbnfJsonSchema;
}

/** The model built into the app, run on this computer. Nothing leaves it. */
export class EmbeddedProvider implements ModelProvider {
  constructor(private readonly profile: ModelProfile) {}

  run(req: ModelRequest): Promise<ModelResponse> {
    return localRuntime().use(this.profile.contextWindow, async (lib, context, sequence) => {
      const think = Boolean(req.thinking && req.thinking !== 'off');
      const chat = new lib.LlamaChat({
        contextSequence: sequence,
        chatWrapper: new lib.QwenChatWrapper({ variation: '3.5', thoughts: think ? 'auto' : 'discourage' }),
        autoDisposeSequence: false,
      });
      try {
        const functions: ChatModelFunctions = Object.fromEntries(
          req.tools.map((t) => [t.name, { description: t.description, params: grammarSchema(t.inputSchema) }]),
        );
        const history = toChatHistory(req.system, req.turns);
        // The app summarizes a long session itself, so the model must never quietly forget its start instead, as
        // node-llama-cpp would to make room. What is sent is measured first, and the answer is held to the room left.
        const { contextText } = chat.chatWrapper.generateContextState({
          chatHistory: history,
          ...(req.tools.length > 0 ? { availableFunctions: functions } : {}),
        });
        const room = context.contextSize - contextText.tokenize(sequence.model.tokenizer).length - 16;
        if (room < 256) throw new LocalContextOverflow();
        const before = sequence.tokenMeter.getState();
        let reasoning = '';
        const res = await chat.generateResponse(history, {
          ...(req.tools.length > 0 ? { functions } : {}),
          signal: req.signal,
          maxTokens: Math.min(MAX_TOKENS, room),
          // What Qwen recommends for this model.
          temperature: 0.7,
          topP: 0.8,
          topK: 20,
          onResponseChunk: (chunk) => {
            if (chunk.type === 'segment' && chunk.segmentType === 'thought') {
              reasoning += chunk.text;
              req.onReasoning?.(chunk.text);
            } else if (chunk.type === undefined) req.onText(chunk.text);
          },
        });
        const after = sequence.tokenMeter.getState();
        const toolCalls: ToolCall[] = (res.functionCalls ?? []).map((c) => ({
          id: `call_${randomUUID().slice(0, 8)}`,
          name: c.functionName,
          input: c.params ?? {},
        }));
        const stop = res.metadata.stopReason;
        return {
          text: res.response.trim(),
          toolCalls,
          stop: toolCalls.length > 0 ? 'tool_use' : stop === 'maxTokens' ? 'max_tokens' : 'end',
          servedModel: this.profile.model,
          usage: {
            inputTokens: after.usedInputTokens - before.usedInputTokens,
            outputTokens: after.usedOutputTokens - before.usedOutputTokens,
            contextTokens: sequence.nextTokenIndex,
          },
          ...(reasoning.trim() ? { reasoning: reasoning.trim() } : {}),
        };
      } finally {
        chat.dispose({ disposeSequence: false });
      }
    });
  }
}
