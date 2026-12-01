import { errorText } from '../shared/text';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentEvent, Api, AppState, AuditEntry, AuditVerification, Chat, ChatMeta, Citation, CloudEntry, CloudProvider, Connection, Disclosure, EvidenceRecord, FileNote, Finding, FrameGrab,
  ImageRef, Member, ModelProfile, Project, PageRegion, ProviderModels, Role, ScanWord, Source, SpeechJob, BatchJob, SyncState, TriageReport, ViewedDocument,
} from '../shared/types';
import { accessOf, batchOf, fitThinking, missingKey, usableModel } from '../shared/providers';
import { CLOUD_LABEL, THINKING_ORDER } from '../shared/types';
import { FIELDS, type ReviewerProfile } from '../shared/personas';
import { runAgentTurn } from './agent/loop';
import { createTools } from './agent/tools';
import type { AuditLog } from './audit';
import { type Connector, createConnector } from './connectors';
import { FolderDrive } from './connectors/demo';
import { aroundDerived, createDerivedStore, DERIVED_FOLDER, derivedName, type DerivedStore } from './connectors/derived';
import { saveLocalNew } from './connectors/localDerived';
import { CloudApiError } from './connectors/types';
import type { EvidenceStore } from './evidence';
import { createModelProvider, describeModelError, type ModelProvider, modelKeyName } from './models';
import { evidenceImage, type PrepareImage } from './forensics/images';
import { transcribeDocument, transcribeJob, type TranscribeRun } from './forensics/transcribe';
import { SPEECH_LANGUAGES, type SpeechRecogniser, transcribeSpeech } from './forensics/speech';
import { remoteHearing, type SentPiece, speechHostOf } from './speechHosts';
import { downloadSpeechModel, type Fetch, modelBytes, SPEECH_MODEL, speechModelPresent } from './speechModel';
import { annotationsFor, removeAnnotation, saveAnnotation } from './annotations';
import { fileKey, noteFile } from './fileindex';
import { AUDIO_EXT, isMarkdownName, quoteAppears } from './extract';
import { type Freezer, frozenHtml } from './forensics/freeze';
import { detectType } from './forensics/metadata';
import { chatModels, listAnthropicModelInfo, listAnthropicModels, listModels } from './models/openaiCompat';
import { NO_PICTURES, visionKey } from '../shared/vision';
import type { OcrWords } from './forensics/ocr';
import { pdfPageScan } from './extract';
import { formatFromOcr, formatJob } from './forensics/format';
import { finishBatch, type PageJob, submitBatch } from './forensics/pagejob';
import { type BatchClient, batchClientFor } from './models/batch';
import { docReviewHtml, type DrawnMark, withOriginal } from './forensics/docReport';
import { authorize, BUILT_IN_CLOUD, type BuiltInCloud, endpointsFor, endpointsForConnection, OAUTH_REDIRECT_URI, resolveVia, TokenManager } from './oauth';
import { createPublicIpLookup, publicIpUrl } from './publicIp';
import type { SecretStore } from './secrets';
import type { Store } from './store';
import { runTriage } from './triage';
import { createSearch } from './search';
import { fetchPage, type PageFetcher, snapshotPage } from './policyPages';
import { chatHtml, modelsUsed, policyUrls, reportHtml, type ReportInput } from './report';
import { createMove } from './move';
import { createShare } from './share';
import { SyncClient, SyncHttpError, SyncOfflineError } from './sync';
import { newId, now, sha256Hex } from './util';

export interface ApiDeps {
  store: Store;
  secrets: SecretStore;
  audit: AuditLog;
  evidence: EvidenceStore;
  openUrl(url: string): Promise<void>;
  /** Reads a scan word by word with positions, for the selectable text over scanned pages. */
  ocrWords?: OcrWords;
  /** Opens the app's document viewer in a new window. Absent in tests. */
  openWindow?(query: Record<string, string>): void;
  emit(event: AgentEvent): void;
  /** Tell the person about something a teammate did. Absent where there is nothing to show it (tests). */
  notify?(news: { title: string; body: string }): void;
  /** What the screen shows may be out of date: a teammate changed something. */
  changed?(): void;
  /** Gives the review screen an address to play a file on this computer from. Absent where there is no player (tests). */
  media?(file: string, name: string): string;
  /**
   * How a screen that lists shared things gets teammates' changes. "wait" (the default) fetches
   * them from the server first. "background" shows what this computer already has at once, fetches
   * behind it, and calls `changed` if anything turned out to be new; the app uses this, because a
   * server far away would otherwise put a second or two in front of every screen.
   */
  refresh?: 'wait' | 'background';
  /** Ask the user where to save; null when canceled. */
  chooseSavePath(defaultName: string): Promise<string | null>;
  /** Shows a file in the system's file manager. Absent in tests. */
  showInFolder?(file: string): void;
  /** Asks the person to pick a folder on this computer. Null when they cancel. */
  chooseFolder?(): Promise<string | null>;
  /** Prints a page to PDF, for frozen copies and the review report. Absent where there is no print engine (tests). */
  freeze?: Freezer;
  /** Fetches a provider's published policy page for the report. Defaults to a plain web request; replaced in tests. */
  fetchPage?: PageFetcher;
  /** Asks the person to pick files on this computer. Empty when they cancel. */
  chooseFiles?(): Promise<string[]>;
  /** Injected in tests; defaults to a client for the server named in settings. */
  sync?: SyncClient;
  /** Test seams: stand-ins for a cloud drive and for a model endpoint. */
  connectorFor?(connection: Connection): Connector;
  /** Replaces where derived copies are saved for a cloud connection; tests use it. */
  derivedStoreFor?(connection: Connection): DerivedStore | null;
  modelProviderFor?(profile: ModelProfile): ModelProvider;
  /** Tests: a stand-in for the provider's batch service. */
  batchClientFor?(profile: ModelProfile): BatchClient | null;
  /** How often waiting batches are checked, in milliseconds. 0 checks only when asked. Default two minutes. */
  batchPollMs?: number;
  /** Set with connectorFor when the stand-in drive is the development demo folder, so the UI can say so. */
  demoDrive?: boolean;
  /** Looks up this computer's public internet address. Defaults to the configured lookup service. */
  publicIp?(): Promise<string | null>;
  /** Overrides how this computer's addresses are read. For tests. */
  clientInfo?(): { ip: string[]; host: string };
  /**
   * Writes out speech on this computer, with the folder its model is kept in. `fetch` downloads the
   * model the first time. Absent where there is no recognizer (most tests).
   */
  speech?: { recognise: SpeechRecogniser; modelDir: string; fetch?: Fetch };
  /** Shrinks and re-encodes a picture before it is shown to a model. */
  prepareImage?: PrepareImage;
  /** App registrations that come with the build. Defaults to the ones this build was made with. */
  builtInCloud?: BuiltInCloud;
}

/** This computer's name and network addresses, recorded with every document access and model call. */
export function clientInfo(): { ip: string[]; host: string } {
  const ip = Object.values(os.networkInterfaces()).flat()
    .filter((a): a is os.NetworkInterfaceInfo => Boolean(a) && !a!.internal && !a!.address.startsWith('fe80'))
    .map((a) => a.address);
  return { ip: [...new Set(ip)].sort(), host: os.hostname() };
}

const tokenKey = (connectionId: string) => `cloud:${connectionId}:tokens`;

/** A cloud service that refused to take a file (401/403) is remembered so the app stops offering to save there. */
function noteSaveRefusal(conn: { cannotSave?: string }, err: unknown): void {
  if (err instanceof CloudApiError && (err.status === 401 || err.status === 403)) conn.cannotSave = err.message;
}

