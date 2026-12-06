import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentEvent,
  Api,
  AuditEntry,
  CloudProvider,
  Connection,
  EvidenceRecord,
  Member,
  ModelProfile,
  Project,
  ProviderModels,
  Role,
  ScanWord,
  Source,
  SyncState,
  TriageReport,
} from '../../shared/types';
import { WORKSPACE_PROFILE_ID } from '../../shared/types';
import type { ProviderSetup } from '../workspaceProvider';
import { accessOf, missingKey, modelLabel, modelOffered, usableModel } from '../../shared/providers';
import type { AuditLog } from '../audit';
import { type Connector, createConnector } from '../connectors';
import { FolderDrive } from '../connectors/demo';
import { aroundDerived } from '../connectors/derived';
import type { AccessInfo, EvidenceStore } from '../evidence';
import { modelKeyName } from '../models';
import { transcribeDocument, type TranscribeRun } from '../forensics/transcribe';
import { frozenHtml } from '../forensics/freeze';
import { contextKey } from '../../shared/context';
import { fileRecordIn } from '../../shared/parts';
import { visionKey } from '../../shared/vision';
import { pdfPageScan } from '../extract';
import { BUILT_IN_CLOUD, type BuiltInCloud, endpointsForConnection, TokenManager } from '../oauth';
import { createPublicIpLookup, publicIpUrl } from '../publicIp';
import type { SecretStore } from '../secrets';
import type { Store } from '../store';
import { createSearch } from '../search';
import { createFullText, type FullText } from '../fullText';
import { createMeaningIndex, type MeaningIndex } from '../meaning';
import { MEANING_MODEL } from '../meaningModel';
import { speechModelPresent } from '../speechModel';
import { createMove } from '../move';
import { createSourcePlaces } from './sourcePlaces';
import { createShare } from '../share';
import { SyncClient } from '../sync';
import { newId, now } from '../util';
import type { ApiDeps } from '../api';
import { createProjectWalker } from './projectFiles';
import { createSyncStatus } from './syncStatus';
import { createLiveSteps } from './liveSteps';
import { createLiveText } from './liveText';
import { eventForScreen } from './screenCopy';
import { createDerivedCopies } from './derivedCopies';
import { createBatchJobs } from './batchJobs';
import { createSpeechJobs } from './speechJobs';
import { documentPasswords } from '../passwords';
import { releaseIfIdle } from './idle';

/** Once the app is up, the meaning index is looked at after this wait, so start-up is not slowed by it. */
const MEANING_FIRST_KICK_MS = 20_000;
/** And then this often, for documents read on a teammate's computer that arrive in the log. */
const MEANING_KICK_EVERY_MS = 15 * 60_000;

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

/** The workspace server, when this computer is connected to one: the connection, the shared projects, and bringing teammates' changes in. */
export interface TeamServices {
  sync: SyncClient;
  remote(): boolean;
  share: ReturnType<typeof createShare>;
  refreshMirror(): Promise<void>;
  freshen(): Promise<void>;
  enterTeam(): Promise<void>;
  leaveTeam(): void;
  forgetProject(id: string): void;
  FRESH_MS: number;
  chatsFetchedAt: Map<string, number>;
  projectLog(projectId: string): AuditEntry[];
}

/** Who is asking, and what they may see and change. */
export interface AccessServices {
  me(): Member;
  requireRole(...roles: Role[]): Member;
  requireLocalAdmin(): Member;
  canSee(p: Project, m: Member): boolean;
  projectFor(id: string, write: boolean): { project: Project; member: Member };
}

/** Where documents live: the folders and cloud accounts they are read from, and what the app has found in them. */
export interface StorageServices {
  tokenManagers: Map<string, TokenManager>;
  builtInCloud: BuiltInCloud;
  localDrives: Map<string, FolderDrive>;
  connectorFor(connectionId: string): Connector;
  fileOfDocument(projectId: string, evidenceId: string): EvidenceRecord;
  walkedFiles: ProjectWalker['walkedFiles'];
  forgetFiles: ProjectWalker['forget'];
  folderContents: ProjectWalker['folderContents'];
  uploadsSource(project: Project, actor: Member): Source;
  saveAssistantDocument: DerivedCopies['saveAssistantDocument'];
  move: ReturnType<typeof createMove>;
  search: ReturnType<typeof createSearch>;
  places: ReturnType<typeof createSourcePlaces>;
  /** Search by meaning's vectors (meaning.ts). */
  meaning: MeaningIndex;
  /** The pages kept for word search (fullText.ts). */
  fullText: FullText;
}

