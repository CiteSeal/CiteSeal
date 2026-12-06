import { type ModelKind, type ModelList, type Thinking, THINKING_ORDER } from './types';

/**
 * Ready-made starting points for the "connect an AI model" form. A preset only
 * fills in the address. Each also carries a short summary of what the provider
 * says about the data it receives and a link to its terms: a starting point
 * for the person choosing, never a guarantee, and dated by POLICIES_REVIEWED. Model ids are looked up from the endpoint rather than listed
 * here, because they change faster than this file would.
 */
export interface SuggestedModel {
  id: string;
  label: string;
  text?: string;
}

export const CLAUDE_MODELS: SuggestedModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', text: 'Most capable' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', text: 'Fast and capable' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', text: 'Fastest, lowest cost' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
];

export const OPENAI_MODELS: SuggestedModel[] = [
  { id: 'gpt-5', label: 'GPT-5', text: 'Most capable' },
  { id: 'gpt-5-mini', label: 'GPT-5 mini', text: 'Faster, lower cost' },
  { id: 'gpt-5-nano', label: 'GPT-5 nano', text: 'Fastest, lowest cost' },
];

export interface ProviderPreset {
  id: string;
  label: string;
  /** Models offered in a list when connecting, best first. The provider's own list, when fetched, adds the rest. */
  suggestedModels?: SuggestedModel[];
  /** Left out of the picker. Profiles made with it earlier keep working. */
  hidden?: boolean;
  /** Where it sits in the picker. The picker lists the tiers in the order of TIERS. */
  tier: Tier;
  kind: ModelKind;
  /**
   * Zero data retention, as the provider describes it:
   * default: it states it keeps no prompts or outputs without being asked;
   * setting: a switch on your own account turns retention off;
   * agreement: only for customers the provider approves or signs an addendum with.
   * Absent where the provider offers none, or says nothing clear.
   */
  zdr?: Zdr;
  /** Where the provider says it processes requests. Absent where that depends on your account or is not stated. */
  region?: Region;
  /** One line under the name on the picker. */
  text: string;
  baseUrl?: string;
  /** Where the address depends on the account's region. The first is the default. */
  regions?: { label: string; baseUrl: string; region: Region }[];
  /** Shown as the placeholder of the model field. */
  modelExample: string;
  /** Preselected model id, only where one is stable enough to assume. */
  model?: string;
  /** Offers the "zero-retention hosts only" switch, on by default. Only OpenRouter understands it. */
  zdrOption?: boolean;
  /**
   * private: the model runs on hardware you control, so nothing is sent to a third party.
   * public: a hosted service run by someone else receives the document text.
   */
  access: 'private' | 'public';
  /** Plain summary of what the provider says it does with the data it receives. A starting point, not a guarantee. */
  policy: string;
  /** The provider's terms of use, and its page on data handling where it has one. */
  termsUrl?: string;
  policyUrl?: string;
  /** Something the person must know before using this preset. */
  caution?: string;
  /** The data-handling note filled in for a new profile, where the preset alone settles it. */
  dataPolicy?: string;
  keyOptional?: boolean;
  /**
   * The provider takes batches: many requests sent at once and answered within 24 hours, for less. The app
   * offers it for transcripts. Batches are not covered by zero data retention, so it is never offered for a
   * profile that asks for zero-retention hosts only.
   */
  batch?: { discount: string; keeps: string };
}

export type Tier = 'zdr' | 'frontier' | 'eu' | 'china' | 'own';
export type Zdr = 'default' | 'setting' | 'agreement';
export type Region = 'US' | 'EU' | 'SG' | 'CN';

export const TIERS: { id: Tier; label: string; text: string }[] = [
  {
    id: 'zdr',
    label: 'Zero data retention',
    text: 'Hosts that state they keep no prompts or outputs, or let you switch retention off yourself.',
  },
  {
    id: 'frontier',
    label: 'Frontier models, US',
    text: 'Kept for a limited time for abuse monitoring. Zero retention only by agreement with the provider.',
  },
  { id: 'eu', label: 'Europe', text: 'Processed in the EU.' },
  {
    id: 'china',
    label: 'Chinese model makers',
    text: 'Run by companies based in China. Check where each one processes data, and prefer a zero-retention host of the same model for sensitive material.',
  },
  {
    id: 'own',
    label: 'On this computer or your own server',
    text: 'Ollama, LM Studio, vLLM or a gateway of your own. Nothing leaves your network and nothing is screened, so every page can be read. The model must support tool calling.',
  },
];

