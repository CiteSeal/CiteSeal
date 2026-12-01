import type { AgentEvent } from '../../shared/types';
import type { LiveBody } from '../../../server/protocol/wire.ts';
import { decrypt, encrypt } from '../e2e';
import type { Store } from '../store';
import { type SyncClient, SyncHttpError } from '../sync';
import type { ShareCore } from './core';
import type { Replica, ReplicaLine } from './replica';

// What arrives while people are online: live messages on each project's stream, and the server's
// notices that something changed.

/** What computers tell each other while people are online. */
export type LiveMessage =
  | { kind: 'typing'; chatId: string }
  | { kind: 'start'; chatId: string; text: string }
  | { kind: 'event'; event: AgentEvent };

/** Something a teammate did, worded on this computer after the entry was fetched and decrypted. */
export interface TeamNews { projectId: string; title: string; body: string }

/**
 * What the server's change notices lead to. A notice only says that something changed; it never
 * carries a name or any content, so each of these fetches the truth from the server again.
 */
export interface EventHooks {
  /** Members, computers, projects or keys may have changed. `tell` is false for the catch-up made on every (re)connect. */
  reconcile(tell: boolean): void;
  /** A project's new entries were fetched and applied. */
  pulled(projectId: string, news: TeamNews[]): void;
  /** A teammate's conversation was saved again. */
  chat(projectId: string, chatId: string): void;
}

