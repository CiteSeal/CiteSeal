import fs from 'node:fs';
import path from 'node:path';
import type {
  Chat, ChatMeta, Connection, EvidenceRecord, Finding, Project, Settings, Workspace,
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
  /** Identifies this installation in audit events sent to a workspace server. */
  deviceId: string;
  /** Audit events waiting to be accepted by the workspace server. */
  outbox: OutboxEvent[];
  /** Evidence record ids and conversation ids not yet copied to the workspace server. */
  pendingEvidence: string[];
  dirtyChats: string[];
  /** Which of this user's own cloud connections opens each shared source. */
  sourceConnections: Record<string, string>;
  /** The local workspace as it was before signing in to a server; restored on sign-out. */
  localBackup: { workspace: Workspace; projects: Project[] } | null;
}

export interface OutboxEvent {
  id: string;
  projectId: string | null;
  action: string;
  detail: Record<string, unknown>;
  agent: boolean;
  clientTs: string;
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
        { id: claudeId, name: 'Claude Opus 5.5', kind: 'anthropic', model: 'claude-opus-5-5', effort: 'high', dataPolicy: '' },
      ],
      defaultModelProfileId: claudeId,
      cloud: { dropbox: { clientId: '' }, onedrive: { clientId: '', tenant: 'common' }, box: { clientId: '' } },
      sync: { serverUrl: '', issuer: '', clientId: '' },
    },
    connections: [],
    projects: [],
    findings: [],
    evidence: [],
    chats: [],
    deviceId: newId('dev'),
    outbox: [],
    pendingEvidence: [],
    dirtyChats: [],
    sourceConnections: {},
    localBackup: null,
  };
}

/** Local JSON store. Everything the app persists other than secrets, evidence blobs and the audit log. */
export class Store {
  readonly db: Db;
  private readonly dbFile: string;
  private readonly chatDir: string;

  constructor(readonly dataDir: string) {
    this.dbFile = path.join(dataDir, 'db.json');
    this.chatDir = path.join(dataDir, 'chats');
    fs.mkdirSync(this.chatDir, { recursive: true });
    const existed = fs.existsSync(this.dbFile);
    this.db = { ...defaults(), ...readJson<Partial<Db>>(this.dbFile, {}) };
    // Databases written before the workspace server existed have no sync settings.
    this.db.settings.sync ??= { serverUrl: '', issuer: '', clientId: '' };
    if (!existed) this.save();
  }

  save(): void {
    atomicWrite(this.dbFile, JSON.stringify(this.db, null, 2));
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

  saveChat(chat: Chat): void {
    const meta = this.chatMeta(chat.id);
    meta.title = chat.title;
    atomicWrite(path.join(this.chatDir, `${chat.id}.json`), JSON.stringify({ turns: chat.turns }));
    this.save();
  }
}
