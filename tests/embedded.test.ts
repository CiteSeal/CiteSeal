import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { closeLocalModel, LOCAL_MODEL, localModelPresent, setLocalModelDir } from '../src/main/localModel';
import { createModelProvider, isContextOverflow } from '../src/main/models';
import { EmbeddedProvider, grammarSchema, toChatHistory } from '../src/main/models/embedded';
import type { ToolSpec } from '../src/main/models/types';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { contextWindow, EMBEDDED_WINDOW } from '../src/shared/context';
import { accessOf, EMBEDDED_MODEL_ID, missingKey, presetOf, usableModel } from '../src/shared/providers';
import type { ModelProfile } from '../src/shared/types';
import { seesPictures } from '../src/shared/vision';
import { fixture, tempDir } from './helpers';

const profile: ModelProfile = {
  id: 'model_local',
  name: 'Built into CiteSeal',
  kind: 'embedded',
  model: EMBEDDED_MODEL_ID,
  dataPolicy: '',
};

/** Every tool the assistant is given, as a review would give them. */
function appTools(): ToolSpec[] {
  const dir = tempDir();
  const store = new Store(dir);
  const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
  const evidence = new EvidenceStore(dir, store, audit);
  const fx = fixture();
  store.db.projects.push({
    id: 'proj_1',
    name: 'Acme',
    description: '',
    sources: [],
    createdAt: '',
    createdBy: store.db.workspace.currentMemberId,
  } as never);
  return createTools({
    project: store.db.projects[0],
    chatId: 'chat_1',
    memberId: store.db.workspace.currentMemberId,
    modelLabel: 'Built into CiteSeal',
    store,
    evidence,
    audit,
    connectorFor: () => fx.drive,
  }).map((t) => t.spec);
}

describe('the built-in model', () => {
  it('is private, needs no key, and is never sent pictures', () => {
    expect(presetOf(profile).id).toBe('embedded');
    expect(accessOf(profile)).toBe('private');
    expect(missingKey(profile)).toBe(false);
    expect(usableModel(profile)).toBe(true);
    // Its name would otherwise be taken for Qwen3.5's picture-reading family.
    expect(seesPictures(profile, {})).toBe(false);
    expect(contextWindow(profile, {})).toBe(EMBEDDED_WINDOW);
    expect(contextWindow({ ...profile, contextWindow: 16_000 }, {})).toBe(16_000);
    expect(createModelProvider(profile, new MemorySecretStore())).toBeInstanceOf(EmbeddedProvider);
  });

  it('is given a step and the results of its calls as one response, calls carrying their results', () => {
    const history = toChatHistory('Be careful.', [
      { role: 'user', text: 'What is in /Case?', by: 'm', at: '' },
      {
        role: 'assistant',
        text: 'Looking.',
        toolCalls: [
          { id: 'a', name: 'list_folder', input: { path: '/Case' } },
          { id: 'b', name: 'view_image', input: { evidence_id: 'ev_1' } },
        ],
        profileId: 'p',
        model: 'm',
        at: '',
      },
      {
        role: 'tool',
        results: [
          { id: 'a', name: 'list_folder', content: 'letter.txt', isError: false },
          { id: 'b', name: 'view_image', content: 'Shown.', images: [{ evidenceId: 'ev_1' }] as never, isError: false },
        ],
      },
      {
        role: 'assistant',
        text: '',
        toolCalls: [{ id: 'c', name: 'read', input: {} }],
        profileId: 'p',
        model: 'm',
        at: '',
      },
      { role: 'tool', results: [{ id: 'c', name: 'read', content: 'No such file.', isError: true }] },
      { role: 'assistant', text: 'One letter.', toolCalls: [], profileId: 'p', model: 'm', at: '' },
      { role: 'user', text: 'Thanks', by: 'm', at: '' },
    ]);
    expect(history.map((h) => h.type)).toEqual(['system', 'user', 'model', 'user']);
    const response = (history[2] as { response: unknown[] }).response;
    expect(response).toEqual([
      'Looking.',
      expect.objectContaining({ name: 'list_folder', result: 'letter.txt', startsNewChunk: true }),
      expect.objectContaining({ name: 'view_image', startsNewChunk: false }),
      expect.objectContaining({ name: 'read', result: 'ERROR: No such file.' }),
      'One letter.',
    ]);
    expect((response[2] as { result: string }).result).toMatch(/reads text only and cannot see it/);
  });

  it("reduces every tool's schema to keys its grammar takes", () => {
    const allowed = new Set([
      'type',
      'description',
      'enum',
      'const',
      'properties',
      'required',
      'additionalProperties',
      'items',
      'minItems',
      'maxItems',
      'minLength',
      'maxLength',
      'format',
      'oneOf',
    ]);
    const walk = (s: unknown): void => {
      if (!s || typeof s !== 'object') return;
      for (const [k, v] of Object.entries(s)) {
        expect(allowed).toContain(k);
        if (k === 'properties') Object.values(v as object).forEach(walk);
        else if (k === 'oneOf') (v as unknown[]).forEach(walk);
        else if (k === 'items' || k === 'additionalProperties') walk(v);
      }
    };
    const tools = appTools();
    expect(tools.length).toBeGreaterThan(5);
    for (const t of tools) walk(grammarSchema(t.inputSchema));
    expect(grammarSchema({ type: 'integer', minimum: 1, default: 3 })).toEqual({ type: 'integer' });
    expect(grammarSchema({ anyOf: [{ type: 'string' }, { type: 'null' }] })).toEqual({
      oneOf: [{ type: 'string' }, { type: 'null' }],
    });
  });
});

