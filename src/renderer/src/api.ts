import type { AgentEvent, Api } from '../../shared/types';

interface Bridge {
  invoke(method: string, ...args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  onAgentEvent(handler: (event: AgentEvent) => void): () => void;
  onStateChanged(handler: () => void): () => void;
}

declare global {
  interface Window { bridge: Bridge }
}

export const api = new Proxy({} as Api, {
  get: (_target, method: string) => async (...args: unknown[]) => {
    const r = await window.bridge.invoke(method, ...args);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  },
});

export const onAgentEvent = (handler: (event: AgentEvent) => void) => window.bridge.onAgentEvent(handler);
/** The main process fetched something a teammate changed. */
export const onStateChanged = (handler: () => void) => window.bridge.onStateChanged(handler);
