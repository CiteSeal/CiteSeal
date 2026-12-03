/**
 * Whether a model can look at pictures. Few providers say so in their model lists, so the app
 * combines three sources, most trusted first:
 *  1. what this computer has learned, from a provider's list or from a transcription that worked or
 *     was refused for lack of picture support (kept in settings.visionModels);
 *  2. a guess from the model's name, for well-known families;
 *  3. otherwise unknown.
 */

type VisionProfile = { kind: string; baseUrl?: string; model: string };

/** The key a model's answer is remembered under: the same name at two providers can differ. */
export const visionKey = (p: VisionProfile): string => `${p.kind}|${(p.baseUrl ?? '').replace(/\/+$/, '')}|${p.model}`;

/** Families known to read pictures. */
const SEES = [
  /claude-(3|opus|sonnet|haiku|fable)/i,
  /gpt-4o/i,
  /gpt-4\.1/i,
  /gpt-4-turbo/i,
  /gpt-5/i,
  /\bo[34](-|$)/i,
  /gemini/i,
  /gemma-?3/i,
  /pixtral/i,
  /mistral-(medium|small)-(2505|2506|3)/i,
  /llava/i,
  /bakllava/i,
  /minicpm-v/i,
  /qwen[\d.]*-?vl/i,
  /qvq/i,
  /qwen3[.-]?5/i,
  /internvl/i,
  /glm-[\d.]+v/i,
  /glm-4v/i,
  /-vl\b/i,
  /vision/i,
  /llama-?4/i,
  /llama-?3\.2-(11|90)b/i,
  /grok-(2-vision|4)/i,
  /kimi-(vl|k2\.5)/i,
  /moondream/i,
  /phi-?(3\.5|4)-?(vision|multimodal)/i,
];
/** Families known not to: text-only models a provider may still list beside the others. */
const BLIND = [
  /deepseek-(chat|reasoner|r1|v3)/i,
  /gpt-3\.5/i,
  /\bo1-mini/i,
  /\bo3-mini/i,
  /codestral/i,
  /mistral-large/i,
  /llama-?3(\.1|\.3)?-/i,
  /qwen[\d.]*-?(coder|max|plus|turbo)?$/i,
  /glm-[\d.]+(-flash|-air)?$/i,
  /minimax-m/i,
];

export function guessVision(model: string): boolean | undefined {
  if (SEES.some((r) => r.test(model))) return true;
  if (BLIND.some((r) => r.test(model))) return false;
  return undefined;
}

/** True, false, or undefined when nothing is known yet. */
export function seesPictures(p: VisionProfile, learned: Record<string, boolean> | undefined): boolean | undefined {
  // The built-in model is run for text only: its picture reader is not loaded.
  if (p.kind === 'embedded') return false;
  return learned?.[visionKey(p)] ?? guessVision(p.model);
}

/** An error that says the model was sent a picture it cannot take. */
export const NO_PICTURES =
  /(image|vision|picture|multimodal|multi-modal|image_url).{0,60}(not supported|unsupported|not support|cannot|can't|does not|doesn't|invalid|not allowed)|(not supported|unsupported|does not support|doesn't support).{0,60}(image|vision|picture|image_url)/i;