/**
 * Runs the real model. Set CITESEAL_LOCAL_MODEL_DIR to a folder holding it (as Settings › AI models downloads it,
 * under qwen3.5-0.8b-q4_0/) to include these; without it they are skipped.
 */
const dir = process.env.CITESEAL_LOCAL_MODEL_DIR;
const live = Boolean(dir && fs.existsSync(dir) && localModelPresent(dir));

describe.skipIf(!live)('the built-in model, running', () => {
  afterAll(() => closeLocalModel());

  it(
    'calls a tool it is asked to, among all the app’s, then answers from its result',
    { timeout: 300_000 },
    async () => {
      setLocalModelDir(dir!);
      const provider = new EmbeddedProvider(profile);
      const tools = appTools();
      const turns = [
        {
          role: 'user' as const,
          text: 'Call list_sources to see which folders this project reviews.',
          by: 'm',
          at: '',
        },
      ];
      // The model samples its words and is small: now and then it answers in prose instead of calling the tool.
      // This checks the calls get through, so it may ask three times.
      let first: Awaited<ReturnType<typeof provider.run>> | undefined;
      for (let attempt = 0; attempt < 3 && first?.stop !== 'tool_use'; attempt++) {
        first = await provider.run({
          system: 'You review documents for a legal team. Use the tools to look at the files.',
          turns,
          tools,
          signal: AbortSignal.timeout(240_000),
          onText: () => {},
        });
      }
      if (!first) throw new Error('No answer.');
      expect(first.stop).toBe('tool_use');
      expect(first.toolCalls[0].name).toBe('list_sources');
      expect(first.usage?.contextTokens).toBeGreaterThan(1000);

      const second = await provider.run({
        system: 'You review documents for a legal team. Use the tools to look at the files.',
        turns: [
          ...turns,
          { role: 'assistant', text: first.text, toolCalls: first.toolCalls, profileId: profile.id, model: '', at: '' },
          {
            role: 'tool',
            results: first.toolCalls.map((c) => ({
              id: c.id,
              name: c.name,
              content: 'letter-2019-03-04.txt\ninvoice-48500.pdf',
              isError: false,
            })),
          },
        ],
        tools: [],
        signal: AbortSignal.timeout(240_000),
        onText: () => {},
      });
      expect(second.stop).toBe('end');
      expect(second.text).toMatch(/letter|invoice/i);
    },
  );

  it('says the conversation is too long rather than forgetting its start', { timeout: 300_000 }, async () => {
    setLocalModelDir(dir!);
    const provider = new EmbeddedProvider({ ...profile, contextWindow: 4_000 });
    const long = 'The witness described the warehouse in detail. '.repeat(600);
    const err = await provider
      .run({
        system: 'Summarize.',
        turns: [{ role: 'user', text: long, by: 'm', at: '' }],
        tools: [],
        signal: AbortSignal.timeout(240_000),
        onText: () => {},
      })
      .catch((e: unknown) => e);
    expect(isContextOverflow(err)).toBe(true);
  });
});

it('names the model it downloads by its fingerprint', () => {
  expect(LOCAL_MODEL.files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
});
