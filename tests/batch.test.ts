import { afterEach, describe, expect, it, vi } from 'vitest';
import { batchClientFor } from '../src/main/models/batch';
import { batchOf } from '../src/shared/providers';
import type { ModelProfile } from '../src/shared/types';

const secrets = { get: () => 'sk-test', has: () => true } as never;
const openai: ModelProfile = {
  id: 'o',
  name: 'OpenAI',
  kind: 'openai-compatible',
  model: 'gpt-x',
  baseUrl: 'https://api.openai.com/v1',
  dataPolicy: '',
};

afterEach(() => vi.unstubAllGlobals());

describe('batches', () => {
  it('are offered only where the service takes them, and never for zero-retention-only profiles', () => {
    expect(batchOf(openai)?.discount).toBe('50%');
    expect(batchOf({ ...openai, zdrOnly: true })).toBeNull();
    expect(batchOf({ ...openai, baseUrl: 'https://api.groq.com/openai/v1' })).toBeNull();
    expect(batchOf({ ...openai, baseUrl: 'https://api.moonshot.ai/v1' })?.discount).toBe('40%');
    expect(batchClientFor({ ...openai, baseUrl: 'http://localhost:11434/v1' }, secrets)).toBeNull();
  });

  it('upload a file of requests, follow the batch, and read each answer back by its id', async () => {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    const reply = (body: unknown) =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET', body: init.body });
      if (url.endsWith('/files') && init.method === 'POST') return reply({ id: 'file_in' });
      if (url.endsWith('/batches') && init.method === 'POST') return reply({ id: 'b1', status: 'validating' });
      if (url.endsWith('/batches/b1'))
        return reply({
          id: 'b1',
          status: 'completed',
          input_file_id: 'file_in',
          output_file_id: 'file_out',
          request_counts: { total: 2, completed: 1, failed: 1 },
        });
      if (url.endsWith('/files/file_out/content')) {
        return reply(
          [
            {
              custom_id: 'page-1',
              response: {
                status_code: 200,
                body: {
                  model: 'gpt-x-2026',
                  choices: [{ message: { content: '# Page one' }, finish_reason: 'stop' }],
                  usage: { prompt_tokens: 10, completion_tokens: 3 },
                },
              },
            },
            { custom_id: 'page-2', response: { status_code: 400, body: { error: { message: 'image too large' } } } },
          ]
            .map((l) => JSON.stringify(l))
            .join('\n'),
        );
      }
      return reply({});
    });
    const batch = batchClientFor(openai, secrets)!;
    const at = new Date().toISOString();
    const id = await batch.submit([
      {
        id: 'page-1',
        req: { system: 'Transcribe.', turns: [{ role: 'user', text: 'Page 1', by: 'm', at }], tools: [] },
      },
    ]);
    expect(id).toBe('b1');
    const uploaded = calls[0].body as FormData;
    expect(uploaded.get('purpose')).toBe('batch');
    const line = JSON.parse(await (uploaded.get('file') as Blob).text());
    expect(line).toMatchObject({
      custom_id: 'page-1',
      method: 'POST',
      url: '/v1/chat/completions',
      body: { model: 'gpt-x' },
    });
    expect(JSON.parse(calls[1].body as string)).toEqual({
      input_file_id: 'file_in',
      endpoint: '/v1/chat/completions',
      completion_window: '24h',
    });

    expect(await batch.check('b1')).toEqual({ status: 'ended', done: 2, total: 2 });
    const answers = await batch.results('b1');
    expect(answers.get('page-1')).toMatchObject({
      text: '# Page one',
      stop: 'end',
      servedModel: 'gpt-x-2026',
      usage: { inputTokens: 10, outputTokens: 3 },
    });
    expect(String(answers.get('page-2'))).toContain('image too large');

    await batch.remove('b1');
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([
      'https://api.openai.com/v1/files/file_in',
      'https://api.openai.com/v1/files/file_out',
    ]);
  });
});
