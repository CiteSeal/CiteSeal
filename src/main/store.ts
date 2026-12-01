import fs from 'node:fs';
import path from 'node:path';
import type {
  TriageReport, Annotation, BatchJob, Chat, FrameGrab, ChatMeta, Connection, EvidenceRecord, FileLink, FileNote, Finding, Project, Settings, Workspace,
} from '../shared/types';
import { atomicWrite, newId, readJson } from './util';

export interface Db {
  workspace: Workspace;
  settings: Settings;
  connections: Connection[];
  projects: Project[];
  findings: Finding[];
  evidence: EvidenceRecord[];
  chats: ChatMeta[];
  fileNotes: FileNote[];
  fileLinks: FileLink[];
  annotations: Annotation[];
  frameGrabs: FrameGrab[];
  /** Transcripts sent as a batch, kept until they are put away. */
  batchJobs: BatchJob[];
  /** Each project's latest cross-check, so it is still there when the app is opened again. */
  crossChecks: Record<string, TriageReport>;
  /** Log entries waiting to be accepted by the workspace server, already encrypted. */
  outbox: OutboxEvent[];
  /** Conversation ids not yet copied to the workspace server. */
  dirtyChats: string[];
  /** Documents the app derived here that are waiting to be saved beside their originals: evidence ids. */
  dirtyDerived: string[];
  /** Those already saved there, or that cannot be, so they are not tried again. */
  savedDerived: string[];
  /** Every computer the workspace server lists, with the public keys it gave for them. */
  devices: { id: string; memberId: string; signPub: string; dhPub: string; createdAt: string }[];
  /** Computers whose verification code was confirmed here: device id -> the code that was confirmed. */
  verified: Record<string, string>;
  /** How far each shared project's log has been fetched and checked. */
  replica: Record<string, { seq: number; hash: string }>;
  /** Which computer passed this one each project's key. */
  keyFrom: Record<string, string>;
  /** Which of this user's own cloud connections opens each shared source. */
  sourceConnections: Record<string, string>;
  /** The local workspace as it was before signing in to a server; restored on sign-out. */
  localBackup: { workspace: Workspace; projects: Project[] } | null;
}

export interface OutboxEvent {
  id: string;
  projectId: string;
  ciphertext: string;
  sig: string;
}

function defaults(): Db {
  const ownerId = newId('mem');
  const claudeId = newId('model');
  return {
    workspace: {
      name: 'My workspace',
      members: [{ id: ownerId, name: 'Owner', email: '', role: 'owner' }],
      currentMemberId: ownerId,
    },
    settings: {
      modelProfiles: [
        { id: claudeId, name: 'Claude', kind: 'anthropic', model: 'claude-opus-5-5', effort: 'high', dataPolicy: '' },
      ],
      defaultModelProfileId: claudeId,
      cloud: { dropbox: { clientId: '' }, onedrive: { clientId: '', tenant: 'common' }, box: { clientId: '' } },
      sync: { serverUrl: '' },
    },
    connections: [],
    projects: [],
    findings: [],
    evidence: [],
    chats: [],
    fileNotes: [],
    fileLinks: [],
    annotations: [],
    frameGrabs: [],
    batchJobs: [],
    crossChecks: {},
    outbox: [],
    dirtyChats: [],
    dirtyDerived: [],
    savedDerived: [],
    devices: [],
    verified: {},
    replica: {},
    keyFrom: {},
    sourceConnections: {},
    localBackup: null,
  };
}

/** Stores with changes not yet on disk. Written together on quit, and before another store reads the same folder. */
const unsaved = new Set<Store>();

/** Local JSON store. Everything the app persists other than secrets, evidence blobs and the audit log. */
export class Store {
  /** Writes every store's pending changes now. Called on quit; safe to call at any time. */
  static flushAll(): void {
    for (const store of [...unsaved]) store.flush();
  }

  readonly db: Db;
  private readonly dbFile: string;
  private readonly chatDir: string;

  constructor(readonly dataDir: string) {
    Store.flushAll();
    this.dbFile = path.join(dataDir, 'db.json');
    this.chatDir = path.join(dataDir, 'chats');
    fs.mkdirSync(this.chatDir, { recursive: true });
    const existed = fs.existsSync(this.dbFile);
    this.db = { ...defaults(), ...readJson<Partial<Db>>(this.dbFile, {}) };
    // Databases written before the workspace server existed have no sync settings.
    this.db.settings.sync ??= { serverUrl: '' };
    // Entries queued by an earlier version of the app were not encrypted and cannot be sent as they are.
    this.db.outbox = this.db.outbox.filter((e) => typeof e.ciphertext === 'string');
    if (!existed) this.save();
  }

  /**
   * Marks the database changed. Changes made in the same turn of the event loop are written to
   * disk together, once, right after it, instead of one whole-file write per call.
   */
  save(): void {
    if (unsaved.has(this)) return;
    unsaved.add(this);
    setImmediate(() => this.flush());
  }

  /** Writes pending changes now, if there are any. */
  flush(): void {
    if (!unsaved.delete(this)) return;
    atomicWrite(this.dbFile, JSON.stringify(this.db));
  }

  project(id: string): Project {
    const p = this.db.projects.find((x) => x.id === id);
    if (!p) throw new Error(`Project not found: ${id}`);
    return p;
  }

  chatMeta(id: string): ChatMeta {
    const c = this.db.chats.find((x) => x.id === id);
    if (!c) throw new Error(`Chat not found: ${id}`);
    return c;
  }

  loadChat(id: string): Chat {
    const meta = this.chatMeta(id);
    const body = readJson<{ turns: Chat['turns'] }>(path.join(this.chatDir, `${id}.json`), { turns: [] });
    return { ...meta, turns: body.turns };
  }

  /** Delete a conversation's turns from disk. Its listing is removed by the caller. */
  removeChatFile(id: string): void {
    fs.rmSync(path.join(this.chatDir, `${id}.json`), { force: true });
  }

  saveChat(chat: Chat): void {
    const meta = this.chatMeta(chat.id);
    meta.title = chat.title;
    atomicWrite(path.join(this.chatDir, `${chat.id}.json`), JSON.stringify({ turns: chat.turns }));
    this.save();
  }
}
