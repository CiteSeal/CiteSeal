import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent, Api, AuditEntry, CloudProvider, Connection, EvidenceRecord, Member, ModelProfile, Project, ProviderModels, Role, ScanWord, Source, SyncState, TriageReport } from '../../shared/types';
import { accessOf, usableModel } from '../../shared/providers';
import type { AuditLog } from '../audit';
import { type Connector, createConnector } from '../connectors';
import { FolderDrive } from '../connectors/demo';
import { aroundDerived } from '../connectors/derived';
import type { EvidenceStore } from '../evidence';
import { modelKeyName } from '../models';
import { transcribeDocument, type TranscribeRun } from '../forensics/transcribe';
import { frozenHtml } from '../forensics/freeze';
import { visionKey } from '../../shared/vision';
import { pdfPageScan } from '../extract';
import { BUILT_IN_CLOUD, type BuiltInCloud, endpointsForConnection, TokenManager } from '../oauth';
import { createPublicIpLookup, publicIpUrl } from '../publicIp';
import type { SecretStore } from '../secrets';
import type { Store } from '../store';
import { createSearch } from '../search';
import { createMove } from '../move';
import { createShare } from '../share';
import { SyncClient, SyncHttpError, SyncOfflineError } from '../sync';
import { newId, now } from '../util';
import type { ApiDeps } from '../api';
import { createProjectWalker } from './projectFiles';
import { createDerivedCopies } from './derivedCopies';
import { createBatchJobs } from './batchJobs';
import { createSpeechJobs } from './speechJobs';

/** State several parts of the API read and change; kept on one object so every reader sees the latest value. */
export interface ApiState {
  /** How the connection to the workspace server stands, as Settings and the sidebar show it. */
  syncStatus: SyncState['status'];
  syncMessage: string | undefined;
  /** Set when this computer has changed something since the last fetch. */
  acted: boolean;
  /** The speech model download under way, if there is one. */
  speechDownload: Promise<void> | null;
}

/** What the groups of API methods share: the stores, and the helpers built once by createContext. */
export interface ApiContext {
  deps: ApiDeps;
  store: Store;
  secrets: SecretStore;
  audit: AuditLog;
  evidence: EvidenceStore;
  db: Store['db'];
  tokenManagers: Map<string, TokenManager>;
  builtInCloud: BuiltInCloud;
  /** Assistant runs under way, by chat id. */
  runs: Map<string, AbortController>;
  learnVision(p: { kind: string; baseUrl?: string; model: string }, sees: boolean, save?: boolean): void;
  sync: SyncClient;
  remote(): boolean;
  forgetProject(id: string): void;
  share: ReturnType<typeof createShare>;
  refreshMirror(): Promise<void>;
  FRESH_MS: number;
  chatsFetchedAt: Map<string, number>;
  crossChecks: Map<string, { promise: Promise<TriageReport>; progress: { done: number; total: number; step: string } }>;
  freshen(): Promise<void>;
  emit(ev: AgentEvent): void;
  fileOfDocument(projectId: string, evidenceId: string): EvidenceRecord;
  walkedFiles: ProjectWalker['walkedFiles'];
  folderContents: ProjectWalker['folderContents'];
  projectLog(projectId: string): AuditEntry[];
  enterTeam(): Promise<void>;
  leaveTeam(): void;
  me(): Member;
  exported: Set<string>;
  requireRole(...roles: Role[]): Member;
  requireLocalAdmin(): Member;
  canSee(p: Project, m: Member): boolean;
  projectFor(id: string, write: boolean): { project: Project; member: Member };
  publicIpFor(profile: Parameters<typeof accessOf>[0], project: { sources: { provider: string }[] }): Promise<string | null>;
  localDrives: Map<string, FolderDrive>;
  connectorFor(connectionId: string): Connector;
  saveAssistantDocument: DerivedCopies['saveAssistantDocument'];
  move: ReturnType<typeof createMove>;
  search: ReturnType<typeof createSearch>;
  freeze(rec: EvidenceRecord, actor: string): Promise<EvidenceRecord>;
  scanLines(record: EvidenceRecord, page: number): Promise<ScanWord[][] | null>;
  transcribe(rec: EvidenceRecord, actor: string, run: TranscribeRun): ReturnType<typeof transcribeDocument>;
  batchFor: BatchJobs['batchFor'];
  pageJobFor: BatchJobs['pageJobFor'];
  publishBatch: BatchJobs['publishBatch'];
  checkBatchJobs: BatchJobs['checkBatchJobs'];
  speechState: SpeechJobs['speechState'];
  speechRuns: SpeechJobs['speechRuns'];
  speechJobs: SpeechJobs['speechJobs'];
  publishJob: SpeechJobs['publishJob'];
  failJob: SpeechJobs['failJob'];
  speech: SpeechJobs['speech'];
  uploadsSource(project: Project, actor: Member): Source;
  providerModels: Map<string, { key: string; at: number; value: ProviderModels }>;
  modelFor(profileId: string, modelId?: string): ModelProfile;
  profileById(id: string): ModelProfile;
  state: ApiState;
  /** The finished API, for methods that call other methods. */
  api: Api;
}
type ProjectWalker = ReturnType<typeof createProjectWalker>;
type DerivedCopies = ReturnType<typeof createDerivedCopies>;
type BatchJobs = ReturnType<typeof createBatchJobs>;
type SpeechJobs = ReturnType<typeof createSpeechJobs>;

