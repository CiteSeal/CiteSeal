import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  TriageReport,
  Annotation,
  Board,
  PassageLink,
  BatchJob,
  Chat,
  FrameGrab,
  ThreadReply,
  ChatMeta,
  CloudEntry,
  Connection,
  EvidenceRecord,
  FileLink,
  TableDismissal,
  FileNote,
  Fact,
  Finding,
  Person,
  Project,
  ReviewCell,
  ReviewTable,
  Settings,
  Workspace,
} from '../shared/types';
import { newId, readJson, sha256Hex } from './util';

/** Where this computer's own account found a shared folder (`root`), or why it could not (`problem`). */
export interface SourcePlace {
  connectionId: string;
  /** The anchor it looked for, as `anchorKey` writes it; "" for a folder in no shared folder. */
  anchor: string;
  root?: CloudEntry;
  problem?: string;
  /** When it last failed to look, so a folder out of reach is not asked for on every refresh. */
  triedAt?: number;
}

/**
 * Lists kept one row per item, by the field that identifies it, so a change writes only the items
 * that changed. Everything else (the workspace, settings, cross-checks, sync bookkeeping) is a row of
 * its own, written when it changes.
 */
const ROWS: Partial<Record<keyof Db, string>> = {
  connections: 'id',
  projects: 'id',
  findings: 'id',
  facts: 'id',
  people: 'id',
  reviewTables: 'id',
  reviewCells: 'id',
  evidence: 'id',
  chats: 'id',
  fileNotes: 'key',
  fileLinks: 'id',
  tableDismissals: 'id',
  annotations: 'id',
  passageLinks: 'id',
  boards: 'id',
  frameGrabs: 'id',
  threadReplies: 'id',
  batchJobs: 'id',
  outbox: 'id',
  devices: 'id',
};

export interface Db {
  workspace: Workspace;
  settings: Settings;
  connections: Connection[];
  projects: Project[];
  findings: Finding[];
  /** The dated events of each project's chronology. */
  facts: Fact[];
  /** Who's who: each project's people and organizations. */
  people: Person[];
  /** Each project's review tables: documents as rows, questions as columns. */
  reviewTables: ReviewTable[];
  /** The answers in them, one per document and question. */
  reviewCells: ReviewCell[];
  evidence: EvidenceRecord[];
  chats: ChatMeta[];
  fileNotes: FileNote[];
  fileLinks: FileLink[];
  /** Tables a person said are not tables, one row each (see `TableDismissal`). */
  tableDismissals: TableDismissal[];
  annotations: Annotation[];
  /** Highlighted passages linked to each other. */
  passageLinks: PassageLink[];
  /** Each project's boards of highlights and notes. */
  boards: Board[];
  frameGrabs: FrameGrab[];
  /** Replies in the threads under highlights and captured frames. */
  threadReplies: ThreadReply[];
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
  /**
   * Where this computer's own account finds each shared cloud folder that is kept at a place of each member's own
   * (Dropbox), by source: which connection looked, for which anchor, and the folder found or why it was not.
   */
  sourceRoots: Record<string, SourcePlace>;
  /** The local workspace as it was before signing in to a server; restored on sign-out. */
  localBackup: { workspace: Workspace; projects: Project[] } | null;
  /** The highest point number given on each document (evidence id), so a removed point's number is never given again. */
  pointsUsed: Record<string, number>;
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
    facts: [],
    people: [],
    reviewTables: [],
    reviewCells: [],
    evidence: [],
    chats: [],
    fileNotes: [],
    fileLinks: [],
    tableDismissals: [],
    annotations: [],
    passageLinks: [],
    boards: [],
    frameGrabs: [],
    threadReplies: [],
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
    sourceRoots: {},
    localBackup: null,
    pointsUsed: {},
  };
}

/**
 * Review tables were first kept with documents (evidence ids) as rows; rows are now files, by key, so a file can be a
 * row before it is opened. Tables and cells of the first kind are turned into the second when they are read.
 */
