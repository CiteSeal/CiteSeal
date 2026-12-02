import { describe, expect, it } from 'vitest';
import { heardChunks, remoteHearing, speechHostOf } from '../src/main/speechHosts';
import type { ModelProfile } from '../src/shared/types';

const profile = (baseUrl: string): ModelProfile => ({
  id: 'p1',
  name: 'Mine',
  kind: 'openai-compatible',
  model: 'x',
  baseUrl,
  dataPolicy: '',
});

describe('speech on a model server', () => {
  it('is offered for Groq, DeepInfra and OpenRouter connections only', () => {
    expect(speechHostOf(profile('https://api.groq.com/openai/v1'))).toMatchObject({
      host: 'Groq',
      model: 'whisper-large-v3-turbo',
      url: 'https://api.groq.com/openai/v1/audio/transcriptions',
    });
    expect(speechHostOf(profile('https://api.deepinfra.com/v1/openai'))?.url).toBe(
      'https://api.deepinfra.com/v1/openai/audio/transcriptions',
    );
    expect(speechHostOf(profile('https://openrouter.ai/api/v1'))?.model).toBe('openai/whisper-large-v3-turbo');
    expect(speechHostOf(profile('https://api.deepseek.com/v1'))).toBeNull();
    expect(speechHostOf({ ...profile(''), kind: 'anthropic' })).toBeNull();
  });

  it('reads segments with their times, or the text as one line', () => {
    expect(
      heardChunks({
        text: 'a b',
        segments: [
          { start: 0, end: 2.5, text: ' a' },
          { start: 2.5, end: 4, text: ' ' },
          { start: 3, end: 5, text: 'b' },
        ],
      }),
    ).toEqual([
      { timestamp: [0, 2.5], text: ' a' },
      { timestamp: [3, 5], text: 'b' },
    ]);
    expect(heardChunks({ text: 'just this' })).toEqual([{ timestamp: [0, null], text: 'just this' }]);
    expect(heardChunks({ text: '  ' })).toEqual([]);
  });

  it('posts the piece with the key and records what was sent', async () => {
    const host = speechHostOf(profile('https://api.groq.com/openai/v1'))!;
    const calls: { url: string; init: RequestInit }[] = [];
    let first = true;
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (first) {
        first = false;
        return new Response('busy', { status: 429, headers: { 'retry-after': '0.01' } });
      }
      return Response.json({ segments: [{ start: 1, end: 2, text: 'hello' }] });
    }) as unknown as typeof fetch;
    const sent: unknown[] = [];
    const out = await remoteHearing(host, 'k', (p) => sent.push(p), fake).hear(
      Buffer.from('RIFFwav'),
      { start: 10, end: 20, quiet: false },
      'en',
    );
    expect(out).toEqual([{ timestamp: [1, 2], text: 'hello' }]);
    expect(calls).toHaveLength(2);
    expect((calls[1].init.headers as Record<string, string>).authorization).toBe('Bearer k');
    const form = calls[1].init.body as FormData;
    expect(form.get('model')).toBe('whisper-large-v3-turbo');
    expect(form.get('language')).toBe('en');
    expect((form.get('file') as File).type).toBe('audio/flac');
    expect(sent).toEqual([
      expect.objectContaining({ start: 10, end: 20, bytes: 7, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }),
    ]);
  });

  it('says what the server answered when it refuses', async () => {
    const host = speechHostOf(profile('https://api.deepinfra.com/v1/openai'))!;
    const fake = (async () => new Response('bad key', { status: 401 })) as unknown as typeof fetch;
    await expect(
      remoteHearing(host, 'k', () => {}, fake).hear(Buffer.from('x'), { start: 0, end: 1, quiet: false }, 'en'),
    ).rejects.toThrow('DeepInfra did not write out the speech (401: bad key)');
  });
});