export const REGION_LABEL: Record<Region, string> = {
  US: 'United States',
  EU: 'European Union',
  SG: 'Singapore',
  CN: 'China',
};
export const ZDR_LABEL: Record<Zdr, string> = { default: 'ZDR', setting: 'ZDR setting', agreement: 'ZDR on request' };
export const ZDR_TEXT: Record<Zdr, string> = {
  default: 'Zero data retention by default: the provider states it keeps no prompts or outputs.',
  setting: 'Zero data retention is a switch on your own account with the provider. The app cannot turn it on for you.',
  agreement:
    'Zero data retention only for customers the provider approves. Without that, prompts are kept for a limited time.',
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'fireworks',
    label: 'Fireworks',
    tier: 'zdr',
    zdr: 'default',
    region: 'US',
    kind: 'openai-compatible',
    text: 'Open models such as Qwen, GLM, DeepSeek and Kimi, hosted in the US.',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    modelExample: 'Choose from the list',
    caution:
      'Zero retention covers the open models this app calls through chat completions. Confirm it for your account before recording it in the data-handling note.',
    access: 'public',
    policy:
      'Fireworks states that it has zero data retention by default: it does not log or store prompts or outputs for open models unless you opt in, and does not train on them.',
    termsUrl: 'https://fireworks.ai/terms-of-service',
    policyUrl: 'https://docs.fireworks.ai/guides/security_compliance/data_handling',
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    tier: 'zdr',
    zdr: 'default',
    region: 'US',
    kind: 'openai-compatible',
    text: 'A small set of open models served very fast.',
    baseUrl: 'https://api.cerebras.ai/v1',
    modelExample: 'Choose from the list',
    caution:
      "This comes from Cerebras's general privacy policy; there is no setting to check. Confirm its current terms before recording it in the data-handling note.",
    access: 'public',
    policy:
      "Cerebras's privacy policy states that what you send to and receive from its inference service is not retained, and that related logs are deleted once no longer needed.",
    termsUrl: 'https://www.cerebras.ai/terms-of-service',
  },
  {
    id: 'deepinfra',
    label: 'DeepInfra',
    tier: 'zdr',
    zdr: 'default',
    region: 'US',
    kind: 'openai-compatible',
    text: 'Open models such as Qwen, GLM, DeepSeek, Kimi and Llama, hosted in the US.',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
    modelExample: 'Choose from the list',
    caution:
      "Zero retention covers models DeepInfra hosts itself. Google and Anthropic models it resells follow those companies' own retention and training terms; do not pick them for sensitive material.",
    access: 'public',
    policy:
      "DeepInfra's terms commit to zero data retention for the models it hosts: prompts and outputs are held only in memory while the request runs, then deleted, and are not used for training. Request metadata such as counts and timings is kept, and content may be kept to investigate abuse or at your request for support.",
    termsUrl: 'https://deepinfra.com/terms',
    policyUrl: 'https://docs.deepinfra.com/account/data-privacy',
  },
  {
    id: 'groq',
    label: 'Groq',
    tier: 'zdr',
    zdr: 'setting',
    region: 'US',
    kind: 'openai-compatible',
    text: 'Open models served fast.',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelExample: 'Choose from the list',
    caution:
      'Turn on Zero Data Retention under Data Controls in the Groq console. Without it Groq may keep prompts for up to 30 days to investigate faults and abuse. The app cannot switch it on for you.',
    access: 'public',
    policy:
      "Groq states that it does not train on customer data and does not keep inference data by default, but may log prompts for up to 30 days for reliability and abuse. Any customer can turn on Zero Data Retention in the console's Data Controls.",
    termsUrl: 'https://groq.com/terms-of-use',
    policyUrl: 'https://console.groq.com/docs/your-data',
  },
  {
    id: 'together',
    label: 'Together AI',
    tier: 'zdr',
    zdr: 'setting',
    region: 'US',
    kind: 'openai-compatible',
    text: 'Open models such as Qwen, GLM, DeepSeek and Llama.',
    baseUrl: 'https://api.together.xyz/v1',
    modelExample: 'Choose from the list',
    caution:
      "Check in your Together account's privacy settings that “Store prompts and model responses” is set to No. New organizations start that way; older ones may not. The app cannot switch it for you.",
    access: 'public',
    policy:
      'Together states that it does not train on your data unless you opt in. Zero data retention is a setting on your account, on by default for new organizations.',
    termsUrl: 'https://www.together.ai/terms-of-service',
    policyUrl: 'https://www.together.ai/privacy',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    tier: 'zdr',
    zdr: 'setting',
    region: 'US',
    kind: 'openai-compatible',
    text: 'One key for many providers.',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelExample: 'Choose from the list',
    zdrOption: true,
    caution:
      'OpenRouter passes requests on to other providers, so document text reaches whichever one serves the model you pick, in whatever country that host runs.',
    access: 'public',
    policy:
      "OpenRouter says it does not store prompts unless you turn logging on. It passes each request to another host, and that host's own policy applies. The app always asks OpenRouter to skip hosts that store or train on data, and the zero-retention switch limits routing to hosts that declare they keep nothing.",
    termsUrl: 'https://openrouter.ai/terms',
    policyUrl: 'https://openrouter.ai/docs/guides/privacy/zero-data-retention',
  },
  {
    id: 'anthropic',
    label: 'Claude',
    tier: 'frontier',
    zdr: 'agreement',
    region: 'US',
    kind: 'anthropic',
    batch: { discount: '50%', keeps: 'Anthropic keeps batch requests and results for up to 29 days.' },
    text: 'Anthropic API, or your gateway to it.',
    modelExample: 'claude-opus-5-5',
    model: 'claude-opus-5-5',
    suggestedModels: CLAUDE_MODELS,
    access: 'public',
    policy:
      'Anthropic states that API inputs and outputs are not used to train its models by default and are deleted within 30 days unless a longer period is needed for safety or legal reasons. Zero data retention is available by agreement.',
    termsUrl: 'https://www.anthropic.com/legal/commercial-terms',
    policyUrl: 'https://privacy.anthropic.com',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    tier: 'frontier',
    zdr: 'agreement',
    region: 'US',
    kind: 'openai-compatible',
    batch: { discount: '50%', keeps: 'OpenAI keeps batch files for up to 30 days unless they are deleted.' },
    text: 'OpenAI API.',
    baseUrl: 'https://api.openai.com/v1',
    modelExample: 'Choose from the list',
    model: 'gpt-5',
    suggestedModels: OPENAI_MODELS,
    access: 'public',
    policy:
      'OpenAI states that API data is not used for training unless you opt in, and that it keeps abuse-monitoring logs for up to 30 days. Zero data retention is available to approved customers. The app asks OpenAI not to store each conversation in your dashboard.',
    termsUrl: 'https://openai.com/policies/services-agreement/',
    policyUrl: 'https://platform.openai.com/docs/guides/your-data',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    tier: 'frontier',
    region: 'US',
    kind: 'openai-compatible',
    text: 'Gemini API through its OpenAI-compatible address.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelExample: 'Choose from the list',
    access: 'public',
    policy:
      'Google states that paid use is not used to improve its products, while free-tier use may be used for training and may be read by reviewers. Prompts are logged for a limited time for abuse detection.',
    termsUrl: 'https://ai.google.dev/gemini-api/terms',
  },
  {
    id: 'azure-openai',
    label: 'Azure OpenAI',
    tier: 'frontier',
    zdr: 'agreement',
    kind: 'openai-compatible',
    text: 'OpenAI models inside your own Azure subscription.',
    baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1',
    modelExample: 'Your deployment name',
    caution:
      'Replace YOUR-RESOURCE with the name of your Azure OpenAI resource. The model id is the name you gave the deployment.',
    access: 'public',
    policy:
      'Runs in your own Azure subscription. Microsoft states that prompts are not used for training and are not shared with OpenAI. Prompts may be stored for up to 30 days for abuse monitoring unless your organization has an approved exemption.',
    termsUrl: 'https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/openai/data-privacy',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    tier: 'eu',
    zdr: 'agreement',
    region: 'EU',
    kind: 'openai-compatible',
    text: 'Mistral API, hosted in the EU.',
    baseUrl: 'https://api.mistral.ai/v1',
    modelExample: 'Choose from the list',
    access: 'public',
    policy:
      'Hosted in the EU. Mistral states that paid API data is not used for training by default and is kept for 30 days for abuse monitoring. Zero data retention can be requested.',
    termsUrl: 'https://mistral.ai/terms',
    policyUrl: 'https://help.mistral.ai/en/articles/347390',
  },
  {
    id: 'zai',
    label: 'Z.ai',
    tier: 'china',
    region: 'SG',
    kind: 'openai-compatible',
    text: 'GLM models, pay-per-use API key.',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    modelExample: 'e.g. glm-5.1',
    access: 'public',
    policy:
      "Z.ai's API terms say content is processed in real time and not used for training without your agreement. It has no named zero-retention program yet. Processing is stated as Singapore, with transfers to affiliates permitted.",
    termsUrl: 'https://docs.z.ai/legal-agreement/terms-of-use',
    policyUrl: 'https://docs.z.ai/legal-agreement/privacy-policy',
  },
  {
    id: 'zai-coding',
    label: 'Z.ai Coding Plan',
    hidden: true,
    tier: 'china',
    region: 'SG',
    kind: 'openai-compatible',
    text: 'GLM models on a Coding Plan subscription key.',
    baseUrl: 'https://api.z.ai/api/coding/paas/v4',
    modelExample: 'e.g. glm-5.1',
    caution:
      "A Coding Plan key only works on this address, and the plan is sold for use in coding tools. Check that Z.ai's terms allow document review before relying on it.",
    access: 'public',
    policy:
      "A subscription plan. Z.ai's API terms say content is not used for training without your agreement, but whether the Coding Plan carries the same terms is not confirmed. Processing is stated as Singapore, with transfers to affiliates permitted.",
    termsUrl: 'https://docs.z.ai/legal-agreement/terms-of-use',
    policyUrl: 'https://docs.z.ai/legal-agreement/privacy-policy',
  },
  {
    id: 'qwen',
    label: 'Qwen',
    tier: 'china',
    zdr: 'setting',
    kind: 'openai-compatible',
    batch: { discount: '50%', keeps: 'Alibaba Cloud keeps batch files until they are deleted.' },
    text: 'Alibaba Cloud Model Studio.',
    modelExample: 'e.g. qwen-max',
    regions: [
      {
        label: 'Singapore (international)',
        baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        region: 'SG',
      },
      { label: 'US (Virginia)', baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1', region: 'US' },
      { label: 'China (Beijing)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', region: 'CN' },
    ],
    caution: 'An API key works only in the region it was created in.',
    access: 'public',
    policy:
      'Alibaba Cloud states that it does not use customer data for training. Standard retention applies unless zero data retention is enabled for the workspace, and not every model supports it. Data is processed in the region you choose.',
    termsUrl: 'https://www.alibabacloud.com/help/en/model-studio/data-retention-policy',
  },
  {
    id: 'qwen-token',
    label: 'Qwen Token Plan',
    hidden: true,
    tier: 'china',
    kind: 'openai-compatible',
    text: 'Qwen models on a Token Plan subscription key.',
    baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
    modelExample: 'Choose from the list',
    caution:
      "A Token Plan key is separate from a Model Studio API key and is used on this address. Check that the plan's terms allow document review before relying on it.",
    access: 'public',
    policy:
      'A subscription plan. Alibaba Cloud states that Model Studio does not use customer data for training, but whether the Token Plan carries the same retention terms, and where it is processed, is not confirmed.',
    termsUrl: 'https://www.alibabacloud.com/help/en/model-studio/data-retention-policy',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    tier: 'china',
    region: 'CN',
    kind: 'openai-compatible',
    text: 'DeepSeek API.',
    baseUrl: 'https://api.deepseek.com',
    modelExample: 'e.g. deepseek-chat',
    access: 'public',
    policy:
      "Data is processed and stored in China. DeepSeek's terms allow it to use content to improve its services, and it offers no zero-retention option. Not suited to sensitive material.",
    termsUrl: 'https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html',
  },
  {
    id: 'moonshot',
    label: 'Moonshot (Kimi)',
    tier: 'china',
    region: 'SG',
    kind: 'openai-compatible',
    batch: { discount: '40%', keeps: 'Moonshot keeps batch files until they are deleted.' },
    text: 'Kimi models, international platform.',
    baseUrl: 'https://api.moonshot.ai/v1',
    modelExample: 'Choose from the list',
    access: 'public',
    policy:
      'Moonshot is based in China; its international platform is run by a Singapore company and says data is stored in Singapore, with transfers elsewhere permitted. Its pages disagree on whether API content may be used for training, and it offers no zero-retention option. Read the terms before sending anything sensitive.',
    termsUrl: 'https://platform.moonshot.ai/docs/agreement/modeluse',
    policyUrl: 'https://platform.kimi.ai/docs/agreement/userprivacy',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    tier: 'own',
    kind: 'openai-compatible',
    text: 'Models running on this computer. No key needed.',
    baseUrl: 'http://localhost:11434/v1',
    modelExample: 'Choose from the list',
    keyOptional: true,
    access: 'private',
    dataPolicy: 'Self-hosted: documents stay on this computer',
    caution:
      'Start Ollama first, then choose a model that supports tool calling, such as qwen3 or llama3.3; without it the assistant cannot open documents. Nothing is screened and nothing leaves this computer.',
    policy:
      'Runs on this computer; nothing is sent to anyone. Exception: Ollama model names ending in "-cloud" run on Ollama\'s servers, not here.',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    tier: 'own',
    kind: 'openai-compatible',
    text: 'Models running on this computer. No key needed.',
    baseUrl: 'http://localhost:1234/v1',
    modelExample: 'Choose from the list',
    keyOptional: true,
    access: 'private',
    dataPolicy: 'Self-hosted: documents stay on this computer',
    policy: 'Runs on this computer; nothing is sent to anyone.',
  },
  {
    id: 'custom',
    label: 'Other endpoint',
    tier: 'own',
    kind: 'openai-compatible',
    text: 'vLLM, Ollama on another machine, an internal gateway, or anything that speaks the OpenAI chat format.',
    modelExample: 'e.g. llama-3.3-70b',
    keyOptional: true,
    access: 'private',
    policy:
      'Whatever the people who run this endpoint do with the data. Private only if it is on your own hardware or network.',
  },
];

