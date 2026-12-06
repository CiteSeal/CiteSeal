import type { Thinking, ToolCall, Turn } from '../../shared/types';

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the tool input. */
  inputSchema: Record<string, unknown>;
}

/** A turn as a model is sent it. A summary never reaches a provider as such: modelTurns() turns it into a message. */
export type ModelTurn = Exclude<Turn, { role: 'summary' }>;

export interface ModelRequest {
  system: string;
  turns: ModelTurn[];
  tools: ToolSpec[];
  /** Pictures referenced by tool results in turns, keyed by imageKey(). A reference missing here is described in words instead. */
  images?: Map<string, { mediaType: string; base64: string }>;
  signal: AbortSignal;
  onText(delta: string): void;
  /** What the model writes while thinking, as it writes it, where the provider streams it. */
  onReasoning?(delta: string): void;
  /** The model is thinking, but what it writes is not shown (sent encrypted): only that it is thinking. */
  onHiddenReasoning?(): void;
  /**
   * 'off' asks the model to answer without thinking first, for plain jobs where thinking only adds
   * time, such as formatting text already read. Each provider has its own setting; a provider that
   * refuses it is asked again without it.
   */
  thinking?: Thinking;
}

export interface ModelResponse {
  text: string;
  toolCalls: ToolCall[];
  stop: 'end' | 'tool_use' | 'max_tokens' | 'refusal';
  /** Model that actually produced the response (may differ from the requested one after a fallback). */
  servedModel: string;
  note?: string;
  /** contextTokens is everything this call read and wrote, cached or not: the size of the conversation after it. */
  usage?: { inputTokens: number; outputTokens: number; contextTokens?: number };
  /** What the model wrote while thinking, where the provider returns it (Claude returns a summary). */
  reasoning?: string;
  /** Thinking the provider returned that was not read, as its profile asks (skipReasoning): only how long it was and its hash. */
  reasoningSkipped?: { chars: number; sha256: string };
  /** Provider-native assistant content, kept so the same provider can replay it verbatim. */
  raw?: unknown;
  /** Set by the agent loop, not the provider: how long the call took, and how long of it the model was thinking. */
  ms?: number;
  thinkingMs?: number;
}

/** One model call. The harness owns the loop, the tools and the transcript; a provider only translates. */
export interface ModelProvider {
  run(req: ModelRequest): Promise<ModelResponse>;
}

/** Stands in for a picture that is no longer sent with the conversation. */
export const IMAGE_DROPPED =
  '[A picture was shown here earlier. It is no longer attached, and what was noted about it stands; call view_image again only if you need to see it.]';

/** Waits for `ms`, or until the call is stopped, whichever is first; a stopped call does not wait at all. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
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
  });
}
