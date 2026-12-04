import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { unreachableText } from '../src/main/api/workspace';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { countRefusals } from '../src/main/models/refusal';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { accessOf, missingKey, PROVIDER_PRESETS, screensInput, TIERS } from '../src/shared/providers';
import { tempDir } from './helpers';

const oc = (baseUrl: string) => ({ kind: 'openai-compatible' as const, baseUrl });

describe('which providers screen what they are sent', () => {
  it('names Alibaba Cloud, Azure OpenAI and OpenAI, with a reason', () => {
    expect(screensInput(oc('https://token-plan.maas.qwencloudapi.com/compatible-mode/v1'))).toMatch(
      /Alibaba Cloud.*data_inspection_failed/,
    );
    for (const r of PROVIDER_PRESETS.find((p) => p.id === 'qwen')!.regions!)
      expect(screensInput(oc(r.baseUrl))).toMatch(/Alibaba Cloud/);
    // A Model Studio address the presets do not list is still Alibaba Cloud's.
    expect(screensInput(oc('https://dashscope-intl.aliyuncs.com/api/v1'))).toMatch(/Alibaba Cloud/);
    expect(screensInput(oc('https://firm-east.openai.azure.com/openai/v1'))).toMatch(/Azure OpenAI.*content_filter/);
    expect(screensInput(oc('https://firm.services.ai.azure.com/openai/v1'))).toMatch(/Azure OpenAI/);
    expect(screensInput(oc('https://api.openai.com/v1'))).toMatch(/OpenAI.*content_policy_violation/);
  });

  it('does not name Anthropic, DeepSeek, other hosts or servers of your own', () => {
    expect(screensInput({ kind: 'anthropic' })).toBeNull();
    expect(screensInput({ kind: 'anthropic', baseUrl: 'https://gateway.example.com' })).toBeNull();
    expect(screensInput(oc('https://api.deepseek.com'))).toBeNull();
    expect(screensInput(oc('https://api.fireworks.ai/inference/v1'))).toBeNull();
    expect(screensInput(oc('http://localhost:11434/v1'))).toBeNull();
    expect(screensInput(oc('http://10.0.0.5:8000/v1'))).toBeNull();
    // A look-alike host is not Alibaba Cloud's.
    expect(screensInput(oc('https://notaliyuncs.com/v1'))).toBeNull();
    expect(screensInput(oc('not a url'))).toBeNull();
    expect(screensInput({ kind: 'openai-compatible' })).toBeNull();
  });
});

describe('a model on this computer or your own server', () => {
  it('is private, needs no key, and fills in its data-handling note', () => {
    const ollama = PROVIDER_PRESETS.find((p) => p.id === 'ollama')!;
    expect(ollama.baseUrl).toBe('http://localhost:11434/v1');
    expect(ollama.keyOptional).toBe(true);
    expect(ollama.dataPolicy).toMatch(/^Self-hosted/);
    expect(ollama.caution).toMatch(/tool calling/);
    const profile = oc(ollama.baseUrl!);
    expect(accessOf(profile)).toBe('private');
    expect(missingKey({ ...profile, hasKey: false })).toBe(false);
    expect(screensInput(profile)).toBeNull();
    // A vLLM server on the firm's network.
    expect(accessOf(oc('http://192.168.1.20:8000/v1'))).toBe('private');
    expect(TIERS.find((t) => t.id === 'own')!.label).toBe('On this computer or your own server');
  });

  it('says plainly when nothing answers at the address', () => {
    const refused = new TypeError('fetch failed', {
      cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
    });
    expect(unreachableText('http://localhost:11434/v1', refused)).toMatch(
      /Nothing answered at http:\/\/localhost:11434\/v1.*ollama serve/,
    );
    expect(unreachableText('https://api.example.com/v1', refused)).toMatch(/Check the address and the network/);
    expect(unreachableText('http://localhost:11434/v1', new Error('model not found'))).toBeNull();
  });
});

const refused = (detail: Record<string, unknown>) => ({ action: 'model.refused', detail });

describe('counting refusals by profile', () => {
  const profiles = [
    { id: 'model_qwen', name: 'Qwen Token Plan', kind: 'openai-compatible', baseUrl: 'https://q.example/v1' },
    { id: 'model_claude', name: 'Claude', kind: 'anthropic' },
    { id: 'model_qwen2', name: 'Qwen Max', kind: 'openai-compatible', baseUrl: 'https://q2.example/v1' },
  ];

  it('counts by profile id, then by name, then by address, and nothing else', () => {
    const counts = countRefusals(
      [
        refused({ profileId: 'model_qwen', profile: 'Qwen Token Plan', endpoint: 'https://q.example/v1' }),
        refused({ profileId: 'model_qwen', profile: 'Renamed since', endpoint: 'https://q.example/v1' }),
        // Written before the id was recorded, or on a teammate's computer.
        refused({ profile: 'Qwen Token Plan', endpoint: 'https://elsewhere.example/v1' }),
        refused({ profileId: 'model_theirs', profile: 'Their Qwen', endpoint: 'https://q2.example/v1' }),
        refused({ profile: 'Unknown', endpoint: 'https://nowhere.example/v1' }),
        { action: 'model.response', detail: { profileId: 'model_claude' } },
      ],
      profiles,
    );
    expect(counts).toEqual({ model_qwen: 3, model_qwen2: 1 });
  });

  it('is empty for a project with no refusals', () => {
    expect(countRefusals([], profiles)).toEqual({});
  });

  it("reads them from the project's audit log through the API", async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      publicIp: async () => null,
    });
    const id = await api.saveModelProfile({
      name: 'Qwen Token Plan',
      kind: 'openai-compatible',
      model: 'qwen3-max',
      baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
      dataPolicy: '',
    });
    const a = await api.createProject({ name: 'Homicide', description: '' });
    const b = await api.createProject({ name: 'Contract', description: '' });
    for (let i = 0; i < 3; i++)
      audit.append({
        actor: 'agent',
        projectId: a.id,
        action: 'model.refused',
        detail: { profile: 'Qwen Token Plan', profileId: id, code: 'data_inspection_failed' },
      });
    audit.append({
      actor: 'agent',
      projectId: b.id,
      action: 'model.refused',
      detail: { profile: 'Qwen Token Plan', profileId: id, code: 'data_inspection_failed' },
    });
    expect(await api.refusalsByProfile(a.id)).toEqual({ [id]: 3 });
    expect(await api.refusalsByProfile(b.id)).toEqual({ [id]: 1 });
  });
});
