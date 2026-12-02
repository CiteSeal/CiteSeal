import { type AgentEvent, type Api, changeTouches, type StateChange } from '../../shared/types';

interface Bridge {
  invoke(method: string, ...args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  onAgentEvent(handler: (event: AgentEvent) => void): () => void;
  onStateChanged(handler: (change?: StateChange) => void): () => void;
}

declare global {
  interface Window {
    bridge: Bridge;
  }
}

export const api = new Proxy({} as Api, {
  get:
    (_target, method: string) =>
    async (...args: unknown[]) => {
      const r = await window.bridge.invoke(method, ...args);
      if (!r.ok) throw new Error(r.error);
      return r.value;
    },
});

export const onAgentEvent = (handler: (event: AgentEvent) => void) => window.bridge.onAgentEvent(handler);
/** Something the screens show may be out of date. The handler is told what. */
export const onStateChanged = (handler: (change: StateChange) => void) =>
  window.bridge.onStateChanged((change) => handler(change ?? { scope: 'team' }));
/** The same, for a screen that shows these parts of one project: it is called only when one of them moved. */
export const onProjectChanged = (projectId: string, parts: ('project' | 'chats' | 'files')[], handler: () => void) =>
  onStateChanged((change) => {
    if (changeTouches(change, projectId, parts)) handler();
  });