/** When the policy summaries above were last read against the providers' pages. */
export const POLICIES_REVIEWED = 'November 2026';

export type Access = 'private' | 'public' | 'unknown';
export const ACCESS_LABEL: Record<Access, string> = { private: 'Private', public: 'Public', unknown: 'Not classified' };
export const ACCESS_TEXT: Record<Access, string> = {
  private: 'Runs on hardware you control. Document text is not sent to a third party.',
  public: 'A hosted service run by someone else. Document text and pictures the assistant opens are sent to it.',
  unknown:
    'A server the app doesn’t recognize, outside this computer and your network. Treat it as public unless you know who runs it.',
};

/** An address on this computer or a private network. */
export function isPrivateAddress(baseUrl: string | undefined): boolean {
  try {
    const host = new URL(baseUrl ?? '').hostname.replace(/^\[|\]$/g, '');
    return (
      host === 'localhost' ||
      host === '::1' ||
      /\.(local|internal|lan|home\.arpa)$/.test(host) ||
      /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    );
  } catch {
    return false;
  }
}

type ProfileLike = { kind: ModelKind; baseUrl?: string; model?: string };

/** The preset a saved profile most likely came from. */
export function presetOf(p: ProfileLike): ProviderPreset {
  if (p.kind === 'anthropic') return PROVIDER_PRESETS.find((x) => x.id === 'anthropic')!;
  const match = PROVIDER_PRESETS.find(
    (x) => x.baseUrl === p.baseUrl || x.regions?.some((r) => r.baseUrl === p.baseUrl),
  );
  return match ?? PROVIDER_PRESETS.find((x) => x.id === 'custom')!;
}