/** The model profiles and what is known about each model. */
export interface ModelsServices {
  learnVision(p: { kind: string; baseUrl?: string; model: string }, sees: boolean, save?: boolean): void;
  /** Remember how many tokens a model takes, as its provider reports it. */
  learnWindow(p: { kind: string; baseUrl?: string; model: string }, tokens: number): void;
  publicIpFor(
    profile: Parameters<typeof accessOf>[0],
    project: { sources: { provider: string }[] },
  ): Promise<string | null>;
  providerModels: Map<string, { key: string; at: number; value: ProviderModels }>;
  modelFor(profileId: string, modelId?: string): ModelProfile;
  profileById(id: string): ModelProfile;
}

/** Reading pictures and scans into text, one page at a time or as a batch. */
export interface TranscriptsServices {
  freeze(rec: EvidenceRecord, actor: string): Promise<EvidenceRecord>;
  scanLines(record: EvidenceRecord, page: number): Promise<ScanWord[][] | null>;
  transcribe(rec: EvidenceRecord, actor: string, run: TranscribeRun): ReturnType<typeof transcribeDocument>;
  batchFor: BatchJobs['batchFor'];
  pageJobFor: BatchJobs['pageJobFor'];
  publishBatch: BatchJobs['publishBatch'];
  checkBatchJobs: BatchJobs['checkBatchJobs'];
}

/** Writing out speech from sound and video. */
export interface SpeechWorkServices {
  speechState: SpeechJobs['speechState'];
  speechRuns: SpeechJobs['speechRuns'];
  speechJobs: SpeechJobs['speechJobs'];
  recordModelDownload: SpeechJobs['recordModelDownload'];
  speech: SpeechJobs['speech'];
}

/**
 * What the groups of API methods share: the stores, and the services built once by createContext.
 * Each group of methods names the parts it uses.
 */
export interface ApiContext {
  deps: ApiDeps;
  liveSteps: ReturnType<typeof createLiveSteps>;
  store: Store;
  secrets: SecretStore;
  audit: AuditLog;
  evidence: EvidenceStore;
  db: Store['db'];
  /** Assistant runs under way, by chat id. */
  runs: Map<string, AbortController>;
  crossChecks: Map<string, { promise: Promise<TriageReport>; progress: { done: number; total: number; step: string } }>;
  emit(ev: AgentEvent): void;
  exported: Set<string>;
  state: ApiState;
  /** The finished API, for methods that call other methods. */
  api: Api;
  team: TeamServices;
  access: AccessServices;
  storage: StorageServices;
  models: ModelsServices;
  transcripts: TranscriptsServices;
  speechWork: SpeechWorkServices;
}
type ProjectWalker = ReturnType<typeof createProjectWalker>;
type DerivedCopies = ReturnType<typeof createDerivedCopies>;
type BatchJobs = ReturnType<typeof createBatchJobs>;
type SpeechJobs = ReturnType<typeof createSpeechJobs>;

/** This computer's name and network addresses, recorded with every document access and model call. */
export function clientInfo(): { ip: string[]; host: string } {
  const ip = Object.values(os.networkInterfaces())
    .flat()
    .filter((a): a is os.NetworkInterfaceInfo => Boolean(a) && !a!.internal && !a!.address.startsWith('fe80'))
    .map((a) => a.address);
  return { ip: [...new Set(ip)].sort(), host: os.hostname() };
}

/**
 * How a signed-in person opens a document or reads the project, for the audit log: them as the actor and the user,
 * through `via`. `extra` adds what only some calls have (the model, the client, `byApp`).
 */
export function memberAccess(
  member: { id: string; name: string },
  via: string,
  extra: Partial<AccessInfo> = {},
): AccessInfo {
  return { actor: member.id, via, user: { id: member.id, name: member.name }, ...extra };
}

/** memberAccess with this computer recorded as the client, as most reads by a person are. */
export function clientAccess(
  deps: Pick<ApiDeps, 'clientInfo'>,
  member: { id: string; name: string },
  via: string,
  extra: Partial<AccessInfo> = {},
): AccessInfo {
  return memberAccess(member, via, { client: (deps.clientInfo ?? clientInfo)(), ...extra });
}

