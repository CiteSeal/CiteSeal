import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { SyncClient } from '../src/main/sync';

describe('a stream from the workspace server', () => {
  it('is dropped when the server has said nothing for too long, so the app connects again', async () => {
    const secrets = new MemorySecretStore();
    secrets.set(
      'sync:session',
      JSON.stringify({ serverUrl: 'https://review.example.test', deviceId: 'dev_1', memberId: 'mem_1' }),
    );
    // A server that answers, says it is ready, and then never says anything again: a connection that died quietly.
    const fetchFn = (async (_url: string, init?: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n'));
            init?.signal?.addEventListener('abort', () => controller.error(init.signal!.reason));
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      )) as typeof fetch;
    const sync = new SyncClient(
      new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'citeseal-stream-'))),
      secrets,
      fetchFn,
    );
    const heard: string[] = [];
    await expect(
      sync.stream('/events', (event) => heard.push(event), new AbortController().signal, 50),
    ).rejects.toThrow(/went quiet/);
    expect(heard).toEqual(['ready']);
  });
});
