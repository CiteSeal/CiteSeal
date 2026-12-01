import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentEvent, Annotation, AuditEntry, Chat, ChatMeta, Computer, EvidenceRecord, FileLink, FileNote, Finding, FrameGrab, Member, Project, Role, Source, TriageReport,
} from '../shared/types';
import type { AuditLog } from './audit';
import {
  chainHash, decrypt, deviceIdOf, encrypt, entrySigningInput, GENESIS_HASH, newProjectKey, sha256Hex, sign, unwrapKey, verificationCode,
  verify, wrapKey, wrapSigningInput,
} from './e2e';
import type { SecretStore } from './secrets';
import type { Store } from './store';
import { createSharedChats } from './sharedChats';
import { type SyncClient, SyncHttpError } from './sync';
import { newId } from './util';

/**
 * Shared projects. A shared project is an ordinary local project whose audit
 * log is also published, encrypted, to the workspace server, and into which
 * teammates' published entries are replayed. The server cannot read any of
 * it: every entry and conversation is encrypted with the project's key, which
 * only members' computers hold.
 *
 * Entries that change what the team sees (a finding, an evidence record, the
 * project's name or folders) carry that object with them, so replaying the
 * log rebuilds the same findings and evidence list on every computer.
 */

interface RemoteMember extends Member { devices: { id: string; signPub: string; dhPub: string; createdAt: string }[] }
interface RemoteProject {
  id: string; createdBy: string; createdAt: string; memberIds: string[];
  key: { wrapped: string; wrappedBy: string; sig: string } | null;
  devicesWithKey: string[]; headSeq: number;
}
interface RemoteEntry {
  seq: number; id: string; deviceId: string; memberId: string; ciphertext: string; sig: string; receivedAt: string; prevHash: string; hash: string;
}
/** One line of a project's replicated log as kept on this computer: the server's chain fields plus the decrypted entry. */
export interface ReplicaLine {
  seq: number; id: string; deviceId: string; memberId: string; receivedAt: string; prevHash: string; hash: string; cipherSha: string; sig: string;
  entry: { ts: string; actor: string; action: string; detail: Record<string, unknown> };
  /** What the entry changed for the team, kept so the project can be rebuilt from this file alone. */
  attach?: Attachment;
}
interface Attachment {
  project?: { name: string; description: string; createdAt: string; createdBy: string; sources: Omit<Source, 'connectionId'>[] };
  evidence?: EvidenceRecord;
  finding?: Finding;
  fileNote?: FileNote;
  fileLink?: FileLink;
  fileLinkRemoved?: string;
  annotation?: Annotation;
  annotationRemoved?: string;
  frameGrab?: FrameGrab;
  frameGrabRemoved?: string;
  crossCheck?: TriageReport;
}
interface Payload { v: 1; entry: ReplicaLine['entry']; attach?: Attachment }

const keyName = (projectId: string) => `sync:pk:${projectId}`;
const wrapContext = (projectId: string, deviceId: string) => `wrap|${projectId}|${deviceId}`;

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

export interface ShareDeps {
  store: Store;
  secrets: SecretStore;
  audit: AuditLog;
  sync: SyncClient;
  /** Which of this user's own cloud connections opens a shared source. */
  resolveConnection(sourceId: string, provider: Source['provider']): string;
  /** Remove a project and what is kept for it from this computer's store. */
  forgetProject?(projectId: string): void;
}

