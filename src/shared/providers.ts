import type { ModelKind } from './types';

/**
 * Ready-made starting points for the "connect an AI model" form. A preset only
 * fills in the address. Each also carries a short summary of what the provider
 * says about the data it receives and a link to its terms: a starting point
 * for the person choosing, never a guarantee, and dated by POLICIES_REVIEWED. Model ids are looked up from the endpoint rather than listed
 * here, because they change faster than this file would.
 */
export interface ProviderPreset {
  id: string;
  label: string;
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
  keyOptional?: boolean;
}

export type Tier = 'zdr' | 'frontier' | 'eu' | 'china' | 'own';
export type Zdr = 'default' | 'setting' | 'agreement';
export type Region = 'US' | 'EU' | 'SG' | 'CN';

export const TIERS: { id: Tier; label: string; text: string }[] = [
  { id: 'zdr', label: 'Zero data retention', text: 'Hosts that state they keep no prompts or outputs, or let you switch retention off yourself.' },
  { id: 'frontier', label: 'Frontier models, US', text: 'Kept for a limited time for abuse monitoring. Zero retention only by agreement with the provider.' },
  { id: 'eu', label: 'Europe', text: 'Processed in the EU.' },
  { id: 'china', label: 'Chinese model makers', text: 'Run by companies based in China. Check where each one processes data, and prefer a zero-retention host of the same model for sensitive material.' },
  { id: 'own', label: 'On your own hardware or network', text: 'Nothing is sent to a third party.' },
];

