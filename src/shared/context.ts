/**
 * How many tokens a model takes in one request. The app combines three sources, most trusted first:
 *  1. the size set on the model's profile, by whoever set it up (ModelProfile.contextWindow);
 *  2. what this computer has learned from the provider's own model list (kept in settings.contextModels);
 *  3. an assumption from the model's name, for the families these models are usually run as;
 *  4. otherwise unknown.
 */

type ContextProfile = {
  kind: string;
  baseUrl?: string;
  model: string;
  contextWindow?: number;
  compactPercent?: number;
};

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

/**
 * The window the built-in model is run with unless its profile sets another. The model itself takes far more,
 * but the app holds the whole window in memory on the reviewer's computer, and a model this small reads a long
 * conversation poorly.
 */
export const EMBEDDED_WINDOW = 32_768;

/** Tokens a model takes in one request, and where that figure comes from; undefined when nothing is known. */
export function contextSource(
  p: ContextProfile,
  learned?: Record<string, number>,
): { tokens: number; from: 'set' | 'listed' | 'assumed' } | undefined {
  if (p.contextWindow) return { tokens: p.contextWindow, from: 'set' };
  const listed = learned?.[contextKey(p)];
  if (listed) return { tokens: listed, from: 'listed' };
  const assumed = p.kind === 'embedded' ? EMBEDDED_WINDOW : assumedContext(p.model);
  return assumed ? { tokens: assumed, from: 'assumed' } : undefined;
}

/** Tokens a model takes in one request, or undefined when nothing is known. */
export function contextWindow(p: ContextProfile, learned: Record<string, number> | undefined): number | undefined {
  return contextSource(p, learned)?.tokens;
}

/** The share of a model's window used before summarizing, in percent, unless its profile sets another. */
export const COMPACT_PERCENT = 70;
/** The range a profile may set the share to: below it a session is summarized every few steps, above it the request for the summary itself may not fit. */
export const COMPACT_PERCENT_MIN = 20;
export const COMPACT_PERCENT_MAX = 95;
/** The range a profile may set the window to, in tokens. */
export const CONTEXT_WINDOW_MIN = 4_000;
export const CONTEXT_WINDOW_MAX = 10_000_000;
/** Unless a profile sets the share, a session is summarized here at the latest: past it a longer wait on every call buys little. */
const COMPACT_AT_MOST = 400_000;
/** The window taken for a model nothing is known about: the 128,000 tokens most models have. */
export const UNKNOWN_WINDOW = 128_000;
/**
 * A session is summarized sooner at the start of a message than in the middle of an answer: there nothing has
 * just been read that the model would have to read again, and the whole answer is made with the room this leaves.
 */
export const BETWEEN_MESSAGES_SHARE = 0.75;

/**
 * How large a conversation may grow, in tokens, before it is summarized: most of the model's window, but well
 * under it, because a single step can add a long document and the summary itself has to be asked for with the
 * whole conversation attached. A share set on the profile is followed as set; the default share is capped.
 */
export function compactAt(p: ContextProfile, learned?: Record<string, number>): number {
  const window = contextWindow(p, learned) ?? UNKNOWN_WINDOW;
  if (p.compactPercent) return Math.floor((window * p.compactPercent) / 100);
  return Math.min(Math.floor((window * COMPACT_PERCENT) / 100), COMPACT_AT_MOST);
}

/** A number of tokens as typed: "128000", "128,000", "128k" or "1m". Empty is undefined; anything else NaN. */
export function parseTokens(text: string): number | undefined {
  const t = text.replace(/[\s,_]/g, '').toLowerCase();
  if (!t) return undefined;
  const m = /^(\d+(?:\.\d+)?)([km]?)$/.exec(t);
  if (!m) return NaN;
  return Math.round(Number(m[1]) * (m[2] === 'k' ? 1_000 : m[2] === 'm' ? 1_000_000 : 1));
}
