import { type AgentEvent, type Api, changeTouches, type StateChange } from '../../shared/types';

interface Bridge {
  invoke(method: string, ...args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  onAgentEvent(handler: (event: AgentEvent) => void): () => void;
  onStateChanged(handler: (change?: StateChange) => void): () => void;
  /** Absent in windows opened without the app's preload, such as tests. */
  ready?(): void;
  onInviteLink?(handler: (link: string) => void): () => void;
  takeInviteLink?(): Promise<string | null>;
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

let shown = false;
/**
 * Tells the app that the first screen has what it shows, so the main window takes the splash's place already
 * filled in rather than with its loading screens. Once per page; later calls do nothing.
 */
export function windowReady(): void {
  if (shown) return;
  shown = true;
  window.bridge.ready?.();
}

export const onAgentEvent = (handler: (event: AgentEvent) => void) => window.bridge.onAgentEvent(handler);
/** Something the screens show may be out of date. The handler is told what. */
export const onStateChanged = (handler: (change: StateChange) => void) =>
  window.bridge.onStateChanged((change) => handler(change ?? { scope: 'team' }));
/** The same, for a screen that shows these parts of one project: it is called only when one of them moved. */
export const onProjectChanged = (projectId: string, parts: ('project' | 'chats' | 'files')[], handler: () => void) =>
  onStateChanged((change) => {
    if (changeTouches(change, projectId, parts)) handler();
  });

/**
 * An invite link the computer handed to the app, from a page's "Open in CiteSeal": the one that arrived before this
 * window was listening, then each as it arrives.
 */
export const onInviteLink = (handler: (link: string) => void): (() => void) => {
  void window.bridge.takeInviteLink?.().then((link) => {
    if (link) handler(link);
  });
  return window.bridge.onInviteLink?.(handler) ?? (() => {});
};
