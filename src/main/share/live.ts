import type { AgentEvent } from '../../shared/types';
import type { LiveBody } from '../../../server/protocol/wire.ts';
import { decrypt, encrypt } from '../e2e';
import type { Store } from '../store';
import { type SyncClient, SyncHttpError } from '../sync';
import type { ShareCore } from './core';
import type { Replica, ReplicaLine } from './replica';
import { mentionedMembers, plainMentions } from '../../shared/mentions';
import { clip } from '../../shared/text';
import { threadTarget } from '../threads';

// What arrives while people are online: live messages on each project's stream, and the server's
// notices that something changed.

/** What computers tell each other while people are online. */
export type LiveMessage =
  | { kind: 'typing'; chatId: string }
  | { kind: 'start'; chatId: string; text: string }
  | { kind: 'event'; event: AgentEvent };

/** Something a teammate did, worded on this computer after the entry was fetched and decrypted. */
export interface TeamNews {
  projectId: string;
  title: string;
  body: string;
}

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

  let onLive: ((projectId: string, from: { memberId: string; deviceId: string }, message: LiveMessage) => void) | null =
    null;
  let onChatNotice: ((projectId: string, chatId: string, change: string) => void) | null = null;
  /** Told each time notices start arriving again: for every project (null), or for one with a stream of its own. */
  let onReady: ((projectId: string | null) => void) | null = null;
  const listening = new Map<string, AbortController>();
  let liveQueue: Promise<unknown> = Promise.resolve();
  const LIVE_MAX_AGE_MS = 60_000;

  const publishLive = (projectId: string, message: LiveMessage): void => {
    const key = projectKey(projectId);
    if (!key || !sync.signedIn) return;
    const ciphertext = encrypt(key, JSON.stringify({ ...message, sentAt: Date.now() }), `live|${projectId}`);
    // In order, and never in the way of the review itself: a message that cannot be sent is dropped.
    liveQueue = liveQueue
      .then(() => sync.request('POST', `/projects/${projectId}/live`, { ciphertext } satisfies LiveBody))
      .catch((err) => console.warn(`[share] live message for project ${projectId} dropped`, err));
  };

  /** A live message as the server passed it on: decrypted with the project's key, and dropped if it is old or not readable. */
  const heardLive = (projectId: string, data: string): void => {
    try {
      const envelope = JSON.parse(data) as { deviceId: string; memberId: string; ciphertext: string };
      const key = projectKey(projectId);
      if (!key) return;
      const message = JSON.parse(
        decrypt(key, envelope.ciphertext, `live|${projectId}`).toString('utf8'),
      ) as LiveMessage & { sentAt: number };
      // An old message played back by the server is ignored.
      if (Math.abs(Date.now() - message.sentAt) > LIVE_MAX_AGE_MS) return;
      // Who sent it is what the server authenticated, not anything the message says.
      onLive?.(projectId, { memberId: envelope.memberId, deviceId: envelope.deviceId }, message);
    } catch (err) {
      console.debug('[share] live message ignored (other key or malformed)', err);
    }
  };
  /** The server's own notice that a session's lock, queue or settings changed: a hint to look again. */
  const heardChat = (projectId: string, data: string): void => {
    try {
      const n = JSON.parse(data) as { chatId?: string; change?: string };
      if (n.chatId) onChatNotice?.(projectId, n.chatId, n.change ?? '');
    } catch {
      /* malformed: ignored */
    }
  };

  /**
   * How long to wait before connecting again after a stream ended: longer each time it fails, up to
   * a minute, and never the same for two computers, so that a server coming back is not met by
   * every computer at once.
   */
  const pause = (failures: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      const ms = Math.min(60_000, 2000 * 2 ** Math.min(failures, 5)) * (0.5 + Math.random());
      const timer = setTimeout(resolve, ms);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });

  // One stream per project, for a server whose stream per computer does not carry live messages.
  const listen = (projectId: string): void => {
    if (listening.has(projectId)) return;
    const control = new AbortController();
    listening.set(projectId, control);
    void (async () => {
      let failures = 0;
      while (!control.signal.aborted && sync.signedIn) {
        try {
          await sync.stream(
            `/projects/${projectId}/live`,
            (event, data) => {
              if (event === 'ready') {
                failures = 0;
                onReady?.(projectId);
              } else if (event === 'chat') heardChat(projectId, data);
              else if (event === 'live') heardLive(projectId, data);
            },
            control.signal,
          );
        } catch (err) {
          console.debug('[share] live connection refused or dropped: retrying', err);
        }
        if (control.signal.aborted) break;
        await pause(failures++, control.signal);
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
    const me = db.workspace.currentMemberId;
    for (const line of lines) {
      // Replies and comments: news only for the person mentioned in them, or whose highlight or frame it is.
      const said = talkFor(line, me);
      if (said) items.push({ projectId, title: project.name, body: `${nameOf(line.memberId)} ${said}` });
      const finding = line.attach?.finding;
      // The same rule as applying it: what a viewer's computer publishes does not change what the team sees.
      if (!finding || !['owner', 'reviewer'].includes(roleOf(line.memberId) ?? '')) continue;
      const who = nameOf(line.memberId);
      let did: string | null = null;
      if (line.entry.action === 'finding.record') {
        did = line.entry.actor.startsWith('agent:')
          ? `${who}'s assistant proposed a finding`
          : `${who} added a ${finding.citations.length > 0 ? 'finding' : 'note'}`;
      } else if (line.entry.action === 'finding.review') {
        did =
          finding.status === 'confirmed'
            ? `${who} confirmed a finding`
            : finding.status === 'rejected'
              ? `${who} rejected a finding`
              : `${who} reopened a finding`;
      }
      if (did) items.push({ projectId, title: project.name, body: `${did}: ${finding.title}` });
    }
    if (items.length <= NEWS_AT_ONCE) return items;
    return [
      { projectId, title: project.name, body: `${items.length} new findings, decisions and replies from your team.` },
    ];
  };

  /** Comments already told about, so changing a highlight's color does not tell of its comment again. */
  const toldOf = new Set<string>();
  /** What a teammate wrote that this person should hear of, worded after the teammate's name; null for nothing. */
  const talkFor = (line: ReplicaLine, me: string): string | null => {
    if (line.memberId === me || !['owner', 'reviewer'].includes(roleOf(line.memberId) ?? '')) return null;
    const a = line.attach;
    if (line.entry.action === 'thread.reply' && a?.reply && !a.reply.deletedAt) {
      const quote = `: ${clip(plainMentions(a.reply.body), 120)}`;
      if (mentionedMembers(a.reply.body).includes(me)) return `mentioned you in a reply${quote}`;
      const on = threadTarget(deps.store, a.reply.projectId, a.reply.target);
      if (on?.item.by === me || on?.item.by === `agent:${me}`)
        return `replied on your ${on.kind === 'frame' ? 'captured frame' : 'highlight'}${quote}`;
      return null;
    }
    const comment = a?.annotation?.comment ?? (line.entry.action === 'frame.note' ? a?.frameGrab?.comment : undefined);
    const id = a?.annotation?.id ?? a?.frameGrab?.id;
    if (comment && id && mentionedMembers(comment).includes(me) && !toldOf.has(`${id}|${comment}`)) {
      toldOf.add(`${id}|${comment}`);
      return `mentioned you in a comment: ${clip(plainMentions(comment), 120)}`;
    }
    return null;
  };

  let hooks: EventHooks | null = null;
  let watching: AbortController | null = null;
  /** The server this computer last found to offer no notices, so it is not asked again on every refresh. */
  let noEventsAt: string | null = null;
  /** What the server's stream per computer carries (its `events` at /info); null until this computer has asked. */
  let eventsVersion: number | null = null;
  /** True from the moment the stream says it is ready until it ends: notices are arriving, so looking can be rare. */
  let connected = false;

  const onNotice = (event: string, data: string): void => {
    if (event === 'ready') {
      connected = true;
      onReady?.(null);
      return hooks?.reconcile(false);
    }
    let d: { projectId?: unknown; headSeq?: unknown; chatId?: unknown };
    try {
      d = JSON.parse(data || '{}') as typeof d;
    } catch {
      return;
    }
    const projectId = typeof d.projectId === 'string' ? d.projectId : null;
    switch (event) {
      // Where the stream carries them, a project's live messages and session notices come here too.
      case 'live':
        if (projectId) heardLive(projectId, data);
        return;
      case 'chat':
        if (projectId) heardChat(projectId, data);
        return;
      case 'project.head': {
        if (!projectId) return;
        // A project this computer cannot read yet: find out why (a key may be waiting for it).
        if (!projectKey(projectId) || !db.projects.some((p) => p.id === projectId)) return hooks?.reconcile(true);
        if (!(Number(d.headSeq) > (db.replica[projectId]?.seq ?? 0))) return;
        const lines: ReplicaLine[] = [];
        void serial(() => pull(projectId, lines)).then(
          () => hooks?.pulled(projectId, newsFrom(projectId, lines)),
          () => {
            /* offline or a bad log: the next refresh reports it */
          },
        );
        return;
      }
      // The workspace's AI provider setup or an offer changed: read it again with everything else.
      case 'provider':
        return hooks?.reconcile(true);
      case 'chat.updated':
        if (projectId && typeof d.chatId === 'string' && projectKey(projectId)) hooks?.chat(projectId, d.chatId);
        return;
      // "team.changed" is what servers send; the others are kept for a server that names the change.
      case 'team.changed':
      case 'project.added':
      case 'project.removed':
      case 'key.needed':
      case 'key.ready':
      case 'member.joined':
      case 'member.removed':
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
      let failures = 0;
      while (!control.signal.aborted && sync.signedIn) {
        try {
          if (eventsVersion === null) {
            eventsVersion = Number((await sync.info(serverUrl)).events ?? 0);
            // Now it is known whether each project needs a stream of its own.
            syncListeners();
          }
          if (!eventsVersion) {
            noEventsAt = serverUrl;
            break;
          }
          await sync.stream(
            '/events',
            (event, data) => {
              if (event === 'ready') failures = 0;
              onNotice(event, data);
            },
            control.signal,
          );
        } catch (err) {
          // 401: this computer was removed. 404: the server does not offer notices after all. Either way, stop.
          if (err instanceof SyncHttpError && (err.status === 401 || err.status === 404)) {
            if (err.status === 404) {
              noEventsAt = serverUrl;
              eventsVersion = 0;
              syncListeners();
            }
            break;
          }
        } finally {
          connected = false;
        }
        if (control.signal.aborted) break;
        await pause(failures++, control.signal);
      }
      if (watching === control) watching = null;
    })();
  };

  /**
   * Listen for what teammates' computers send. Where the server's stream per computer carries live
   * messages, that one stream is all; otherwise there is one more for every project this computer
   * has the key for. Until the server has said which, no stream per project is opened.
   */
  const syncListeners = (): void => {
    const perProject = sync.signedIn && eventsVersion !== null && eventsVersion < 2;
    const wanted = new Set(perProject ? db.projects.filter((p) => projectKey(p.id)).map((p) => p.id) : []);
    for (const [id, control] of listening) if (!wanted.has(id)) control.abort();
    for (const id of wanted) listen(id);
    if (sync.signedIn) watch();
    else {
      watching?.abort();
      watching = null;
      noEventsAt = null;
      eventsVersion = null;
    }
  };

  return {
    publishLive,
    syncListeners,
    setLiveHandler(handler: typeof onLive): void {
      onLive = handler;
    },
    setChatNoticeHandler(handler: typeof onChatNotice): void {
      onChatNotice = handler;
    },
    /** Notices missed while disconnected (the computer asleep, say) are not sent again: this is told to look. */
    setReadyHandler(handler: typeof onReady): void {
      onReady = handler;
    },
    setEventHooks(h: EventHooks): void {
      hooks = h;
    },
    /** Whether the server's notices are arriving right now. */
    noticesConnected: (): boolean => connected,
  };
}