/** What a profile's provider charges and keeps for a batch, or null where the app does not offer one. */
export function batchOf(p: ProfileLike & { zdrOnly?: boolean }): ProviderPreset['batch'] | null {
  if (p.zdrOnly) return null;
  return presetOf(p).batch ?? null;
}

/**
 * What each provider takes on a request to answer without thinking first. Most reasoning models
 * can be told so; a few (OpenAI's o-series, some hosted open models) can only be turned down, and
 * some take nothing. A provider that rejects the setting is asked again without it.
 */
const NO_THINKING: Record<string, Record<string, unknown>> = {
  openai: { reasoning_effort: 'none' },
  'azure-openai': { reasoning_effort: 'none' },
  gemini: { reasoning_effort: 'none' },
  openrouter: { reasoning: { enabled: false } },
  together: { reasoning: { enabled: false } },
  groq: { reasoning_effort: 'none' },
  fireworks: { reasoning_effort: 'none' },
  cerebras: { disable_reasoning: true },
  deepinfra: { reasoning_effort: 'none' },
  deepseek: { thinking: { type: 'disabled' } },
  zai: { thinking: { type: 'disabled' } },
  'zai-coding': { thinking: { type: 'disabled' } },
  qwen: { enable_thinking: false },
  'qwen-token': { enable_thinking: false },
  moonshot: { thinking: { type: 'disabled' } },
  ollama: { reasoning_effort: 'none' },
  lmstudio: { reasoning_effort: 'none' },
};

