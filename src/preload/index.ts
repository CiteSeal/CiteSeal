import { contextBridge, ipcRenderer } from 'electron';

// Sandboxed preloads cannot import project modules at runtime, so the bridge is generic:
// the renderer names a method and the main process checks it against its own list.
contextBridge.exposeInMainWorld('bridge', {
  invoke: (method: string, ...args: unknown[]) => ipcRenderer.invoke(`api:${method}`, ...args),
  onAgentEvent: (handler: (event: unknown) => void) => {
    const listener = (_e: unknown, event: unknown) => handler(event);
    ipcRenderer.on('agent-event', listener);
    return () => {
      ipcRenderer.removeListener('agent-event', listener);
    };
  },
  // An invite link the computer handed to the app (a citeseal:// address): told as it arrives, and kept for a window
  // that opens after it did.
  onInviteLink: (handler: (link: string) => void) => {
    const listener = (_e: unknown, link: unknown) => {
      if (typeof link === 'string') handler(link);
    };
    ipcRenderer.on('invite-link', listener);
    return () => {
      ipcRenderer.removeListener('invite-link', listener);
    };
  },
  takeInviteLink: () => ipcRenderer.invoke('app:take-invite-link'),
  // The first screen has what it shows: the main window may take the splash's place.
  ready: () => ipcRenderer.send('app:ready'),
  onStateChanged: (handler: (change: unknown) => void) => {
    const listener = (_e: unknown, change: unknown) => handler(change);
    ipcRenderer.on('state-changed', listener);
    return () => {
      ipcRenderer.removeListener('state-changed', listener);
    };
  },
});
