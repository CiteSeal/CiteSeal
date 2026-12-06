import Anthropic from '@anthropic-ai/sdk';
import type { Effort, ModelProfile } from '../../shared/types';
import { fitThinking } from '../../shared/providers';
import { imageKey } from '../forensics/images';
import { IMAGE_DROPPED, type ModelProvider, type ModelRequest, type ModelResponse, type ModelTurn } from './types';

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.BetaContentBlockParam;

/** The most a reply may run to: the largest the models in use allow, so a long answer is not cut short. */
const MAX_OUTPUT_TOKENS = 64000;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * The effort setting for a call: the requested thinking level where it names one, 'minimal' as the lowest effort, and
 * the profile's own setting where the call asks for nothing or for thinking off. Shared by a streamed call and a batch item.
 */
function effortFor(profile: ModelProfile, level: ReturnType<typeof fitThinking> | undefined): Effort | undefined {
  if (level === 'minimal') return 'low';
  return level && level !== 'off' ? level : profile.effort;
}

/** Models whose safety classifiers can decline a request and that accept server-side fallbacks. */
const SUPPORTS_FALLBACK = /^claude-(fable-5|mythos-5|opus-5|sonnet-5-5)/;

export function toAnthropicMessages(
  turns: ModelTurn[],
  profileId: string,
  images?: ModelRequest['images'],
): MessageParam[] {
  const out: MessageParam[] = [];
  for (const turn of turns) {
    if (turn.role === 'user') {
      out.push({ role: 'user', content: turn.text });
    } else if (turn.role === 'assistant') {
      // Thinking blocks are only valid in the conversation and model family that produced them,
      // so native content is replayed untouched for the same profile and rebuilt otherwise.
      if (turn.raw && turn.profileId === profileId) {
        out.push({ role: 'assistant', content: turn.raw as ContentBlockParam[] });
        continue;
      }
      const blocks: ContentBlockParam[] = [];
      if (turn.text) blocks.push({ type: 'text', text: turn.text });
      for (const call of turn.toolCalls) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
      }
      if (blocks.length > 0) out.push({ role: 'assistant', content: blocks });
    } else {
      out.push({
        role: 'user',
        content: turn.results.map((r) => ({
          type: 'tool_result' as const,
          tool_use_id: r.id,
          content: r.images?.length
            ? [
                { type: 'text' as const, text: r.content },
                ...r.images.map((ref) => {
                  const img = images?.get(imageKey(ref));
                  return img
                    ? {
                        type: 'image' as const,
                        source: {
                          type: 'base64' as const,
                          media_type: img.mediaType as 'image/jpeg',
                          data: img.base64,
                        },
                      }
                    : { type: 'text' as const, text: IMAGE_DROPPED };
                }),
              ]
            : r.content,
          is_error: r.isError,
        })),
      });
    }
  }
  return out;
}

export class AnthropicProvider implements ModelProvider {
  private readonly client: Anthropic;

  constructor(
    private readonly profile: ModelProfile,
    apiKey: string | null,
  ) {
    // With no stored key the SDK resolves credentials from the environment or an `ant auth login` profile.
    this.client = new Anthropic({
      ...(apiKey ? { apiKey } : {}),
      ...(this.profile.baseUrl ? { baseURL: this.profile.baseUrl } : {}),
    });
  }