export function upgradeReviewTables(db: Pick<Db, 'reviewTables' | 'reviewCells' | 'evidence'>): void {
  const rowOf = (evidenceId: string) => {
    let rec = db.evidence.find((e) => e.id === evidenceId);
    for (let i = 0; i < 20 && rec?.derivedFrom?.evidenceId; i++) {
      const parent = db.evidence.find((e) => e.id === rec!.derivedFrom!.evidenceId);
      if (!parent) break;
      rec = parent;
    }
    return rec
      ? {
          key: `${rec.sourceId}:${rec.fileRef}`,
          sourceId: rec.sourceId,
          fileRef: rec.fileRef,
          name: rec.name,
          path: rec.path,
        }
      : null;
  };
  for (const t of db.reviewTables) {
    if (!t.rows.some((r) => typeof r === 'string')) continue;
    const seen = new Set<string>();
    t.rows = (t.rows as unknown as (string | ReviewTable['rows'][number])[]).flatMap((r) => {
      const row = typeof r === 'string' ? rowOf(r) : r;
      if (!row || seen.has(row.key)) return [];
      seen.add(row.key);
      return [row];
    });
  }
  for (const c of db.reviewCells) {
    if (c.rowKey) continue;
    const row = rowOf(c.evidenceId);
    if (row) c.rowKey = row.key;
  }
  db.reviewCells = db.reviewCells.filter((c) => c.rowKey);
}

/**
 * The fingerprint of a turn's JSON, by the turn itself, so that a turn already written is not written out and
 * fingerprinted again on every save. It rests on a turn not being changed once it is in a session, which holds
 * throughout: a session grows by new turns, and a changed turn is put in as a new object. Turns are frozen when
 * they are saved or loaded, so that code which changes one in place fails where it does so, not silently on save.
 */
const turnHash = new WeakMap<object, string>();

/** Stores with changes not yet on disk. Written together on quit, and before another store reads the same folder. */
const unsaved = new Set<Store>();

/**
 * The local database: everything the app keeps other than secrets, evidence blobs and the audit log,
 * in one SQLite file (citeseal.db). It is read whole into `db` when the app starts and used from
 * memory; changes are written back as rows, only those that changed, in one transaction. A db.json
 * from an earlier version is imported once and kept beside it, renamed.
 *
 * Sessions are the exception to "read whole": their turns are large, so each is a row of its own
 * (`turn`), read when a session is opened and written as it grows.
 */
export class Store {
  /** Writes every store's pending changes now. Called on quit; safe to call at any time. */
  static flushAll(): void {
    for (const store of [...unsaved]) store.flush();
  }

  readonly db: Db;
  private readonly sql: DatabaseSync;
  /** Where earlier versions kept each session's turns, one file a session. Read once, to bring them in. */
  private readonly chatDir: string;
  /** The fingerprint of each turn of a session as last written, in order, to tell which have changed. */
  private readonly turnsWritten = new Map<string, string[]>();
  /** What each row last held on disk, to tell which have changed: "<table>\u0000<id>" -> JSON. */
  private readonly written = new Map<string, string>();
  /** The order of each list as last written, so a reordering is saved too. */
  private readonly order = new Map<string, string>();

  /**
   * The database itself, for the parts of the app that keep tables of their own in it, such as the full-text index
   * (`fullText.ts`). They create and use their own tables; the rows this class keeps are not theirs to touch.
   */
  database(): DatabaseSync {
    return this.sql;
  }

