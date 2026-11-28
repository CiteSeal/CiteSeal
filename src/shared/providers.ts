import type { ModelKind } from './types';

/**
 * Ready-made starting points for the "connect an AI model" form. A preset only
 * fills in the address; nothing here is a statement about how a provider
 * handles data. Model ids are looked up from the endpoint rather than listed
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
  /** Something the person must know before using this preset. */
  caution?: string;
  keyOptional?: boolean;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'anthropic', label: 'Claude', group: 'hosted', kind: 'anthropic',
    text: 'Anthropic API, or your gateway to it.', modelExample: 'claude-opus-5-5', model: 'claude-opus-5-5',
  },
  {
    id: 'openai', label: 'OpenAI', group: 'hosted', kind: 'openai-compatible',
    text: 'OpenAI API.', baseUrl: 'https://api.openai.com/v1', modelExample: 'Choose from the list',
  },
  {
    id: 'azure-openai', label: 'Azure OpenAI', group: 'hosted', kind: 'openai-compatible',
    text: 'OpenAI models inside your own Azure subscription.',
    baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1', modelExample: 'Your deployment name',
    caution: 'Replace YOUR-RESOURCE with the name of your Azure OpenAI resource. The model id is the name you gave the deployment.',
  },
  {
    id: 'gemini', label: 'Google Gemini', group: 'hosted', kind: 'openai-compatible',
    text: 'Gemini API through its OpenAI-compatible address.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', modelExample: 'Choose from the list',
  },
  {
    id: 'zai', label: 'Z.ai', group: 'hosted', kind: 'openai-compatible',
    text: 'GLM models, pay-per-use API key.', baseUrl: 'https://api.z.ai/api/paas/v4', modelExample: 'e.g. glm-5.1',
  },
  {
    id: 'zai-coding', label: 'Z.ai Coding Plan', group: 'hosted', kind: 'openai-compatible',
    text: 'GLM models on a Coding Plan subscription key.', baseUrl: 'https://api.z.ai/api/coding/paas/v4', modelExample: 'e.g. glm-5.1',
    caution: 'A Coding Plan key only works on this address, and the plan is sold for use in coding tools. Check that Z.ai\'s terms allow document review before relying on it.',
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
  },
  {
    id: 'qwen-token', label: 'Qwen Token Plan', group: 'hosted', kind: 'openai-compatible',
    text: 'Qwen models on a Token Plan subscription key.', baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
    modelExample: 'Choose from the list',
    caution: 'A Token Plan key is separate from a Model Studio API key and is used on this address. Check that the plan\'s terms allow document review before relying on it.',
  },
  {
    id: 'mistral', label: 'Mistral', group: 'hosted', kind: 'openai-compatible',
    text: 'Mistral API, hosted in the EU.', baseUrl: 'https://api.mistral.ai/v1', modelExample: 'Choose from the list',
  },
  {
    id: 'deepseek', label: 'DeepSeek', group: 'hosted', kind: 'openai-compatible',
    text: 'DeepSeek API.', baseUrl: 'https://api.deepseek.com', modelExample: 'e.g. deepseek-chat',
  },
  {
    id: 'moonshot', label: 'Moonshot (Kimi)', group: 'hosted', kind: 'openai-compatible',
    text: 'Kimi models.', baseUrl: 'https://api.moonshot.ai/v1', modelExample: 'Choose from the list',
  },
  {
    id: 'groq', label: 'Groq', group: 'hosted', kind: 'openai-compatible',
    text: 'Open models served fast.', baseUrl: 'https://api.groq.com/openai/v1', modelExample: 'Choose from the list',
  },
  {
    id: 'openrouter', label: 'OpenRouter', group: 'hosted', kind: 'openai-compatible',
    text: 'One key for many providers.', baseUrl: 'https://openrouter.ai/api/v1', modelExample: 'Choose from the list',
    caution: 'OpenRouter passes requests on to other providers, so document text reaches whichever one serves the model you pick.',
  },
  {
    id: 'ollama', label: 'Ollama', group: 'self-hosted', kind: 'openai-compatible',
    text: 'Models running on this computer.', baseUrl: 'http://localhost:11434/v1', modelExample: 'Choose from the list', keyOptional: true,
  },
  {
    id: 'lmstudio', label: 'LM Studio', group: 'self-hosted', kind: 'openai-compatible',
    text: 'Models running on this computer.', baseUrl: 'http://localhost:1234/v1', modelExample: 'Choose from the list', keyOptional: true,
  },
  {
    id: 'custom', label: 'Other endpoint', group: 'self-hosted', kind: 'openai-compatible',
    text: 'vLLM, an internal gateway, or anything that speaks the OpenAI chat format.', modelExample: 'e.g. llama-3.3-70b', keyOptional: true,
  },
];
