import type { ToolCall, Turn } from '../../shared/types';

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the tool input. */
  inputSchema: Record<string, unknown>;
}

export interface ModelRequest {
  system: string;
  turns: Turn[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onText(delta: string): void;
}

export interface ModelResponse {
  text: string;
  toolCalls: ToolCall[];
  stop: 'end' | 'tool_use' | 'max_tokens' | 'refusal';
  /** Model that actually produced the response (may differ from the requested one after a fallback). */
  servedModel: string;
  note?: string;
  usage?: { inputTokens: number; outputTokens: number };
  /** Provider-native assistant content, kept so the same provider can replay it verbatim. */
  raw?: unknown;
}

/** One model call. The harness owns the loop, the tools and the transcript; a provider only translates. */
export interface ModelProvider {
  run(req: ModelRequest): Promise<ModelResponse>;
}
