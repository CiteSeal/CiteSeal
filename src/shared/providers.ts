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
  group: 'hosted' | 'self-hosted';
  kind: ModelKind;
  /** One line under the name on the picker. */
  text: string;
  baseUrl?: string;
  /** Where the address depends on the account's region. The first is the default. */
  regions?: { label: string; baseUrl: string }[];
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

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'anthropic', label: 'Claude', group: 'hosted', kind: 'anthropic',
    text: 'Anthropic API, or your gateway to it.', modelExample: 'claude-opus-5-5', model: 'claude-opus-5-5',
    access: 'public',
    policy: "Anthropic states that API inputs and outputs are not used to train its models by default and are deleted within 30 days unless a longer period is needed for safety or legal reasons. Zero data retention is available by agreement.",
    termsUrl: 'https://www.anthropic.com/legal/commercial-terms',
    policyUrl: 'https://privacy.anthropic.com',
  },
  {
    id: 'openai', label: 'OpenAI', group: 'hosted', kind: 'openai-compatible',
    text: 'OpenAI API.', baseUrl: 'https://api.openai.com/v1', modelExample: 'Choose from the list',
    access: 'public',
    policy: "OpenAI states that API data is not used for training unless you opt in, and that it keeps abuse-monitoring logs for up to 30 days. Zero data retention is available to approved customers.",
    termsUrl: 'https://openai.com/policies/services-agreement/',
    policyUrl: 'https://platform.openai.com/docs/guides/your-data',
  },
  {
    id: 'azure-openai', label: 'Azure OpenAI', group: 'hosted', kind: 'openai-compatible',
    text: 'OpenAI models inside your own Azure subscription.',
    baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1', modelExample: 'Your deployment name',
    caution: 'Replace YOUR-RESOURCE with the name of your Azure OpenAI resource. The model id is the name you gave the deployment.',
    access: 'public',
    policy: "Runs in your own Azure subscription. Microsoft states that prompts are not used for training and are not shared with OpenAI. Prompts may be stored for up to 30 days for abuse monitoring unless your organisation has an approved exemption.",
    termsUrl: 'https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/openai/data-privacy',
  },
  {
    id: 'gemini', label: 'Google Gemini', group: 'hosted', kind: 'openai-compatible',
    text: 'Gemini API through its OpenAI-compatible address.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', modelExample: 'Choose from the list',
    access: 'public',
    policy: "Google states that paid use is not used to improve its products, while free-tier use may be used for training and may be read by reviewers. Prompts are logged for a limited time for abuse detection.",
    termsUrl: 'https://ai.google.dev/gemini-api/terms',
  },
  {
    id: 'zai', label: 'Z.ai', group: 'hosted', kind: 'openai-compatible',
    text: 'GLM models, pay-per-use API key.', baseUrl: 'https://api.z.ai/api/paas/v4', modelExample: 'e.g. glm-5.1',
    access: 'public',
    policy: "Z.ai's API terms say content is processed in real time and not used for training without your agreement. It has no named zero-retention programme yet. Processing is stated as Singapore, with transfers to affiliates permitted.",
    termsUrl: 'https://docs.z.ai/legal-agreement/terms-of-use',
    policyUrl: 'https://docs.z.ai/legal-agreement/privacy-policy',
  },
  {
    id: 'zai-coding', label: 'Z.ai Coding Plan', group: 'hosted', kind: 'openai-compatible',
    text: 'GLM models on a Coding Plan subscription key.', baseUrl: 'https://api.z.ai/api/coding/paas/v4', modelExample: 'e.g. glm-5.1',
    caution: 'A Coding Plan key only works on this address, and the plan is sold for use in coding tools. Check that Z.ai\'s terms allow document review before relying on it.',
    access: 'public',
    policy: "A subscription plan. Z.ai's API terms say content is not used for training without your agreement, but whether the Coding Plan carries the same terms is not confirmed. Processing is stated as Singapore, with transfers to affiliates permitted.",
    termsUrl: 'https://docs.z.ai/legal-agreement/terms-of-use',
    policyUrl: 'https://docs.z.ai/legal-agreement/privacy-policy',
  },
  {
    id: 'qwen', label: 'Qwen', group: 'hosted', kind: 'openai-compatible',
    text: 'Alibaba Cloud Model Studio.', modelExample: 'e.g. qwen-max',
    regions: [
      { label: 'Singapore (international)', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
      { label: 'US (Virginia)', baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1' },
      { label: 'China (Beijing)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
    ],
    caution: 'An API key works only in the region it was created in.',
    access: 'public',
    policy: "Alibaba Cloud states that it does not use customer data for training. Standard retention applies unless zero data retention is enabled for the workspace, and not every model supports it. Data is processed in the region you choose.",
    termsUrl: 'https://www.alibabacloud.com/help/en/model-studio/data-retention-policy',
  },
  {
    id: 'qwen-token', label: 'Qwen Token Plan', group: 'hosted', kind: 'openai-compatible',
    text: 'Qwen models on a Token Plan subscription key.', baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
    modelExample: 'Choose from the list',
    caution: 'A Token Plan key is separate from a Model Studio API key and is used on this address. Check that the plan\'s terms allow document review before relying on it.',
    access: 'public',
    policy: "A subscription plan. Alibaba Cloud states that Model Studio does not use customer data for training, but whether the Token Plan carries the same retention terms is not confirmed.",
    termsUrl: 'https://www.alibabacloud.com/help/en/model-studio/data-retention-policy',
  },
  {
    id: 'mistral', label: 'Mistral', group: 'hosted', kind: 'openai-compatible',
    text: 'Mistral API, hosted in the EU.', baseUrl: 'https://api.mistral.ai/v1', modelExample: 'Choose from the list',
    access: 'public',
    policy: "Hosted in the EU. Mistral states that paid API data is not used for training by default and is kept for 30 days for abuse monitoring. Zero data retention can be requested.",
    termsUrl: 'https://mistral.ai/terms',
    policyUrl: 'https://help.mistral.ai/en/articles/347390',
  },
  {
    id: 'deepseek', label: 'DeepSeek', group: 'hosted', kind: 'openai-compatible',
    text: 'DeepSeek API.', baseUrl: 'https://api.deepseek.com', modelExample: 'e.g. deepseek-chat',
    access: 'public',
    policy: "Data is processed and stored in China. DeepSeek's terms allow it to use content to improve its services, and it offers no zero-retention option. Not suited to sensitive material.",
    termsUrl: 'https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html',
  },
  {
    id: 'moonshot', label: 'Moonshot (Kimi)', group: 'hosted', kind: 'openai-compatible',
    text: 'Kimi models.', baseUrl: 'https://api.moonshot.ai/v1', modelExample: 'Choose from the list',
    access: 'public',
    policy: "Operated by a company based in China. Its retention period and use of content for training are not clearly stated; read the terms before sending anything sensitive.",
    termsUrl: 'https://platform.moonshot.ai/docs/agreement/modeluse',
  },
  {
    id: 'groq', label: 'Groq', group: 'hosted', kind: 'openai-compatible',
    text: 'Open models served fast.', baseUrl: 'https://api.groq.com/openai/v1', modelExample: 'Choose from the list',
    access: 'public',
    policy: "Groq states that it does not train on customer data and does not keep prompts by default, apart from limited logs for reliability and abuse. A zero-retention setting is available in its console.",
    termsUrl: 'https://groq.com/terms-of-use',
    policyUrl: 'https://console.groq.com/docs/your-data',
  },
  {
    id: 'fireworks', label: 'Fireworks', group: 'hosted', kind: 'openai-compatible',
    text: 'Open models such as Qwen, GLM, DeepSeek and Kimi, hosted in the US.', baseUrl: 'https://api.fireworks.ai/inference/v1',
    modelExample: 'Choose from the list',
    caution: 'Fireworks says it keeps no prompts or outputs for open models by default. Confirm that for your account before recording it in the data-handling note.',
    access: 'public',
    policy: "Fireworks states that it keeps no prompts or outputs for open models by default and does not train on them.",
    termsUrl: 'https://fireworks.ai/terms-of-service',
    policyUrl: 'https://docs.fireworks.ai/guides/security_compliance/data_handling',
  },
  {
    id: 'together', label: 'Together AI', group: 'hosted', kind: 'openai-compatible',
    text: 'Open models such as Qwen, GLM, DeepSeek and Llama.', baseUrl: 'https://api.together.xyz/v1', modelExample: 'Choose from the list',
    caution: 'Zero data retention is a setting on your Together account, not the default everywhere. Check it is on before relying on it.',
    access: 'public',
    policy: "Together states that it does not train on your data without permission. Whether prompts are kept depends on a zero-data-retention setting on your account.",
    termsUrl: 'https://www.together.ai/terms-of-service',
    policyUrl: 'https://www.together.ai/privacy',
  },
  {
    id: 'cerebras', label: 'Cerebras', group: 'hosted', kind: 'openai-compatible',
    text: 'A small set of open models served very fast.', baseUrl: 'https://api.cerebras.ai/v1', modelExample: 'Choose from the list',
    caution: 'Cerebras is reported not to retain prompts by default. Confirm its current terms before recording that in the data-handling note.',
    access: 'public',
    policy: "Cerebras is reported not to keep prompts by default. Read its terms for its position on training and retention.",
    termsUrl: 'https://www.cerebras.ai/terms-of-service',
  },
  {
    id: 'openrouter', label: 'OpenRouter', group: 'hosted', kind: 'openai-compatible',
    text: 'One key for many providers.', baseUrl: 'https://openrouter.ai/api/v1', modelExample: 'Choose from the list', zdrOption: true,
    caution: 'OpenRouter passes requests on to other providers, so document text reaches whichever one serves the model you pick.',
    access: 'public',
    policy: "OpenRouter says it does not store prompts unless you turn logging on. It passes each request to another host, and that host's own policy applies. The zero-retention switch limits routing to hosts that declare they keep nothing.",
    termsUrl: 'https://openrouter.ai/terms',
    policyUrl: 'https://openrouter.ai/docs/guides/privacy/zero-data-retention',
  },
  {
    id: 'ollama', label: 'Ollama', group: 'self-hosted', kind: 'openai-compatible',
    text: 'Models running on this computer.', baseUrl: 'http://localhost:11434/v1', modelExample: 'Choose from the list', keyOptional: true,
    access: 'private',
    policy: "Runs on this computer; nothing is sent to anyone. Exception: Ollama model names ending in \"-cloud\" run on Ollama's servers, not here.",
  },
  {
    id: 'lmstudio', label: 'LM Studio', group: 'self-hosted', kind: 'openai-compatible',
    text: 'Models running on this computer.', baseUrl: 'http://localhost:1234/v1', modelExample: 'Choose from the list', keyOptional: true,
    access: 'private',
    policy: "Runs on this computer; nothing is sent to anyone.",
  },
  {
    id: 'custom', label: 'Other endpoint', group: 'self-hosted', kind: 'openai-compatible',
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
  public: 'A hosted service run by someone else. Document text and pictures the reviewer opens are sent to it.',
  unknown: 'An endpoint the app does not recognise and that is not on this computer or a private network. Treat it as public unless you know who runs it.',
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
  if (p.kind === 'anthropic') return PROVIDER_PRESETS[0];
  const match = PROVIDER_PRESETS.find((x) => x.baseUrl === p.baseUrl || x.regions?.some((r) => r.baseUrl === p.baseUrl));
  return match ?? PROVIDER_PRESETS.find((x) => x.id === 'custom')!;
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