export function createShare(deps: ShareDeps) {
  const { store, secrets, audit, sync } = deps;
  const db = store.db;
  const dir = path.join(store.dataDir, 'shared');
  fs.mkdirSync(dir, { recursive: true });
  const replicaFile = (projectId: string) => path.join(dir, `${projectId.replace(/[^\w-]/g, '_')}.jsonl`);

  // One network task at a time, so entries are sent and fetched in a single well-defined order.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  const projectKey = (projectId: string): Buffer | null => {
    const raw = secrets.get(keyName(projectId));
    return raw ? Buffer.from(raw, 'base64') : null;
  };
  const isShared = (projectId: string | null): projectId is string => Boolean(projectId) && sync.signedIn && projectKey(projectId!) !== null;

  // ---------- computers and trust ----------

  const codeOf = (d: { signPub: string; dhPub: string }) => verificationCode(d.signPub, d.dhPub);
  const isVerified = (d: { id: string; signPub: string; dhPub: string }) =>
    // The id is derived from the keys, so a server cannot attach different keys to a known computer.
    deviceIdOf(d.signPub, d.dhPub) === d.id && (d.id === sync.deviceId || db.verified[d.id] === codeOf(d));

  const computers = (): Computer[] => db.devices.map((d) => ({
    deviceId: d.id, memberId: d.memberId, memberName: db.workspace.members.find((m) => m.id === d.memberId)?.name ?? d.memberId,
    code: codeOf(d), verified: isVerified(d), thisComputer: d.id === sync.deviceId, addedAt: d.createdAt,
  }));

  const wrapFor = (projectId: string, key: Buffer, device: { id: string; dhPub: string }) => {
    const wrapped = wrapKey(key, device.dhPub, wrapContext(projectId, device.id));
    return { deviceId: device.id, wrapped, sig: sign(sync.keys(), wrapSigningInput(projectId, device.id, wrapped)) };
  };

  /** Keys for every verified computer of these members. Members with a computer that is not verified are named. */
  const keysFor = (projectId: string, key: Buffer, memberIds: string[], skip: Set<string> = new Set()) => {
    const keys: ReturnType<typeof wrapFor>[] = [];
    const unverified: string[] = [];
    for (const d of db.devices.filter((x) => memberIds.includes(x.memberId) && !skip.has(x.id))) {
      if (isVerified(d)) keys.push(wrapFor(projectId, key, d));
      else unverified.push(d.memberId);
    }
    return { keys, unverified: [...new Set(unverified)] };
  };

  // ---------- publishing ----------

  const attachmentFor = (entry: AuditEntry): Attachment | undefined => {
    const d = entry.detail as { evidenceId?: string; findingId?: string; key?: string; linkId?: string };
    const ann = entry.detail as { annotationId?: string };
    if (entry.action === 'annotation.save') {
      const annotation = db.annotations.find((a) => a.id === ann.annotationId);
      return annotation ? { annotation } : undefined;
    }
    if (entry.action === 'annotation.remove' && ann.annotationId) return { annotationRemoved: ann.annotationId };
    const grab = entry.detail as { grabId?: string };
    if (entry.action === 'frame.capture' || entry.action === 'frame.note') {
      const frameGrab = db.frameGrabs.find((g) => g.id === grab.grabId);
      return frameGrab ? { frameGrab } : undefined;
    }
    if (entry.action === 'frame.remove' && grab.grabId) return { frameGrabRemoved: grab.grabId };
    if (entry.action === 'crosscheck.run') {
      const crossCheck = entry.projectId ? db.crossChecks[entry.projectId] : undefined;
      return crossCheck ? { crossCheck } : undefined;
    }
    if (entry.action === 'file.label') {
      const fileNote = db.fileNotes.find((n) => n.projectId === entry.projectId && n.key === d.key);
      return fileNote ? { fileNote } : undefined;
    }
    if (entry.action === 'file.link') {
      const fileLink = db.fileLinks.find((l) => l.id === d.linkId);
      return fileLink ? { fileLink } : undefined;
    }
    if (entry.action === 'file.unlink' && d.linkId) return { fileLinkRemoved: d.linkId };
    if (/^(project|source)\./.test(entry.action)) {
      const p = db.projects.find((x) => x.id === entry.projectId);
      if (!p) return undefined;
      return {
        project: {
          name: p.name, description: p.description, createdAt: p.createdAt, createdBy: p.createdBy,
          // Which account opens a folder is each person's own; the folder itself is shared.
          sources: p.sources.filter((s) => s.provider !== 'local').map(({ connectionId: _mine, ...rest }) => rest),
        },
      };
    }
    if (entry.action === 'evidence.acquire' || entry.action === 'evidence.derive') {
      const evidence = db.evidence.find((e) => e.id === d.evidenceId);
      return evidence ? { evidence } : undefined;
    }
    if (entry.action === 'finding.record' || entry.action === 'finding.review') {
      const finding = db.findings.find((f) => f.id === d.findingId);
      return finding ? { finding } : undefined;
    }
    return undefined;
  };

  /** Encrypt a local audit entry for its project and queue it. Called for every entry as it is written. */
  const enqueue = (entry: AuditEntry): void => {
    if (!isShared(entry.projectId)) return;
    const projectId = entry.projectId;
    const id = `${sync.deviceId}-${entry.seq}`;
    const attach = attachmentFor(entry);
    const payload: Payload = { v: 1, entry: { ts: entry.ts, actor: entry.actor, action: entry.action, detail: entry.detail }, ...(attach ? { attach } : {}) };
    const ciphertext = encrypt(projectKey(projectId)!, JSON.stringify(payload), `entry|${projectId}|${id}`);
    db.outbox.push({ id, projectId, ciphertext, sig: sign(sync.keys(), entrySigningInput(projectId, id, ciphertext)) });
    store.save();
    void flush().catch(() => { /* offline: kept in the queue */ });
  };

  /** How many entries one request may carry. A server that says nothing about it takes 100 (older ones refuse more than 200). */
  let perRequest = 100;
  /** Servers refuse a request body over 25,000,000 bytes; one entry may be 400,000 characters. */
  const BATCH_BYTES = 20_000_000;
  const setBatchLimit = (n: number | undefined): void => { perRequest = n && n > 0 ? Math.min(n, 500) : 100; };

  const flushOnce = async (): Promise<void> => {
    while (sync.signedIn && db.outbox.length > 0) {
      const projectId = db.outbox[0].projectId;
      const batch: typeof db.outbox = [];
      let bytes = 0;
      for (const e of db.outbox) {
        if (e.projectId !== projectId) continue;
        const size = e.ciphertext.length + e.sig.length + e.id.length + 64;
        if (batch.length >= perRequest || (batch.length > 0 && bytes + size > BATCH_BYTES)) break;
        batch.push(e);
        bytes += size;
      }
      try {
        await sync.request('POST', `/projects/${projectId}/entries`, { entries: batch.map(({ id, ciphertext, sig }) => ({ id, ciphertext, sig })) });
      } catch (err) {
        // Offline, or a server fault: keep the queue. A plain refusal (no longer a member of the
        // project, say) will not improve on retry, so those entries are set aside and noted locally.
        if (!(err instanceof SyncHttpError) || err.status === 401 || err.status >= 500) throw err;
        audit.append({ actor: 'system', projectId: null, action: 'app.sync_rejected', detail: { projectId, entries: batch.length, status: err.status, reason: err.message } });
      }
      const sent = new Set(batch.map((e) => e.id));
      db.outbox = db.outbox.filter((e) => !sent.has(e.id));
      store.save();
    }
  };
  const flush = () => serial(flushOnce);

  // ---------- replaying ----------

  const readReplica = (projectId: string): ReplicaLine[] => {
    const file = replicaFile(projectId);
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as ReplicaLine);
  };

  const roleOf = (memberId: string): Role | null => db.workspace.members.find((m) => m.id === memberId)?.role ?? null;

  const applyAttachment = (projectId: string, line: ReplicaLine, attach: Attachment): void => {
    // What a viewer's computer publishes is recorded, but it cannot change what the team sees.
    const role = roleOf(line.memberId);
    if (role !== 'owner' && role !== 'reviewer') return;
    if (attach.project) {
      const p = db.projects.find((x) => x.id === projectId);
      if (p) {
        const mine = new Map(p.sources.map((s) => [s.id, s.connectionId]));
        Object.assign(p, {
          name: attach.project.name, description: attach.project.description, createdAt: attach.project.createdAt, createdBy: attach.project.createdBy,
          sources: attach.project.sources.map((s) => ({ ...s, connectionId: mine.get(s.id) || deps.resolveConnection(s.id, s.provider) })),
        });
      }
    }
    if (attach.evidence && attach.evidence.projectId === projectId && !db.evidence.some((e) => e.id === attach.evidence!.id)) {
      db.evidence.push(attach.evidence);
    }
    if (attach.annotation && attach.annotation.projectId === projectId) {
      db.annotations = [...db.annotations.filter((a) => a.id !== attach.annotation!.id), attach.annotation];
    }
    if (attach.annotationRemoved) db.annotations = db.annotations.filter((a) => !(a.projectId === projectId && a.id === attach.annotationRemoved));
    if (attach.frameGrab && attach.frameGrab.projectId === projectId) {
      db.frameGrabs = [...db.frameGrabs.filter((g) => g.id !== attach.frameGrab!.id), attach.frameGrab];
    }
    if (attach.frameGrabRemoved) db.frameGrabs = db.frameGrabs.filter((g) => !(g.projectId === projectId && g.id === attach.frameGrabRemoved));
    if (attach.fileNote && attach.fileNote.projectId === projectId) {
      db.fileNotes = [...db.fileNotes.filter((n) => !(n.projectId === projectId && n.key === attach.fileNote!.key)), attach.fileNote];
    }
    if (attach.fileLink && attach.fileLink.projectId === projectId && !db.fileLinks.some((l) => l.id === attach.fileLink!.id)) {
      db.fileLinks.push(attach.fileLink);
    }
    if (attach.fileLinkRemoved) db.fileLinks = db.fileLinks.filter((l) => !(l.projectId === projectId && l.id === attach.fileLinkRemoved));
    // The newest check wins, whichever computer ran it.
    if (attach.crossCheck && !(db.crossChecks[projectId]?.checkedAt > attach.crossCheck.checkedAt)) {
      db.crossChecks[projectId] = attach.crossCheck;
    }
    if (attach.finding && attach.finding.projectId === projectId) {
      db.findings = [...db.findings.filter((f) => f.id !== attach.finding!.id), attach.finding];
    }
  };

  /** The address the server last saw this computer calling from. */
  let seenFrom: string | null = null;

  /** Fetch a project's new entries, check them, decrypt them, and apply what teammates did. */
  const pull = async (projectId: string, fromOthers?: ReplicaLine[]): Promise<void> => {
    const key = projectKey(projectId);
    if (!key) return;
    for (;;) {
      const head = db.replica[projectId] ?? { seq: 0, hash: GENESIS_HASH };
      const { entries, seenFrom: from } = await sync.request<{ entries: RemoteEntry[]; seenFrom: string | null }>('GET', `/projects/${projectId}/entries?after=${head.seq}&limit=200`);
      seenFrom = from ?? seenFrom;
      if (entries.length === 0) return;
      const lines: ReplicaLine[] = [];
      let prev = head;
      for (const e of entries) {
        // The chain is recomputed here: a server that dropped, reordered or altered an entry is caught.
        if (e.seq !== prev.seq + 1 || e.prevHash !== prev.hash || chainHash(prev.hash, { projectId, ...e }) !== e.hash) {
          throw new Error(`The server's log for this project does not check out at entry ${e.seq}: an entry was changed, dropped or reordered. Nothing after entry ${prev.seq} was accepted.`);
        }
        const author = db.devices.find((d) => d.id === e.deviceId);
        if (author && !verify(author.signPub, entrySigningInput(projectId, e.id, e.ciphertext), e.sig)) {
          throw new Error(`Entry ${e.seq} in the server's log is not signed by the computer it is attributed to.`);
        }
        // Decryption fails unless the entry was made with this project's key and is unaltered.
        const payload = JSON.parse(decrypt(key, e.ciphertext, `entry|${projectId}|${e.id}`).toString('utf8')) as Payload;
        // Who wrote it is what the server authenticated, not what the entry claims.
        const claimed = payload.entry.actor;
        const actor = claimed === 'system' ? 'system' : claimed.startsWith('agent:') ? `agent:${e.memberId}` : e.memberId;
        const line: ReplicaLine = {
          seq: e.seq, id: e.id, deviceId: e.deviceId, memberId: e.memberId, receivedAt: e.receivedAt, prevHash: e.prevHash, hash: e.hash,
          cipherSha: sha256Hex(e.ciphertext), sig: e.sig, entry: { ...payload.entry, actor },
          ...(payload.attach ? { attach: payload.attach } : {}),
        };
        // This computer's own entries were applied when they were made.
        if (e.deviceId !== sync.deviceId && payload.attach) applyAttachment(projectId, line, payload.attach);
        if (e.deviceId !== sync.deviceId) fromOthers?.push(line);
        lines.push(line);
        prev = { seq: e.seq, hash: e.hash };
      }
      fs.appendFileSync(replicaFile(projectId), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
      db.replica[projectId] = prev;
      store.save();
      if (entries.length < 200) return;
    }
  };

  /**
   * Rebuild a project's name, folders, findings and evidence records from the copy of its log kept
   * here. Needed when the project is not in the local store although its log is: after
   * disconnecting and joining again, for instance. Every entry counts, this computer's own included.
   */
  const rebuild = (projectId: string): void => {
    for (const line of readReplica(projectId)) if (line.attach) applyAttachment(projectId, line, line.attach);
  };

  /** A project's log as the team sees it: the replicated entries, then this computer's entries still waiting to be sent. */
  const log = (projectId: string): AuditEntry[] => {
    const replica = readReplica(projectId);
    const have = new Set(replica.map((l) => l.id));
    const fromServer: AuditEntry[] = replica.map((l) => ({
      seq: l.seq, ts: l.entry.ts, actor: l.entry.actor, projectId, action: l.entry.action, detail: l.entry.detail, prevHash: l.prevHash, hash: l.hash,
    }));
    const queued = new Set(db.outbox.map((o) => o.id));
    const waiting = audit.readAll().filter((e) => e.projectId === projectId && !have.has(`${sync.deviceId}-${e.seq}`) && queued.has(`${sync.deviceId}-${e.seq}`));
    return [...fromServer, ...waiting.map((e) => ({ ...e, seq: 0 }))];
  };

  /** Recheck every stored replica against its chain. */
  const verifyReplicas = (): { ok: boolean; count: number; reason?: string } => {
    let count = 0;
    for (const p of db.projects) {
      let prev = { seq: 0, hash: GENESIS_HASH };
      for (const l of readReplica(p.id)) {
        if (l.seq !== prev.seq + 1 || l.prevHash !== prev.hash || chainHash(prev.hash, { projectId: p.id, ...l }) !== l.hash) {
          return { ok: false, count, reason: `The shared log of "${p.name}" breaks at entry ${l.seq}.` };
        }
        prev = { seq: l.seq, hash: l.hash };
        count += 1;
      }
    }
    return { ok: true, count };
  };

  // ---------- the server's view of the team ----------

  // Members and projects in one answer, where the server offers it (GET /sync), and nothing at all
  // when neither has changed since the answer this computer already has. A server without it is
  // asked for the two lists separately, as before.
  let team: { server: string; etag: string | null; members: RemoteMember[]; remote: RemoteProject[] } | null = null;
  let noSyncAt: string | null = null;
  const teamNow = async (): Promise<{ members: RemoteMember[]; remote: RemoteProject[] }> => {
    const server = sync.session!.serverUrl;
    if (team?.server !== server) team = null;
    if (noSyncAt !== server) {
      try {
        const answer = await sync.requestIfChanged<{ members: RemoteMember[]; projects: RemoteProject[] }>('/sync', team?.etag ?? null);
        if (!answer.changed) return team!;
        team = { server, etag: answer.etag, members: answer.value.members, remote: answer.value.projects };
        return team;
      } catch (err) {
        if (!(err instanceof SyncHttpError) || err.status !== 404) throw err;
        noSyncAt = server;
      }
    }
    return { members: await sync.request<RemoteMember[]>('GET', '/members'), remote: await sync.request<RemoteProject[]>('GET', '/projects') };
  };

  /** Bring members, computers, projects, keys and logs up to date. Throws when the server cannot be reached. */
  /** What the last refresh was doing, in words, so a failure can say where it stopped. */
  let step = '';
  const refreshOnce = async (): Promise<void> => {
    const session = sync.session;
    if (!session) return;
    step = 'fetching the team and its projects';
    const { members, remote } = await teamNow();
    step = 'reading the team and its projects';
    db.workspace.members = members.map(({ devices: _d, ...m }) => m);
    db.workspace.currentMemberId = session.memberId;
    db.workspace.name = session.team;
    db.devices = members.flatMap((m) => m.devices.map((d) => ({ ...d, memberId: m.id })));

    const projects: Project[] = [];
    for (const r of remote) {
      const existing = db.projects.find((p) => p.id === r.id);
      let keyState: Project['keyState'] = 'waiting';
      if (r.key && !projectKey(r.id)) {
        const from = db.devices.find((d) => d.id === r.key!.wrappedBy);
        // The key must come signed by a computer that is in the team, addressed to this computer.
        if (from && verify(from.signPub, wrapSigningInput(r.id, sync.deviceId, r.key.wrapped), r.key.sig)) {
          try {
            secrets.set(keyName(r.id), unwrapKey(r.key.wrapped, sync.keys(), wrapContext(r.id, sync.deviceId)).toString('base64'));
            db.keyFrom[r.id] = from.id;
          } catch (err) { console.debug(`[share] project ${r.id} key not usable here: stays waiting`, err); }
        }
      }
      if (projectKey(r.id)) {
        const from = db.devices.find((d) => d.id === db.keyFrom[r.id]);
        keyState = !from || isVerified(from) ? 'ok' : 'unverified';
      }
      const from = db.devices.find((d) => d.id === db.keyFrom[r.id]);
      projects.push({
        id: r.id, name: existing?.name ?? 'Shared project', description: existing?.description ?? '',
        createdAt: existing?.createdAt ?? r.createdAt, createdBy: existing?.createdBy ?? r.createdBy, memberIds: r.memberIds,
        sources: existing?.sources ?? [], keyState,
        ...(from ? { keyFrom: db.workspace.members.find((m) => m.id === from.memberId)?.name ?? from.memberId } : {}),
      });
    }
    const known = new Set(db.projects.map((p) => p.id));
    // A project the server no longer lists was deleted, or this person was taken off it: nothing of it stays here.
    const listed = new Set(projects.map((p) => p.id));
    for (const id of known) {
      if (listed.has(id)) continue;
      forgetLocally(id);
      deps.forgetProject?.(id);
    }
    db.projects = projects;
    step = 'rebuilding a project from the copy of its log on this computer';
    for (const p of projects) if (!known.has(p.id) && projectKey(p.id)) rebuild(p.id);
    store.save();

    step = 'sending what was done on this computer';
    await flushOnce();
    for (const r of remote) {
      const key = projectKey(r.id);
      if (!key) continue;
      step = `fetching the log of "${db.projects.find((p) => p.id === r.id)?.name ?? r.id}"`;
      // The project list says how far each log has got, so a log that has not moved is not asked for.
      if (r.headSeq > (db.replica[r.id]?.seq ?? 0)) await pull(r.id);
      // Pass the key on to teammates' verified computers that do not have it yet (a new laptop, say).
      const { keys } = keysFor(r.id, key, r.memberIds, new Set(r.devicesWithKey));
      if (keys.length > 0) await sync.request('POST', `/projects/${r.id}/keys`, { keys }).catch((err) => console.warn(`[share] passing the key for project ${r.id} on failed`, err));
    }
    step = 'sending sessions';
    await flushChatsOnce();
    store.save();
    step = 'opening the live connection';
    syncListeners();
    step = '';
  };
  const refresh = () => serial(refreshOnce);

  // ---------- projects ----------

  /** Register a new shared project with a fresh key. The caller then creates it locally and its first entry is published. */
  const createProject = async (): Promise<string> => {
    const id = newId('proj');
    const key = newProjectKey();
    const me = sync.session!.memberId;
    const { keys } = keysFor(id, key, [me]);
    await serial(() => sync.request('POST', '/projects', { id, keys }));
    secrets.set(keyName(id), key.toString('base64'));
    db.keyFrom[id] = sync.deviceId;
    store.save();
    return id;
  };

  /**
   * Register a project from this computer with the server under the id it already has, with a fresh
   * key wrapped for this computer. Done already (a move cut off and started again) counts as done.
   */
  const adoptProject = async (id: string): Promise<void> => {
    if (projectKey(id)) return;
    const key = newProjectKey();
    const { keys } = keysFor(id, key, [sync.session!.memberId]);
    try {
      await serial(() => sync.request('POST', '/projects', { id, keys }));
    } catch (err) {
      if (!(err instanceof SyncHttpError && err.status === 409)) throw err;
      // Registered by this computer before the move was cut off (the answer never arrived, say): take
      // back the key it left with the server for itself, and carry on.
      const mine = (await sync.request<RemoteProject[]>('GET', '/projects')).find((r) => r.id === id);
      const k = mine?.key;
      if (k && k.wrappedBy === sync.deviceId && verify(sync.keys().signPublic, wrapSigningInput(id, sync.deviceId, k.wrapped), k.sig)) {
        secrets.set(keyName(id), unwrapKey(k.wrapped, sync.keys(), wrapContext(id, sync.deviceId)).toString('base64'));
        db.keyFrom[id] = sync.deviceId;
        store.save();
        return;
      }
      throw new Error('A project with this id is already in the team workspace. It may have been moved there from another computer.');
    }
    secrets.set(keyName(id), key.toString('base64'));
    db.keyFrom[id] = sync.deviceId;
    store.save();
  };

  /** Queue an entry written before the project was shared, as it was, with a note of how it was moved. */
  const enqueuePast = (entry: AuditEntry, moved: Record<string, unknown>): void => {
    if (!isShared(entry.projectId)) return;
    const projectId = entry.projectId;
    const id = `${sync.deviceId}-${entry.seq}`;
    if (db.outbox.some((o) => o.id === id)) return;
    const attach = attachmentFor(entry);
    const payload: Payload = { v: 1, entry: { ts: entry.ts, actor: entry.actor, action: entry.action, detail: { ...entry.detail, moved } }, ...(attach ? { attach } : {}) };
    const ciphertext = encrypt(projectKey(projectId)!, JSON.stringify(payload), `entry|${projectId}|${id}`);
    db.outbox.push({ id, projectId, ciphertext, sig: sign(sync.keys(), entrySigningInput(projectId, id, ciphertext)) });
  };

  /** Set who is in a project, handing its key to the computers of anyone added. */
  const setMembers = async (projectId: string, memberIds: string[]): Promise<void> => {
    const key = projectKey(projectId);
    if (!key) throw new Error('This computer does not have the project\'s key yet, so it cannot share it.');
    const name = (id: string) => db.workspace.members.find((m) => m.id === id)?.name ?? id;
    const notJoined = memberIds.filter((id) => !db.devices.some((d) => d.memberId === id));
    if (notJoined.length > 0) throw new Error(`${notJoined.map(name).join(', ')} has not joined from a computer yet, so there is nothing to give the project key to. Add them once they have joined.`);
    const { keys, unverified } = keysFor(projectId, key, memberIds);
    if (unverified.length > 0) {
      throw new Error(`Verify ${unverified.map(name).join(', ')}'s computer first: in Settings › Team, compare the code shown for their computer with the code they see on theirs.`);
    }
    await serial(() => sync.request('PUT', `/projects/${projectId}/members`, { memberIds, keys }));
  };

  /** Delete a shared project on the server, for every member, and forget its key and log copy here. */
  const deleteProject = async (projectId: string): Promise<void> => {
    try {
      await serial(() => sync.request('DELETE', `/projects/${projectId}`));
    } catch (err) {
      if (!(err instanceof SyncHttpError) || err.status !== 404) throw err;
      // A 404 with no reason of its own means the server has no such route: it predates deleting projects.
      if (err.message === 'The workspace server returned 404.') {
        throw new Error('This workspace server cannot delete projects yet. Ask whoever runs it to update it to the latest version, then try again.');
      }
      // Otherwise the server no longer has the project (or never had it), so there is nothing left to delete there.
    }
    forgetLocally(projectId);
  };

  /** This computer's key, log copy and unsent entries for a project. */
  const forgetLocally = (projectId: string): void => {
    db.outbox = db.outbox.filter((e) => e.projectId !== projectId);
    delete db.replica[projectId];
    delete db.keyFrom[projectId];
    secrets.delete(keyName(projectId));
    fs.rmSync(replicaFile(projectId), { force: true });
  };

  // ---------- conversations ----------

  const headContext = (projectId: string, chatId: string) => `chat-head|${projectId}|${chatId}`;
  const bodyContext = (projectId: string, chatId: string) => `chat-body|${projectId}|${chatId}`;

  /** Called each time a conversation has been copied to the server, so teammates can be told to fetch it. */
  let onChatSaved: ((chatId: string, final: boolean) => void) | null = null;

  /** Conversations whose review has ended: the next copy sent is the complete one. */
  const finished = new Set<string>();

  const flushChatsOnce = async (): Promise<void> => {
    for (const id of [...db.dirtyChats]) {
      // Taken off the list before it is read, so a change made while this copy is on its way queues another.
      db.dirtyChats = db.dirtyChats.filter((x) => x !== id);
      const final = finished.delete(id);
      const meta = db.chats.find((c) => c.id === id);
      const key = meta && projectKey(meta.projectId);
      // A shared session is saved by whoever holds its lock, as it runs (sharedChats.save), not copied from here.
      if (meta && key && sync.signedIn && !meta.shared) {
        const chat = store.loadChat(id);
        const head = { title: chat.title, createdAt: chat.createdAt, createdBy: chat.createdBy, modelLabel: chat.modelLabel ?? '' };
        // Provider-native content (reasoning blocks) is only meaningful to the endpoint that produced it.
        const turns = chat.turns.map((t) => (t.role === 'assistant' ? { ...t, raw: undefined } : t));
        try {
          await sync.request('PUT', `/chats/${id}`, {
            projectId: meta.projectId,
            head: encrypt(key, JSON.stringify(head), headContext(meta.projectId, id)),
            body: encrypt(key, JSON.stringify({ turns }), bodyContext(meta.projectId, id)),
          });
          onChatSaved?.(id, final);
        } catch (err) {
          if (!(err instanceof SyncHttpError) || err.status === 401 || err.status >= 500) {
            // Offline or a server fault: put it back and try again later.
            if (!db.dirtyChats.includes(id)) db.dirtyChats.push(id);
            if (final) finished.add(id);
            store.save();
            throw err;
          }
        }
      }
      store.save();
    }
  };

  /** Queue a conversation to be copied to the server. `final` marks the copy made after its review has ended. */
  const queueChat = (chatId: string, final = false): void => {
    const meta = db.chats.find((c) => c.id === chatId);
    if (!meta || !isShared(meta.projectId)) return;
    if (final) finished.add(chatId);
    if (!db.dirtyChats.includes(chatId)) db.dirtyChats.push(chatId);
    store.save();
    void serial(flushChatsOnce).catch(() => { /* offline: sent on the next refresh */ });
  };

  // Teammates' conversations are kept here once fetched. The list says when each was last saved, so
  // one is fetched again only when that has changed; a conversation can be megabytes long.
  const chatDir = path.join(dir, 'chats');
  fs.mkdirSync(chatDir, { recursive: true });
  const chatFile = (chatId: string) => path.join(chatDir, `${chatId.replace(/[^\w-]/g, '_')}.json`);
  /** When the server last saw each conversation saved, as far as this computer knows. Dropped when a teammate's computer says it has just saved more. */
  const chatStamps = new Map<string, string>();
  const chatLists = new Map<string, ChatMeta[]>();

  /** Teammates' conversations in a project, read-only. */
  const listChats = async (projectId: string): Promise<ChatMeta[]> => {
    const key = projectKey(projectId);
    if (!key) return [];
    const rows = await serial(() => sync.request<{ id: string; memberId: string; head: string; updatedAt?: string; shared?: boolean }[]>('GET', `/projects/${projectId}/chats`));
    const out: ChatMeta[] = [];
    for (const r of rows) {
      if (r.updatedAt) chatStamps.set(r.id, r.updatedAt);
      try {
        const head = JSON.parse(decrypt(key, r.head, headContext(projectId, r.id)).toString('utf8')) as { title: string; createdAt: string; modelLabel: string };
        // Who started it is what the server authenticated.
        out.push({ id: r.id, projectId, title: head.title, createdAt: head.createdAt, createdBy: r.memberId, modelProfileId: '', modelLabel: head.modelLabel, ...(r.shared ? { shared: true } : {}) });
      } catch (err) { console.debug('[share] chat not readable with this project key: left out', err); }
    }
    chatLists.set(projectId, out);
    return out;
  };

  const getChat = async (chatId: string): Promise<Chat> => {
    const stamp = chatStamps.get(chatId);
    if (stamp) {
      try {
        const kept = JSON.parse(fs.readFileSync(chatFile(chatId), 'utf8')) as { updatedAt: string; chat: Chat };
        // Only for a project this computer can still read.
        if (kept.updatedAt === stamp && projectKey(kept.chat.projectId)) return kept.chat;
      } catch { /* not kept yet, or unreadable: fetch it */ }
    }
    const r = await serial(() => sync.request<{ id: string; projectId: string; memberId: string; head: string; body: string; updatedAt?: string }>('GET', `/chats/${chatId}`));
    const key = projectKey(r.projectId);
    if (!key) throw new Error('This computer does not have the key for that session\'s project.');
    const head = JSON.parse(decrypt(key, r.head, headContext(r.projectId, r.id)).toString('utf8')) as { title: string; createdAt: string; modelLabel: string };
    const body = JSON.parse(decrypt(key, r.body, bodyContext(r.projectId, r.id)).toString('utf8')) as { turns: Chat['turns'] };
    const chat: Chat = { id: r.id, projectId: r.projectId, title: head.title, createdAt: head.createdAt, createdBy: r.memberId, modelProfileId: '', modelLabel: head.modelLabel, turns: body.turns };
    if (r.updatedAt) {
      chatStamps.set(chatId, r.updatedAt);
      try {
        fs.writeFileSync(chatFile(chatId), JSON.stringify({ updatedAt: r.updatedAt, chat }));
      } catch { /* not kept: it is fetched again next time */ }
    }
    return chat;
  };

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
    liveQueue = liveQueue.then(() => sync.request('POST', `/projects/${projectId}/live`, { ciphertext })).catch((err) => console.warn(`[share] live message for project ${projectId} dropped`, err));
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
      case 'project.added': case 'project.removed': case 'key.needed': case 'key.ready': case 'member.joined': case 'member.removed':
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
    sharedChats: createSharedChats({ sync, store, projectKey, isVerified }),
    setEventHooks(h: EventHooks): void { hooks = h; },
    setChatSavedHandler(handler: (chatId: string, final: boolean) => void): void { onChatSaved = handler; },
    isShared, enqueue, flush, refresh, log, verifyReplicas, computers, createProject, deleteProject, setMembers, queueChat, listChats, getChat, adoptProject, enqueuePast, setBatchLimit,
    /** Where the last refresh stopped, in words; empty when it finished. */
    lastStep: (): string => step,
    /** The list of teammates' conversations as last fetched, if it has been. */
    keptChats: (projectId: string): ChatMeta[] | null => chatLists.get(projectId) ?? null,
    /** A teammate's computer has just saved more of this conversation: what is kept here is out of date. */
    chatChanged(chatId: string): void { chatStamps.delete(chatId); },
    setVerified(deviceId: string, verified: boolean): void {
      const d = db.devices.find((x) => x.id === deviceId);
      if (!d) throw new Error('That computer is no longer registered.');
      if (verified) db.verified[deviceId] = codeOf(d);
      else delete db.verified[deviceId];
      store.save();
    },
    code: () => verificationCode(sync.keys().signPublic, sync.keys().dhPublic),
    pending: () => db.outbox.length,
    seenFrom: () => seenFrom,
  };
}

export type Share = ReturnType<typeof createShare>;