  constructor(readonly dataDir: string) {
    Store.flushAll();
    this.chatDir = path.join(dataDir, 'chats');
    const file = path.join(dataDir, 'citeseal.db');
    const legacy = path.join(dataDir, 'db.json');
    const fresh = !fs.existsSync(file);
    this.sql = new DatabaseSync(file);
    // WAL lets a second copy of the app read while this one writes; a busy wait rides out its writes.
    // secure_delete: a deleted session's text is overwritten in the file, not left in pages marked free.
    this.sql
      .exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS item (kind TEXT NOT NULL, id TEXT NOT NULL, pos INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (kind, id));
      CREATE TABLE IF NOT EXISTS value (key TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS turn (chat TEXT NOT NULL, pos INTEGER NOT NULL, hash TEXT NOT NULL, json TEXT NOT NULL, role TEXT, PRIMARY KEY (chat, pos)) WITHOUT ROWID;`);
    // The table was first made without the role: add it, and fill it in from each turn.
    if (!(this.sql.prepare('PRAGMA table_info(turn)').all() as { name: string }[]).some((c) => c.name === 'role')) {
      this.sql.exec(`ALTER TABLE turn ADD COLUMN role TEXT; UPDATE turn SET role = json_extract(json, '$.role');`);
    }
    // Finds a session's summaries without reading its turns.
    this.sql.exec('CREATE INDEX IF NOT EXISTS turn_role ON turn (chat, role, pos);');
    let loaded: Partial<Db>;
    let imported = false;
    if (fresh && fs.existsSync(legacy)) {
      loaded = readJson<Partial<Db>>(legacy, {});
      imported = true;
    } else {
      loaded = this.read();
    }
    this.db = { ...defaults(), ...loaded };
    // Databases written before the workspace server existed have no sync settings.
    this.db.settings.sync ??= { serverUrl: '' };
    // Entries queued by an earlier version of the app were not encrypted and cannot be sent as they are.
    this.db.outbox = this.db.outbox.filter((e) => typeof e.ciphertext === 'string');
    upgradeReviewTables(this.db);
    if (fresh) {
      this.flushNow();
      // Kept, not deleted: the earlier version's file stays beside the new one, under a name nothing reads.
      if (imported)
        fs.renameSync(legacy, path.join(dataDir, `db.json.imported-${new Date().toISOString().slice(0, 10)}`));
    }
    this.importChatFiles();
  }

  /**
   * Brings in the sessions an earlier version kept as chats/<id>.json. Each file is removed once its turns
   * are in the database: a second copy would outlive the session if it were deleted later. A file that
   * belongs to no listed session, or cannot be read, is left where it is.
   */
  private importChatFiles(): void {
    if (!fs.existsSync(this.chatDir)) return;
    for (const chat of this.db.chats) {
      const file = path.join(this.chatDir, `${chat.id}.json`);
      if (!fs.existsSync(file)) continue;
      try {
        const { turns } = readJson<{ turns?: Chat['turns'] }>(file, {});
        // Rows already there are newer than the file: a copy of the app that stopped between writing and removing.
        if (Array.isArray(turns) && this.turnHashes(chat.id).length === 0) this.writeTurns(chat.id, turns);
        fs.rmSync(file, { force: true });
      } catch (err) {
        console.warn('[store] session file not imported', file, err);
      }
    }
    try {
      fs.rmdirSync(this.chatDir);
    } catch {
      /* not empty: files this version does not know */
    }
  }

  /**
   * What a session's turns are, as one string of their fingerprints, read without the turns: it changes when any
   * turn is added, replaced or removed. For keeping what is worked out from a session until the session changes.
   */
  turnsVersion(chatId: string): string {
    return this.turnHashes(chatId).join('');
  }

  private turnHashes(chatId: string): string[] {
    let hashes = this.turnsWritten.get(chatId);
    if (!hashes) {
      hashes = (
        this.sql.prepare('SELECT hash FROM turn WHERE chat = ? ORDER BY pos').all(chatId) as { hash: string }[]
      ).map((r) => r.hash);
      this.turnsWritten.set(chatId, hashes);
    }
    return hashes;
  }

  /**
   * Writes a session's turns: only those that differ from what is stored, which for a session that is
   * growing is the new ones at its end. Turns no longer there are removed.
   */
  private writeTurns(chatId: string, turns: Chat['turns']): void {
    const before = this.turnHashes(chatId);
    const changed: { pos: number; hash: string; json: string; role: string }[] = [];
    const hashes = turns.map((t, pos) => {
      let hash = turnHash.get(t);
      // Only a turn not seen before, or one that is not what is stored at its place, is written out as JSON.
      if (hash === undefined || hash !== before[pos]) {
        const json = JSON.stringify(t);
        hash = sha256Hex(json);
        turnHash.set(Object.freeze(t), hash);
        if (hash !== before[pos]) changed.push({ pos, hash, json, role: t.role });
      }
      return hash;
    });
    if (changed.length === 0 && before.length === hashes.length) return;
    const put = this.sql.prepare(
      'INSERT INTO turn (chat, pos, hash, json, role) VALUES (?, ?, ?, ?, ?) ON CONFLICT (chat, pos) DO UPDATE SET hash = excluded.hash, json = excluded.json, role = excluded.role',
    );
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      for (const r of changed) put.run(chatId, r.pos, r.hash, r.json, r.role);
      if (before.length > hashes.length)
        this.sql.prepare('DELETE FROM turn WHERE chat = ? AND pos >= ?').run(chatId, hashes.length);
      this.sql.exec('COMMIT');
    } catch (err) {
      this.sql.exec('ROLLBACK');
      throw err;
    }
    this.turnsWritten.set(chatId, hashes);
  }

  /** Turns as they are stored, each known by its fingerprint from here on. */
  private readTurns(sql: string, ...args: (string | number)[]): Chat['turns'] {
    return (this.sql.prepare(sql).all(...args) as { hash: string; json: string }[]).map((r) => {
      const turn = Object.freeze(JSON.parse(r.json) as Chat['turns'][number]);
      turnHash.set(turn, r.hash);
      return turn;
    });
  }

  /**
   * The part of a session that came before its latest summary, which the model is no longer sent, read without
   * the rest. Null when the session has never been summarized.
   */
  turnsBeforeSummary(id: string): Chat['turns'] | null {
    const cut = (
      this.sql.prepare("SELECT MAX(pos) AS pos FROM turn WHERE chat = ? AND role = 'summary'").get(id) as {
        pos: number | null;
      }
    ).pos;
    return cut === null
      ? null
      : this.readTurns('SELECT hash, json FROM turn WHERE chat = ? AND pos < ? ORDER BY pos', id, cut);
  }

  private read(): Partial<Db> {
    const out: Record<string, unknown> = {};
    for (const r of this.sql.prepare('SELECT key, json FROM value').all() as { key: string; json: string }[]) {
      out[r.key] = JSON.parse(r.json);
      this.written.set(`\u0000${r.key}`, r.json);
    }
    for (const kind of Object.keys(ROWS)) {
      const rows = this.sql.prepare('SELECT id, json FROM item WHERE kind = ? ORDER BY pos').all(kind) as {
        id: string;
        json: string;
      }[];
      out[kind] = rows.map((r) => {
        this.written.set(`${kind}\u0000${r.id}`, r.json);
        return JSON.parse(r.json);
      });
      this.order.set(kind, rows.map((r) => r.id).join('\u0000'));
    }
    return out as Partial<Db>;
  }

  /**
   * Marks the database changed. Changes made in the same turn of the event loop are written to
   * disk together, once, right after it.
   */
  /**
   * What was last found out and can be found out again, kept so the app need not wait for it after it starts: a
   * project's folder listing. Apart from the workspace's records: written at once, never part of `db`.
   */
  kept<T>(key: string): T | null {
    const row = this.sql.prepare('SELECT json FROM kept WHERE key = ?').get(key) as { json: string } | undefined;
    try {
      return row ? (JSON.parse(row.json) as T) : null;
    } catch {
      return null;
    }
  }

  keep(key: string, value: unknown): void {
    if (value === null || value === undefined) this.sql.prepare('DELETE FROM kept WHERE key = ?').run(key);
    else
      this.sql
        .prepare('INSERT INTO kept (key, json) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET json = excluded.json')
        .run(key, JSON.stringify(value));
  }

  save(): void {
    if (unsaved.has(this)) return;
    unsaved.add(this);
    setImmediate(() => this.flush());
  }

  /** Writes pending changes now, if there are any. */
  flush(): void {
    if (!unsaved.delete(this)) return;
    this.flushNow();
  }

  /** Write what differs from disk: changed and new rows, removed rows, and a list's new order. */
  private flushNow(): void {
    const upsertItem = this.sql.prepare(
      'INSERT INTO item (kind, id, pos, json) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET pos = excluded.pos, json = excluded.json',
    );
    const movePos = this.sql.prepare('UPDATE item SET pos = ? WHERE kind = ? AND id = ?');
    const dropItem = this.sql.prepare('DELETE FROM item WHERE kind = ? AND id = ?');
    const upsertValue = this.sql.prepare(
      'INSERT INTO value (key, json) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET json = excluded.json',
    );
    const dropValue = this.sql.prepare('DELETE FROM value WHERE key = ?');
    const db = this.db as unknown as Record<string, unknown>;
    const done = new Map<string, string | null>();
    const orders = new Map<string, string>();
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      for (const [key, value] of Object.entries(db)) {
        const field = (ROWS as Record<string, string>)[key];
        if (field && Array.isArray(value)) {
          const ids = value.map((x) => String((x as Record<string, unknown>)[field]));
          const ordered = ids.join('\u0000');
          const moved = ordered !== this.order.get(key);
          const seen = new Set<string>();
          value.forEach((x, i) => {
            const id = ids[i];
            seen.add(id);
            const k = `${key}\u0000${id}`;
            const json = JSON.stringify(x);
            if (this.written.get(k) !== json) {
              upsertItem.run(key, id, i, json);
              done.set(k, json);
            } else if (moved) {
              movePos.run(i, key, id);
            }
          });
          for (const k of this.written.keys()) {
            if (!k.startsWith(`${key}\u0000`)) continue;
            const id = k.slice(key.length + 1);
            if (!seen.has(id)) {
              dropItem.run(key, id);
              done.set(k, null);
            }
          }
          if (moved) orders.set(key, ordered);
          continue;
        }
        const k = `\u0000${key}`;
        const json = JSON.stringify(value ?? null);
        if (this.written.get(k) !== json) {
          upsertValue.run(key, json);
          done.set(k, json);
        }
      }
      for (const k of this.written.keys()) {
        if (k.startsWith('\u0000') && !(k.slice(1) in db)) {
          dropValue.run(k.slice(1));
          done.set(k, null);
        }
      }
      this.sql.exec('COMMIT');
    } catch (err) {
      this.sql.exec('ROLLBACK');
      throw err;
    }
    for (const [k, json] of done) {
      if (json === null) this.written.delete(k);
      else this.written.set(k, json);
    }
    for (const [key, ordered] of orders) this.order.set(key, ordered);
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
    return { ...meta, turns: this.readTurns('SELECT hash, json FROM turn WHERE chat = ? ORDER BY pos', id) };
  }

  /** Delete a conversation's turns from disk. Its listing is removed by the caller. */
  removeChatTurns(id: string): void {
    this.sql.prepare('DELETE FROM turn WHERE chat = ?').run(id);
    this.turnsWritten.delete(id);
    // A file an earlier version left, if it was never brought in.
    fs.rmSync(path.join(this.chatDir, `${id}.json`), { force: true });
  }

  saveChat(chat: Chat): void {
    const meta = this.chatMeta(chat.id);
    meta.title = chat.title;
    this.writeTurns(chat.id, chat.turns);
    this.save();
  }
}