export const REGION_LABEL: Record<Region, string> = { US: 'United States', EU: 'European Union', SG: 'Singapore', CN: 'China' };
export const ZDR_LABEL: Record<Zdr, string> = { default: 'ZDR', setting: 'ZDR setting', agreement: 'ZDR on request' };
export const ZDR_TEXT: Record<Zdr, string> = {
  default: 'Zero data retention by default: the provider states it keeps no prompts or outputs.',
  setting: 'Zero data retention is a switch on your own account with the provider. The app cannot turn it on for you.',
  agreement: 'Zero data retention only for customers the provider approves. Without that, prompts are kept for a limited time.',
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'fireworks', label: 'Fireworks', tier: 'zdr', zdr: 'default', region: 'US', kind: 'openai-compatible',
    text: 'Open models such as Qwen, GLM, DeepSeek and Kimi, hosted in the US.', baseUrl: 'https://api.fireworks.ai/inference/v1',
    modelExample: 'Choose from the list',
    caution: 'Zero retention covers the open models this app calls through chat completions. Confirm it for your account before recording it in the data-handling note.',
    access: 'public',
    policy: "Fireworks states that it has zero data retention by default: it does not log or store prompts or outputs for open models unless you opt in, and does not train on them.",
    termsUrl: 'https://fireworks.ai/terms-of-service',
    policyUrl: 'https://docs.fireworks.ai/guides/security_compliance/data_handling',
  },
  {
    id: 'cerebras', label: 'Cerebras', tier: 'zdr', zdr: 'default', region: 'US', kind: 'openai-compatible',
    text: 'A small set of open models served very fast.', baseUrl: 'https://api.cerebras.ai/v1', modelExample: 'Choose from the list',
    caution: "This comes from Cerebras's general privacy policy; there is no setting to check. Confirm its current terms before recording it in the data-handling note.",
    access: 'public',
    policy: "Cerebras's privacy policy states that what you send to and receive from its inference service is not retained, and that related logs are deleted once no longer needed.",
    termsUrl: 'https://www.cerebras.ai/terms-of-service',
  },
  {
    id: 'groq', label: 'Groq', tier: 'zdr', zdr: 'setting', region: 'US', kind: 'openai-compatible',
    text: 'Open models served fast.', baseUrl: 'https://api.groq.com/openai/v1', modelExample: 'Choose from the list',
    caution: 'Turn on Zero Data Retention under Data Controls in the Groq console. Without it Groq may keep prompts for up to 30 days to investigate faults and abuse. The app cannot switch it on for you.',
    access: 'public',
    policy: "Groq states that it does not train on customer data and does not keep inference data by default, but may log prompts for up to 30 days for reliability and abuse. Any customer can turn on Zero Data Retention in the console's Data Controls.",
    termsUrl: 'https://groq.com/terms-of-use',
    policyUrl: 'https://console.groq.com/docs/your-data',
  },
  {
    id: 'together', label: 'Together AI', tier: 'zdr', zdr: 'setting', region: 'US', kind: 'openai-compatible',
    text: 'Open models such as Qwen, GLM, DeepSeek and Llama.', baseUrl: 'https://api.together.xyz/v1', modelExample: 'Choose from the list',
    caution: "Check in your Together account's privacy settings that “Store prompts and model responses” is set to No. New organisations start that way; older ones may not. The app cannot switch it for you.",
    access: 'public',
    policy: "Together states that it does not train on your data unless you opt in. Zero data retention is a setting on your account, on by default for new organisations.",
    termsUrl: 'https://www.together.ai/terms-of-service',
    policyUrl: 'https://www.together.ai/privacy',
  },
  {
    id: 'openrouter', label: 'OpenRouter', tier: 'zdr', zdr: 'setting', region: 'US', kind: 'openai-compatible',
    text: 'One key for many providers.', baseUrl: 'https://openrouter.ai/api/v1', modelExample: 'Choose from the list', zdrOption: true,
    caution: 'OpenRouter passes requests on to other providers, so document text reaches whichever one serves the model you pick, in whatever country that host runs.',
    access: 'public',
    policy: "OpenRouter says it does not store prompts unless you turn logging on. It passes each request to another host, and that host's own policy applies. The app always asks OpenRouter to skip hosts that store or train on data, and the zero-retention switch limits routing to hosts that declare they keep nothing.",
    termsUrl: 'https://openrouter.ai/terms',
    policyUrl: 'https://openrouter.ai/docs/guides/privacy/zero-data-retention',
  },
  {
    id: 'anthropic', label: 'Claude', tier: 'frontier', zdr: 'agreement', region: 'US', kind: 'anthropic',
    text: 'Anthropic API, or your gateway to it.', modelExample: 'claude-opus-5-5', model: 'claude-opus-5-5',
    access: 'public',
    policy: "Anthropic states that API inputs and outputs are not used to train its models by default and are deleted within 30 days unless a longer period is needed for safety or legal reasons. Zero data retention is available by agreement.",
    termsUrl: 'https://www.anthropic.com/legal/commercial-terms',
    policyUrl: 'https://privacy.anthropic.com',
  },
  {
    id: 'openai', label: 'OpenAI', tier: 'frontier', zdr: 'agreement', region: 'US', kind: 'openai-compatible',
    text: 'OpenAI API.', baseUrl: 'https://api.openai.com/v1', modelExample: 'Choose from the list',
    access: 'public',
    policy: "OpenAI states that API data is not used for training unless you opt in, and that it keeps abuse-monitoring logs for up to 30 days. Zero data retention is available to approved customers. The app asks OpenAI not to store each conversation in your dashboard.",
    termsUrl: 'https://openai.com/policies/services-agreement/',
    policyUrl: 'https://platform.openai.com/docs/guides/your-data',
  },
  {
    id: 'gemini', label: 'Google Gemini', tier: 'frontier', region: 'US', kind: 'openai-compatible',
    text: 'Gemini API through its OpenAI-compatible address.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', modelExample: 'Choose from the list',
    access: 'public',
    policy: "Google states that paid use is not used to improve its products, while free-tier use may be used for training and may be read by reviewers. Prompts are logged for a limited time for abuse detection.",
    termsUrl: 'https://ai.google.dev/gemini-api/terms',
  },
  {
    id: 'azure-openai', label: 'Azure OpenAI', tier: 'frontier', zdr: 'agreement', kind: 'openai-compatible',
    text: 'OpenAI models inside your own Azure subscription.',
    baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1', modelExample: 'Your deployment name',
    caution: 'Replace YOUR-RESOURCE with the name of your Azure OpenAI resource. The model id is the name you gave the deployment.',
    access: 'public',
    policy: "Runs in your own Azure subscription. Microsoft states that prompts are not used for training and are not shared with OpenAI. Prompts may be stored for up to 30 days for abuse monitoring unless your organisation has an approved exemption.",
    termsUrl: 'https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/openai/data-privacy',
  },
  {
    id: 'mistral', label: 'Mistral', tier: 'eu', zdr: 'agreement', region: 'EU', kind: 'openai-compatible',
    text: 'Mistral API, hosted in the EU.', baseUrl: 'https://api.mistral.ai/v1', modelExample: 'Choose from the list',
    access: 'public',
    policy: "Hosted in the EU. Mistral states that paid API data is not used for training by default and is kept for 30 days for abuse monitoring. Zero data retention can be requested.",
    termsUrl: 'https://mistral.ai/terms',
    policyUrl: 'https://help.mistral.ai/en/articles/347390',
  },
  {
    id: 'zai', label: 'Z.ai', tier: 'china', region: 'SG', kind: 'openai-compatible',
    text: 'GLM models, pay-per-use API key.', baseUrl: 'https://api.z.ai/api/paas/v4', modelExample: 'e.g. glm-5.1',
    access: 'public',
    policy: "Z.ai's API terms say content is processed in real time and not used for training without your agreement. It has no named zero-retention programme yet. Processing is stated as Singapore, with transfers to affiliates permitted.",
    termsUrl: 'https://docs.z.ai/legal-agreement/terms-of-use',
    policyUrl: 'https://docs.z.ai/legal-agreement/privacy-policy',
  },
  {
    id: 'zai-coding', label: 'Z.ai Coding Plan', tier: 'china', region: 'SG', kind: 'openai-compatible',
    text: 'GLM models on a Coding Plan subscription key.', baseUrl: 'https://api.z.ai/api/coding/paas/v4', modelExample: 'e.g. glm-5.1',
    caution: 'A Coding Plan key only works on this address, and the plan is sold for use in coding tools. Check that Z.ai\'s terms allow document review before relying on it.',
    access: 'public',
    policy: "A subscription plan. Z.ai's API terms say content is not used for training without your agreement, but whether the Coding Plan carries the same terms is not confirmed. Processing is stated as Singapore, with transfers to affiliates permitted.",
    termsUrl: 'https://docs.z.ai/legal-agreement/terms-of-use',
    policyUrl: 'https://docs.z.ai/legal-agreement/privacy-policy',
  },
  {
    id: 'qwen', label: 'Qwen', tier: 'china', zdr: 'setting', kind: 'openai-compatible',
    text: 'Alibaba Cloud Model Studio.', modelExample: 'e.g. qwen-max',
    regions: [
      { label: 'Singapore (international)', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', region: 'SG' },
      { label: 'US (Virginia)', baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1', region: 'US' },
      { label: 'China (Beijing)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', region: 'CN' },
    ],
    caution: 'An API key works only in the region it was created in.',
    access: 'public',
    policy: "Alibaba Cloud states that it does not use customer data for training. Standard retention applies unless zero data retention is enabled for the workspace, and not every model supports it. Data is processed in the region you choose.",
    termsUrl: 'https://www.alibabacloud.com/help/en/model-studio/data-retention-policy',
  },
  {
    id: 'qwen-token', label: 'Qwen Token Plan', tier: 'china', kind: 'openai-compatible',
    text: 'Qwen models on a Token Plan subscription key.', baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
    modelExample: 'Choose from the list',
    caution: 'A Token Plan key is separate from a Model Studio API key and is used on this address. Check that the plan\'s terms allow document review before relying on it.',
    access: 'public',
    policy: "A subscription plan. Alibaba Cloud states that Model Studio does not use customer data for training, but whether the Token Plan carries the same retention terms, and where it is processed, is not confirmed.",
    termsUrl: 'https://www.alibabacloud.com/help/en/model-studio/data-retention-policy',
  },
  {
    id: 'deepseek', label: 'DeepSeek', tier: 'china', region: 'CN', kind: 'openai-compatible',
    text: 'DeepSeek API.', baseUrl: 'https://api.deepseek.com', modelExample: 'e.g. deepseek-chat',
    access: 'public',
    policy: "Data is processed and stored in China. DeepSeek's terms allow it to use content to improve its services, and it offers no zero-retention option. Not suited to sensitive material.",
    termsUrl: 'https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html',
  },
  {
    id: 'moonshot', label: 'Moonshot (Kimi)', tier: 'china', region: 'SG', kind: 'openai-compatible',
    text: 'Kimi models, international platform.', baseUrl: 'https://api.moonshot.ai/v1', modelExample: 'Choose from the list',
    access: 'public',
    policy: "Moonshot is based in China; its international platform is run by a Singapore company and says data is stored in Singapore, with transfers elsewhere permitted. Its pages disagree on whether API content may be used for training, and it offers no zero-retention option. Read the terms before sending anything sensitive.",
    termsUrl: 'https://platform.moonshot.ai/docs/agreement/modeluse',
    policyUrl: 'https://platform.kimi.ai/docs/agreement/userprivacy',
  },
  {
    id: 'ollama', label: 'Ollama', tier: 'own', kind: 'openai-compatible',
    text: 'Models running on this computer.', baseUrl: 'http://localhost:11434/v1', modelExample: 'Choose from the list', keyOptional: true,
    access: 'private',
    policy: "Runs on this computer; nothing is sent to anyone. Exception: Ollama model names ending in \"-cloud\" run on Ollama's servers, not here.",
  },
  {
    id: 'lmstudio', label: 'LM Studio', tier: 'own', kind: 'openai-compatible',
    text: 'Models running on this computer.', baseUrl: 'http://localhost:1234/v1', modelExample: 'Choose from the list', keyOptional: true,
    access: 'private',
    policy: "Runs on this computer; nothing is sent to anyone.",
  },
  {
    id: 'custom', label: 'Other endpoint', tier: 'own', kind: 'openai-compatible',
    text: 'vLLM, an internal gateway, or anything that speaks the OpenAI chat format.', modelExample: 'e.g. llama-3.3-70b', keyOptional: true,
    access: 'private',
    policy: "Whatever the people who run this endpoint do with the data. Private only if it is on your own hardware or network.",
  },
];

/** When the policy summaries above were last read against the providers' pages. */
export const POLICIES_REVIEWED = 'November 2026';

export type Access = 'private' | 'public' | 'unknown';
export const ACCESS_LABEL: Record<Access, string> = { private: 'Private', public: 'Public', unknown: 'Not classified' };
export const ACCESS_TEXT: Record<Access, string> = {
  private: 'Runs on hardware you control. Document text is not sent to a third party.',
  public: 'A hosted service run by someone else. Document text and pictures the assistant opens are sent to it.',
  unknown: 'A server the app doesn’t recognise, outside this computer and your network. Treat it as public unless you know who runs it.',
};

/** An address on this computer or a private network. */
export function isPrivateAddress(baseUrl: string | undefined): boolean {
  try {
    const host = new URL(baseUrl ?? '').hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /\.(local|internal|lan|home\.arpa)$/.test(host) ||
      /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  } catch {
    return false;
  }
}

type ProfileLike = { kind: ModelKind; baseUrl?: string };

/** The preset a saved profile most likely came from. */
export function presetOf(p: ProfileLike): ProviderPreset {
  if (p.kind === 'anthropic') return PROVIDER_PRESETS.find((x) => x.id === 'anthropic')!;
  const match = PROVIDER_PRESETS.find((x) => x.baseUrl === p.baseUrl || x.regions?.some((r) => r.baseUrl === p.baseUrl));
  return match ?? PROVIDER_PRESETS.find((x) => x.id === 'custom')!;
}

/**
 * What each provider takes on a request to answer without thinking first. Most reasoning models
 * can be told so; a few (OpenAI's o-series, some hosted open models) can only be turned down, and
 * some take nothing. A provider that rejects the setting is asked again without it.
 */
const NO_THINKING: Record<string, Record<string, unknown>> = {
  openai: { reasoning_effort: 'minimal' },
  'azure-openai': { reasoning_effort: 'minimal' },
  gemini: { reasoning_effort: 'none' },
  openrouter: { reasoning: { enabled: false } },
  together: { reasoning: { enabled: false } },
  groq: { reasoning_effort: 'none' },
  fireworks: { reasoning_effort: 'none' },
  cerebras: { disable_reasoning: true },
  deepseek: { thinking: { type: 'disabled' } },
  zai: { thinking: { type: 'disabled' } },
  'zai-coding': { thinking: { type: 'disabled' } },
  qwen: { enable_thinking: false },
  'qwen-token': { enable_thinking: false },
  moonshot: { thinking: { type: 'disabled' } },
  ollama: { reasoning_effort: 'none' },
  lmstudio: { reasoning_effort: 'none' },
};

/** The request settings that turn thinking off for this profile's provider, or none where it has no such setting. */
export function noThinkingParams(p: ProfileLike): Record<string, unknown> {
  if (p.kind === 'anthropic') return { thinking: { type: 'disabled' } };
  return NO_THINKING[presetOf(p).id] ?? {};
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
