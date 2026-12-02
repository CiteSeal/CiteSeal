import type { ModelProfile } from '../../shared/types';
import { batchOf } from '../../shared/providers';
import type { SecretStore } from '../secrets';
import { AnthropicProvider, fromAnthropicMessage } from './anthropic';
import { modelKeyName } from './index';
import { chatBody, fromCompletion, OpenAICompatError } from './openaiCompat';
import type { ModelRequest, ModelResponse } from './types';

/** One request in a batch, named so its answer can be matched to it. */
export interface BatchItem {
  id: string;
  req: Omit<ModelRequest, 'signal' | 'onText'>;
}

/** How far a batch has got at the provider. */
export interface BatchState {
  status: 'running' | 'ended' | 'failed';
  done: number;
  total: number;
  error?: string;
}

/**
 * A provider's batch service: many requests sent at once, answered within 24 hours at a lower price. The app
 * keeps only the batch's id, so it can be followed after a restart.
 */
export interface BatchClient {
  submit(items: BatchItem[]): Promise<string>;
  check(batchId: string): Promise<BatchState>;
  /** Each item's answer, or why it has none. Only once the batch has ended. */
  results(batchId: string): Promise<Map<string, ModelResponse | Error>>;
  cancel(batchId: string): Promise<void>;
  /** Deletes what the batch left at the provider: the requests and the answers. */
  remove(batchId: string): Promise<void>;
}

export function batchClientFor(profile: ModelProfile, secrets: SecretStore): BatchClient | null {
  if (!batchOf(profile)) return null;
  const apiKey = secrets.get(modelKeyName(profile.id));
  if (profile.kind === 'anthropic') return anthropicBatches(profile, apiKey);
  return openAiBatches(profile, apiKey);
}

function anthropicBatches(profile: ModelProfile, apiKey: string | null): BatchClient {
  const provider = new AnthropicProvider(profile, apiKey);
  const api = provider.batches;
  return {
    async submit(items) {
      const batch = await api.create({
        requests: items.map((it) => ({ custom_id: it.id, params: provider.batchParams(it.req) })),
      });
      return batch.id;
    },
    async check(id) {
      const b = await api.retrieve(id);
      const c = b.request_counts;
      const total = c.processing + c.succeeded + c.errored + c.canceled + c.expired;
      return { status: b.processing_status === 'ended' ? 'ended' : 'running', done: total - c.processing, total };
    },
    async results(id) {
      const out = new Map<string, ModelResponse | Error>();
      for await (const row of await api.results(id)) {
        const r = row.result;
        if (r.type === 'succeeded') out.set(row.custom_id, fromAnthropicMessage(r.message, profile.model));
        else if (r.type === 'errored') out.set(row.custom_id, new Error(r.error.error.message));
        else if (r.type === 'expired') out.set(row.custom_id, new Error('the batch was not finished within 24 hours'));
        else out.set(row.custom_id, new Error('the batch was canceled'));
      }
      return out;
    },
    async cancel(id) {
      await api.cancel(id);
    },
    async remove(id) {
      await api.delete(id);
    },
  };
}

interface OpenAiBatch {
  id: string;
  status: 'validating' | 'in_progress' | 'finalizing' | 'completed' | 'failed' | 'expired' | 'cancelling' | 'cancelled';
  input_file_id?: string;
  output_file_id?: string | null;
  error_file_id?: string | null;
  request_counts?: { total?: number; completed?: number; failed?: number };
  errors?: { data?: { message?: string }[] } | null;
}

/** The OpenAI batch service, which Qwen and Moonshot copy: a file of requests uploaded, then a batch made from it. */
function openAiBatches(profile: ModelProfile, apiKey: string | null): BatchClient {
  const base = profile.baseUrl!.replace(/\/+$/, '');
  const auth: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...auth, ...(init.headers as Record<string, string> | undefined) },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new OpenAICompatError(res.status, `${profile.name} returned ${res.status}: ${body.slice(0, 400)}`);
    }
    return res;
  };
  const json = async <T>(path: string, init?: RequestInit) => (await call(path, init)).json() as Promise<T>;
  const lines = async (fileId: string) =>
    (await (await call(`/files/${fileId}/content`)).text()).split('\n').filter((l) => l.trim());
  return {
    async submit(items) {
      const jsonl = items
        .map((it) =>
          JSON.stringify({
            custom_id: it.id,
            method: 'POST',
            url: '/v1/chat/completions',
            body: chatBody(profile, it.req),
          }),
        )
        .join('\n');
      const form = new FormData();
      form.append('purpose', 'batch');
      form.append('file', new Blob([jsonl], { type: 'application/jsonl' }), 'batch.jsonl');
      const file = await json<{ id: string }>('/files', { method: 'POST', body: form });
      const batch = await json<OpenAiBatch>('/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input_file_id: file.id, endpoint: '/v1/chat/completions', completion_window: '24h' }),
      });
      return batch.id;
    },
    async check(id) {
      const b = await json<OpenAiBatch>(`/batches/${id}`);
      const c = b.request_counts ?? {};
      const total = c.total ?? 0;
      const done = (c.completed ?? 0) + (c.failed ?? 0);
      if (b.status === 'failed')
        return {
          status: 'failed',
          done,
          total,
          error:
            b.errors?.data
              ?.map((e) => e.message)
              .filter(Boolean)
              .join('; ') || 'the service refused the batch',
        };
      const ended = b.status === 'completed' || b.status === 'expired' || b.status === 'cancelled';
      return { status: ended ? 'ended' : 'running', done, total };
    },
    async results(id) {
      const b = await json<OpenAiBatch>(`/batches/${id}`);
      const out = new Map<string, ModelResponse | Error>();
      for (const fileId of [b.output_file_id, b.error_file_id]) {
        if (!fileId) continue;
        for (const line of await lines(fileId)) {
          let row: {
            custom_id?: string;
            response?: { status_code?: number; body?: unknown } | null;
            error?: { message?: string } | null;
          };
          try {
            row = JSON.parse(line);
          } catch {
            continue;
          }
          if (!row.custom_id) continue;
          const status = row.response?.status_code ?? 0;
          if (row.response && status >= 200 && status < 300)
            out.set(row.custom_id, fromCompletion(row.response.body, profile.model));
          else {
            const body = row.response?.body as { error?: { message?: string } } | undefined;
            out.set(
              row.custom_id,
              new Error(
                row.error?.message ?? body?.error?.message ?? `the service answered ${status || 'with an error'}`,
              ),
            );
          }
        }
      }
      // Requests an expired or canceled batch never reached have no line in either file; the caller says so.
      return out;
    },
    async cancel(id) {
      await call(`/batches/${id}/cancel`, { method: 'POST' });
    },
    async remove(id) {
      const b = await json<OpenAiBatch>(`/batches/${id}`);
      for (const fileId of [b.input_file_id, b.output_file_id, b.error_file_id]) {
        if (fileId) await call(`/files/${fileId}`, { method: 'DELETE' }).catch(() => undefined);
      }
    },
  };
}