export function createApi(deps: ApiDeps): Api {
  const { store, secrets, audit, evidence } = deps;
  const db = store.db;
  const tokenManagers = new Map<string, TokenManager>();
  const builtInCloud = deps.builtInCloud ?? BUILT_IN_CLOUD;
  const runs = new Map<string, AbortController>();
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
  let syncStatus: SyncState['status'] = 'local';
  let syncMessage: string | undefined;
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
      syncStatus = 'local';
      syncMessage = undefined;
      return;
    }
    try {
      await share.refresh();
      // An account this person connected after a source was shared now opens it.
      for (const p of db.projects) for (const src of p.sources) src.connectionId ||= resolveConnection(src.id, src.provider);
      syncStatus = 'online';
      syncMessage = undefined;
    } catch (err) {
      if (err instanceof SyncHttpError && err.status === 401) {
        // Removed from the workspace, or this computer was: nothing more will be accepted from it.
        syncStatus = 'error';
        syncMessage = `The server no longer accepts this computer: ${err.message}`;
        return;
      }
      // Keep showing the last copy fetched; what is recorded meanwhile is sent when the server answers again.
      syncStatus = err instanceof SyncOfflineError ? 'offline' : 'error';
      const where = share.lastStep();
      const said = describeError(err);
      syncMessage = err instanceof SyncHttpError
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
  /** Set when this computer has changed something since the last fetch. */
  let acted = false;
  const FRESH_MS = 4000;
  const chatsFetchedAt = new Map<string, number>();
  const seen = () => JSON.stringify([db.replica, db.workspace.members, db.projects, db.devices.length, syncStatus, syncMessage]);
  /** Bring teammates' changes in before a screen lists them, without making the screen wait where it need not. */
  /** Cross-checks running on this computer, by project, so leaving the tab neither stops nor loses one. */
  const crossChecks = new Map<string, { promise: Promise<TriageReport>; progress: { done: number; total: number; step: string } }>();

  const freshen = async (): Promise<void> => {
    if (!remote() || deps.refresh !== 'background') return refreshMirror();
    // The person has just done something here: they are waiting to see its result, so fetch first.
    if (acted) {
      acted = false;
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
      if (tell && syncStatus === 'online') {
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

  // ---------- every file in a project's folders ----------
  // Listed on the Files tab whether or not anyone has labeled it. Walking a large cloud folder takes a
  // while, so the result is kept for a short time and, in the app, fetched again behind the screen.

  const WALK_FRESH_MS = 60_000;
  const MAX_LISTED = 5000;
  type Walked = { at: number; files: FileNote[]; unreachable: string[]; truncated: boolean };
  const walkedFiles = new Map<string, Walked>();
  const walking = new Map<string, Promise<Walked>>();
  const walkProject = (project: Project): Promise<Walked> => {
    const running = walking.get(project.id);
    if (running) return running;
    const run = (async (): Promise<Walked> => {
      const files: FileNote[] = [];
      const unreachable: string[] = [];
      let truncated = false;
      for (const source of project.sources) {
        const label = source.uploads ? 'Files added to this project' : source.provider === 'local' ? (source.localPath ?? 'a folder') : source.root?.path ?? 'Entire drive';
        try {
          const connector = connectorFor(source.connectionId);
          const pending: (CloudEntry | null)[] = [source.root ?? null];
          while (pending.length > 0 && !truncated) {
            const folder = pending.shift()!;
            let cursor: string | undefined;
            do {
              const page = await connector.list(folder, cursor);
              for (const e of page.entries) {
                if (!connector.within(e, source.root ?? null)) continue;
                if (e.kind === 'folder') { pending.push(e); continue; }
                if (files.length >= MAX_LISTED) { truncated = true; break; }
                files.push({
                  key: fileKey(source.id, e.ref), projectId: project.id, sourceId: source.id, fileRef: e.ref,
                  name: e.name, path: e.path, tags: [], updatedBy: '', updatedAt: '',
                });
              }
              cursor = truncated ? undefined : page.nextCursor;
            } while (cursor);
          }
        } catch {
          // No account for this source on this computer, or it cannot be reached right now.
          unreachable.push(label);
        }
      }
      files.sort((a, b) => a.path.localeCompare(b.path));
      const done = { at: Date.now(), files, unreachable, truncated };
      walkedFiles.set(project.id, done);
      return done;
    })().finally(() => walking.delete(project.id));
    walking.set(project.id, run);
    return run;
  };
  /** The files in a project's folders: what was found last if it is recent, otherwise found again. */
  const folderContents = async (project: Project): Promise<Walked> => {
    const kept = walkedFiles.get(project.id);
    if (!kept) return walkProject(project);
    if (Date.now() - kept.at < WALK_FRESH_MS) return kept;
    if (deps.refresh !== 'background') return walkProject(project);
    // Shown as last found; when the folder turns out to have changed, the screen is told.
    const before = kept.files.map((f) => f.key).join('\n');
    void walkProject(project).then((now) => { if (now.files.map((f) => f.key).join('\n') !== before) deps.changed?.(); }, () => {});
    return kept;
  };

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
    syncStatus = 'online';
    syncMessage = undefined;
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
    syncStatus = 'local';
    syncMessage = undefined;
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

  // ---------- copies the app derived, saved beside the originals ----------
  // A frozen PDF, a text read by OCR or by a model, a frame captured from a video. Each is saved as
  // a new file in the app's own folder inside the project's cloud folder, so it is kept with the
  // documents it came from and teammates open the same copy. This is the only thing the app ever
  // adds to anyone's storage, it is done here and not by the assistant's tools, and the code that
  // does it can create a file and nothing else (connectors/derived.ts).

  /** Where a derived document belongs: the app's folder in the cloud folder its original came from. Null for a folder on this computer. */
  const derivedPlace = (rec: EvidenceRecord): { conn: Connection; store: DerivedStore; root: CloudEntry | null } | null => {
    const source = db.projects.find((p) => p.id === rec.projectId)?.sources.find((s) => s.id === rec.sourceId);
    const conn = source && db.connections.find((c) => c.id === source.connectionId);
    if (!source || !conn || conn.provider === 'local') return null;
    const made = deps.derivedStoreFor ? deps.derivedStoreFor(conn) : deps.connectorFor ? null : createDerivedStore(conn.provider, tokensFor(conn).getToken);
    return made ? { conn, store: made, root: source.root ?? null } : null;
  };
  let saving: Promise<void> = Promise.resolve();
  const saveDerivedOnce = async (): Promise<void> => {
    for (const id of [...db.dirtyDerived]) {
      const rec = db.evidence.find((e) => e.id === id);
      const place = rec?.derivedFrom ? derivedPlace(rec) : null;
      const settled = () => {
        db.dirtyDerived = db.dirtyDerived.filter((x) => x !== id);
        if (!db.savedDerived.includes(id)) db.savedDerived.push(id);
        store.save();
      };
      // Nowhere to save it (a folder on this computer), or the copy is no longer held here: nothing to do.
      if (!rec || !place || !evidence.hasCopy(rec)) { settled(); continue; }
      const file = storedName(rec);
      try {
        await place.store.save(place.root, file, evidence.readVerified(rec));
        delete place.conn.cannotSave;
        settled();
        audit.append({
          actor: 'system', projectId: rec.projectId, action: 'evidence.save_derived',
          detail: { evidenceId: rec.id, name: rec.name, sha256: rec.sha256, size: rec.size, provider: place.conn.provider, folder: DERIVED_FOLDER, file, ...(rec.derivedFrom!.evidenceId ? { parentEvidenceId: rec.derivedFrom!.evidenceId } : {}) },
        });
      } catch (err) {
        // Refused for this sign-in, or the provider cannot be reached: it stays on this computer and is tried again later.
        noteSaveRefusal(place.conn, err);
        store.save();
      }
    }
  };
  const saveDerived = (): Promise<void> => (saving = saving.then(saveDerivedOnce, saveDerivedOnce));
  function queueDerived(evidenceId: string): void {
    const rec = db.evidence.find((e) => e.id === evidenceId);
    if (!rec?.derivedFrom || db.dirtyDerived.includes(rec.id)) return;
    db.dirtyDerived.push(rec.id);
    store.save();
    void saveDerived();
  }
  /** The name a copy has in the app's folder: the record's id and name, or for a document the assistant wrote, its own name. */
  const storedName = (rec: EvidenceRecord) => (rec.derivedFrom?.method === 'assistant-document' ? rec.name : derivedName(rec.id, rec.name));

  /**
   * A document the assistant wrote: saved first, as a new file in the `_CiteSeal` folder of the
   * project's folder under its own title (" (2)" and so on when that is taken), then recorded under
   * the name it got, so the record every teammate receives names the file that is there. In cloud
   * storage by the create-only code in connectors/derived.ts, in a folder on this computer by
   * saveLocalNew. Says where it went, in words for the assistant to repeat, with no internal ids.
   */
  const saveAssistantDocument = async (basedOn: EvidenceRecord[], title: string, markdown: string, memberId: string, engine: string, chatId: string): Promise<{ record: EvidenceRecord; location: string }> => {
    const first = basedOn[0];
    if (!first) throw new Error('A saved document must name at least one document it is based on.');
    const bytes = Buffer.from(markdown, 'utf8');
    const wanted = `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120).replace(/[. ]+$/, '') || 'Document'}.md`;
    const source = db.projects.find((p) => p.id === first.projectId)?.sources.find((s) => s.id === first.sourceId);
    const conn = source && db.connections.find((c) => c.id === source.connectionId);
    const rootPath = (source?.root?.path ?? '').replace(/\/+$/, '');
    const record = (name: string, extra: { savedTo?: string } = {}) => evidence.addAssistantDocument({
      basedOn, name, path: `${rootPath}/${DERIVED_FOLDER}/${name}`, bytes, actor: `agent:${memberId}`, engine, chatId, ...extra,
    });
    const saved = (rec: EvidenceRecord, provider: string, file: string) => audit.append({
      actor: 'system', projectId: rec.projectId, action: 'evidence.save_derived',
      detail: { evidenceId: rec.id, name: rec.name, sha256: rec.sha256, size: rec.size, provider, folder: DERIVED_FOLDER, file },
    });

    if (conn?.provider === 'local' && conn.localPath) {
      const file = saveLocalNew(path.join(conn.localPath, `.${path.posix.normalize(`/${rootPath}`)}`), wanted, bytes);
      const rec = record(path.basename(file), { savedTo: file });
      saved(rec, 'local', file);
      return { record: rec, location: `a new file on this computer, ${file}` };
    }
    const place = conn ? (deps.derivedStoreFor ? deps.derivedStoreFor(conn) : deps.connectorFor ? null : createDerivedStore(conn.provider as CloudProvider, tokensFor(conn).getToken)) : null;
    if (!conn || !place) {
      const rec = record(wanted);
      return { record: rec, location: `"${rec.name}", kept in the app on this computer only: there is no folder to save it in` };
    }
    const where = `the "${DERIVED_FOLDER}" folder in ${rootPath || 'the top folder'} on ${CLOUD_LABEL[conn.provider as CloudProvider] ?? conn.provider}`;
    try {
      const name = await place.saveNew(source!.root ?? null, wanted, bytes);
      const rec = record(name);
      db.savedDerived.push(rec.id);
      store.save();
      saved(rec, conn.provider, name);
      return { record: rec, location: `a new file named "${name}" in ${where}` };
    } catch (err) {
      // Not reachable now: recorded here and saved under the same name when it can be.
      noteSaveRefusal(conn, err);
      const rec = record(wanted);
      queueDerived(rec.id);
      return { record: rec, location: `"${rec.name}", kept in the app on this computer for now. It could not be saved to ${where} yet (${errorText(err)}); the app will try again` };
    }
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

  // ---------- transcripts sent as a batch ----------
  // The batch's id is kept on disk; every few minutes the services are asked how far each has got, and when
  // one has ended its answers are put on their pages and the copy is saved, as a live transcript would be.
  const batchFor = (profile: ModelProfile): BatchClient | null => (deps.batchClientFor ? deps.batchClientFor(profile) : batchClientFor(profile, secrets));
  const pageJobFor = (from: 'pictures' | 'ocr', rec: EvidenceRecord, actor: string): Promise<PageJob> =>
    from === 'ocr' ? formatJob({ evidence, scanLines }, rec, actor) : transcribeJob({ evidence, prepareImage: deps.prepareImage }, rec, actor);
  const publishBatch = (job: BatchJob): void => {
    store.save();
    deps.emit({ chatId: job.id, type: 'batch_job', job: { ...job } });
  };
  /** The answers of an ended batch, put on their pages and saved as the copy. */
  const finishBatchJob = async (job: BatchJob, batch: BatchClient): Promise<void> => {
    const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId) ?? null;
    job.stage = 'saving';
    publishBatch(job);
    try {
      if (!profile) throw new Error(`The AI model "${job.profileName}" was removed, so its answers cannot be collected.`);
      const member = db.workspace.members.find((m) => m.id === job.by);
      const rec = evidence.open(job.evidenceId, job.projectId, {
        actor: job.by, via: 'transcribe', ...(member ? { user: { id: member.id, name: member.name } } : {}),
        model: { profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'api.anthropic.com', access: accessOf(profile) },
      });
      const answers = await batch.results(job.batchId);
      const plan = await pageJobFor(job.from, rec, job.by);
      const missing = answers.size === 0 ? 'the batch ended with no answers' : 'no answer came back for this page before the batch ended';
      const { record } = await finishBatch({ evidence, audit, render: deps.freeze }, plan, job.by, { profile, client: job.client }, job.batchId, answers, missing);
      job.resultId = record.id;
      job.stage = 'done';
      // The pages and answers are no longer needed at the service.
      await batch.remove(job.batchId).catch(() => undefined);
    } catch (err) {
      job.stage = 'failed';
      job.error = describeModelError(err);
    } finally {
      job.finishedAt = now();
      if (runs.size === 0) evidence.releaseWorkingCopies();
      publishBatch(job);
    }
  };
  let checkingBatches: Promise<void> | null = null;
  const checkBatchJobs = (): Promise<void> => {
    checkingBatches ??= (async () => {
      for (const job of db.batchJobs.filter((j) => j.stage === 'waiting')) {
        const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId);
        const batch = profile ? batchFor(profile) : null;
        if (!profile || !batch) {
          job.stage = 'failed';
          job.error = `The AI model "${job.profileName}" was removed or no longer takes batches, so its answers cannot be collected.`;
          job.finishedAt = now();
          publishBatch(job);
          continue;
        }
        try {
          const state = await batch.check(job.batchId);
          job.checkedAt = now();
          job.done = state.done;
          job.total = state.total || job.total;
          if (state.status === 'failed') {
            job.stage = 'failed';
            job.error = `${profile.name} could not run the batch: ${state.error ?? 'no reason given'}.`;
            job.finishedAt = now();
          }
          publishBatch(job);
          if (state.status === 'ended') await finishBatchJob(job, batch);
        } catch {
          // Offline or the service is busy: the next check tries again.
        }
      }
    })().finally(() => { checkingBatches = null; });
    return checkingBatches;
  };
  const batchPollMs = deps.batchPollMs ?? 120_000;
  if (batchPollMs > 0) {
    setTimeout(() => void checkBatchJobs(), 5_000).unref?.();
    setInterval(() => { if (db.batchJobs.some((j) => j.stage === 'waiting')) void checkBatchJobs(); }, batchPollMs).unref?.();
  }

  const speechEngine = `${SPEECH_MODEL.label}, on this computer`;
  const speechState = () => ({
    available: Boolean(deps.speech), ready: Boolean(deps.speech) && speechModelPresent(deps.speech!.modelDir),
    label: SPEECH_MODEL.label, bytes: modelBytes(SPEECH_MODEL), source: `huggingface.co/${SPEECH_MODEL.repo}`,
    folder: deps.speech ? path.join(deps.speech.modelDir, SPEECH_MODEL.id) : '', files: SPEECH_MODEL.files.map((f) => f.path),
    hosts: db.settings.modelProfiles.filter((p) => secrets.has(modelKeyName(p.id))).map(speechHostOf).filter((h) => h !== null)
      .map(({ profileId, name, host, label }) => ({ profileId, name, host, label })),
  });
  /** The model server a transcription is sent to, with its key, or null for this computer. */
  const speechServer = (profileId: string | undefined) => {
    if (!profileId) return null;
    const host = speechHostOf(profileById(profileId));
    const key = secrets.get(modelKeyName(profileId));
    if (!host || !key) throw new Error('That model connection cannot write out speech, or has no access key on this computer.');
    return { host, key };
  };
  const speechRuns = new Map<string, AbortController>();
  let speechDownload: Promise<void> | null = null;

  // ---------- speech transcriptions, followed from anywhere ----------
  /** Every transcription since the app started that has not been put away, by evidence id. */
  const speechJobs = new Map<string, SpeechJob>();
  const publishJob = (job: SpeechJob): void => {
    speechJobs.set(job.evidenceId, job);
    deps.emit({ chatId: job.id, type: 'speech_job', job: { ...job, lines: [...job.lines] } });
  };
  /** Marks a job stopped (if it was cancelled) or failed, with the reason, and publishes it. */
  const failJob = (job: SpeechJob, signal: AbortSignal, err: unknown): void => {
    Object.assign(job, { stage: signal.aborted ? 'stopped' : 'failed', finishedAt: now(), error: errorText(err) });
    publishJob(job);
  };
  const LINES_KEPT = 4;
  const MAP_STEPS = 160;
  /** Loudness along the recording, in at most 160 steps, on a scale from silence (0) to loud (1). */
  const loudnessMap = (loudness: number[]): number[] => {
    const steps = Math.min(MAP_STEPS, loudness.length);
    const out: number[] = [];
    for (let i = 0; i < steps; i++) {
      const from = Math.floor((i * loudness.length) / steps);
      const to = Math.max(from + 1, Math.floor(((i + 1) * loudness.length) / steps));
      let peak = 0;
      for (let k = from; k < to; k++) peak = Math.max(peak, loudness[k]);
      // -60 dB and below is silence; 0 dB is as loud as it gets.
      out.push(peak > 0 ? Math.max(0, Math.min(1, (20 * Math.log10(peak) + 60) / 60)) : 0);
    }
    return out.map((v) => Math.round(v * 100) / 100);
  };

  /** Writes out a recording's speech for a person or for the assistant acting for one. */
  const speech = async (rec: EvidenceRecord, actor: string, language: string, signal: AbortSignal, job?: string, profileId?: string) => {
    if (!deps.speech) throw new Error('Speech cannot be written out in this session.');
    if (!SPEECH_LANGUAGES.some((l) => l.code === language)) throw new Error('That is not a language the speech recognizer is offered in.');
    const server = speechServer(profileId);
    if (!server && !speechModelPresent(deps.speech.modelDir)) {
      throw new Error('The speech model is not on this computer yet. Press Transcribe… under a recording on the Evidence tab to download it once.');
    }
    const tracked = speechJobs.get(rec.id);
    const state: SpeechJob = tracked && tracked.stage === 'download' ? tracked : {
      id: `speech:${rec.id}`, projectId: rec.projectId, evidenceId: rec.id, name: rec.name, language,
      by: actor.startsWith('agent:') ? 'assistant' : 'person', stage: 'reading', done: 0, total: 0, heard: 0, toHear: 0,
      startedAt: now(), lines: [], lineCount: 0,
    };
    state.stage = 'reading';
    state.done = 0;
    state.total = 0;
    publishJob(state);
    let quiet: { start: number; end: number }[] = [];
    const sent: SentPiece[] = [];
    // Every piece that left this computer is on record, whether the transcript was finished or not.
    const logSent = (finished: boolean) => {
      if (!server) return;
      audit.append({
        actor, projectId: rec.projectId, action: 'speech.remote',
        detail: {
          evidenceId: rec.id, name: rec.name, sha256: rec.sha256, profileId: server.host.profileId, host: server.host.host,
          endpoint: server.host.url, model: server.host.model, language, finished, pieces: sent,
          secondsSent: Number(sent.reduce((n, p) => n + p.end - p.start, 0).toFixed(2)),
        },
      });
    };
    try {
      const out = await transcribeSpeech({ evidence, recognise: deps.speech.recognise }, rec, actor, {
        engine: server ? `${server.host.label}, on ${server.host.host}` : speechEngine,
        madeOn: server ? `on ${server.host.host}'s servers, from pieces of the recording sent there` : undefined,
        remote: server ? remoteHearing(server.host, server.key, (p) => sent.push(p)) : undefined,
        language, signal,
        onProgress: (done: number, total: number, step: string) => {
          if (job) deps.emit({ chatId: job, type: 'progress', done: Math.round(done), total: Math.round(total), step });
          const stage: SpeechJob['stage'] = step === 'Starting the recognizer' ? 'starting' : step === 'Saving' ? 'saving' : step === 'Writing out the speech' ? 'writing' : 'reading';
          if (stage === 'writing' && !state.writingSince) state.writingSince = now();
          // What has been heard: everything before this point that was not skipped as quiet.
          const skippedBefore = quiet.reduce((n, q) => n + Math.max(0, Math.min(done, q.end) - q.start), 0);
          Object.assign(state, { stage, done, total, heard: Math.max(0, done - skippedBefore) });
          publishJob(state);
        },
        onPlan: ({ duration, loudness, pieces }) => {
          quiet = pieces.filter((p) => p.quiet);
          const skipped = quiet.reduce((n, q) => n + (q.end - q.start), 0);
          Object.assign(state, { total: duration, toHear: Math.max(0, duration - skipped), map: loudnessMap(loudness), skipped: quiet.map((q) => [q.start, q.end] as [number, number]) });
          publishJob(state);
        },
        onSegments: (segments) => {
          state.lineCount += segments.length;
          state.lines = [...state.lines, ...segments.filter((s) => s.text.trim()).map((s) => ({ start: s.start, text: s.text.trim() }))].slice(-LINES_KEPT);
          publishJob(state);
        },
      });
      logSent(true);
      Object.assign(state, { stage: 'done', done: state.total, heard: state.toHear, finishedAt: now(), resultId: out.record.id });
      publishJob(state);
      return out;
    } catch (err) {
      logSent(false);
      failJob(state, signal, err);
      throw err;
    }
  };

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

  const api: Api = {
    async getState(): Promise<AppState> {
      await freshen();
      const m = me();
      return {
        workspace: db.workspace,
        settings: {
          ...db.settings,
          modelProfiles: db.settings.modelProfiles.map((p) => ({ ...p, hasKey: secrets.has(modelKeyName(p.id)) })),
          cloud: { ...db.settings.cloud, box: { ...db.settings.cloud.box, hasSecret: secrets.has('cloud:box:clientSecret') } },
        },
        // Local folders belong to one project source each; the list of accounts shows cloud sign-ins only.
        connections: db.connections.filter((c) => c.provider !== 'local'),
        projects: db.projects.filter((p) => canSee(p, m)),
        oauthRedirectUri: OAUTH_REDIRECT_URI,
        builtInCloud: [...(['dropbox', 'onedrive'] as const).filter((p) => Boolean(builtInCloud[p])), ...(builtInCloud.boxSignIn ? ['box' as const] : [])],
        boxSignInHost: builtInCloud.boxSignIn ? new URL(builtInCloud.boxSignIn).host : null,
        dataDir: store.dataDir,
        speechJobs: [...speechJobs.values()].map((j) => ({ ...j, lines: [...j.lines] })),
        batchJobs: db.batchJobs.filter((j) => db.projects.some((p) => p.id === j.projectId && canSee(p, m))).map((j) => ({ ...j })),
        sync: {
          signedIn: remote(), status: syncStatus, message: syncMessage, pendingAuditEvents: db.outbox.length,
          ...(remote() ? { server: sync.session!.serverUrl, team: sync.session!.team } : {}),
          deviceCode: share.code(),
        },
        demoDrive: Boolean(deps.demoDrive),
        firstRun: !db.settings.onboarded,
      };
    },

    async updateWorkspace(patch) {
      if (patch.name !== undefined) {
        requireRole('owner');
        db.workspace.name = patch.name;
      }
      if (patch.currentMemberId !== undefined) {
        if (remote()) throw new Error('You are connected to a workspace server; disconnect to use local profiles.');
        if (!db.workspace.members.some((x) => x.id === patch.currentMemberId)) throw new Error('That person is no longer in this workspace.');
        const from = db.workspace.currentMemberId;
        db.workspace.currentMemberId = patch.currentMemberId;
        audit.append({ actor: from, projectId: null, action: 'workspace.switch_profile', detail: { to: patch.currentMemberId } });
      }
      store.save();
    },

    async saveMember(input) {
      const actor = requireRole('owner');
      if (remote()) {
        if (!input.id) throw new Error('Invite people with an invite link.');
        await sync.request('PATCH', `/members/${input.id}`, { name: input.name, role: input.role });
        return;
      }
      if (input.id) {
        const m = db.workspace.members.find((x) => x.id === input.id);
        if (!m) throw new Error('That person is no longer in this workspace.');
        const owners = db.workspace.members.filter((x) => x.role === 'owner');
        if (m.role === 'owner' && input.role !== 'owner' && owners.length === 1) {
          throw new Error('A workspace needs at least one owner.');
        }
        Object.assign(m, { name: input.name, email: input.email, role: input.role });
        audit.append({ actor: actor.id, projectId: null, action: 'member.update', detail: { memberId: m.id, role: m.role } });
      } else {
        const m: Member = { id: newId('mem'), name: input.name, email: input.email, role: input.role };
        db.workspace.members.push(m);
        audit.append({ actor: actor.id, projectId: null, action: 'member.add', detail: { memberId: m.id, name: m.name, role: m.role } });
      }
      store.save();
    },

    async removeMember(id) {
      const actor = requireRole('owner');
      if (remote()) {
        await sync.request('DELETE', `/members/${id}`);
        return;
      }
      if (id === actor.id) throw new Error('Switch to another owner profile before removing this one.');
      db.workspace.members = db.workspace.members.filter((x) => x.id !== id);
      for (const p of db.projects) p.memberIds = p.memberIds.filter((x) => x !== id);
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'member.remove', detail: { memberId: id } });
    },

    async saveSettings(patch) {
      const actor = requireLocalAdmin();
      if (patch.cloud?.dropbox) db.settings.cloud.dropbox = { clientId: patch.cloud.dropbox.clientId.trim() };
      if (patch.cloud?.onedrive) {
        db.settings.cloud.onedrive = {
          clientId: patch.cloud.onedrive.clientId.trim(),
          tenant: patch.cloud.onedrive.tenant.trim() || 'common',
        };
      }
      if (patch.cloud?.box) {
        db.settings.cloud.box = { clientId: patch.cloud.box.clientId.trim() };
        if (patch.cloud.box.clientSecret) secrets.set('cloud:box:clientSecret', patch.cloud.box.clientSecret.trim());
      }
      if (patch.defaultModelProfileId !== undefined) db.settings.defaultModelProfileId = patch.defaultModelProfileId;
      if (patch.keepCopies !== undefined) db.settings.keepCopies = patch.keepCopies;
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'settings.update', detail: { sections: Object.keys(patch) } });
    },

    async saveModelProfile(input, apiKey) {
      const actor = requireLocalAdmin();
      if (input.kind === 'openai-compatible' && !input.baseUrl?.trim()) {
        throw new Error('An OpenAI-compatible profile needs a base URL, for example https://host/v1.');
      }
      const clean = {
        name: input.name.trim() || input.model,
        kind: input.kind,
        model: input.model.trim(),
        baseUrl: input.baseUrl?.trim() || undefined,
        effort: input.kind === 'anthropic' ? input.effort : undefined,
        dataPolicy: input.dataPolicy.trim(),
        zdrOnly: input.kind === 'openai-compatible' && input.zdrOnly ? true : undefined,
      };
      if (!clean.model) throw new Error('Enter a model id.');
      let id = input.id;
      if (id) {
        Object.assign(profileById(id), clean);
      } else {
        id = newId('model');
        db.settings.modelProfiles.push({ id, ...clean });
        db.settings.defaultModelProfileId ??= id;
      }
      if (apiKey) secrets.set(modelKeyName(id), apiKey.trim());
      store.save();
      audit.append({
        actor: actor.id, projectId: null, action: 'model_profile.save',
        detail: { profileId: id, ...clean, endpoint: clean.baseUrl ?? 'default', keyChanged: Boolean(apiKey) },
      });
      return id;
    },

    async testModelProfile(id) {
      const actor = requireRole('owner', 'reviewer');
      const profile = profileById(id);
      const started = Date.now();
      let result: { ok: boolean; message: string };
      try {
        const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
        const res = await provider.run({
          system: 'This is a connection test. Reply with the single word OK.',
          turns: [{ role: 'user', text: 'Reply with the single word OK.', by: actor.id, at: now() }],
          tools: [],
          signal: AbortSignal.timeout(45_000),
          onText: () => {},
        });
        result = { ok: true, message: res.servedModel };
      } catch (err) {
        result = { ok: false, message: errorText(err) };
      }
      const ms = Date.now() - started;
      audit.append({
        actor: actor.id, projectId: null, action: 'model_profile.test',
        detail: { profileId: id, model: profile.model, endpoint: profile.baseUrl ?? 'default', ok: result.ok, ms },
      });
      return { ...result, ms };
    },

    async listEndpointModels(input) {
      requireLocalAdmin();
      const baseUrl = input.baseUrl.trim();
      if (input.kind === 'anthropic') {
        const key = input.apiKey?.trim() || (input.profileId ? secrets.get(modelKeyName(input.profileId)) : null) || process.env.ANTHROPIC_API_KEY;
        if (!key) throw new Error('Enter the API key first.');
        const info = await listAnthropicModelInfo(baseUrl || undefined, key);
        const chat = new Set(chatModels(info.map((m) => m.id)));
        return info.filter((m) => chat.has(m.id));
      }
      if (!/^https?:\/\//.test(baseUrl)) throw new Error('Enter the base URL first, starting with https:// or http://.');
      const key = input.apiKey?.trim() || (input.profileId ? secrets.get(modelKeyName(input.profileId)) : null);
      return chatModels(await listModels(baseUrl, key)).map((id) => ({ id }));
    },

    async removeModelProfile(id) {
      const actor = requireLocalAdmin();
      db.settings.modelProfiles = db.settings.modelProfiles.filter((p) => p.id !== id);
      if (db.settings.defaultModelProfileId === id) {
        db.settings.defaultModelProfileId = db.settings.modelProfiles[0]?.id ?? null;
      }
      secrets.delete(modelKeyName(id));
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'model_profile.remove', detail: { profileId: id } });
    },

    async syncJoin(link, name) {
      if (remote()) throw new Error('Disconnect from the current workspace server first.');
      await sync.join(link, name);
      await enterTeam();
    },

    async syncJoinSso(serverUrl) {
      if (remote()) throw new Error('Disconnect from the current workspace server first.');
      if (!/^https?:\/\//.test(serverUrl.trim())) throw new Error('Enter the server address, starting with https://');
      await sync.joinSso(serverUrl, deps.openUrl);
      await enterTeam();
    },

    async syncCreateCloud(input) {
      if (remote()) throw new Error('Disconnect from the current workspace server first.');
      await sync.createCloudWorkspace(input);
      await enterTeam();
    },

    async listMovableProjects() {
      if (!remote()) return [];
      return move.listMovable();
    },

    async planMove(projectId, targets) {
      requireRole('owner', 'reviewer');
      return move.planMove(projectId, targets);
    },

    async moveProject(projectId, targets, leaveBehind) {
      const m = requireRole('owner', 'reviewer');
      await move.moveProject(projectId, targets, leaveBehind, m.id);
      deps.changed?.();
    },

    async syncSignOut() {
      if (!remote()) return;
      audit.append({ actor: me().id, projectId: null, action: 'app.sign_out', detail: { server: sync.session?.serverUrl } });
      await share.flush().catch(() => {});
      leaveTeam();
    },

    async setProfile(profile) {
      const m = me();
      const name = profile.name.trim();
      const email = profile.email.trim();
      if (!name) throw new Error('Enter your name.');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('That does not look like an email address.');
      // On a team server the name belongs to the server's list; this computer's own profile is what changes here.
      if (remote()) return;
      Object.assign(m, { name, email });
      store.save();
      audit.append({ actor: m.id, projectId: null, action: 'member.update', detail: { memberId: m.id, self: true } });
    },

    async setReviewer(input) {
      me();
      const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
      const field = FIELDS.find((f) => f.id === input.field);
      const reviewer: ReviewerProfile = {
        ...(text(input.company, 200) ? { company: text(input.company, 200) } : {}),
        ...(field ? { field: field.id } : {}),
        ...(field?.id === 'other' && text(input.fieldOther, 200) ? { fieldOther: text(input.fieldOther, 200) } : {}),
        ...(field ? { uses: (input.uses ?? []).filter((u) => field.uses.some((x) => x.id === u)) } : {}),
        ...(text(input.purpose, 2000) ? { purpose: text(input.purpose, 2000) } : {}),
      };
      db.settings.reviewer = reviewer;
      store.save();
      // What the assistant is told about the reviewer changes how it reviews, so the change is on record.
      audit.append({ actor: me().id, projectId: null, action: 'settings.reviewer', detail: { field: reviewer.field ?? null, uses: reviewer.uses ?? [], purposeSha256: reviewer.purpose ? sha256Hex(reviewer.purpose) : null } });
    },

    async finishWelcome() {
      db.settings.onboarded = true;
      store.save();
    },

    async inviteMember(input) {
      requireRole('owner');
      if (!remote()) throw new Error('Connect to a workspace server to invite people. On this computer alone, add a profile instead.');
      const email = input.email.trim();
      const { link } = await sync.request<{ link: string }>('POST', '/invites', { name: input.name.trim(), role: input.role, ...(email ? { email } : {}) });
      return link;
    },

    async inviteComputer(memberId) {
      if (!remote()) throw new Error('Connect to a workspace server first.');
      const { link } = await sync.request<{ link: string }>('POST', '/invites', { memberId: memberId ?? me().id });
      return link;
    },

    async listComputers() {
      me();
      return remote() ? share.computers() : [];
    },

    async notifyTyping(projectId, chatId) {
      projectFor(projectId, true);
      if (share.isShared(projectId) && db.chats.some((c) => c.id === chatId && c.projectId === projectId)) {
        share.publishLive(projectId, { kind: 'typing', chatId });
      }
    },

    async setComputerVerified(deviceId, verified) {
      const actor = me();
      share.setVerified(deviceId, verified);
      audit.append({ actor: actor.id, projectId: null, action: verified ? 'computer.verify' : 'computer.unverify', detail: { deviceId } });
      // Projects waiting on this computer's verification can now be shared with it.
      await refreshMirror();
    },

    async connectCloud(provider) {
      const actor = requireRole('owner', 'reviewer');
      // A stand-in drive (tests, demo mode) has no provider to sign in to.
      let ep = endpointsFor(provider, db.settings.cloud, secrets, builtInCloud);
      // Only now, when the person has asked to connect, is the sign-in service contacted.
      if (!deps.connectorFor) ep = await resolveVia(ep);
      const tokens = deps.connectorFor ? null : await authorize(ep, deps.openUrl);
      const conn: Connection = { id: newId('conn'), provider, label: CLOUD_LABEL[provider], addedBy: actor.id, addedAt: now() };
      if (tokens) {
        TokenManager.save(secrets, tokenKey(conn.id), tokens);
        conn.clientId = ep.clientId;
        if (ep.via) conn.signInVia = ep.via;
      }
      // Whose app registration the provider was asked through: the one that came with the app, or the organization's own.
      const ownId = provider === 'dropbox' ? db.settings.cloud.dropbox.clientId : provider === 'onedrive' ? db.settings.cloud.onedrive.clientId : db.settings.cloud.box.clientId;
      const registration = ownId ? 'own' : 'built-in';
      db.connections.push(conn);
      try {
        conn.label = await connectorFor(conn.id).account();
      } catch {
        // The label is cosmetic; the connection itself is usable.
      }
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'connection.add', detail: { connectionId: conn.id, provider, account: conn.label, ...(tokens ? { registration, ...(ep.via ? { tokenExchangeVia: new URL(ep.via).host } : {}) } : {}) } });
      return conn;
    },

    async removeConnection(id) {
      const actor = requireLocalAdmin();
      if (db.projects.some((p) => p.sources.some((s) => s.connectionId === id))) {
        throw new Error('This connection is used by a project source. Remove the source first.');
      }
      db.connections = db.connections.filter((c) => c.id !== id);
      secrets.delete(tokenKey(id));
      tokenManagers.delete(id);
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'connection.remove', detail: { connectionId: id } });
    },

    async listCloudFolder(connectionId, folderRef, cursor) {
      requireRole('owner', 'reviewer');
      const connector = connectorFor(connectionId);
      const folder = folderRef ? await connector.stat(folderRef) : null;
      return connector.list(folder, cursor);
    },

    async createProject(input) {
      const actor = requireRole('owner', 'reviewer');
      // A shared project is registered with the server first, with its key wrapped for this computer.
      const project: Project = {
        id: remote() ? await share.createProject() : newId('proj'), name: input.name.trim() || 'Untitled project', description: input.description.trim(),
        createdAt: now(), createdBy: actor.id, memberIds: [actor.id], sources: [],
      };
      db.projects.push(project);
      store.save();
      audit.append({ actor: actor.id, projectId: project.id, action: 'project.create', detail: { name: project.name } });
      return project;
    },

    async updateProject(id, patch) {
      const { project, member } = projectFor(id, true);
      if (remote() && patch.memberIds !== undefined) {
        requireRole('owner');
        // The server is told first: it must accept the keys for the new members' computers.
        await share.setMembers(id, patch.memberIds);
      }
      if (patch.name !== undefined) project.name = patch.name.trim() || project.name;
      if (patch.description !== undefined) project.description = patch.description.trim();
      if (patch.memberIds !== undefined) {
        requireRole('owner');
        project.memberIds = patch.memberIds;
      }
      store.save();
      audit.append({ actor: member.id, projectId: id, action: 'project.update', detail: { ...patch } });
    },

    async deleteProject(id) {
      const actor = requireRole('owner');
      const project = store.project(id);
      if (!canSee(project, actor)) throw new Error('You are not a member of this project.');
      delete db.crossChecks[id];
      // A batch at a provider is stopped there too, not just forgotten here.
      for (const job of db.batchJobs.filter((j) => j.projectId === id && j.stage === 'waiting')) {
        const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId);
        const batch = profile ? batchFor(profile) : null;
        if (batch) {
          await batch.cancel(job.batchId).catch(() => undefined);
          await batch.remove(job.batchId).catch(() => undefined);
        }
      }
      // A copy kept after a move is only this computer's; the team's project is not touched.
      if (remote() && !project.movedTo) await share.deleteProject(id);
      forgetProject(id);
      // The log keeps every entry about the project, so its chain still verifies; this one says it was deleted.
      audit.append({ actor: actor.id, projectId: null, action: 'project.delete', detail: { projectId: id, name: project.name } });
    },

    async addSource(projectId, connectionId, root) {
      const { project, member } = projectFor(projectId, true);
      const conn = db.connections.find((c) => c.id === connectionId);
      if (!conn) throw new Error('That cloud account is no longer connected. Connect it again under Settings › Cloud storage.');
      // Re-stat the chosen folder so the stored scope comes from the provider, not from the renderer.
      const verifiedRoot = root ? await connectorFor(connectionId).stat(root.ref) : null;
      if (verifiedRoot && verifiedRoot.kind !== 'folder') throw new Error('A source must be a folder.');
      const source = {
        id: newId('src'), connectionId, provider: conn.provider, root: verifiedRoot, addedBy: member.id, addedAt: now(),
      };
      project.sources.push(source);
      // Teammates open the shared folder with their own account; this is which of mine opens it.
      if (remote()) db.sourceConnections[source.id] = connectionId;
      store.save();
      audit.append({
        actor: member.id, projectId, action: 'source.add',
        detail: { sourceId: source.id, provider: conn.provider, account: conn.label, root: verifiedRoot?.path ?? '/' },
      });
    },

    async addLocalFolder(projectId) {
      const { project, member } = projectFor(projectId, true);
      if (remote()) {
        throw new Error('A folder on this computer cannot be added to a shared workspace, because your teammates could not open it. Add a cloud folder instead.');
      }
      const chosen = await deps.chooseFolder?.();
      if (!chosen) return false;
      const folder = fs.realpathSync(chosen);
      if (!fs.statSync(folder).isDirectory()) throw new Error('Choose a folder, not a file.');
      if (project.sources.some((s) => s.localPath === folder)) throw new Error('That folder is already in this project.');
      // Each local folder is its own read-only "drive": the assistant cannot reach anything outside it.
      const conn: Connection = { id: newId('conn'), provider: 'local', label: folder, localPath: folder, addedBy: member.id, addedAt: now() };
      db.connections.push(conn);
      const source: Source = { id: newId('src'), connectionId: conn.id, provider: 'local', root: null, localPath: folder, addedBy: member.id, addedAt: now() };
      project.sources.push(source);
      store.save();
      audit.append({ actor: member.id, projectId, action: 'source.add', detail: { sourceId: source.id, provider: 'local', folder } });
      return true;
    },

    async removeSource(projectId, sourceId) {
      const { project, member } = projectFor(projectId, true);
      const removed = project.sources.find((s) => s.id === sourceId);
      if (removed?.uploads) throw new Error('The uploaded files stay with the project. Delete the project to remove them.');
      if (removed?.provider === 'local') {
        db.connections = db.connections.filter((c) => c.id !== removed.connectionId);
        localDrives.delete(removed.connectionId);
      }
      project.sources = project.sources.filter((s) => s.id !== sourceId);
      store.save();
      audit.append({ actor: member.id, projectId, action: 'source.remove', detail: { sourceId } });
    },

    async uploadFiles(projectId) {
      const { project, member } = projectFor(projectId, true);
      const chosen = (await deps.chooseFiles?.()) ?? [];
      if (chosen.length === 0) return [];
      const source = uploadsSource(project, member);
      const names: string[] = [];
      for (const file of chosen) {
        const stat = fs.statSync(file);
        if (!stat.isFile()) continue;
        // Two files of the same name are both kept.
        const { name: base, ext } = path.parse(path.basename(file));
        let name = `${base}${ext}`;
        for (let n = 2; fs.existsSync(path.join(source.localPath!, name)); n++) name = `${base} (${n})${ext}`;
        const target = path.join(source.localPath!, name);
        fs.copyFileSync(file, target);
        fs.chmodSync(target, 0o444);
        audit.append({
          actor: member.id, projectId, action: 'upload.add',
          detail: { name, size: stat.size, sha256: sha256Hex(fs.readFileSync(target)), from: path.dirname(file) },
        });
        names.push(name);
      }
      return names;
    },

    async scanWords(projectId, evidenceId, page) {
      projectFor(projectId, false);
      return scanLines(evidence.get(evidenceId, projectId), page);
    },

    async viewDocument(projectId, evidenceId) {
      const { member } = projectFor(projectId, false);
      // A text version that is no longer on this computer would have to be made again by reading the
      // whole scan, which takes minutes and may not come out word for word the same. Show its original,
      // where the same text lies over each page, and say why.
      const asked = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
      if (asked?.derivedFrom?.method === 'ocr-text' && !(await evidence.availableQuickly(asked))) {
        const original = await api.viewDocument(projectId, asked.derivedFrom.evidenceId);
        return {
          ...original,
          notice: `The text version "${asked.name}" is not kept on this computer, so its original is shown instead. Its text is read from each page as you go, and you can select and highlight it there. Text versions made from now on are kept.`,
        };
      }
      // Looking at a document is an access like any other, by a person this time.
      const record = evidence.open(evidenceId, projectId, { actor: member.id, via: 'viewer', user: { id: member.id, name: member.name }, client: (deps.clientInfo ?? clientInfo)() });
      await evidence.ensure(record);
      // Kept while the screen that asked for it opens it (it then says it has it open, see keepOpen).
      evidence.holdBriefly(record);
      let bytes = evidence.readVerified(record);
      let kind: ViewedDocument['kind'] = 'other';
      let type = detectType(bytes);
      // A HEIC photograph is shown through its PNG copy; highlights and comments still go on the original.
      let shownFrom: EvidenceRecord | null = null;
      if (evidence.isHeicPhoto(record)) {
        shownFrom = await evidence.pictureCopy(record, member.id);
        bytes = evidence.readVerified(shownFrom);
        type = 'png';
      }
      if (type === 'pdf') kind = 'pdf';
      else if ((type === 'mp4' || type === 'matroska') && !/\.(m4a|mp3|wav)$/i.test(record.name)) kind = 'video';
      else if (['jpeg', 'png', 'gif', 'webp', 'bmp'].includes(type)) kind = 'image';
      let sections: string[] | undefined;
      let unit: ViewedDocument['unit'];
      if (kind === 'other') {
        const text = await evidence.text(record).catch(() => null);
        if (text && text.pages.some((p) => p.trim() !== '')) { kind = 'text'; sections = text.pages; unit = text.unit; }
      }
      const out: ViewedDocument = {
        record, kind,
        ...(kind === 'pdf' ? { pdf: bytes.toString('base64') } : {}),
        ...(sections ? { sections, unit } : {}),
        // A sound recording is played the same way, though it has nothing to show.
        ...((kind === 'video' || (kind === 'other' && AUDIO_EXT.has(path.extname(record.name).toLowerCase()))) && deps.media ? { media: deps.media(evidence.fileOf(record), record.name) } : {}),
        ...(kind === 'image' ? { image: `data:image/${type};base64,${bytes.toString('base64')}` } : {}),
        ...(shownFrom ? { notice: `Shown from "${shownFrom.name}", a PNG copy of this HEIC photograph made by the app (SHA-256 ${shownFrom.sha256.slice(0, 12)}…). "${record.name}" remains the original.` } : {}),
        // A video shows the frames captured from it; a captured frame's own page shows what was written on it.
        grabs: db.frameGrabs.filter((g) => g.projectId === projectId && (g.evidenceId === record.id || g.frameEvidenceId === record.id)).sort((a, b) => a.atSeconds - b.atSeconds),
        ...(evidence.frozenOf(record) ? { frozenId: evidence.frozenOf(record)!.id } : {}),
        annotations: annotationsFor(store, projectId, record.id),
        citations: db.findings.filter((f) => f.projectId === projectId).flatMap((f) =>
          f.citations.filter((c) => c.evidenceId === record.id).map((c) => ({ findingId: f.id, title: f.title, status: f.status, page: c.page, quote: c.quote }))),
        about: db.findings.filter((f) => f.projectId === projectId && f.about?.evidenceId === record.id).map((f) => ({ findingId: f.id, title: f.title, status: f.status })),
        note: ((file) => db.fileNotes.find((n) => n.projectId === projectId && n.key === fileKey(file.sourceId, file.fileRef)) ?? null)(fileOfDocument(projectId, record.id)),
      };
      // A video is read by the player as it plays, so its copy is not released here; it goes with the next one.
      if (runs.size === 0 && !out.media) evidence.releaseWorkingCopies();
      return out;
    },

    async captureFrame(projectId, input) {
      const { member } = projectFor(projectId, true);
      const video = evidence.open(input.evidenceId, projectId, { actor: member.id, via: 'viewer', user: { id: member.id, name: member.name } });
      if (!(input.atSeconds >= 0) || !Number.isFinite(input.atSeconds)) throw new Error('That is not a moment in the video.');
      const bytes = Buffer.from(input.jpeg, 'base64');
      if (detectType(bytes) !== 'jpeg') throw new Error('The captured frame is not a picture the app can keep.');
      if (bytes.length > 12 * 1024 * 1024) throw new Error('The captured frame is too large to keep.');
      const frame = evidence.addFrame(video, bytes, input.atSeconds, member.id);
      const existing = db.frameGrabs.find((g) => g.projectId === projectId && g.frameEvidenceId === frame.id);
      if (existing) return existing;
      const grab: FrameGrab = {
        id: newId('grab'), projectId, evidenceId: video.id, sha256: video.sha256, frameEvidenceId: frame.id,
        atSeconds: frame.derivedFrom!.atSeconds!, comment: '', notes: [], by: member.id, at: now(),
      };
      db.frameGrabs.push(grab);
      store.save();
      audit.append({
        actor: member.id, projectId, action: 'frame.capture',
        detail: { grabId: grab.id, evidenceId: video.id, name: video.name, sha256: video.sha256, atSeconds: grab.atSeconds, frameEvidenceId: frame.id, frameSha256: frame.sha256 },
      });
      return grab;
    },

    async saveFrameGrab(projectId, input) {
      const { member } = projectFor(projectId, true);
      const grab = db.frameGrabs.find((g) => g.id === input.id && g.projectId === projectId);
      if (!grab) throw new Error('That captured frame no longer exists.');
      if (input.comment !== undefined) grab.comment = input.comment.trim().slice(0, 8000);
      if (input.notes !== undefined) {
        grab.notes = input.notes.slice(0, 60).map((n) => ({
          id: n.id || newId('fn'), text: String(n.text ?? '').trim().slice(0, 2000),
          x: Math.min(1, Math.max(0, Number(n.x) || 0)), y: Math.min(1, Math.max(0, Number(n.y) || 0)),
        }));
      }
      grab.updatedAt = now();
      store.save();
      audit.append({
        actor: member.id, projectId, action: 'frame.note',
        detail: { grabId: grab.id, evidenceId: grab.evidenceId, atSeconds: grab.atSeconds, comment: grab.comment, notes: grab.notes },
      });
      return grab;
    },

    async removeFrameGrab(projectId, grabId) {
      const { member } = projectFor(projectId, true);
      const gone = db.frameGrabs.find((g) => g.id === grabId && g.projectId === projectId);
      if (!gone) return;
      db.frameGrabs = db.frameGrabs.filter((g) => g.id !== grabId);
      store.save();
      // What was written stays in the log, and the picture stays on record as a document.
      audit.append({
        actor: member.id, projectId, action: 'frame.remove',
        detail: { grabId, evidenceId: gone.evidenceId, atSeconds: gone.atSeconds, frameEvidenceId: gone.frameEvidenceId, comment: gone.comment, notes: gone.notes, madeBy: gone.by },
      });
    },

    async frameImage(projectId, grabId) {
      projectFor(projectId, false);
      const grab = db.frameGrabs.find((g) => g.id === grabId && g.projectId === projectId);
      if (!grab) throw new Error('That captured frame no longer exists.');
      const frame = evidence.get(grab.frameEvidenceId, projectId);
      await evidence.ensure(frame);
      return `data:image/jpeg;base64,${evidence.readVerified(frame).toString('base64')}`;
    },

    async freezeDocument(projectId, evidenceId) {
      const { member } = projectFor(projectId, true);
      const record = evidence.open(evidenceId, projectId, { actor: member.id, via: 'freeze', user: { id: member.id, name: member.name } });
      const frozen = await freeze(record, member.id);
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return frozen.id;
    },

    async transcribeDocument(projectId, evidenceId, profileId, from = 'pictures') {
      const { project, member } = projectFor(projectId, true);
      const profile = profileById(profileId);
      if (!deps.modelProviderFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })) {
        throw new Error(`${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then try again.`);
      }
      const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
      const client = (deps.clientInfo ?? clientInfo)();
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id, via: 'transcribe', user: { id: member.id, name: member.name }, client,
        model: { profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'api.anthropic.com', access: accessOf(profile) },
      });
      try {
        const runWith = from === 'ocr'
          ? (rec: EvidenceRecord, actor: string, run: TranscribeRun) => formatFromOcr({ evidence, audit, scanLines, render: deps.freeze }, rec, actor, run)
          : transcribe;
        const job = `transcribe:${evidenceId}`;
        const onProgress = (done: number, total: number, step: string) => deps.emit({ chatId: job, type: 'progress', done, total, step });
        const { record: made } = await runWith(record, member.id, {
          onProgress,
          profile, provider, signal: new AbortController().signal,
          client: { clientIp: client.ip, clientHost: client.host, clientPublicIp: await publicIpFor(profile, project) },
        });
        if (from === 'pictures') learnVision(profile, true);
        return made.id;
      } catch (err) {
        const text = describeModelError(err);
        if (NO_PICTURES.test(text)) learnVision(profile, false);
        throw new Error(text);
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async batchTranscribe(projectId, evidenceId, profileId, from) {
      const { project, member } = projectFor(projectId, true);
      const profile = profileById(profileId);
      if (!batchOf(profile)) throw new Error(`${profile.name} does not take batches. Transcribe it now instead.`);
      if (!deps.batchClientFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })) {
        throw new Error(`${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then try again.`);
      }
      const batch = batchFor(profile);
      if (!batch) throw new Error(`${profile.name} does not take batches. Transcribe it now instead.`);
      if (db.batchJobs.some((j) => j.evidenceId === evidenceId && (j.stage === 'waiting' || j.stage === 'saving'))) {
        throw new Error('A batch for this document is already waiting for its answers.');
      }
      const client = (deps.clientInfo ?? clientInfo)();
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id, via: 'transcribe', user: { id: member.id, name: member.name }, client,
        model: { profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'api.anthropic.com', access: accessOf(profile) },
      });
      const runInfo = {
        profile,
        client: { clientIp: client.ip, clientHost: client.host, clientPublicIp: await publicIpFor(profile, project) },
      };
      try {
        const plan = await pageJobFor(from, record, member.id);
        const { batchId, pages } = await submitBatch({ evidence, audit }, plan, member.id, runInfo, batch);
        const job: BatchJob = {
          id: `batch:${evidenceId}:${Date.now()}`, projectId, evidenceId, name: record.name, from, profileId, profileName: profile.name, model: profile.model,
          batchId, by: member.id, stage: 'waiting', done: 0, total: pages.length, sentAt: now(), client: runInfo.client,
        };
        db.batchJobs.push(job);
        publishBatch(job);
        return { ...job };
      } catch (err) {
        throw new Error(describeModelError(err));
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async checkBatches() {
      await checkBatchJobs();
    },

    async cancelBatch(jobId) {
      const job = db.batchJobs.find((j) => j.id === jobId);
      if (!job) return;
      projectFor(job.projectId, true);
      if (job.stage !== 'waiting') return;
      const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId);
      const batch = profile ? batchFor(profile) : null;
      if (batch) {
        await batch.cancel(job.batchId).catch(() => undefined);
        await batch.remove(job.batchId).catch(() => undefined);
      }
      job.stage = 'canceled';
      job.finishedAt = now();
      audit.append({ actor: me().id, projectId: job.projectId, action: 'model.batch_cancel', detail: { batchId: job.batchId, evidenceId: job.evidenceId, profile: job.profileName } });
      publishBatch(job);
    },

    async dismissBatchJob(jobId) {
      const i = db.batchJobs.findIndex((j) => j.id === jobId && !['waiting', 'saving'].includes(j.stage));
      if (i >= 0) {
        db.batchJobs.splice(i, 1);
        store.save();
      }
    },

    async speechModel() {
      return speechState();
    },

    async downloadSpeechModel() {
      const member = me();
      if (member.role === 'viewer') throw new Error('Viewers cannot make transcripts.');
      if (!deps.speech) throw new Error('Speech cannot be written out in this session.');
      const { modelDir, fetch: get } = deps.speech;
      if (speechModelPresent(modelDir)) return speechState();
      // Two screens asking at once share the one download.
      speechDownload ??= downloadSpeechModel(modelDir, {
        fetch: get ?? ((url, init) => fetch(url, init)),
        onProgress: (done, total) => deps.emit({ chatId: 'speech-model', type: 'progress', done, total, step: 'Downloading the speech model' }),
      }).then(() => {
        audit.append({
          actor: member.id, projectId: null, action: 'speech.model_download',
          detail: { model: SPEECH_MODEL.label, source: `huggingface.co/${SPEECH_MODEL.repo}`, revision: SPEECH_MODEL.revision, bytes: modelBytes(SPEECH_MODEL), files: SPEECH_MODEL.files.map((f) => ({ path: f.path, sha256: f.sha256 })) },
        });
      }).finally(() => { speechDownload = null; });
      await speechDownload;
      return speechState();
    },

    async transcribeSpeech(projectId, evidenceId, language, profileId) {
      const { member } = projectFor(projectId, true);
      if (speechRuns.has(evidenceId)) throw new Error('A transcript of this recording is already being made.');
      if (!deps.speech) throw new Error('Speech cannot be written out in this session.');
      const controller = new AbortController();
      speechRuns.set(evidenceId, controller);
      try {
        // The first time, the speech model is downloaded as part of the same job, so it can be followed and stopped too.
        if (!profileId && !speechModelPresent(deps.speech.modelDir)) {
          const name = evidence.get(evidenceId, projectId).name;
          const job: SpeechJob = {
            id: `speech:${evidenceId}`, projectId, evidenceId, name, language, by: 'person', stage: 'download',
            done: 0, total: modelBytes(SPEECH_MODEL), heard: 0, toHear: 0, startedAt: now(), lines: [], lineCount: 0,
          };
          publishJob(job);
          try {
            await downloadSpeechModel(deps.speech.modelDir, {
              fetch: deps.speech.fetch ?? ((url, init) => fetch(url, init)), signal: controller.signal,
              onProgress: (done, total) => { Object.assign(job, { done, total }); publishJob(job); },
            });
          } catch (err) {
            failJob(job, controller.signal, err);
            throw err;
          }
          audit.append({
            actor: member.id, projectId: null, action: 'speech.model_download',
            detail: { model: SPEECH_MODEL.label, source: `huggingface.co/${SPEECH_MODEL.repo}`, revision: SPEECH_MODEL.revision, bytes: modelBytes(SPEECH_MODEL), files: SPEECH_MODEL.files.map((f) => ({ path: f.path, sha256: f.sha256 })) },
          });
        }
        const record = evidence.open(evidenceId, projectId, { actor: member.id, via: 'speech', user: { id: member.id, name: member.name }, client: (deps.clientInfo ?? clientInfo)() });
        return (await speech(record, member.id, language, controller.signal, `speech:${evidenceId}`, profileId)).record.id;
      } finally {
        speechRuns.delete(evidenceId);
        if (runs.size === 0 && speechRuns.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async cancelSpeech(evidenceId) {
      speechRuns.get(evidenceId)?.abort();
    },

    async dismissSpeechJob(evidenceId) {
      const job = speechJobs.get(evidenceId);
      if (job && ['done', 'failed', 'stopped'].includes(job.stage)) speechJobs.delete(evidenceId);
    },

    async saveAnnotation(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      const saved = await saveAnnotation({ store, audit, evidence }, project, input, { actor: member.id, via: 'annotate', user: { id: member.id, name: member.name } });
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return saved;
    },

    async removeAnnotation(projectId, annotationId) {
      const { project, member } = projectFor(projectId, true);
      removeAnnotation({ store, audit }, project, annotationId, member.id);
    },

    async searchProject(projectId, query) {
      const { project, member } = projectFor(projectId, false);
      const result = await search.search(project, query, { actor: member.id, via: 'search', user: { id: member.id, name: member.name }, client: (deps.clientInfo ?? clientInfo)() });
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return result;
    },

    async openSourceFile(projectId, sourceId, fileRef) {
      const { project, member } = projectFor(projectId, false);
      const source = project.sources.find((s) => s.id === sourceId);
      if (!source) throw new Error('That source is not part of this project.');
      const rec = await evidence.acquire({ projectId: project.id, source, connector: connectorFor(source.connectionId), fileRef, actor: member.id });
      // It is opened on screen next: keep what was just fetched for that, rather than fetch it again.
      evidence.holdBriefly(rec);
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return rec.id;
    },

    async openSourceFolder(projectId, sourceId) {
      const { project } = projectFor(projectId, false);
      const source = project.sources.find((s) => s.id === sourceId);
      if (!source) throw new Error('That source is not part of this project.');
      if (source.provider === 'local') throw new Error('This folder is on this computer, not in cloud storage.');
      const url = await connectorFor(source.connectionId).webUrl?.(source.root);
      if (!url) throw new Error(`${CLOUD_LABEL[source.provider]} did not give a web address for this folder.`);
      await deps.openUrl(url);
    },

    async searchIndexStatus(projectId) {
      const { project } = projectFor(projectId, false);
      return search.status(project);
    },

    async deleteSearchIndex(projectId) {
      const { member } = projectFor(projectId, true);
      search.clear(projectId, member.id);
    },

    async listFileIndex(projectId) {
      const { project } = projectFor(projectId, false);
      await freshen();
      const walked = await folderContents(project);
      const files = db.fileNotes.filter((n) => n.projectId === projectId).sort((a, b) => a.path.localeCompare(b.path));
      const labeled = new Set(files.map((f) => f.key));
      // The file each derived document ultimately came from, as the folder lists it.
      const rootOf = (rec: EvidenceRecord): EvidenceRecord => {
        let r = rec;
        for (let parent = evidence.parentOf(r); parent; parent = evidence.parentOf(r)) r = parent;
        return r;
      };
      return {
        files,
        links: db.fileLinks.filter((l) => l.projectId === projectId),
        others: walked.files.filter((f) => !labeled.has(f.key)),
        derived: db.evidence.filter((e) => e.projectId === projectId && e.derivedFrom).map((record) => {
          const root = rootOf(record);
          const basedOn = record.derivedFrom!.basedOn?.map((id) => db.evidence.find((e) => e.id === id)?.name ?? 'a document');
          return { record, parentKey: root === record ? null : fileKey(root.sourceId, root.fileRef), parentName: root.name, ...(basedOn ? { basedOn } : {}) };
        }),
        unreachable: walked.unreachable,
        truncated: walked.truncated,
      };
    },

    async saveFileNote(projectId, key, patch) {
      const { project, member } = projectFor(projectId, true);
      // A file with no labels yet is labeled for the first time from what its folder listed.
      const note = db.fileNotes.find((n) => n.projectId === projectId && n.key === key) ?? walkedFiles.get(projectId)?.files.find((f) => f.key === key);
      if (!note) throw new Error('That file is not in the project\'s file list.');
      noteFile(store, audit, member.id, project, { sourceId: note.sourceId, entry: { ref: note.fileRef, name: note.name, path: note.path } }, patch);
    },

    async saveDocumentNote(projectId, evidenceId, patch) {
      const { project, member } = projectFor(projectId, true);
      const file = fileOfDocument(projectId, evidenceId);
      noteFile(store, audit, member.id, project, { sourceId: file.sourceId, entry: { ref: file.fileRef, name: file.name, path: file.path } }, patch);
    },

    async removeFileLink(projectId, linkId) {
      const { member } = projectFor(projectId, true);
      const link = db.fileLinks.find((l) => l.projectId === projectId && l.id === linkId);
      if (!link) return;
      db.fileLinks = db.fileLinks.filter((l) => l.id !== linkId);
      store.save();
      audit.append({ actor: member.id, projectId, action: 'file.unlink', detail: { linkId, from: link.from, to: link.to, relation: link.relation } });
    },

    async setChatModel(chatId, modelProfileId, modelId) {
      const meta = store.chatMeta(chatId);
      const { member } = projectFor(meta.projectId, true);
      if (remote() && meta.createdBy !== member.id) throw new Error('Only the person who started this session can change its model.');
      if (runs.has(chatId)) throw new Error('Wait for the current answer to finish before changing the model.');
      const profile = modelFor(modelProfileId, modelId);
      const override = profile.model !== profileById(modelProfileId).model ? profile.model : undefined;
      if (meta.modelProfileId === modelProfileId && meta.modelId === override) return;
      meta.modelProfileId = modelProfileId;
      meta.modelLabel = `${profile.name} · ${profile.model}`;
      if (override) meta.modelId = override;
      else delete meta.modelId;
      store.save();
      share.queueChat(chatId);
      audit.append({
        actor: member.id, projectId: meta.projectId, action: 'chat.model',
        detail: { chatId, profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'default', access: accessOf(profile) },
      });
    },

    async keepOpen(projectId, evidenceId, open) {
      projectFor(projectId, false);
      const record = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
      if (!record) return;
      evidence.hold(record, open);
      if (!open && runs.size === 0) evidence.releaseWorkingCopies();
    },

    async openDocumentWindow(projectId, evidenceId, page) {
      projectFor(projectId, false);
      if (!deps.openWindow) throw new Error('Opening a document in a new window is not available here.');
      deps.openWindow({ project: projectId, evidence: evidenceId, ...(page ? { page: String(page) } : {}) });
    },

    async listProviderModels() {
      me();
      return Promise.all(db.settings.modelProfiles.map(async (p) => {
        const cached = providerModels.get(p.id);
        if (cached && cached.key === `${p.baseUrl}|${p.model}` && Date.now() - cached.at < 10 * 60_000) return cached.value;
        let value: ProviderModels;
        try {
          const key = secrets.get(modelKeyName(p.id)) ?? (p.kind === 'anthropic' ? process.env.ANTHROPIC_API_KEY ?? null : null);
          let ids: string[] = [];
          if (p.kind === 'anthropic') ids = key ? await listAnthropicModels(p.baseUrl, key) : [];
          else if (p.baseUrl && !missingKey({ ...p, hasKey: Boolean(key) })) {
            ids = await listModels(p.baseUrl, key, fetch, (model, sees) => learnVision({ ...p, model }, sees, false));
            store.save();
          }
          // The model the profile was set up with is always offered, and first, even if the provider's list leaves it out.
          value = { profileId: p.id, models: [p.model, ...chatModels(ids).filter((id) => id !== p.model)] };
        } catch (err) {
          value = { profileId: p.id, models: [p.model], error: describeModelError(err) };
        }
        // A failure is tried again on the next look; a good list is kept for a while.
        if (!value.error) providerModels.set(p.id, { key: `${p.baseUrl}|${p.model}`, at: Date.now(), value });
        return value;
      }));
    },

    async listChats(projectId) {
      projectFor(projectId, false);
      // Whether each is running comes from here, so a screen that was closed and reopened still shows it.
      const mine = db.chats.filter((c) => c.projectId === projectId).map((c) => ({ ...c, running: runs.has(c.id) }));
      let theirs: ChatMeta[] = [];
      if (remote()) {
        try {
          const local = new Set(mine.map((c) => c.id));
          const kept = deps.refresh === 'background' ? share.keptChats(projectId) : null;
          if (kept) {
            // Shown from what was fetched last; the list is fetched again behind it, and the screen told if it differs.
            if (Date.now() - (chatsFetchedAt.get(projectId) ?? 0) > FRESH_MS) {
              chatsFetchedAt.set(projectId, Date.now());
              void share.listChats(projectId).then((now) => { if (JSON.stringify(now) !== JSON.stringify(kept)) deps.changed?.(); }, () => {});
            }
            theirs = kept.filter((c) => !local.has(c.id));
          } else {
            chatsFetchedAt.set(projectId, Date.now());
            theirs = (await share.listChats(projectId)).filter((c) => !local.has(c.id));
          }
        } catch (err) {
          if (!(err instanceof SyncOfflineError)) throw err; // offline: show this computer's conversations only
        }
      }
      return [...mine, ...theirs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async createChat(projectId, modelProfileId, modelId) {
      const { member } = projectFor(projectId, true);
      const profile = modelFor(modelProfileId, modelId);
      const chat: ChatMeta = {
        id: newId('chat'), projectId, title: 'New session', createdAt: now(), createdBy: member.id, modelProfileId,
        modelLabel: `${profile.name} · ${profile.model}`,
        ...(profile.model !== profileById(modelProfileId).model ? { modelId: profile.model } : {}),
      };
      db.chats.push(chat);
      store.save();
      share.queueChat(chat.id);
      audit.append({
        actor: member.id, projectId, action: 'chat.create',
        detail: { chatId: chat.id, profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'default' },
      });
      return chat;
    },

    async getChat(chatId) {
      if (!db.chats.some((c) => c.id === chatId)) {
        // A teammate's conversation: read-only, fetched from the server and decrypted here.
        if (!remote()) throw new Error('That session no longer exists.');
        const shared = await share.getChat(chatId);
        projectFor(shared.projectId, false);
        return shared;
      }
      const chat = store.loadChat(chatId);
      projectFor(chat.projectId, false);
      // Provider-native content can be large and is of no use to the renderer.
      return { ...chat, turns: chat.turns.map((t) => (t.role === 'assistant' ? { ...t, raw: undefined } : t)) };
    },

    async sendMessage(chatId, text, opts) {
      if (!db.chats.some((c) => c.id === chatId)) throw new Error('Only the person who started this session can add to it.');
      const chat = store.loadChat(chatId);
      const { project, member } = projectFor(chat.projectId, true);
      if (remote() && chat.createdBy !== member.id) throw new Error('Only the person who started this session can add to it.');
      if (runs.has(chatId)) throw new Error('The assistant is still answering in this session. Wait for it to finish, or stop it.');
      if (project.sources.length === 0) throw new Error('Add a folder under Sources before starting a session.');
      const profile = modelFor(chat.modelProfileId, chat.modelId);
      if (!deps.modelProviderFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })) {
        // Said before anything is sent, instead of leaving the endpoint to refuse the request.
        throw new Error(`${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then send again.`);
      }
      const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
      const controller = new AbortController();
      runs.set(chatId, controller);
      const access = {
        user: { id: member.id, name: member.name },
        model: { profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'api.anthropic.com', access: accessOf(profile) },
        // Looked up at most every ten minutes (see publicIp.ts). A review that is entirely on this
        // computer, local model and local folders, makes no outside request, so it is skipped there.
        client: {
          ...(deps.clientInfo ?? clientInfo)(),
          publicIp: await publicIpFor(profile, project),
          // On a team server: the address the server says this computer last called from.
          ...(remote() && share.seenFrom() ? { serverSeenIp: share.seenFrom()! } : {}),
        },
      };
      const loadImage = (ref: ImageRef) => evidenceImage(evidence, evidence.get(ref.evidenceId, project.id), ref, deps.prepareImage);
      const tools = createTools({
        project, chatId, memberId: member.id, modelLabel: `${profile.name} / ${profile.model}`,
        store, evidence, audit, connectorFor, loadImage, access, search,
        ...(deps.freeze ? { freeze: (rec: EvidenceRecord) => freeze(rec, `agent:${member.id}`) } : {}),
        // The assistant's one write: a new Markdown file, recorded here and then added to the app's own
        // folder by the same create-only code that saves every other copy (connectors/derived.ts).
        saveDocument: async ({ title, markdown, basedOn }) => saveAssistantDocument(basedOn, title, markdown, member.id, `${profile.name} / ${profile.model}`, chatId),
        ...(deps.speech ? { transcribeSpeech: (rec: EvidenceRecord, language: string) => speech(rec, `agent:${member.id}`, language, controller.signal) } : {}),
        transcribe: (rec: EvidenceRecord) => transcribe(rec, `agent:${member.id}`, {
          profile, provider, chatId, signal: controller.signal,
          client: { clientIp: access.client.ip, clientHost: access.client.host, clientPublicIp: access.client.publicIp ?? null },
        }),
      });
      if (share.isShared(project.id)) share.publishLive(project.id, { kind: 'start', chatId, text });
      // Runs in the background; progress reaches the renderer as events.
      void runAgentTurn({
        chat, project, profile, provider, tools, userText: text, memberId: member.id,
        store, audit, signal: controller.signal, emit, loadImage, client: access.client, nameWithModel: true, reviewer: db.settings.reviewer,
        // The level is fitted to what this model takes, so the request and the audit log say what was actually asked.
        thinking: opts?.thinking && THINKING_ORDER.includes(opts.thinking) ? fitThinking(profile, opts.thinking) : undefined,
      })
        .then(() => emit({ chatId, type: 'done' }))
        .catch((err: unknown) => {
          if (controller.signal.aborted) {
            emit({ chatId, type: 'done' });
            return;
          }
          const message = describeModelError(err);
          audit.append({ actor: `agent:${member.id}`, projectId: project.id, action: 'model.error', detail: { chatId, message } });
          emit({ chatId, type: 'error', message });
        })
        .finally(() => {
          runs.delete(chatId);
          // Nothing read for this step stays on disk once no review is running.
          if (runs.size === 0) evidence.releaseWorkingCopies();
          share.queueChat(chatId, true);
        });
    },

    async cancelRun(chatId) {
      const run = runs.get(chatId);
      if (!run) return;
      run.abort();
      audit.append({ actor: me().id, projectId: store.chatMeta(chatId).projectId, action: 'chat.cancel', detail: { chatId } });
    },

    async listHighlights(projectId) {
      projectFor(projectId, false);
      await freshen();
      return db.annotations
        .filter((a) => a.projectId === projectId)
        .sort((a, b) => (b.updatedAt ?? b.at).localeCompare(a.updatedAt ?? a.at))
        .map((a) => {
          const rec = db.evidence.find((e) => e.id === a.evidenceId && e.projectId === projectId);
          const unit = rec ? (evidence.textIfRead(rec)?.unit ?? 'page') : 'page';
          return { ...a, fileName: rec?.name ?? 'A document no longer in the project', unit };
        });
    },

    async crossCheckFiles(projectId) {
      const { member } = projectFor(projectId, false);
      // A check keeps running when its tab is left; asking again joins the one under way.
      const running = crossChecks.get(projectId);
      if (running) return running.promise;
      const entry: { promise: Promise<TriageReport>; progress: { done: number; total: number; step: string } } = { promise: null!, progress: { done: 0, total: 0, step: '' } };
      const job = `crosscheck:${projectId}`;
      entry.promise = (async () => {
        const report = await runTriage(
          store, evidence, projectId, { actor: member.id, via: 'cross_check', user: { id: member.id, name: member.name }, client: (deps.clientInfo ?? clientInfo)() },
          (done, total, step) => { entry.progress = { done, total, step }; deps.emit({ chatId: job, type: 'progress', done, total, step }); },
        );
        const saved = { ...report, checkedBy: member.id };
        db.crossChecks[projectId] = saved;
        store.save();
        // In a shared project the entry carries the results, so teammates' computers show the same check.
        audit.append({
          actor: member.id, projectId, action: 'crosscheck.run',
          detail: { documents: report.documents, skipped: report.skipped.length, flags: report.flags.length, versions: report.versions.length, shared: report.shared.length },
        });
        return saved;
      })().finally(() => crossChecks.delete(projectId));
      crossChecks.set(projectId, entry);
      return entry.promise;
    },

    async crossCheckProgress(projectId) {
      projectFor(projectId, false);
      return crossChecks.get(projectId)?.progress ?? null;
    },

    async lastCrossCheck(projectId) {
      projectFor(projectId, false);
      // A teammate's check arrives with the project's shared log; fetch what is new first.
      await freshen();
      return db.crossChecks[projectId] ?? null;
    },

    async listFindings(projectId) {
      projectFor(projectId, false);
      // Teammates' findings arrive through the shared log; fetch what is new before listing.
      await freshen();
      return db.findings.filter((f) => f.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async setFindingStatus(findingId, status) {
      const finding = db.findings.find((f) => f.id === findingId);
      if (!finding) throw new Error('That finding no longer exists.');
      const { member } = projectFor(finding.projectId, true);
      finding.status = status;
      finding.reviewedBy = status === 'proposed' ? null : member.id;
      finding.reviewedAt = status === 'proposed' ? null : now();
      store.save();
      audit.append({ actor: member.id, projectId: finding.projectId, action: 'finding.review', detail: { findingId, status } });
    },

    async addFinding(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      const title = input.title.trim();
      const summary = input.summary.trim();
      if (!title) throw new Error('Enter a title.');
      if (!summary) throw new Error('Say what you found or want to note.');
      // A person's quote is held to the same check as the AI assistant's: word for word on the page named.
      const citations: Citation[] = [];
      const problems: string[] = [];
      for (const c of input.citations) {
        const quote = c.quote.trim();
        try {
          if (quote.length < 8) throw new Error('A quote needs at least 8 characters.');
          const rec = evidence.open(c.evidenceId, project.id, { actor: member.id, via: 'record_finding', user: { id: member.id, name: member.name } });
          const { unit, pages, ocr, times } = await evidence.text(rec);
          const pageText = pages[c.page - 1];
          if (pageText === undefined) problems.push(`"${rec.name}" has no ${unit} ${c.page}; it has ${pages.length}.`);
          else if (!quoteAppears(pageText, quote, isMarkdownName(rec.name))) problems.push(`The quote does not appear word for word on ${unit} ${c.page} of "${rec.name}".`);
          else {
            citations.push({
              evidenceId: rec.id, page: c.page, quote, fileName: rec.name, filePath: rec.path, sha256: rec.sha256, version: rec.version, unit,
              ...(times ? { atSeconds: times[c.page - 1] } : {}),
              ...(ocr?.[c.page] !== undefined ? { ocr: true } : {}),
            });
          }
        } catch (err) {
          problems.push((err as Error).message);
        }
      }
      let about: Finding['about'];
      if (input.aboutEvidenceId) {
        const rec = db.evidence.find((e) => e.id === input.aboutEvidenceId && e.projectId === project.id);
        if (!rec) problems.push('The document this is about is not in this project.');
        else about = { evidenceId: rec.id, fileName: rec.name, filePath: rec.path, sha256: rec.sha256 };
      }
      if (runs.size === 0) evidence.releaseWorkingCopies();
      if (problems.length > 0) throw new Error(`Not saved. ${problems.join(' ')}`);
      // Writing it is putting your name to it, so it starts confirmed by its author. Anyone on the project can still reject it.
      const at = now();
      const finding: Finding = {
        id: newId('fnd'), projectId, chatId: '', title, summary, severity: input.severity, citations, status: 'confirmed',
        createdAt: at, proposedBy: member.name, author: member.id, reviewedBy: member.id, reviewedAt: at,
        ...(about ? { about } : {}),
      };
      db.findings.push(finding);
      store.save();
      audit.append({
        actor: member.id, projectId, action: 'finding.record',
        detail: {
          findingId: finding.id, title, severity: finding.severity, by: 'person',
          citations: citations.map((c) => ({ evidenceId: c.evidenceId, sha256: c.sha256, page: c.page })),
        },
      });
      return finding;
    },

    async listEvidence(projectId) {
      projectFor(projectId, false);
      // Which endpoints each document went to, from the model calls logged on this computer.
      const sent = new Map<string, Map<string, Disclosure>>();
      await freshen();
      const entries = projectLog(projectId);
      for (const e of entries) {
        if (e.action !== 'model.request') continue;
        const d = e.detail as { profile: string; endpoint: string; access: Disclosure['access']; evidenceSent?: string[]; picturesSent?: string[] };
        for (const id of new Set([...(d.evidenceSent ?? []), ...(d.picturesSent ?? [])])) {
          const byEndpoint = sent.get(id) ?? new Map<string, Disclosure>();
          sent.set(id, byEndpoint);
          const key = `${d.profile}\n${d.endpoint}`;
          const row = byEndpoint.get(key) ?? { profile: d.profile, endpoint: d.endpoint, access: d.access, calls: 0, picture: false, lastAt: e.ts };
          row.calls += 1;
          row.picture ||= Boolean(d.picturesSent?.includes(id));
          row.lastAt = e.ts;
          byEndpoint.set(key, row);
        }
      }
      // How often each document was opened. An access through a derived document is logged against the original too.
      const opened = new Map<string, NonNullable<EvidenceRecord['opened']>>();
      const names = new Map(db.workspace.members.map((m) => [m.id, m.name]));
      for (const e of entries) {
        if (e.action !== 'evidence.access') continue;
        const d = e.detail as { evidenceId: string; userName?: string; modelProfile?: string };
        const row = opened.get(d.evidenceId) ?? { count: 0, lastAt: e.ts, lastBy: '' };
        row.count += 1;
        row.lastAt = e.ts;
        row.lastBy = d.userName ?? names.get(e.actor.replace(/^agent:/, '')) ?? e.actor;
        row.lastModel = d.modelProfile;
        opened.set(d.evidenceId, row);
      }
      const records = db.evidence.filter((e) => e.projectId === projectId);
      // Two acquisitions of the same file at the same provider version must hash the same. If they do
      // not, one of the copies is not what the provider holds. Derived documents are made locally, so
      // they are not compared.
      const hashes = new Map<string, Set<string>>();
      const versionKey = (r: EvidenceRecord) => `${r.sourceId}\u0000${r.fileRef}\u0000${r.version}`;
      for (const r of records) {
        if (r.version === null || r.derivedFrom) continue;
        hashes.set(versionKey(r), (hashes.get(versionKey(r)) ?? new Set()).add(r.sha256));
      }
      return records.sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt)).map((r) => ({
        ...r, sentTo: [...(sent.get(r.id)?.values() ?? [])], ...(opened.has(r.id) ? { opened: opened.get(r.id) } : {}),
        kept: evidence.isKept(r),
        annotations: annotationsFor(store, projectId, r.id).length,
        ...(r.version !== null && !r.derivedFrom && (hashes.get(versionKey(r))?.size ?? 0) > 1 ? { hashConflict: true } : {}),
      }));
    },

    async verifyEvidence(projectId) {
      const { member } = projectFor(projectId, false);
      const result = await evidence.verifyAll(projectId);
      if (runs.size === 0) evidence.releaseWorkingCopies();
      audit.append({ actor: member.id, projectId, action: 'evidence.verify', detail: { ...result } });
      return result;
    },

    async listAudit(projectId, limit) {
      if (projectId) projectFor(projectId, false);
      else requireRole('owner');
      if (projectId && share.isShared(projectId)) {
        await freshen();
        return share.log(projectId).slice(-limit).reverse();
      }
      return audit.list(projectId, limit);
    },

    async verifyAudit() {
      me();
      const local = audit.verify();
      if (!local.ok || !remote()) return local;
      // Shared projects: recheck the copy of each project's log held here against the server's chain.
      const shared = share.verifyReplicas();
      return shared.ok ? { ok: true, count: local.count + shared.count } : { ok: false, count: local.count + shared.count, reason: shared.reason };
    },

    async exportDocumentReview(projectId, evidenceId, extras = {}) {
      const { member } = projectFor(projectId, false);
      if (!deps.freeze) throw new Error('A PDF cannot be made in this session.');
      const found = evidence.get(evidenceId, projectId);
      const note = ((file) => db.fileNotes.find((n) => n.projectId === projectId && n.key === fileKey(file.sourceId, file.fileRef)) ?? null)(fileOfDocument(projectId, found.id));
      const base = (note?.title || found.name).replace(/[^\w.-]+/g, '_').slice(0, 80);
      const file = await deps.chooseSavePath(`${base}-with-comments.pdf`);
      if (!file) return null;
      const annotations = annotationsFor(store, projectId, found.id);
      const findings = (await api.listFindings(projectId)).filter((f) => f.about?.evidenceId === found.id || f.citations.some((c) => c.evidenceId === found.id));
      // Only pictures of this document's own area highlights, and not too large to print.
      const areaIds = new Set(annotations.filter((a) => a.region).map((a) => a.id));
      const pictures = Object.fromEntries(Object.entries(extras.pictures ?? {}).filter(([id, url]) => areaIds.has(id) && typeof url === 'string' && url.length < 4_000_000));

      // The original goes first when it is a PDF. Reading it for the export is an access like any other.
      const record = evidence.open(found.id, projectId, { actor: member.id, via: 'export', user: { id: member.id, name: member.name }, client: (deps.clientInfo ?? clientInfo)() });
      await evidence.ensure(record);
      const original = evidence.readVerified(record);
      const isPdf = detectType(original) === 'pdf';

      const exportedAt = now();
      const html = (withPages: boolean) => docReviewHtml({
        record, note, annotations, findings, pictures, exportedAt, exportedBy: member.name, withPages,
        memberName: (id) => db.workspace.members.find((m) => m.id === id)?.name ?? 'someone',
      });
      const footer = `${note?.title || record.name} · comments · exported ${exportedAt}`;
      let bytes: Buffer;
      let included = false;
      if (isPdf) {
        // Numbered in the order the list at the end gives them.
        const ordered = [...annotations].sort((a, b) => a.page - b.page || a.at.localeCompare(b.at));
        const valid = (r: PageRegion) => [r.x0, r.y0, r.x1, r.y1].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= -0.01 && v <= 1.01);
        const marks: DrawnMark[] = ordered.map((a, i) => ({
          n: i + 1, page: a.page, color: a.color, area: Boolean(a.region),
          // Only marks made on this document are drawn: one made on a copy has its places on the copy's pages.
          boxes: a.evidenceId !== record.id ? [] : a.region ? [a.region] : (extras.places?.[a.id] ?? []).filter(valid).slice(0, 50),
        }));
        try {
          bytes = await withOriginal(original, await deps.freeze(html(true), footer), marks);
          included = true;
        } catch {
          // An original that cannot be edited (damaged, or locked against changes) is left out.
          bytes = await deps.freeze(html(false), footer);
        }
      } else {
        bytes = await deps.freeze(html(false), footer);
      }
      if (runs.size === 0) evidence.releaseWorkingCopies();
      fs.writeFileSync(file, bytes);
      audit.append({
        actor: member.id, projectId, action: 'document.export',
        detail: { evidenceId: record.id, name: record.name, originalSha256: record.sha256, originalIncluded: included, sha256: sha256Hex(bytes), bytes: bytes.length, highlights: annotations.length, findings: findings.length },
      });
      return file;
    },

    async exportProject(projectId, format = 'json') {
      const { project, member } = projectFor(projectId, false);
      const print = deps.freeze;
      if (format === 'pdf' && !print) throw new Error('A PDF report cannot be made in this session.');
      const base = project.name.replace(/[^\w.-]+/g, '_');
      const file = await deps.chooseSavePath(format === 'pdf' ? `${base}-review-report.pdf` : `${base}-review-export.json`);
      if (!file) return null;
      const memberName = (id: string | null) => db.workspace.members.find((m) => m.id === id)?.name ?? id;
      const shared = remote();
      const recordSource = shared ? `shared log, decrypted on this computer (relayed by ${sync.session?.serverUrl})` : 'this computer';
      await refreshMirror();

      if (format === 'pdf' && print) {
        // What the providers' own pages say now, copied before the trail is read so the copying is in it.
        const models = modelsUsed(projectLog(projectId));
        const fetcher = deps.fetchPage ?? fetchPage;
        const pages = await Promise.all(policyUrls(models).map((url) => snapshotPage(url, fetcher, now())));
        for (const page of pages) {
          audit.append({
            actor: member.id, projectId, action: 'policy.snapshot',
            detail: { url: page.url, ok: page.ok, ...(page.status ? { status: page.status } : {}), ...(page.sha256 ? { sha256: page.sha256, bytes: page.bytes } : {}), ...(page.error ? { error: page.error } : {}) },
          });
        }
        // Independent reads, so they run together.
        const metas = (await api.listChats(projectId)).reverse();
        const [chats, findings, evidence, verification] = await Promise.all([
          Promise.all(metas.map((meta): Promise<ReportInput['chats'][number]> =>
            api.getChat(meta.id).catch((err) => ({ ...meta, unavailable: errorText(err) })))),
          api.listFindings(projectId), api.listEvidence(projectId), api.verifyAudit(),
        ]);
        const exportedAt = now();
        const html = reportHtml({
          project, workspace: db.workspace.name, members: db.workspace.members, exportedAt, exportedBy: member.name, recordSource,
          findings, evidence, chats,
          audit: projectLog(projectId), verification, models, pages,
        });
        const bytes = await print(html, `${project.name} · CiteSeal review report · generated ${exportedAt}`);
        fs.writeFileSync(file, bytes);
        const sha256 = sha256Hex(bytes);
        audit.append({
          actor: member.id, projectId, action: 'project.export',
          detail: { format: 'pdf', sha256, bytes: bytes.length, chats: chats.length, policyPages: pages.filter((p) => p.ok).length, policyPagesFailed: pages.filter((p) => !p.ok).length },
        });
        exported.add(file);
        return { file, sha256, bytes: bytes.length };
      }

      const projectAudit = projectLog(projectId);
      const bundle = {
        exportedAt: now(),
        exportedBy: member.name,
        workspace: db.workspace.name,
        recordSource,
        project,
        findings: (await api.listFindings(projectId)).map((f) => ({ ...f, reviewedByName: memberName(f.reviewedBy) })),
        evidence: await api.listEvidence(projectId),
        // Whole-chain result; the entries below are this project's subset of that chain.
        auditChainVerification: await api.verifyAudit(),
        audit: projectAudit,
      };
      const json = JSON.stringify(bundle, null, 2);
      fs.writeFileSync(file, json);
      const sha256 = sha256Hex(json);
      audit.append({ actor: member.id, projectId, action: 'project.export', detail: { format: 'json', sha256, findings: bundle.findings.length, evidence: bundle.evidence.length } });
      exported.add(file);
      return { file, sha256, bytes: Buffer.byteLength(json) };
    },

    async exportChat(chatId) {
      const chat = await api.getChat(chatId);
      const { project, member } = projectFor(chat.projectId, false);
      if (!deps.freeze) throw new Error('A PDF cannot be made in this session.');
      const base = `${project.name}-${chat.title}`.replace(/[^\w.-]+/g, '_').slice(0, 100);
      const file = await deps.chooseSavePath(`${base}-session.pdf`);
      if (!file) return null;
      const exportedAt = now();
      const html = chatHtml({ chat, project, members: db.workspace.members, evidence: await api.listEvidence(project.id), exportedAt, exportedBy: member.name });
      const bytes = await deps.freeze(html, `${chat.title} · CiteSeal session · exported ${exportedAt}`);
      fs.writeFileSync(file, bytes);
      const sha256 = sha256Hex(bytes);
      audit.append({
        actor: member.id, projectId: project.id, action: 'chat.export',
        detail: {
          chatId, title: chat.title, format: 'pdf', sha256, bytes: bytes.length,
          turns: chat.turns.filter((t) => t.role !== 'tool').length,
          steps: chat.turns.reduce((n, t) => n + (t.role === 'assistant' ? t.toolCalls.length : 0), 0),
        },
      });
      exported.add(file);
      return { file, sha256, bytes: bytes.length };
    },

    async saveCopyOf(projectId, evidenceId) {
      const { member } = projectFor(projectId, false);
      const found = evidence.get(evidenceId, projectId);
      if (!found.derivedFrom) throw new Error('Only a copy the app made can be saved from here. Open the original where it is stored.');
      const file = await deps.chooseSavePath(found.name);
      if (!file) return null;
      const record = evidence.open(found.id, projectId, { actor: member.id, via: 'export', user: { id: member.id, name: member.name }, client: (deps.clientInfo ?? clientInfo)() });
      await evidence.ensure(record);
      const bytes = evidence.readVerified(record);
      fs.writeFileSync(file, bytes);
      audit.append({ actor: member.id, projectId, action: 'evidence.save_copy', detail: { evidenceId: record.id, name: record.name, sha256: sha256Hex(bytes), bytes: bytes.length } });
      exported.add(file);
      return file;
    },

    async showSavedFile(evidenceId) {
      const found = db.evidence.find((e) => e.id === evidenceId);
      if (!found) throw new Error('That document is not on record.');
      projectFor(found.projectId, false);
      const rec = evidence.get(evidenceId, found.projectId);
      if (!rec.savedTo || !fs.existsSync(rec.savedTo)) throw new Error('That document is not saved as a file on this computer.');
      deps.showInFolder?.(rec.savedTo);
    },

    async showExportedFile(file) {
      // Only what this app saved in this run, so the call cannot be used to probe other paths.
      if (!exported.has(file)) throw new Error('That file was not exported in this session of the app.');
      deps.showInFolder?.(file);
    },
  };
  // Whatever this computer changes may change what the server holds, so the next screen fetches before
  // it shows anything, however recently the last fetch was. Calls that only read do not.
  const READS = /^(getState|list|get|view|search|verify|test|notifyTyping|cancelRun|frameImage|keepOpen|scanWords)/;
  for (const name of Object.keys(api) as (keyof Api)[]) {
    if (READS.test(name)) continue;
    const run = api[name] as (...args: unknown[]) => Promise<unknown>;
    (api as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      try {
        return await run(...args);
      } finally {
        acted = true;
      }
    };
  }
  return api;
}
