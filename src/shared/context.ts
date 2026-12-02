/**
 * How many tokens a model takes in one request. The app combines two sources, most trusted first:
 *  1. what this computer has learned from the provider's own model list (kept in settings.contextModels);
 *  2. an assumption from the model's name, for the families these models are usually run as;
 *  3. otherwise unknown.
 */

type ContextProfile = { kind: string; baseUrl?: string; model: string };

/** The key a model's window is remembered under: the same name at two providers can differ. */
export const contextKey = (p: ContextProfile): string =>
  `${p.kind}|${(p.baseUrl ?? '').replace(/\/+$/, '')}|${p.model}`;

/**
 * Windows assumed from a model's name, first match wins. Open models are run with the window their makers
 * publish for the current release, and a host may serve less; a provider that reports its own figure overrides
 * these, and a host that refuses a long session is handled by summarizing and trying again.
 */
const ASSUMED: [RegExp, number][] = [
  // Claude: 1,000,000 from Opus and Sonnet 4.6, from Haiku 5, and for Fable and Mythos; 200,000 before that.
  [/claude-(fable|mythos)/i, 1_000_000],
  [/claude-(opus|sonnet)-(4-([6-9])|[5-9])/i, 1_000_000],
  [/claude-haiku-[5-9]/i, 1_000_000],
  [/claude/i, 200_000],
  [/gpt-5/i, 400_000],
  [/gpt-4\.1/i, 1_000_000],
  [/gpt-oss/i, 128_000],
  [/gpt-4/i, 128_000],
  [/gemini/i, 1_000_000],
  [/deepseek/i, 128_000],
  [/qwen[\d.]*-?(plus|turbo|flash|long)/i, 1_000_000],
  [/qwen[\d.]*-?coder/i, 256_000],
  [/qwen-?3/i, 256_000],
  [/qwen/i, 128_000],
  [/glm-(4\.[6-9]|[5-9])/i, 200_000],
  [/glm/i, 128_000],
  [/kimi|moonshot/i, 256_000],
  [/minimax/i, 200_000],
  [/llama-?4/i, 1_000_000],
  [/llama/i, 128_000],
  [/mistral|mixtral|codestral|devstral/i, 128_000],
];

export function assumedContext(model: string): number | undefined {
  return ASSUMED.find(([re]) => re.test(model))?.[1];
}

/** Tokens a model takes in one request, or undefined when nothing is known. */
export function contextWindow(p: ContextProfile, learned: Record<string, number> | undefined): number | undefined {
  return learned?.[contextKey(p)] ?? assumedContext(p.model);
}