  async run(req: ModelRequest): Promise<ModelResponse> {
    const { profile } = this;
    // Fallbacks are skipped behind a custom gateway, which may not pass the beta through.
    const useFallback = SUPPORTS_FALLBACK.test(profile.model) && !profile.baseUrl;
    // The level is fitted to the model: Opus 5.5 and Fable cannot stop thinking, so off becomes their lowest effort.
    const level = req.thinking ? fitThinking(profile, req.thinking) : undefined;
    // Thinking off: no thinking block, and no effort setting, which only steers thinking and length. Sonnet 5.5
    // turns it off with between_tools; a model that still refuses is asked again at low effort.
    let noThinking = level === 'off';
    const offSetting = /sonnet-5-5/.test(profile.model)
      ? { type: 'between_tools' as const }
      : { type: 'disabled' as const };
    // Older models and some gateways do not know adaptive thinking; they are asked again without it.
    let adaptive = true;
    let effort = effortFor(profile, level);
    // Earlier answers go back as Claude wrote them, thinking included, unless Claude refuses that thinking.
    let native = true;

    for (let attempt = 0; ; attempt++) {
      const stream = this.client.beta.messages.stream(
        {
          model: profile.model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: req.system,
          messages: toAnthropicMessages(req.turns, native ? profile.id : '', req.images),
          tools: req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.inputSchema as Anthropic.Beta.BetaTool['input_schema'],
            eager_input_streaming: true,
          })),
          cache_control: { type: 'ephemeral' },
          // Thinking on: ask for a readable summary of it, so it can be kept with the answer and in the audit log.
          ...(noThinking
            ? { thinking: offSetting }
            : {
                ...(adaptive ? { thinking: { type: 'adaptive' as const, display: 'summarized' as const } } : {}),
                ...(effort ? { output_config: { effort } } : {}),
              }),
          ...(useFallback ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
        },
        { signal: req.signal },
      );
      stream.on('text', (delta) => req.onText(delta));
      stream.on('thinking', (delta) => req.onReasoning?.(delta));

      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await stream.finalMessage();
      } catch (err) {
        // A tool input that could not be parsed, or a dropped connection, is worth re-issuing;
        // API errors (auth, rate limit, bad request, user abort) are not.
        // Thinking is only valid after the exact instructions, tools and messages it was written under. A session begun
        // before any of those changed (an update that adds a tool, say) is asked again with its text and steps alone.
        if (
          native &&
          err instanceof Anthropic.APIError &&
          err.status === 400 &&
          /signature|different conversation/i.test(err.message) &&
          !req.signal.aborted
        ) {
          native = false;
          continue;
        }
        // A model or gateway that refuses to have thinking turned off is asked again with its usual settings.
        if (
          noThinking &&
          err instanceof Anthropic.APIError &&
          err.status === 400 &&
          /thinking/i.test(err.message) &&
          !req.signal.aborted
        ) {
          noThinking = false;
          effort = 'low';
          continue;
        }
        if (
          !noThinking &&
          adaptive &&
          err instanceof Anthropic.APIError &&
          err.status === 400 &&
          /thinking|adaptive|display/i.test(err.message) &&
          !req.signal.aborted
        ) {
          adaptive = false;
          continue;
        }
        if (err instanceof Anthropic.APIError || req.signal.aborted || attempt >= 2) throw err;
        continue;
      }

      return fromAnthropicMessage(message, profile.model);
    }
  }

  /**
   * The request as one item of a batch: the first settings run() would try, with nothing streamed. A batch
   * cannot be asked again with other settings, so thinking is left at the model's default unless it is turned
   * off, and no fallback model is asked for.
   */
  batchParams(req: Omit<ModelRequest, 'signal' | 'onText'>): Anthropic.Beta.Messages.MessageCreateParamsNonStreaming {
    const { profile } = this;
    const level = req.thinking ? fitThinking(profile, req.thinking) : undefined;
    const effort = effortFor(profile, level);
    return {
      model: profile.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: req.system,
      messages: toAnthropicMessages(req.turns, profile.id, req.images),
      tools: req.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema as Anthropic.Beta.BetaTool['input_schema'],
      })),
      ...(level === 'off' ? {} : effort ? { output_config: { effort } } : {}),
    };
  }

  get batches() {
    return this.client.beta.messages.batches;
  }
}

/** A finished Claude message, in the harness's own terms. */
export function fromAnthropicMessage(message: Anthropic.Beta.BetaMessage, requested: string): ModelResponse {
  const text = message.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  const reasoning = message.content
    .filter((b): b is Anthropic.Beta.BetaThinkingBlock => b.type === 'thinking')
    .map((b) => b.thinking)
    .filter(Boolean)
    .join('\n\n');
  const toolCalls = message.content
    .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
    .map((b) => ({ id: b.id, name: b.name, input: b.input }));

  let stop: ModelResponse['stop'] = 'end';
  let note: string | undefined;
  if (message.stop_reason === 'refusal') {
    stop = 'refusal';
    const category = message.stop_details?.category;
    note = `The model declined this request${category ? ` (${category})` : ''}.`;
  } else if (message.stop_reason === 'max_tokens') {
    stop = 'max_tokens';
  } else if (toolCalls.length > 0) {
    stop = 'tool_use';
  }
  if (message.model !== requested) {
    note = [note, `Served by fallback model ${message.model}.`].filter(Boolean).join(' ');
  }

  return {
    text,
    toolCalls,
    stop,
    servedModel: message.model,
    note,
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      // input_tokens leaves out what was read from or written to the cache.
      contextTokens:
        message.usage.input_tokens +
        (message.usage.cache_read_input_tokens ?? 0) +
        (message.usage.cache_creation_input_tokens ?? 0) +
        message.usage.output_tokens,
    },
    raw: message.content,
    ...(reasoning ? { reasoning } : {}),
  };
}

export function describeAnthropicError(err: unknown): string | null {
  if (err instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was rejected. Check it in Settings.';
  if (err instanceof Anthropic.PermissionDeniedError) return `Anthropic denied access to this model: ${err.message}`;
  if (err instanceof Anthropic.NotFoundError) return `Anthropic does not recognize this model id: ${err.message}`;
  if (err instanceof Anthropic.RateLimitError) return 'Anthropic rate limit reached. Wait a moment and try again.';
  if (err instanceof Anthropic.APIConnectionError)
    return 'Could not reach the Anthropic API. Check the network connection.';
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status ?? ''}: ${err.message}`;
  return null;
}