/**
 * Stops a model call before it starts when the profile needs an API key and none is saved here. `ownClient` is true
 * when a test or the workspace supplies the client, which needs no key of its own. `then` is what the message tells
 * the person to do after adding the key ("" for nothing).
 */
export function requireModelKey(
  profile: ModelProfile,
  secrets: SecretStore,
  ownClient: boolean,
  then = ', then try again',
): void {
  if (!ownClient && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) }))
    throw new Error(`${profile.name} has no API key saved on this computer. Add it under Settings › AI models${then}.`);
}

export const tokenKey = (connectionId: string) => `cloud:${connectionId}:tokens`;

export function createContext(rawDeps: ApiDeps): ApiContext {
  // Every event the screen hears is also followed here, so a screen opened mid-answer can catch up.
  const liveSteps = createLiveSteps();
  const deps: ApiDeps = {
    ...rawDeps,
    emit: (ev) => {
      liveSteps.track(ev);
      rawDeps.emit(eventForScreen(ev));
    },
  };
  const { store, audit, evidence } = deps;
  // The workspace's AI provider setup is read from the server and held in memory only. Its API key is
  // served under the setup's profile id here, so everything that runs a model finds it as it finds any
  // other key, and none of it is ever written to this computer's keychain.
  let workspaceSetup: () => ProviderSetup | null = () => null;
  const workspaceKeyName = modelKeyName(WORKSPACE_PROFILE_ID);
  const secrets: SecretStore = {
    get: (key) => (key === workspaceKeyName ? (workspaceSetup()?.apiKey ?? null) : deps.secrets.get(key)),
    has: (key) => (key === workspaceKeyName ? Boolean(workspaceSetup()?.apiKey) : deps.secrets.has(key)),
    set: (key, value) => {
      if (key === workspaceKeyName) throw new Error("The workspace setup's key is changed under Settings › AI models.");
      deps.secrets.set(key, value);
    },
    delete: (key) => {
      if (key !== workspaceKeyName) deps.secrets.delete(key);
    },
  };
  const db = store.db;
  const tokenManagers = new Map<string, TokenManager>();
  const builtInCloud = deps.builtInCloud ?? BUILT_IN_CLOUD;
  const runs = new Map<string, AbortController>();
  const { derivedPlace, queueDerived, storedName, positionsName, saveAssistantDocument } = createDerivedCopies({
    deps,
    store,
    evidence,
    audit,
    tokensFor: (conn) => tokensFor(conn),
  });
  /** Remember whether a model reads pictures, so the transcribe screen offers only those that do. */
  const learnVision = (p: { kind: string; baseUrl?: string; model: string }, sees: boolean, save = true) => {
    const key = visionKey(p);
    if (db.settings.visionModels?.[key] === sees) return;
    db.settings.visionModels = { ...db.settings.visionModels, [key]: sees };
    if (save) store.save();
  };

  const learnWindow = (p: { kind: string; baseUrl?: string; model: string }, tokens: number) => {
    const key = contextKey(p);
    if (db.settings.contextModels?.[key] === tokens) return;
    db.settings.contextModels = { ...db.settings.contextModels, [key]: tokens };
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
      store.removeChatTurns(chatId);
    }
    db.dirtyChats = db.dirtyChats.filter((c) => !chatIds.includes(c));
    const evidenceIds = new Set(db.evidence.filter((e) => e.projectId === id).map((e) => e.id));
    db.dirtyDerived = db.dirtyDerived.filter((e) => !evidenceIds.has(e));
    db.savedDerived = db.savedDerived.filter((e) => !evidenceIds.has(e));
    evidence.forgetProject(id);
    // The listing of its folders kept between runs goes with it.
    store.keep(`files:${id}`, null);
    db.chats = mine(db.chats);
    db.findings = mine(db.findings);
    db.facts = mine(db.facts);
    db.people = mine(db.people);
    db.reviewTables = mine(db.reviewTables);
    db.reviewCells = mine(db.reviewCells);
    db.fileNotes = mine(db.fileNotes);
    db.fileLinks = mine(db.fileLinks);
    db.tableDismissals = mine(db.tableDismissals);
    db.annotations = mine(db.annotations);
    db.frameGrabs = mine(db.frameGrabs);
    db.threadReplies = mine(db.threadReplies);
    db.batchJobs = mine(db.batchJobs);
    db.outbox = mine(db.outbox);
    // Folders on this computer stay where they are; only the app's own copies of uploaded files are deleted.
    for (const source of project?.sources ?? []) {
      delete db.sourceConnections[source.id];
      delete db.sourceRoots[source.id];
      if (source.provider !== 'local') continue;
      db.connections = db.connections.filter((c) => c.id !== source.connectionId);
      localDrives.delete(source.connectionId);
    }
    fs.rmSync(path.join(store.dataDir, 'uploads', id), { recursive: true, force: true });
    search.drop(id);
    db.projects = db.projects.filter((p) => p.id !== id);
    store.save();
  };
  const share = createShare({
    store,
    secrets,
    audit,
    sync,
    resolveConnection,
    forgetProject: (id) => forgetProject(id),
  });
  workspaceSetup = () => share.workspaceProvider.current();
  audit.onAppend = (entry) => {
    share.enqueue(entry);
    // A document the app has just derived here is saved beside its original, so teammates can open the same copy.
    // A document the assistant wrote is saved before it is recorded (saveAssistantDocument), so it is not queued here.
    if (entry.action === 'evidence.derive' && entry.detail.method !== 'assistant-document')
      queueDerived((entry.detail as { evidenceId?: string }).evidenceId ?? '');
  };

  // Each computer finds a shared Dropbox folder in its own Dropbox, wherever its owner keeps it there.
  const places = createSourcePlaces({
    store,
    audit,
    connectorFor: (id) => connectorFor(id),
    mayPublish: () => {
      const role = db.workspace.members.find((m) => m.id === db.workspace.currentMemberId)?.role;
      return role === 'owner' || role === 'reviewer';
    },
    actor: () => db.workspace.currentMemberId,
  });
  const { refreshMirror } = createSyncStatus({
    store,
    state,
    share,
    remote,
    resolveConnection,
    placeSources: () => places.placeAll(),
  });

  /** When this computer last finished fetching from the server, and the fetch under way if there is one. */
  let refreshedAt = 0;
  let refreshing: Promise<void> | null = null;
  const FRESH_MS = 4000;
  const chatsFetchedAt = new Map<string, number>();
  /** What the screens show of the team, and how far each shared project's log has got. */
  const seen = () => ({
    team: JSON.stringify([db.workspace.members, db.projects, db.devices.length, state.syncStatus, state.syncMessage]),
    logs: new Map(Object.entries(db.replica).map(([id, head]) => [id, head.seq])),
  });
  /** Cross-checks running on this computer, by project, so leaving the tab neither stops nor loses one. */
  const crossChecks = new Map<
    string,
    { promise: Promise<TriageReport>; progress: { done: number; total: number; step: string } }
  >();

  /** Bring teammates' changes in before a screen lists them, without making the screen wait where it need not. */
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
    refreshing = refreshMirror()
      .catch(() => {
        /* refreshMirror reports its own failures in the sync status */
      })
      .then(() => {
        refreshedAt = Date.now();
        refreshing = null;
        const now = seen();
        // Only some projects' logs moved: the screens showing those projects read them again, and nothing else does.
        if (now.team !== before.team) deps.changed?.();
        else
          for (const [projectId, seq] of now.logs)
            if (before.logs.get(projectId) !== seq) deps.changed?.({ scope: 'project', projectId });
      });
  };

  const { emit, projectOfChat } = createLiveText({ deps, store, share });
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
    else if (message.kind === 'start')
      deps.emit({ chatId: message.chatId, type: 'remote_start', by: from.memberId, text: message.text });
    // Only the kinds a teammate's computer is meant to send; nothing here can act on this computer's own reviews.
    else if (
      ['text', 'reasoning', 'tool_start', 'tool_end', 'turn_saved', 'done'].includes(message.event.type) &&
      !db.chats.some((c) => c.id === message.event.chatId)
    ) {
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
      const before = {
        projects: new Map(db.projects.map((p) => [p.id, p.name])),
        devices: new Set(db.devices.map((d) => d.id)),
      };
      await refreshMirror();
      if (tell && state.syncStatus === 'online') {
        for (const p of db.projects) {
          if (before.projects.has(p.id)) continue;
          deps.notify?.(
            p.keyState === 'waiting'
              ? {
                  title: 'You were added to a project',
                  body: "It opens once a teammate's computer has passed on its key.",
                }
              : { title: 'You were added to a project', body: p.name },
          );
        }
        for (const [id, name] of before.projects)
          if (!db.projects.some((p) => p.id === id))
            deps.notify?.({ title: 'You were removed from a project', body: name });
        for (const c of share.computers()) {
          if (before.devices.has(c.deviceId) || c.thisComputer || c.verified) continue;
          deps.notify?.({
            title: 'A new computer joined',
            body: `Verify ${c.memberName}'s computer in Settings › Team before it can be given a project's key.`,
          });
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
    pulled: (projectId, news) => {
      for (const n of news) deps.notify?.({ title: n.title, body: n.body });
      deps.changed?.({ scope: 'project', projectId });
    },
    // The same signal a connected teammate's computer sends when it has saved a step.
    chat: (_projectId, chatId) => {
      share.chatChanged(chatId);
      if (!db.chats.some((c) => c.id === chatId)) deps.emit({ chatId, type: 'turn_saved' });
    },
  });

  /**
   * The file a document came from. A copy the app made (OCR text, a frozen PDF) belongs to the file it was made from.
   * A part of a file (an exhibit cut from a volume) is a file of its own: it is labeled, linked and noted apart from
   * its volume and from the parts beside it. (An email's attachment still belongs to its email.)
   */
  const fileOfDocument = (projectId: string, evidenceId: string): EvidenceRecord => {
    const rec = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
    if (!rec) throw new Error('That document is not in this project.');
    return fileRecordIn(db.evidence, rec);
  };

  const {
    walkedFiles,
    folderContents,
    forget: forgetFiles,
  } = createProjectWalker({
    deps,
    connectorFor: (id) => connectorFor(id),
    kept: { get: (key) => store.kept(key), set: (key, value) => store.keep(key, value) },
  });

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
    audit.append({
      actor: me().id,
      projectId: null,
      action: 'app.sign_in',
      detail: { server: sync.session?.serverUrl, computer: sync.deviceId },
    });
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
    const settled =
      sync.signedIn ||
      db.projects.length > 0 ||
      Boolean(db.localBackup) ||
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
    if (write && project.movedTo)
      throw new Error(
        `This project was moved to ${project.movedTo.team}. The copy on this computer is kept as it was and cannot be changed.`,
      );
    return { project, member };
  };

  const lookupPublicIp = deps.publicIp ?? createPublicIpLookup(publicIpUrl());
  /**
   * The computer's public address, recorded with each model call, unless nothing leaves this
   * computer at all (a private model reading only local files), in which case it is not looked up.
   */
  const publicIpFor = async (
    profile: Parameters<typeof accessOf>[0],
    project: { sources: { provider: string }[] },
  ): Promise<string | null> =>
    accessOf(profile) === 'private' && project.sources.every((s) => s.provider === 'local') ? null : lookupPublicIp();
  const localDrives = new Map<string, FolderDrive>();
  const connectorFor = (connectionId: string): Connector => {
    const conn = db.connections.find((c) => c.id === connectionId);
    if (!conn) {
      throw new Error(
        connectionId === ''
          ? "To open it, connect your own account with this source's cloud provider under Settings › Cloud storage."
          : 'This cloud connection was removed. Reconnect it in Settings.',
      );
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
      tm = new TokenManager(tokenKey(conn.id), secrets, () =>
        endpointsForConnection({ ...conn, provider: cloud }, db.settings.cloud, secrets, builtInCloud),
      );
      tokenManagers.set(conn.id, tm);
    }
    return tm;
  };

  const move = createMove({
    store,
    audit,
    evidence,
    share,
    sync,
    connectorFor: (id) => connectorFor(id),
    queueDerived: (id) => queueDerived(id),
    forgetFiles,
    anchorChosen: (source, connector) => places.anchorChosen(source, connector),
  });

  // A teammate's copy, read back from the same folder. The evidence store checks it against the recorded fingerprint.
  evidence.fetchShared = async (rec) => {
    const place = derivedPlace(rec);
    return place ? place.store.fetch(place.root, storedName(rec)) : null;
  };
  evidence.fetchPositions = async (version) => {
    const place = derivedPlace(version);
    return place ? place.store.fetch(place.root, positionsName(version)) : null;
  };
  // Positions kept with a version saved before: saved beside it (the version itself is there already, and left as it is).
  evidence.onPositions = (version) => {
    db.savedDerived = db.savedDerived.filter((id) => id !== version.id);
    queueDerived(version.id);
  };

  // Documents are held only while they are being read, unless the person chose to keep sealed
  // copies. When one is needed again it is fetched from the source its record names.
  evidence.keepCopies = () => db.settings.keepCopies === true;
  // A document saved with a password to open is read with the passwords kept for its project, if one of them opens it.
  // A document closed on its last screen is let go a few seconds later, unless a review step is running.
  evidence.afterGrace = () => {
    releaseIfIdle(runs, evidence);
  };
  evidence.onOcrJob = (job) => deps.emit({ chatId: job.id, type: 'ocr_job', job });
  evidence.passwords = (rec) => documentPasswords(deps.secrets, rec.projectId);
  evidence.resolve = (rec) => {
    const source = db.projects.find((p) => p.id === rec.projectId)?.sources.find((s) => s.id === rec.sourceId);
    if (!source) return null;
    try {
      return { connector: connectorFor(source.connectionId), source };
    } catch {
      return null;
    }
  };

  const fullText = createFullText(store.database());
  // Search by meaning: on when it is turned on here and its model is on this computer. The vectors are made in the
  // background, never while an assistant is answering, whenever a document's text is kept or a transcript is made.
  const meaning = createMeaningIndex({
    db: store.database(),
    fullText,
    evidence,
    projects: () => db.projects.filter((p) => !p.movedTo),
    ready: () =>
      db.settings.meaningSearch === true &&
      Boolean(deps.meaning) &&
      speechModelPresent(deps.meaning!.modelDir, MEANING_MODEL),
    busy: () => runs.size > 0,
    embed: (texts) => deps.meaning!.embed(texts),
    onProgress: (s) =>
      deps.emit({
        chatId: 'meaning-index',
        type: 'progress',
        done: s.documents,
        total: s.total,
        step: s.working ? 'Making the documents searchable by meaning' : 'Searchable by meaning',
      }),
  });
  fullText.onPut = () => meaning.kick();
  evidence.onAcquire = (rec) => {
    if (
      rec.derivedFrom &&
      ['model-transcript', 'speech-transcript', 'assistant-document'].includes(rec.derivedFrom.method)
    )
      meaning.kick();
  };
  // At the start, once the app is up, and now and then: documents read on a teammate's computer arrive in the log.
  setTimeout(() => meaning.kick(), MEANING_FIRST_KICK_MS).unref?.();
  setInterval(() => meaning.kick(), MEANING_KICK_EVERY_MS).unref?.();

  const search = createSearch({
    dataDir: store.dataDir,
    evidence,
    audit,
    fullText,
    meaning,
    connectorFor,
    // Downloaded copies go once read, unless a session is running: its steps may be holding them.
    releaseWhenIdle: () => {
      releaseIfIdle(runs, evidence);
    },
  });

  /** Make the frozen PDF of a document, or return the one already made. */
  const freeze = async (rec: EvidenceRecord, actor: string): Promise<EvidenceRecord> => {
    const done = evidence.frozenOf(rec);
    if (done) return done;
    if (rec.derivedFrom?.method === 'frozen-pdf') return rec;
    if (!deps.freeze) throw new Error('Frozen copies cannot be made in this session.');
    const text = await evidence.text(rec);
    if (text.pages.every((p) => p.trim() === '')) throw new Error(`"${rec.name}" has no text to freeze.`);
    const madeAt = now();
    const bytes = await deps.freeze(
      frozenHtml(rec, text, madeAt),
      `${rec.name} · frozen copy · original SHA-256 ${rec.sha256.slice(0, 16)}…`,
    );
    return evidence.addFrozen(rec, bytes, actor, 'CiteSeal print to PDF');
  };

  /**
   * The words OCR read on a scanned page, with their places, as fractions of the page's picture. They were kept when
   * the document was read, so nothing is read again; only a document whose words are gone (read by an earlier way of
   * reading, or its kept files cleared) has that one page read again, and the words kept for next time.
   */
  const scanLines = async (record: EvidenceRecord, page: number): Promise<ScanWord[][] | null> => {
    const text = await evidence.text(record);
    if (text.unit !== 'page' || text.ocr?.[page] === undefined) return null;
    const kept = evidence.keptWords(record, page);
    if (kept) return kept;
    if (!evidence.ocr || !/\.pdf$/i.test(record.name)) return null;
    const scan = await pdfPageScan(evidence.readVerified(record), page);
    const lines = scan
      ? ((await evidence.ocr(scan.image, { width: scan.width, height: scan.height })).lines ?? [])
      : [];
    evidence.keepWords(record, page, lines);
    return lines;
  };

  const transcribe = (rec: EvidenceRecord, actor: string, run: TranscribeRun) =>
    transcribeDocument({ evidence, audit, prepareImage: deps.prepareImage, render: deps.freeze }, rec, actor, run);

  const { batchFor, pageJobFor, publishBatch, checkBatchJobs } = createBatchJobs({
    deps,
    store,
    secrets,
    evidence,
    audit,
    runs,
    scanLines,
  });

  const { speechState, speechRuns, speechJobs, recordModelDownload, speech } = createSpeechJobs({
    deps,
    store,
    secrets,
    evidence,
    audit,
    profileById: (id) => profileById(id),
  });

  /** The folder that holds a project's uploaded files, as a source the assistant can read. Created on first use. */
  const uploadsSource = (project: Project, actor: Member): Source => {
    const existing = project.sources.find((s) => s.uploads);
    if (existing) return existing;
    const folder = path.join(store.dataDir, 'uploads', project.id);
    fs.mkdirSync(folder, { recursive: true });
    const real = fs.realpathSync(folder);
    const conn: Connection = {
      id: newId('conn'),
      provider: 'local',
      label: 'Uploaded files',
      localPath: real,
      addedBy: actor.id,
      addedAt: now(),
    };
    db.connections.push(conn);
    const source: Source = {
      id: newId('src'),
      connectionId: conn.id,
      provider: 'local',
      root: null,
      localPath: real,
      uploads: true,
      addedBy: actor.id,
      addedAt: now(),
    };
    project.sources.push(source);
    store.save();
    audit.append({
      actor: actor.id,
      projectId: project.id,
      action: 'source.add',
      detail: { sourceId: source.id, provider: 'local', uploads: true },
    });
    return source;
  };

  const providerModels = new Map<string, { key: string; at: number; value: ProviderModels }>();
  /** The profile to call with, set to one particular model of its provider when the review asks for one. */
  const modelFor = (profileId: string, modelId?: string): ModelProfile => {
    const profile = profileById(profileId);
    const wanted = modelId?.trim();
    if (!wanted || wanted === profile.model) return profile;
    if (!modelOffered(profile, wanted))
      throw new Error(
        `${profile.name} does not offer ${modelLabel(profile, wanted)}: the workspace's AI provider setup leaves it out. Pick another model.`,
      );
    return { ...profile, model: wanted };
  };

  const profileById = (id: string): ModelProfile => {
    if (id === WORKSPACE_PROFILE_ID) {
      const setup = workspaceSetup();
      if (!setup)
        throw new Error(
          "This session uses the workspace's AI provider setup, which this computer cannot use now. Pick another model, or ask an owner to set it up again.",
        );
      return { id, ...setup.profile };
    }
    const p = db.settings.modelProfiles.find((x) => x.id === id);
    if (!p) throw new Error('The AI model profile this session used was removed. Start a new session.');
    return p;
  };
  return {
    deps,
    liveSteps,
    store,
    secrets,
    audit,
    evidence,
    db,
    runs,
    crossChecks,
    emit,
    exported,
    state,
    team: {
      sync,
      remote,
      share,
      refreshMirror,
      freshen,
      enterTeam,
      leaveTeam,
      forgetProject,
      FRESH_MS,
      chatsFetchedAt,
      projectLog,
    },
    access: { me, requireRole, requireLocalAdmin, canSee, projectFor },
    storage: {
      tokenManagers,
      builtInCloud,
      localDrives,
      connectorFor,
      fileOfDocument,
      walkedFiles,
      forgetFiles,
      folderContents,
      uploadsSource,
      saveAssistantDocument,
      move,
      search,
      places,
      meaning,
      fullText,
    },
    models: { learnVision, learnWindow, publicIpFor, providerModels, modelFor, profileById },
    transcripts: { freeze, scanLines, transcribe, batchFor, pageJobFor, publishBatch, checkBatchJobs },
    speechWork: { speechState, speechRuns, speechJobs, recordModelDownload, speech },
    // Set by createApi once the methods are put together; nothing calls a method before then.
    api: undefined as unknown as Api,
  };
}