/** This computer's name and network addresses, recorded with every document access and model call. */
export function clientInfo(): { ip: string[]; host: string } {
  const ip = Object.values(os.networkInterfaces()).flat()
    .filter((a): a is os.NetworkInterfaceInfo => Boolean(a) && !a!.internal && !a!.address.startsWith('fe80'))
    .map((a) => a.address);
  return { ip: [...new Set(ip)].sort(), host: os.hostname() };
}

export const tokenKey = (connectionId: string) => `cloud:${connectionId}:tokens`;

export function createContext(deps: ApiDeps): ApiContext {
  const { store, secrets, audit, evidence } = deps;
  const db = store.db;
  const tokenManagers = new Map<string, TokenManager>();
  const builtInCloud = deps.builtInCloud ?? BUILT_IN_CLOUD;
  const runs = new Map<string, AbortController>();
  const { derivedPlace, saveDerived, queueDerived, storedName, saveAssistantDocument } =
    createDerivedCopies({ deps, store, evidence, audit, tokensFor: (conn) => tokensFor(conn) });
  /** Remember whether a model reads pictures, so the transcribe screen offers only those that do. */
  const learnVision = (p: { kind: string; baseUrl?: string; model: string }, sees: boolean, save = true) => {
    const key = visionKey(p);
    if (db.settings.visionModels?.[key] === sees) return;
    db.settings.visionModels = { ...db.settings.visionModels, [key]: sees };
    if (save) store.save();
  };

  // ---------- workspace server ----------
  // When connected, members and roles come from the server, and every project is shared: its audit
  // log is published encrypted and teammates' entries are replayed into the local store (share.ts).
  // The rest of the app reads projects, findings and evidence from the local store in both modes.
  const sync = deps.sync ?? new SyncClient(store, secrets);
  const state: ApiState = { syncStatus: 'local', syncMessage: undefined, acted: false, speechDownload: null };
  const remote = () => sync.signedIn;

  /** Each reviewer opens a shared source with their own account for that provider. */
  const resolveConnection = (sourceId: string, provider: Project['sources'][number]['provider']): string => {
    const chosen = db.sourceConnections[sourceId];
    if (chosen && db.connections.some((c) => c.id === chosen)) return chosen;
    return db.connections.find((c) => c.provider === provider)?.id ?? '';
  };
  /**
   * Remove a project and everything kept for it from this computer: after deleting it here, or when the
   * workspace server no longer lists it for this person (deleted by an owner, or this person taken off it).
   */
  const forgetProject = (id: string): void => {
    const project = db.projects.find((p) => p.id === id);
    const mine = <T extends { projectId: string }>(rows: T[]) => rows.filter((r) => r.projectId !== id);
    const chatIds = db.chats.filter((c) => c.projectId === id).map((c) => c.id);
    for (const chatId of chatIds) {
      runs.get(chatId)?.abort();
      store.removeChatFile(chatId);
    }
    db.dirtyChats = db.dirtyChats.filter((c) => !chatIds.includes(c));
    const evidenceIds = new Set(db.evidence.filter((e) => e.projectId === id).map((e) => e.id));
    db.dirtyDerived = db.dirtyDerived.filter((e) => !evidenceIds.has(e));
    db.savedDerived = db.savedDerived.filter((e) => !evidenceIds.has(e));
    evidence.forgetProject(id);
    db.chats = mine(db.chats);
    db.findings = mine(db.findings);
    db.fileNotes = mine(db.fileNotes);
    db.fileLinks = mine(db.fileLinks);
    db.annotations = mine(db.annotations);
    db.frameGrabs = mine(db.frameGrabs);
    db.batchJobs = mine(db.batchJobs);
    db.outbox = mine(db.outbox);
    // Folders on this computer stay where they are; only the app's own copies of uploaded files are deleted.
    for (const source of project?.sources ?? []) {
      delete db.sourceConnections[source.id];
      if (source.provider !== 'local') continue;
      db.connections = db.connections.filter((c) => c.id !== source.connectionId);
      localDrives.delete(source.connectionId);
    }
    fs.rmSync(path.join(store.dataDir, 'uploads', id), { recursive: true, force: true });
    search.drop(id);
    db.projects = db.projects.filter((p) => p.id !== id);
    store.save();
  };
  const share = createShare({ store, secrets, audit, sync, resolveConnection, forgetProject: (id) => forgetProject(id) });
  audit.onAppend = (entry) => {
    share.enqueue(entry);
    // A document the app has just derived here is saved beside its original, so teammates can open the same copy.
    // A document the assistant wrote is saved before it is recorded (saveAssistantDocument), so it is not queued here.
    if (entry.action === 'evidence.derive' && entry.detail.method !== 'assistant-document') queueDerived((entry.detail as { evidenceId?: string }).evidenceId ?? '');
  };

  const refreshMirror = async (): Promise<void> => {
    if (!remote()) {
      state.syncStatus = 'local';
      state.syncMessage = undefined;
      return;
    }
    try {
      await share.refresh();
      // An account this person connected after a source was shared now opens it.
      for (const p of db.projects) for (const src of p.sources) src.connectionId ||= resolveConnection(src.id, src.provider);
      state.syncStatus = 'online';
      state.syncMessage = undefined;
    } catch (err) {
      if (err instanceof SyncHttpError && err.status === 401) {
        // Removed from the workspace, or this computer was: nothing more will be accepted from it.
        state.syncStatus = 'error';
        state.syncMessage = `The server no longer accepts this computer: ${err.message}`;
        return;
      }
      // Keep showing the last copy fetched; what is recorded meanwhile is sent when the server answers again.
      state.syncStatus = err instanceof SyncOfflineError ? 'offline' : 'error';
      const where = share.lastStep();
      const said = describeError(err);
      state.syncMessage = err instanceof SyncHttpError
        ? `The workspace server refused the request${where ? ` while ${where}` : ''}: ${said}`
        : `Something went wrong on this computer${where ? ` while ${where}` : ''}: ${said}`;
      noteSyncFailure(where, err);
    }
  };
  /** Words for any error, including a thrown value that is not an Error or an Error with no message. */
  const describeError = (err: unknown): string => {
    if (err instanceof Error) return err.message || err.name || 'an error with no description';
    if (typeof err === 'string' && err) return err;
    try { return JSON.stringify(err) ?? String(err); } catch { return String(err); }
  };
  /**
   * Keeps the last failures of talking to the workspace server, with their technical detail, in a file in the app's
   * data folder, so a failure can be looked into after the fact. Nothing in it comes from the documents.
   */
  let lastNoted = '';
  const noteSyncFailure = (where: string, err: unknown): void => {
    const line = JSON.stringify({
      at: now(), where, kind: err instanceof Error ? err.constructor.name : typeof err, message: describeError(err),
      status: err instanceof SyncHttpError ? err.status : undefined,
      stack: err instanceof Error ? err.stack?.split('\n').slice(0, 8).join('\n') : undefined,
    });
    // The same failure every 20 seconds is written once.
    const key = `${where}|${describeError(err)}`;
    if (key === lastNoted) return;
    lastNoted = key;
    try {
      const file = path.join(store.dataDir, 'sync-errors.log');
      const kept = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-99) : [];
      fs.writeFileSync(file, `${[...kept, line].join('\n')}\n`);
    } catch { /* the log is a help, not a requirement */ }
  };

  /** When this computer last finished fetching from the server, and the fetch under way if there is one. */
  let refreshedAt = 0;
  let refreshing: Promise<void> | null = null;
  const FRESH_MS = 4000;
  const chatsFetchedAt = new Map<string, number>();
  const seen = () => JSON.stringify([db.replica, db.workspace.members, db.projects, db.devices.length, state.syncStatus, state.syncMessage]);
  /** Bring teammates' changes in before a screen lists them, without making the screen wait where it need not. */
  /** Cross-checks running on this computer, by project, so leaving the tab neither stops nor loses one. */
  const crossChecks = new Map<string, { promise: Promise<TriageReport>; progress: { done: number; total: number; step: string } }>();

  const freshen = async (): Promise<void> => {
    if (!remote() || deps.refresh !== 'background') return refreshMirror();
    // The person has just done something here: they are waiting to see its result, so fetch first.
    if (state.acted) {
      state.acted = false;
      await (refreshing ?? refreshMirror());
      refreshedAt = Date.now();
      return;
    }
    // Just fetched, or fetching: show what is here.
    if (refreshing || Date.now() - refreshedAt < FRESH_MS) return;
    const before = seen();
    refreshing = refreshMirror().catch(() => { /* refreshMirror reports its own failures in the sync status */ }).then(() => {
      refreshedAt = Date.now();
      refreshing = null;
      if (seen() !== before) deps.changed?.();
    });
  };

  // Live relay to online teammates: what the assistant writes as it writes it, and who is typing.
  // Text arrives in many small pieces, so it is gathered and sent a few times a second.
  // Thinking and answer are gathered apart, and the thinking is sent first: the model thinks before it answers.
  const liveText = new Map<string, { text: string; reasoning: string; timer: NodeJS.Timeout }>();
  const projectOfChat = (chatId: string) => db.chats.find((c) => c.id === chatId)?.projectId ?? null;
  const flushLiveText = (chatId: string) => {
    const pending = liveText.get(chatId);
    const projectId = projectOfChat(chatId);
    if (!pending) return;
    clearTimeout(pending.timer);
    liveText.delete(chatId);
    if (projectId && pending.reasoning) share.publishLive(projectId, { kind: 'event', event: { chatId, type: 'reasoning', delta: pending.reasoning } });
    if (projectId && pending.text) share.publishLive(projectId, { kind: 'event', event: { chatId, type: 'text', delta: pending.text } });
  };
  /** Everything the review tells this computer's screen also goes, encrypted, to teammates watching it. */
  const emit = (ev: AgentEvent): void => {
    deps.emit(ev);
    const projectId = projectOfChat(ev.chatId);
    if (!share.isShared(projectId)) return;
    if (ev.type === 'text' || ev.type === 'reasoning') {
      let pending = liveText.get(ev.chatId);
      if (!pending) liveText.set(ev.chatId, pending = { text: '', reasoning: '', timer: setTimeout(() => flushLiveText(ev.chatId), 200) });
      // Thinking that arrives after answer text has been gathered belongs to a later step: send what came before it first.
      if (ev.type === 'reasoning' && pending.text) {
        flushLiveText(ev.chatId);
        liveText.set(ev.chatId, pending = { text: '', reasoning: '', timer: setTimeout(() => flushLiveText(ev.chatId), 200) });
      }
      pending[ev.type === 'text' ? 'text' : 'reasoning'] += ev.delta;
      return;
    }
    flushLiveText(ev.chatId);
    if (ev.type === 'tool_start') share.publishLive(projectId, { kind: 'event', event: ev });
    // The full result reaches teammates with the saved conversation; live, a short excerpt is enough.
    else if (ev.type === 'tool_end') share.publishLive(projectId, { kind: 'event', event: { ...ev, result: { ...ev.result, content: ev.result.content.slice(0, 2000), images: undefined } } });
    // Teammates are told to fetch a step once it has actually been saved to the server (see below).
    else if (ev.type === 'turn_saved') share.queueChat(ev.chatId);
    // "Done" is passed on once the finished conversation has been saved to the server (below), so
    // a teammate who fetches it on hearing "done" gets the whole of it.
  };
  share.setChatSavedHandler((chatId, final) => {
    const projectId = projectOfChat(chatId);
    if (!projectId) return;
    share.publishLive(projectId, { kind: 'event', event: { chatId, type: 'turn_saved' } });
    if (final) share.publishLive(projectId, { kind: 'event', event: { chatId, type: 'done' } });
  });
  share.setLiveHandler((projectId, from, message) => {
    if (!db.projects.some((p) => p.id === projectId)) return;
    // Anything a teammate's computer says about a conversation means the copy kept here may be behind.
    share.chatChanged(message.kind === 'event' ? message.event.chatId : message.chatId);
    if (message.kind === 'typing') deps.emit({ chatId: message.chatId, type: 'typing', by: from.memberId });
    else if (message.kind === 'start') deps.emit({ chatId: message.chatId, type: 'remote_start', by: from.memberId, text: message.text });
    // Only the kinds a teammate's computer is meant to send; nothing here can act on this computer's own reviews.
    else if (['text', 'reasoning', 'tool_start', 'tool_end', 'turn_saved', 'done'].includes(message.event.type) && !db.chats.some((c) => c.id === message.event.chatId)) {
      deps.emit(message.event);
    }
  });

  // Change notices from the server (where it offers them). Each one only prompts a fetch; what the
  // person is told is worded here, from what was fetched and decrypted.
  let reconciling = false;
  let reconcileAgain: boolean | null = null;
  const reconcile = async (tell: boolean): Promise<void> => {
    if (reconciling) {
      reconcileAgain = (reconcileAgain ?? false) || tell;
      return;
    }
    reconciling = true;
    try {
      const before = { projects: new Map(db.projects.map((p) => [p.id, p.name])), devices: new Set(db.devices.map((d) => d.id)) };
      await refreshMirror();
      if (tell && state.syncStatus === 'online') {
        for (const p of db.projects) {
          if (before.projects.has(p.id)) continue;
          deps.notify?.(p.keyState === 'waiting'
            ? { title: 'You were added to a project', body: 'It opens once a teammate\'s computer has passed on its key.' }
            : { title: 'You were added to a project', body: p.name });
        }
        for (const [id, name] of before.projects) if (!db.projects.some((p) => p.id === id)) deps.notify?.({ title: 'You were removed from a project', body: name });
        for (const c of share.computers()) {
          if (before.devices.has(c.deviceId) || c.thisComputer || c.verified) continue;
          deps.notify?.({ title: 'A new computer joined', body: `Verify ${c.memberName}'s computer in Settings › Team before it can be given a project's key.` });
        }
      }
      deps.changed?.();
    } finally {
      reconciling = false;
      const again = reconcileAgain;
      reconcileAgain = null;
      if (again !== null) void reconcile(again);
    }
  };
  share.setEventHooks({
    reconcile: (tell) => void reconcile(tell),
    pulled: (_projectId, news) => {
      for (const n of news) deps.notify?.({ title: n.title, body: n.body });
      deps.changed?.();
    },
    // The same signal a connected teammate's computer sends when it has saved a step.
    chat: (_projectId, chatId) => {
      share.chatChanged(chatId);
      if (!db.chats.some((c) => c.id === chatId)) deps.emit({ chatId, type: 'turn_saved' });
    },
  });

  /** The file a document came from. A copy the app made (OCR text, a frozen PDF) belongs to the file it was made from. */
  const fileOfDocument = (projectId: string, evidenceId: string): EvidenceRecord => {
    let rec = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
    if (!rec) throw new Error('That document is not in this project.');
    for (let parent = evidence.parentOf(rec); parent; parent = evidence.parentOf(rec)) rec = parent;
    return rec;
  };

  const { walkedFiles, walkProject, folderContents } = createProjectWalker({ deps, connectorFor: (id) => connectorFor(id) });

  /** A project's audit entries as the team sees them when it is shared, else this computer's own. */
  const projectLog = (projectId: string): AuditEntry[] =>
    share.isShared(projectId) ? share.log(projectId) : audit.readAll().filter((e) => e.projectId === projectId);

  /** Switch the local store to the server's team, setting the local workspace aside untouched. */
  const enterTeam = async (): Promise<void> => {
    db.localBackup ??= structuredClone({ workspace: db.workspace, projects: db.projects });
    db.projects = [];
    store.save();
    try {
      await share.refresh();
    } catch (err) {
      leaveTeam();
      throw err;
    }
    state.syncStatus = 'online';
    state.syncMessage = undefined;
    audit.append({ actor: me().id, projectId: null, action: 'app.sign_in', detail: { server: sync.session?.serverUrl, computer: sync.deviceId } });
  };
  const leaveTeam = (): void => {
    sync.signOut();
    share.syncListeners();
    if (db.localBackup) {
      db.workspace = db.localBackup.workspace;
      db.projects = db.localBackup.projects;
      db.localBackup = null;
    }
    store.save();
    state.syncStatus = 'local';
    state.syncMessage = undefined;
  };

  const me = (): Member => {
    const m = db.workspace.members.find((x) => x.id === db.workspace.currentMemberId);
    if (!m) throw new Error('The active profile no longer exists. Pick another in the sidebar.');
    return m;
  };
  /** Files exported since the app started; the only ones it will show in the file manager. */
  const exported = new Set<string>();
  const requireRole = (...roles: Role[]) => {
    const m = me();
    if (!roles.includes(m.role)) throw new Error(`This needs the ${roles.join(' or ')} role. Your role is ${m.role}.`);
    return m;
  };
  // Someone who already has a project, a usable model or a workspace is past the welcome, whether
  // or not they ever saw it. Decided once at start, so setting things up inside the welcome does not end it early.
  if (db.settings.onboarded === undefined) {
    const settled = sync.signedIn || db.projects.length > 0 || Boolean(db.localBackup) ||
      db.settings.modelProfiles.some((p) => usableModel({ ...p, hasKey: secrets.has(modelKeyName(p.id)) }));
    if (settled) {
      db.settings.onboarded = true;
      store.save();
    }
  }

  // The store still holds a team's workspace but this computer's connection to it is gone (its saved
  // session could not be read, say). Put the local workspace back instead of showing a team it cannot reach.
  if (!sync.signedIn && db.localBackup) leaveTeam();

  /**
   * AI models, their keys and the cloud app registrations are kept on each computer. On a team
   * server every person sets up their own; on one shared computer that is the owner's job.
   */
  const requireLocalAdmin = () => (remote() ? me() : requireRole('owner'));
  const canSee = (p: Project, m: Member) => m.role === 'owner' || p.memberIds.includes(m.id);
  const projectFor = (id: string, write: boolean): { project: Project; member: Member } => {
    const member = write ? requireRole('owner', 'reviewer') : me();
    const project = store.project(id);
    if (!canSee(project, member)) throw new Error('You are not a member of this project.');
    if (write && project.movedTo) throw new Error(`This project was moved to ${project.movedTo.team}. The copy on this computer is kept as it was and cannot be changed.`);
    return { project, member };
  };

  const lookupPublicIp = deps.publicIp ?? createPublicIpLookup(publicIpUrl());
  /**
   * The computer's public address, recorded with each model call, unless nothing leaves this
   * computer at all (a private model reading only local files), in which case it is not looked up.
   */
  const publicIpFor = async (profile: Parameters<typeof accessOf>[0], project: { sources: { provider: string }[] }): Promise<string | null> =>
    accessOf(profile) === 'private' && project.sources.every((s) => s.provider === 'local') ? null : lookupPublicIp();
  const localDrives = new Map<string, FolderDrive>();
  const connectorFor = (connectionId: string): Connector => {
    const conn = db.connections.find((c) => c.id === connectionId);
    if (!conn) {
      throw new Error(connectionId === ''
        ? 'To open it, connect your own account with this source\'s cloud provider under Settings › Cloud storage.'
        : 'This cloud connection was removed. Reconnect it in Settings.');
    }
    if (conn.provider === 'local') {
      let drive = localDrives.get(conn.id);
      if (!drive) localDrives.set(conn.id, (drive = new FolderDrive('local', conn.localPath ?? '')));
      // The documents the assistant saved there are passed over too: they are not originals.
      return aroundDerived(drive);
    }
    // Whatever reads a cloud folder passes over the folder where the app keeps its own copies.
    if (deps.connectorFor) return aroundDerived(deps.connectorFor(conn));
    return aroundDerived(createConnector(conn.provider, tokensFor(conn).getToken));
  };
  const tokensFor = (conn: Connection): TokenManager => {
    let tm = tokenManagers.get(conn.id);
    if (!tm) {
      const cloud = conn.provider as CloudProvider;
      tm = new TokenManager(tokenKey(conn.id), secrets, () => endpointsForConnection({ ...conn, provider: cloud }, db.settings.cloud, secrets, builtInCloud));
      tokenManagers.set(conn.id, tm);
    }
    return tm;
  };

  const move = createMove({
    store, audit, evidence, share, sync,
    connectorFor: (id) => connectorFor(id),
    queueDerived: (id) => queueDerived(id),
    forgetFiles: (id) => walkedFiles.delete(id),
  });

  // A teammate's copy, read back from the same folder. The evidence store checks it against the recorded fingerprint.
  evidence.fetchShared = async (rec) => {
    const place = derivedPlace(rec);
    return place ? place.store.fetch(place.root, storedName(rec)) : null;
  };

  // Documents are held only while they are being read, unless the person chose to keep sealed
  // copies. When one is needed again it is fetched from the source its record names.
  evidence.keepCopies = () => db.settings.keepCopies === true;
  evidence.resolve = (rec) => {
    const source = db.projects.find((p) => p.id === rec.projectId)?.sources.find((s) => s.id === rec.sourceId);
    if (!source) return null;
    try {
      return { connector: connectorFor(source.connectionId) };
    } catch {
      return null;
    }
  };

  const search = createSearch({ dataDir: store.dataDir, evidence, audit, connectorFor });

  /** Make the frozen PDF of a document, or return the one already made. */
  const freeze = async (rec: EvidenceRecord, actor: string): Promise<EvidenceRecord> => {
    const done = evidence.frozenOf(rec);
    if (done) return done;
    if (rec.derivedFrom?.method === 'frozen-pdf') return rec;
    if (!deps.freeze) throw new Error('Frozen copies cannot be made in this session.');
    const text = await evidence.text(rec);
    if (text.pages.every((p) => p.trim() === '')) throw new Error(`"${rec.name}" has no text to freeze.`);
    const madeAt = now();
    const bytes = await deps.freeze(frozenHtml(rec, text, madeAt), `${rec.name} · frozen copy · original SHA-256 ${rec.sha256.slice(0, 16)}…`);
    return evidence.addFrozen(rec, bytes, actor, 'CiteSeal print to PDF');
  };

  /** The words OCR read on a scanned page, with their places. Kept beside the stored copy once read. */
  const scanLines = async (record: EvidenceRecord, page: number): Promise<ScanWord[][] | null> => {
    if (!deps.ocrWords) return null;
    const read = deps.ocrWords;
    const text = await evidence.text(record);
    if (text.unit !== 'page' || text.ocr?.[page] === undefined) return null;
    const json = await evidence.derived(record, `scan-words-${page}.json`, async (bytes) => {
      const scan = await pdfPageScan(bytes, page);
      return Buffer.from(JSON.stringify(scan ? await read(scan.image, scan) : []));
    });
    return JSON.parse(json.toString('utf8')) as ScanWord[][];
  };

  const transcribe = (rec: EvidenceRecord, actor: string, run: TranscribeRun) =>
    transcribeDocument({ evidence, audit, prepareImage: deps.prepareImage, render: deps.freeze }, rec, actor, run);

  const { batchFor, pageJobFor, publishBatch, checkBatchJobs } = createBatchJobs({ deps, store, secrets, evidence, audit, runs, scanLines });

  const { speechState, speechRuns, speechJobs, publishJob, failJob, speech } =
    createSpeechJobs({ deps, store, secrets, evidence, audit, profileById: (id) => profileById(id) });

  /** The folder that holds a project's uploaded files, as a source the assistant can read. Created on first use. */
  const uploadsSource = (project: Project, actor: Member): Source => {
    const existing = project.sources.find((s) => s.uploads);
    if (existing) return existing;
    const folder = path.join(store.dataDir, 'uploads', project.id);
    fs.mkdirSync(folder, { recursive: true });
    const real = fs.realpathSync(folder);
    const conn: Connection = { id: newId('conn'), provider: 'local', label: 'Uploaded files', localPath: real, addedBy: actor.id, addedAt: now() };
    db.connections.push(conn);
    const source: Source = { id: newId('src'), connectionId: conn.id, provider: 'local', root: null, localPath: real, uploads: true, addedBy: actor.id, addedAt: now() };
    project.sources.push(source);
    store.save();
    audit.append({ actor: actor.id, projectId: project.id, action: 'source.add', detail: { sourceId: source.id, provider: 'local', uploads: true } });
    return source;
  };

  const providerModels = new Map<string, { key: string; at: number; value: ProviderModels }>();
  /** The profile to call with, set to one particular model of its provider when the review asks for one. */
  const modelFor = (profileId: string, modelId?: string): ModelProfile => {
    const profile = profileById(profileId);
    const wanted = modelId?.trim();
    return wanted && wanted !== profile.model ? { ...profile, model: wanted } : profile;
  };

  const profileById = (id: string): ModelProfile => {
    const p = db.settings.modelProfiles.find((x) => x.id === id);
    if (!p) throw new Error('The AI model profile this session used was removed. Start a new session.');
    return p;
  };
  return {
    deps,
    store,
    secrets,
    audit,
    evidence,
    db,
    tokenManagers,
    builtInCloud,
    runs,
    learnVision,
    sync,
    remote,
    forgetProject,
    share,
    refreshMirror,
    FRESH_MS,
    chatsFetchedAt,
    crossChecks,
    freshen,
    emit,
    fileOfDocument,
    walkedFiles,
    folderContents,
    projectLog,
    enterTeam,
    leaveTeam,
    me,
    exported,
    requireRole,
    requireLocalAdmin,
    canSee,
    projectFor,
    publicIpFor,
    localDrives,
    connectorFor,
    saveAssistantDocument,
    move,
    search,
    freeze,
    scanLines,
    transcribe,
    batchFor,
    pageJobFor,
    publishBatch,
    checkBatchJobs,
    speechState,
    speechRuns,
    speechJobs,
    publishJob,
    failJob,
    speech,
    uploadsSource,
    providerModels,
    modelFor,
    profileById,
    state,
    // Set by createApi once the methods are put together; nothing calls a method before then.
    api: undefined as unknown as Api,
  };
}