export function createLive(deps: { core: ShareCore; store: Store; sync: SyncClient; replica: Replica }) {
  const { sync } = deps;
  const { serial, projectKey } = deps.core;
  const { pull, roleOf } = deps.replica;
  const db = deps.store.db;

  // ---------- live messages: typing, and an assistant's answer as it is written ----------
  // Encrypted with the project key and passed on by the server to teammates who are connected at
  // that moment. Nothing here is stored anywhere; what matters is saved through the log and the
  // conversation as before.

  let onLive: ((projectId: string, from: { memberId: string; deviceId: string }, message: LiveMessage) => void) | null = null;
  let onChatNotice: ((projectId: string, chatId: string, change: string) => void) | null = null;
  const listening = new Map<string, AbortController>();
  let liveQueue: Promise<unknown> = Promise.resolve();
  const LIVE_MAX_AGE_MS = 60_000;

  const publishLive = (projectId: string, message: LiveMessage): void => {
    const key = projectKey(projectId);
    if (!key || !sync.signedIn) return;
    const ciphertext = encrypt(key, JSON.stringify({ ...message, sentAt: Date.now() }), `live|${projectId}`);
    // In order, and never in the way of the review itself: a message that cannot be sent is dropped.
    liveQueue = liveQueue.then(() => sync.request('POST', `/projects/${projectId}/live`, { ciphertext } satisfies LiveBody)).catch((err) => console.warn(`[share] live message for project ${projectId} dropped`, err));
  };

  const listen = (projectId: string): void => {
    if (listening.has(projectId)) return;
    const control = new AbortController();
    listening.set(projectId, control);
    void (async () => {
      while (!control.signal.aborted && sync.signedIn) {
        try {
          await sync.stream(`/projects/${projectId}/live`, (event, data) => {
            if (event === 'chat') {
              // The server's own notice that a session's lock, queue or settings changed: a hint to look again.
              try { const n = JSON.parse(data) as { chatId?: string; change?: string }; if (n.chatId) onChatNotice?.(projectId, n.chatId, n.change ?? ''); } catch { /* malformed: ignored */ }
              return;
            }
            if (event !== 'live') return;
            try {
              const envelope = JSON.parse(data) as { deviceId: string; memberId: string; ciphertext: string };
              const key = projectKey(projectId);
              if (!key) return;
              const message = JSON.parse(decrypt(key, envelope.ciphertext, `live|${projectId}`).toString('utf8')) as LiveMessage & { sentAt: number };
              // An old message played back by the server is ignored.
              if (Math.abs(Date.now() - message.sentAt) > LIVE_MAX_AGE_MS) return;
              // Who sent it is what the server authenticated, not anything the message says.
              onLive?.(projectId, { memberId: envelope.memberId, deviceId: envelope.deviceId }, message);
            } catch (err) { console.debug('[share] live message ignored (other key or malformed)', err); }
          }, control.signal);
        } catch (err) { console.debug('[share] live connection refused or dropped: retrying', err); }
        if (control.signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      listening.delete(projectId);
    })();
  };

  // ---------- change notices: one stream per computer, where the server offers it ----------
  // A notice is a hint that something changed, with ids only. It may be dropped or repeated, so
  // nothing is taken from it: the entries, projects and members are fetched and checked as always.

  const NEWS_AT_ONCE = 3;
  /** Words for what teammates did, from entries already checked and decrypted. Findings only; the rest is routine. */
  const newsFrom = (projectId: string, lines: ReplicaLine[]): TeamNews[] => {
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return [];
    const nameOf = (id: string) => db.workspace.members.find((m) => m.id === id)?.name || 'A teammate';
    const items: TeamNews[] = [];
    for (const line of lines) {
      const finding = line.attach?.finding;
      // The same rule as applying it: what a viewer's computer publishes does not change what the team sees.
      if (!finding || !['owner', 'reviewer'].includes(roleOf(line.memberId) ?? '')) continue;
      const who = nameOf(line.memberId);
      let did: string | null = null;
      if (line.entry.action === 'finding.record') {
        did = line.entry.actor.startsWith('agent:') ? `${who}'s reviewer proposed a finding` : `${who} added a ${finding.citations.length > 0 ? 'finding' : 'note'}`;
      } else if (line.entry.action === 'finding.review') {
        did = finding.status === 'confirmed' ? `${who} confirmed a finding` : finding.status === 'rejected' ? `${who} rejected a finding` : `${who} reopened a finding`;
      }
      if (did) items.push({ projectId, title: project.name, body: `${did}: ${finding.title}` });
    }
    if (items.length <= NEWS_AT_ONCE) return items;
    return [{ projectId, title: project.name, body: `${items.length} new findings and decisions from your team.` }];
  };

  let hooks: EventHooks | null = null;
  let watching: AbortController | null = null;
  /** The server this computer last found to offer no notices, so it is not asked again on every refresh. */
  let noEventsAt: string | null = null;

  const onNotice = (event: string, data: string): void => {
    if (event === 'ready') return hooks?.reconcile(false);
    let d: { projectId?: unknown; headSeq?: unknown; chatId?: unknown };
    try {
      d = JSON.parse(data || '{}') as typeof d;
    } catch {
      return;
    }
    const projectId = typeof d.projectId === 'string' ? d.projectId : null;
    switch (event) {
      case 'project.head': {
        if (!projectId) return;
        // A project this computer cannot read yet: find out why (a key may be waiting for it).
        if (!projectKey(projectId) || !db.projects.some((p) => p.id === projectId)) return hooks?.reconcile(true);
        if (!(Number(d.headSeq) > (db.replica[projectId]?.seq ?? 0))) return;
        const lines: ReplicaLine[] = [];
        void serial(() => pull(projectId, lines)).then(() => hooks?.pulled(projectId, newsFrom(projectId, lines)), () => { /* offline or a bad log: the next refresh reports it */ });
        return;
      }
      case 'chat.updated':
        if (projectId && typeof d.chatId === 'string' && projectKey(projectId)) hooks?.chat(projectId, d.chatId);
        return;
      // "team.changed" is what servers send; the others are kept for a server that names the change.
      case 'team.changed': case 'project.added': case 'project.removed': case 'key.needed': case 'key.ready': case 'member.joined': case 'member.removed':
        return hooks?.reconcile(true);
      default: // "ping", and anything a newer server adds
    }
  };

  const watch = (): void => {
    const serverUrl = sync.session?.serverUrl;
    if (watching || !serverUrl || noEventsAt === serverUrl) return;
    const control = new AbortController();
    watching = control;
    void (async () => {
      let offered: boolean | null = null;
      while (!control.signal.aborted && sync.signedIn) {
        try {
          offered ??= Boolean((await sync.info(serverUrl)).events);
          if (!offered) {
            noEventsAt = serverUrl;
            break;
          }
          await sync.stream('/events', onNotice, control.signal);
        } catch (err) {
          // 401: this computer was removed. 404: the server does not offer notices after all. Either way, stop.
          if (err instanceof SyncHttpError && (err.status === 401 || err.status === 404)) {
            if (err.status === 404) noEventsAt = serverUrl;
            break;
          }
        }
        if (control.signal.aborted) break;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 3000);
          control.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      if (watching === control) watching = null;
    })();
  };

  /** Listen on every project this computer has the key for, and stop for the rest. */
  const syncListeners = (): void => {
    const wanted = new Set(sync.signedIn ? db.projects.filter((p) => projectKey(p.id)).map((p) => p.id) : []);
    for (const [id, control] of listening) if (!wanted.has(id)) control.abort();
    for (const id of wanted) listen(id);
    if (sync.signedIn) watch();
    else {
      watching?.abort();
      watching = null;
      noEventsAt = null;
    }
  };

  return {
    publishLive, syncListeners,
    setLiveHandler(handler: typeof onLive): void { onLive = handler; },
    setChatNoticeHandler(handler: typeof onChatNotice): void { onChatNotice = handler; },
    setEventHooks(h: EventHooks): void { hooks = h; },
  };
}