/** One stop on the thinking slider. */
export interface ThinkingStop {
  level: Thinking;
  label: string;
}

const LABEL: Record<Thinking, string> = {
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};
const stops = (levels: Thinking[], labels: Partial<Record<Thinking, string>> = {}): ThinkingStop[] =>
  levels.map((level) => ({ level, label: labels[level] ?? LABEL[level] }));
/** A model that thinks or not, with no levels in between: thinking on is its full thinking, so it reads High. */
const ON_OFF = stops(['off', 'high']);
/** Thinking budgets, in tokens, for hosts that set depth by budget rather than by name. High leaves the model's own limit. */
const BUDGET: Partial<Record<Thinking, number>> = { low: 2048, medium: 8192 };
/** A model that always thinks and has no levels. */
const ALWAYS = stops(['high'], { high: 'Always on' });

/**
 * The thinking levels this model takes, from none to its most, as each provider documents them
 * (read November 2026). The first stop is 'off' only where thinking can be turned off; a model that
 * cannot starts at its lowest level. Where a provider lists no levels for a model, the slider offers
 * what its family takes elsewhere, and a provider that refuses a setting is asked again without it.
 */
export function thinkingStops(p: ProfileLike): ThinkingStop[] {
  const m = (p.model ?? '').toLowerCase();
  if (p.kind === 'anthropic') {
    if (/fable|mythos|opus-5-5/.test(m)) return stops(['low', 'medium', 'high', 'xhigh', 'max']);
    if (/haiku-4|sonnet-4-5|opus-4-[01]|claude-3/.test(m)) return ON_OFF;
    return stops(['off', 'low', 'medium', 'high', 'xhigh', 'max']);
  }
  const id = presetOf(p).id;
  const family = familyStops(m, id);
  if (family) return family;
  switch (id) {
    case 'openai':
    case 'azure-openai':
      if (/gpt-5/.test(m)) return stops(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);
      if (/(^|\/)o\d/.test(m)) return stops(['low', 'medium', 'high']);
      return ON_OFF;
    case 'gemini':
      if (/gemini-2\.5-pro/.test(m)) return stops(['low', 'medium', 'high']);
      if (/gemini-2\.5/.test(m)) return stops(['off', 'low', 'medium', 'high']);
      if (/flash/.test(m)) return stops(['minimal', 'low', 'medium', 'high']);
      if (/neon|hydrogen/.test(m)) return stops(['low', 'medium', 'high', 'xhigh']);
      return stops(['low', 'medium', 'high']);
    case 'openrouter':
      return stops(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
    case 'deepseek':
      return stops(['off', 'low', 'high', 'max']);
    case 'moonshot':
    case 'zai':
    case 'zai-coding':
      return ON_OFF;
    case 'groq':
    case 'cerebras':
    case 'fireworks':
    case 'deepinfra':
    case 'together':
    case 'ollama':
    case 'lmstudio':
      return stops(['off', 'low', 'medium', 'high']);
    default:
      return ON_OFF;
  }
}

/** A model that does not think at all. */
const NONE = stops(['off'], { off: 'None' });

/**
 * Open model families take the levels their maker documents, wherever they are hosted (read
 * November 2026): a DeepSeek model on Alibaba Cloud or DeepInfra offers what DeepSeek's own API does.
 * Undefined for a model this does not recognize, which then gets its host's usual levels.
 */
function familyStops(m: string, host: string): ThinkingStop[] | undefined {
  // Thinking-only releases: R1, QwQ, *-thinking and max previews.
  if (/deepseek-r1|qwq|-thinking|max-preview|qwen3\.8-2\.4t/.test(m))
    return /qwen/.test(m) ? stops(['low', 'medium', 'high']) : ALWAYS;
  // DeepSeek V4 and its flash, pro and dated releases: low, high and max, or off.
  if (/deepseek-(v4|flash|pro)/.test(m)) return stops(['off', 'low', 'high', 'max']);
  if (/deepseek-(v3\.[12]|chat)/.test(m)) return ON_OFF;
  if (/gpt-oss/.test(m)) return stops(['low', 'medium', 'high']);
  if (/kimi-k3\.1/.test(m)) return stops(['low', 'medium', 'high', 'max']);
  if (/kimi-k3/.test(m)) return stops(['low', 'high', 'max']);
  if (/kimi-k2\.[5-9]/.test(m)) return ON_OFF;
  if (/kimi-k2/.test(m)) return NONE;
  if (/glm-5\.3/.test(m)) return host === 'cerebras' ? stops(['low', 'high', 'max']) : ALWAYS;
  if (/glm-(4\.[5-9]|5)/.test(m)) return ON_OFF;
  if (/minimax-m3(?!\.1)/.test(m)) return ON_OFF;
  if (/minimax-m/.test(m)) return ALWAYS;
  // Qwen sets depth with a token budget on Alibaba Cloud; other hosts take named levels for it.
  if (/qwen(3|4|-plus|-flash)/.test(m)) return stops(['off', 'low', 'medium', 'high']);
  return undefined;
}

/** The level closest to the one chosen that this model takes: the highest at or below it, else its lowest. */
export function fitThinking(p: ProfileLike, wanted: Thinking): Thinking {
  const offered = thinkingStops(p).map((s) => s.level);
  const rank = (t: Thinking) => THINKING_ORDER.indexOf(t);
  const below = offered.filter((t) => rank(t) <= rank(wanted));
  return below.length > 0 ? below[below.length - 1] : offered[0];
}

/** The request settings for a thinking level on an OpenAI-compatible provider. Nothing is sent for a model that always thinks. */
export function thinkingParams(p: ProfileLike, wanted: Thinking): Record<string, unknown> {
  const offered = thinkingStops(p);
  const level = fitThinking(p, wanted);
  if (offered.length === 1) return {};
  if (level === 'off') return noThinkingParams(p);
  const onOff = offered.length === 2 && offered[0].level === 'off' && offered[1].level === 'high';
  switch (presetOf(p).id) {
    case 'openrouter':
      return { reasoning: { effort: level } };
    case 'together':
      return { reasoning: { effort: level } };
    case 'deepseek':
      return { thinking: { type: 'enabled' }, reasoning_effort: level };
    case 'zai':
    case 'zai-coding':
    case 'moonshot':
      // Kimi K3 rejects the thinking switch and takes an effort instead.
      return onOff ? { thinking: { type: 'enabled' } } : { reasoning_effort: level };
    case 'qwen':
    case 'qwen-token':
      // Qwen models take a token budget; other makers' models there take their own named level.
      if (/qwen/i.test(p.model ?? ''))
        return { enable_thinking: true, ...(BUDGET[level] ? { thinking_budget: BUDGET[level] } : {}) };
      return { enable_thinking: true, ...(onOff ? {} : { reasoning_effort: level }) };
    default:
      return onOff ? {} : { reasoning_effort: level };
  }
}

/** The request settings that turn thinking off for this profile's provider, or none where it has no such setting. */
export function noThinkingParams(p: ProfileLike): Record<string, unknown> {
  if (p.kind === 'anthropic') return { thinking: { type: 'disabled' } };
  return NO_THINKING[presetOf(p).id] ?? {};
}

/**
 * Where a profile's calls go, as the audit log names it: its own address, or `unset` when it has none. Callers differ
 * in what they write for no address ("api.anthropic.com" for a call, "default" for a setting change); the entries are
 * hashed into the log, so each keeps its own word.
 */
export function endpointOf(p: ProfileLike, unset = 'api.anthropic.com'): string {
  return p.baseUrl ?? unset;
}

/** The model a document is opened for, as its access record names it: the profile, the model, where it is sent, and how. */
export function modelOf(p: ProfileLike & { name: string; model: string }) {
  return { profile: p.name, model: p.model, endpoint: endpointOf(p), access: accessOf(p) };
}

/** Whether document text sent to this profile leaves hardware the user controls. */
export function accessOf(p: ProfileLike): Access {
  if (p.kind === 'anthropic') return p.baseUrl && isPrivateAddress(p.baseUrl) ? 'unknown' : 'public';
  if (isPrivateAddress(p.baseUrl)) return 'private';
  const preset = presetOf(p);
  return preset.id === 'custom' || preset.access === 'private' ? 'unknown' : 'public';
}

/**
 * True when a profile points at a hosted service and no key is saved for it on this computer, so
 * a request would be refused. Claude profiles may still take their key from the environment, and
 * private endpoints often need none, so those are not counted.
 */
export function missingKey(p: ProfileLike & { hasKey?: boolean }): boolean {
  if (p.hasKey || p.kind === 'anthropic') return false;
  if (accessOf(p) === 'private') return false;
  return !presetOf(p).keyOptional;
}

/** How many models a setup's list, or its names for models, may hold. */
export const MODEL_LIST_MAX = 200;

type Listed = { model: string; modelList?: ModelList; modelAliases?: Record<string, string> };

/** Whether a profile offers this model of its provider: its own always, and the rest as its model list says. */
export function modelOffered(p: Listed, model: string): boolean {
  if (model === p.model || !p.modelList) return true;
  const listed = p.modelList.models.includes(model);
  return p.modelList.mode === 'allowed' ? listed : !listed;
}

/**
 * The models a profile offers, its own first: of the ones its provider lists (`fetched`), those its model list
 * leaves in. An 'allowed' list is offered as written, whether or not the provider's list has arrived.
 */
export function offeredModels(p: Listed, fetched: string[]): string[] {
  const rest = p.modelList?.mode === 'allowed' ? p.modelList.models : fetched.filter((m) => modelOffered(p, m));
  return [p.model, ...rest.filter((m, i) => m !== p.model && rest.indexOf(m) === i)];
}

/** What a model is called on the screens: the name its profile gives it, or its id. */
export function modelLabel(p: Pick<Listed, 'modelAliases'> | undefined, model: string): string {
  const alias = p?.modelAliases;
  return (alias && Object.hasOwn(alias, model) && alias[model]) || model;
}

/** A profile a review can actually run on from this computer. */
export function usableModel(p: ProfileLike & { hasKey?: boolean }): boolean {
  // The built-in Claude profile only counts once it has a key to call with.
  return p.kind === 'anthropic' ? Boolean(p.hasKey) : !missingKey(p);
}

/** Where requests to this profile are processed, where the provider says. Follows the region chosen for the address. */
export function regionOf(p: ProfileLike): Region | undefined {
  if (accessOf(p) !== 'public') return undefined;
  const preset = presetOf(p);
  return preset.regions?.find((r) => r.baseUrl === p.baseUrl)?.region ?? preset.region;
}

/** The zero-retention standing of the provider behind a profile, if it is one the app knows. */
export function zdrOf(p: ProfileLike): Zdr | undefined {
  return accessOf(p) === 'public' ? presetOf(p).zdr : undefined;
}

/** The label shown on a profile whose provider screens what it is sent. */
export const SCREENS_LABEL = 'Screens content';

/**
 * Why a profile's provider may turn away what it is sent for its content, before any model reads it, or null where
 * the app knows of no such screening. Only providers whose refusal codes the app recognizes (see
 * src/main/models/refusal.ts) are named: Alibaba Cloud's Qwen endpoints, Azure OpenAI and OpenAI. Anthropic,
 * DeepSeek's own API and servers on your own hardware or network do not screen what they are sent this way.
 */
export function screensInput(p: ProfileLike): string | null {
  if (p.kind !== 'openai-compatible' || isPrivateAddress(p.baseUrl)) return null;
  let host: string;
  try {
    host = new URL(p.baseUrl ?? '').hostname.toLowerCase();
  } catch {
    return null;
  }
  const id = presetOf(p).id;
  if (id === 'qwen' || id === 'qwen-token' || /(^|\.)(aliyuncs\.com|qwencloudapi\.com|alibabacloud\.com)$/.test(host))
    return 'Alibaba Cloud checks everything it is sent and refuses text it flags, such as violent or sexual passages in a case file (data_inspection_failed).';
  if (/\.(openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/.test(host))
    return "Azure OpenAI's content filter checks what it is sent and can refuse it (content_filter).";
  if (id === 'openai' || host === 'api.openai.com')
    return 'OpenAI checks what it is sent and can refuse it for its content (content_policy_violation).';
  return null;
}

/**
 * Privacy settings a provider accepts on the request itself. The app sends every one that exists,
 * and only to the provider that understands it, because others refuse fields they do not know.
 * Most providers have none: their retention is decided by the account, not the request.
 */
export function privacyParams(p: ProfileLike & { zdrOnly?: boolean }): Record<string, unknown> {
  if (p.kind !== 'openai-compatible') return {};
  switch (presetOf(p).id) {
    // Do not keep the conversation as a stored completion in the account's dashboard.
    case 'openai':
      return { store: false };
    // Never route to a host that stores or trains on data; with the switch on, only to hosts declaring zero retention.
    case 'openrouter':
      return { provider: { data_collection: 'deny', ...(p.zdrOnly ? { zdr: true } : {}) } };
    default:
      return {};
  }
}
