// Moving a project from this computer into the team workspace now open: a one-time move, not a sync.
// Documents in a folder on this computer are re-pointed to the same documents in cloud storage,
// matched by fingerprint. Nothing is uploaded to the team's server except the project's encrypted
// record, as for any shared project. See docs/design/move-project-to-team.md.

import type {
  AuditEntry,
  CloudEntry,
  EvidenceRecord,
  MovableProject,
  MovePlan,
  MoveTarget,
  Project,
  RelocatePlan,
  Source,
} from '../shared/types';
import { CLOUD_LABEL } from '../shared/types';
import type { Usage } from '../../server/protocol/wire.ts';
import type { AuditLog } from './audit';
import type { Connector } from './connectors';
import { type EvidenceStore, inFolderOf } from './evidence';
import { fileKey } from './fileindex';
import type { createShare } from './share';
import type { Store } from './store';
import { type SyncClient, SyncHttpError } from './sync';
import { now, sha256Hex } from './util';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

type Share = ReturnType<typeof createShare>;

export interface MoveDeps {
  store: Store;
  audit: AuditLog;
  evidence: EvidenceStore;
  share: Share;
  sync: SyncClient;
  connectorFor(connectionId: string): Connector;
  /** Save the copies the app derived into the app's folder beside their originals, where that is now possible. */
  queueDerived(evidenceId: string): void;
  /** Forget the cached file list of a project. */
  forgetFiles(projectId: string): void;
  /** Note which shared folder a folder just chosen is in (sourcePlaces). */
  anchorChosen?(source: Source, connector: Connector): Promise<void>;
}

/** A folder that has to be found in cloud storage first: on this computer, or the files added to the project. */
const isLocal = (s: Source) => s.provider === 'local';
const labelOf = (s: Source) =>
  s.uploads ? 'Files added to this project' : (s.localPath ?? 'a folder on this computer');

/** At most this many files are looked at in a chosen cloud folder. */
const MAX_WALK = 20_000;

export function createMove(deps: MoveDeps) {
  const { store, audit, evidence, share, sync } = deps;
  const db = store.db;

  const local = (): Project[] => db.localBackup?.projects ?? [];
  const localProject = (id: string): Project => {
    const p = local().find((x) => x.id === id);
    if (!p) throw new Error('That project is not among the projects set aside on this computer.');
    return p;
  };
  /** The documents on record that came from a project's folders, not copies the app made from them. */
  const originals = (projectId: string) => db.evidence.filter((e) => e.projectId === projectId && !e.derivedFrom);

  const listMovable = (): MovableProject[] =>
    local().map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      createdAt: p.createdAt,
      sources: p.sources,
      findings: db.findings.filter((f) => f.projectId === p.id).length,
      documents: originals(p.id).length,
      sessions: db.chats.filter((c) => c.projectId === p.id).length,
      ...(p.movedTo ? { movedTo: p.movedTo } : {}),
    }));

  /** Every file under a cloud folder. */
  const walk = async (connector: Connector, root: CloudEntry | null): Promise<CloudEntry[]> => {
    const files: CloudEntry[] = [];
    const pending: (CloudEntry | null)[] = [root];
    while (pending.length > 0 && files.length < MAX_WALK) {
      const folder = pending.shift()!;
      let cursor: string | undefined;
      do {
        const page = await connector.list(folder, cursor);
        for (const e of page.entries) {
          if (!connector.within(e, root)) continue;
          if (e.kind === 'folder') pending.push(e);
          else files.push(e);
        }
        cursor = page.nextCursor;
      } while (cursor && files.length < MAX_WALK);
    }
    return files;
  };

  /** The document's bytes as fingerprinted, from the copy kept here or from the folder on this computer. Null when neither has them. */
  const localBytes = async (rec: EvidenceRecord, source: Source): Promise<Buffer | null> => {
    try {
      if (evidence.hasCopy(rec)) return evidence.readVerified(rec);
    } catch {
      /* damaged copy: try the folder */
    }
    try {
      const connector = deps.connectorFor(source.connectionId);
      const bytes = await connector.download(await connector.stat(rec.fileRef));
      return sha256Hex(bytes) === rec.sha256 ? bytes : null;
    } catch {
      return null;
    }
  };

  interface Match {
    rec: EvidenceRecord;
    entry: CloudEntry;
    by: 'provider-hash' | 'sha256';
    providerHashVerified: boolean | null;
  }

  /**
   * For a document too large to read into memory (an Outlook data file), which is never read or downloaded whole:
   * whether `f` is it. By the provider's own hash, worked out over the copy kept here a piece at a time, when the
   * provider gives one and the copy is here; else by downloading `f` a piece at a time and working out its SHA-256.
   * Null when it is not it, or neither can be done.
   */
  const largeMatch = async (rec: EvidenceRecord, f: CloudEntry, connector: Connector): Promise<Match | null> => {
    const sameHash = (h: { digest(): string } | null) =>
      h && f.providerHash ? h.digest().toLowerCase() === f.providerHash.value.toLowerCase() : null;
    if (f.providerHash && evidence.hasCopy(rec)) {
      const theirs = connector.hasher?.(f.providerHash.algo) ?? null;
      if (theirs) {
        evidence.hold(rec, true);
        try {
          const file = await evidence.verifiedPath(rec);
          for await (const piece of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 }))
            theirs.update(piece as Buffer);
          return sameHash(theirs) ? { rec, entry: f, by: 'provider-hash', providerHashVerified: true } : null;
        } catch {
          /* the copy is not usable: compare by downloading instead */
        } finally {
          evidence.hold(rec, false);
        }
      }
    }
    if (!connector.downloadStream) return null;
    try {
      const ours = createHash('sha256');
      const theirs = f.providerHash ? (connector.hasher?.(f.providerHash.algo) ?? null) : null;
      for await (const piece of connector.downloadStream(f)) {
        ours.update(piece);
        theirs?.update(piece);
      }
      if (ours.digest('hex') !== rec.sha256) return null;
      return { rec, entry: f, by: 'sha256', providerHashVerified: sameHash(theirs) || null };
    } catch (err) {
      console.warn('[move] download failed', f.ref, err);
      return null;
    }
  };

  /** Find each document of a folder on this computer in the cloud folder chosen for it. */
  const matchSource = async (projectId: string, source: Source, target: MoveTarget) => {
    const connector = deps.connectorFor(target.connectionId);
    const files = await walk(connector, target.root);
    const matched: Match[] = [];
    const missing: { rec: EvidenceRecord; changed?: string }[] = [];
    // A file downloaded once is not downloaded again for the next document of the same size.
    const fetched = new Map<string, string>();
    const shaOf = async (e: CloudEntry): Promise<{ sha: string; bytes: Buffer } | null> => {
      try {
        const bytes = await connector.download(e);
        const sha = sha256Hex(bytes);
        fetched.set(e.ref, sha);
        return { sha, bytes };
      } catch (err) {
        console.warn('[move] download failed', e.ref, err);
        return null;
      }
    };
    for (const rec of originals(projectId).filter((r) => r.sourceId === source.id)) {
      const sameSize = files.filter((f) => f.size === undefined || f.size === rec.size);
      // Most likely first: the same name, then the rest.
      sameSize.sort((a, b) => Number(b.name === rec.name) - Number(a.name === rec.name));
      let found: Match | null = null;
      if (rec.size > evidence.limits.inMemory) {
        for (const f of sameSize) if ((found = await largeMatch(rec, f, connector))) break;
        const sameName = found ? undefined : files.find((f) => f.name === rec.name);
        if (found) matched.push(found);
        else missing.push({ rec, ...(sameName ? { changed: sameName.path } : {}) });
        continue;
      }
      const bytes = await localBytes(rec, source);
      if (bytes) {
        for (const f of sameSize) {
          if (!f.providerHash) continue;
          const mine = connector.recomputeHash(f.providerHash.algo, bytes);
          if (mine !== null && mine.toLowerCase() === f.providerHash.value.toLowerCase()) {
            found = { rec, entry: f, by: 'provider-hash', providerHashVerified: true };
            break;
          }
        }
      }
      if (!found) {
        // The provider's hash cannot be computed here, or the bytes are not on this computer: download and compare.
        for (const f of sameSize) {
          if (f.providerHash && bytes && connector.recomputeHash(f.providerHash.algo, bytes) !== null) continue; // already ruled out
          const known = fetched.get(f.ref);
          const got = known ? { sha: known, bytes: null } : await shaOf(f);
          if (got?.sha === rec.sha256) {
            const verified =
              got.bytes && f.providerHash ? connector.recomputeHash(f.providerHash.algo, got.bytes) : null;
            found = {
              rec,
              entry: f,
              by: 'sha256',
              providerHashVerified:
                verified === null ? null : verified.toLowerCase() === f.providerHash!.value.toLowerCase() || null,
            };
            break;
          }
        }
      }
      if (found) matched.push(found);
      else {
        const sameName = files.find((f) => f.name === rec.name);
        missing.push({ rec, ...(sameName ? { changed: sameName.path } : {}) });
      }
    }
    return { matched, missing };
  };

  /**
   * Point a document on record at the file it was found to be, keeping its fingerprint. Its labels and links,
   * which are keyed by where the file is, follow it. Returns the old and new keys.
   */
  const repoint = (m: Match, provider: Source['provider'], root: CloudEntry | null): [string, string] => {
    const rec = m.rec;
    const oldKey = fileKey(rec.sourceId, rec.fileRef);
    const newKey = fileKey(rec.sourceId, m.entry.ref);
    rec.relocatedFrom = { provider: rec.provider, fileRef: rec.fileRef, path: rec.path, version: rec.version };
    Object.assign(rec, {
      provider,
      fileRef: m.entry.ref,
      path: m.entry.path,
      inFolder: inFolderOf(m.entry.path, root),
      version: m.entry.version ?? null,
      providerHash: m.entry.providerHash ?? null,
      providerHashVerified: m.providerHashVerified,
      modifiedAt: m.entry.modifiedAt ?? rec.modifiedAt,
    });
    const mine = (x: { projectId: string }) => x.projectId === rec.projectId;
    for (const n of db.fileNotes.filter((x) => mine(x) && x.key === oldKey))
      Object.assign(n, { key: newKey, fileRef: m.entry.ref, path: m.entry.path });
    for (const l of db.fileLinks.filter(mine)) {
      if (l.from === oldKey) l.from = newKey;
      if (l.to === oldKey) l.to = newKey;
    }
    return [oldKey, newKey];
  };

  /** The folders of a project that need a cloud folder, and those that were given one. */
  const check = (project: Project, targets: Record<string, MoveTarget>) => {
    const needed = project.sources
      .filter(isLocal)
      .filter((s) => originals(project.id).some((r) => r.sourceId === s.id));
    for (const s of needed) {
      const t = targets[s.id];
      if (!t) continue;
      const conn = db.connections.find((c) => c.id === t.connectionId);
      if (!conn || conn.provider === 'local')
        throw new Error(`Choose a folder in Dropbox or OneDrive for "${labelOf(s)}".`);
    }
    return { needed, unchosen: needed.filter((s) => !targets[s.id]).map(labelOf) };
  };

  const plan = async (projectId: string, targets: Record<string, MoveTarget>) => {
    const project = localProject(projectId);
    const { needed, unchosen } = check(project, targets);
    const matched: Match[] = [];
    const missing: { rec: EvidenceRecord; changed?: string }[] = [];
    for (const s of needed) {
      if (!targets[s.id]) continue;
      const r = await matchSource(projectId, s, targets[s.id]);
      matched.push(...r.matched);
      missing.push(...r.missing);
    }
    return { project, needed, unchosen, matched, missing };
  };

  const planMove = async (projectId: string, targets: Record<string, MoveTarget>): Promise<MovePlan> => {
    const p = await plan(projectId, targets);
    return {
      matched: p.matched.map((m) => ({ evidenceId: m.rec.id, name: m.rec.name, from: m.rec.path, to: m.entry.path })),
      missing: p.missing.map((m) => ({
        evidenceId: m.rec.id,
        name: m.rec.name,
        from: m.rec.path,
        ...(m.changed ? { changed: m.changed } : {}),
      })),
      unchosen: p.unchosen,
    };
  };

  /** Send what is still waiting from a move under way, and mark it done once all of it has reached the server. */
  const finish = async (project: Project): Promise<void> => {
    for (const c of db.chats.filter((x) => x.projectId === project.id)) share.queueChat(c.id, true);
    for (const r of db.evidence.filter(
      (e) => e.projectId === project.id && e.derivedFrom && !db.savedDerived.includes(e.id),
    ))
      deps.queueDerived(r.id);
    await share.refresh();
    const waiting =
      db.outbox.some((o) => o.projectId === project.id) ||
      db.dirtyChats.some((id) => db.chats.find((c) => c.id === id)?.projectId === project.id);
    if (waiting)
      throw new Error(
        'The move has started but not all of it has reached the server yet. It carries on by itself when the server can be reached; you can also try again.',
      );
    project.movedTo = { server: sync.session!.serverUrl, team: sync.session!.team, at: now() };
    delete project.moving;
    store.save();
  };

  const moveProject = async (
    projectId: string,
    targets: Record<string, MoveTarget>,
    leaveBehind: boolean,
    mover: string,
  ): Promise<void> => {
    if (!sync.signedIn || !sync.session) throw new Error('Connect to the team workspace first.');
    const project = localProject(projectId);
    if (project.movedTo) throw new Error(`"${project.name}" was already moved to ${project.movedTo.team}.`);
    // Cut off half way: what was queued then is still queued; send it.
    if (project.moving) return finish(project);

    const p = await plan(projectId, targets);
    if (p.unchosen.length > 0) throw new Error(`Choose where these documents are now: ${p.unchosen.join(', ')}.`);
    if (p.missing.length > 0 && !leaveBehind) {
      throw new Error(
        `${p.missing.length} document${p.missing.length === 1 ? ' was' : 's were'} not found in the folders chosen. Find them, or choose to leave them behind.`,
      );
    }
    if (db.projects.some((x) => x.id === projectId))
      throw new Error('A project with this id is already in the team workspace.');

    // Will it fit? A server that publishes no limits (404) takes it.
    const pastCount = audit.readAll().filter((e) => e.projectId === projectId).length;
    try {
      const usage = await sync.request<Usage>('GET', '/usage');
      share.setBatchLimit(usage.maxEntriesPerRequest);
      if (usage.limits.entries !== null && usage.entries + pastCount + p.matched.length + 2 > usage.limits.entries) {
        throw new Error(
          `This project's log has ${pastCount} entries, more than the ${usage.limits.entries - usage.entries} the team workspace has room for. Nothing was moved.`,
        );
      }
      if (usage.limits.projects !== null && db.projects.length >= usage.limits.projects) {
        throw new Error(
          `The team workspace has reached its limit of ${usage.limits.projects} projects. Nothing was moved.`,
        );
      }
    } catch (err) {
      if (!(err instanceof SyncHttpError && err.status === 404)) throw err;
    }

    await share.adoptProject(projectId);

    // Local profiles are not accounts: everything they did is credited to the person moving it,
    // and each moved entry keeps the profile's own name.
    const names = new Map((db.localBackup?.workspace.members ?? []).map((m) => [m.id, m.name]));
    const as = (id: string): string => {
      const bare = id.replace(/^agent:/, '');
      if (!names.has(bare)) return id;
      return id.startsWith('agent:') ? `agent:${mover}` : mover;
    };
    const mine = (x: { projectId: string }) => x.projectId === projectId;
    for (const f of [...db.findings.filter(mine), ...db.facts.filter(mine), ...db.people.filter(mine)]) {
      if (f.author) f.author = as(f.author);
      if (f.reviewedBy) f.reviewedBy = as(f.reviewedBy);
    }
    for (const f of [...db.facts.filter(mine), ...db.people.filter(mine)])
      if (f.edited) f.edited = { ...f.edited, by: as(f.edited.by) };
    for (const c of db.reviewCells.filter(mine)) {
      if (c.author) c.author = as(c.author);
      if (c.reviewedBy) c.reviewedBy = as(c.reviewedBy);
      if (c.edited) c.edited = { ...c.edited, by: as(c.edited.by) };
    }
    for (const t of db.reviewTables.filter(mine)) t.createdBy = as(t.createdBy);
    for (const a of db.annotations.filter(mine)) a.by = as(a.by);
    for (const n of db.fileNotes.filter(mine)) if (n.updatedBy) n.updatedBy = as(n.updatedBy);
    for (const l of db.fileLinks.filter(mine)) l.by = as(l.by);
    for (const t of db.tableDismissals.filter(mine)) t.by = as(t.by);
    for (const g of db.frameGrabs.filter(mine)) g.by = as(g.by);
    for (const x of [...db.annotations.filter(mine), ...db.frameGrabs.filter(mine)])
      if (x.resolved) x.resolved = { ...x.resolved, by: as(x.resolved.by) };
    db.threadReplies = db.threadReplies.map((r) => (mine(r) ? { ...r, by: as(r.by) } : r));
    for (const r of db.evidence.filter(mine)) r.acquiredBy = as(r.acquiredBy);
    for (const meta of db.chats.filter(mine)) {
      meta.createdBy = as(meta.createdBy);
      const chat = store.loadChat(meta.id);
      chat.createdBy = meta.createdBy;
      chat.turns = chat.turns.map((t) => (t.role === 'user' ? { ...t, by: as(t.by) } : t));
      store.saveChat(chat);
    }

    // Each folder on this computer becomes the cloud folder its documents were found in, keeping its id.
    const sources: Source[] = project.sources.flatMap((s): Source[] => {
      if (!isLocal(s)) return [{ ...s }];
      const t = targets[s.id];
      if (!t) return []; // a folder with no documents on record and no cloud folder: left out
      const conn = db.connections.find((c) => c.id === t.connectionId)!;
      db.sourceConnections[s.id] = t.connectionId;
      return [
        {
          id: s.id,
          connectionId: t.connectionId,
          provider: conn.provider,
          root: t.root,
          addedBy: as(s.addedBy),
          addedAt: s.addedAt,
        },
      ];
    });
    const relocated: { rec: EvidenceRecord; from: { provider: string; path: string }; by: string }[] = [];
    /** A file's labels are keyed by where it is: old key to new, for the documents found in cloud storage. */
    const rekeyed = new Map<string, string>();
    for (const m of p.matched) {
      const rec = m.rec;
      const source = sources.find((s) => s.id === rec.sourceId)!;
      relocated.push({ rec, from: { provider: rec.provider, path: rec.path }, by: m.by });
      const [oldKey, newKey] = repoint(m, source.provider, source.root);
      rekeyed.set(oldKey, newKey);
    }
    for (const m of p.missing) m.rec.leftBehind = true;

    db.projects.push({
      id: project.id,
      name: project.name,
      description: project.description,
      createdAt: project.createdAt,
      createdBy: as(project.createdBy),
      memberIds: [mover],
      sources,
      keyState: 'ok',
    });
    deps.forgetFiles(project.id);

    // The project's history, in its original order and with its original times.
    // Read from the file itself, so what goes to the server is what the log holds now.
    const past = audit.readFresh().filter((e: AuditEntry) => e.projectId === projectId);
    const fromHere = `${sync.deviceId}`;
    for (const e of past) {
      const bare = e.actor.replace(/^agent:/, '');
      // An entry about a file's labels or links names the file where it is now; the move note keeps where it was.
      const d = e.detail as { key?: string; from?: string; to?: string };
      const formerly: Record<string, string> = {};
      const detail = { ...e.detail };
      for (const field of ['key', 'from', 'to'] as const) {
        const moved = typeof d[field] === 'string' ? rekeyed.get(d[field]) : undefined;
        if (moved) {
          formerly[field] = d[field]!;
          detail[field] = moved;
        }
      }
      // A local profile named in an entry (who opened a document, say) is the mover too; its name stays.
      for (const [field, value] of Object.entries(e.detail)) {
        if (typeof value === 'string' && names.has(value.replace(/^agent:/, ''))) detail[field] = as(value);
      }
      share.enqueuePast(
        { ...e, detail },
        {
          from: fromHere,
          ...(names.has(bare) ? { by: names.get(bare) } : {}),
          ...(Object.keys(formerly).length ? { formerly } : {}),
        },
      );
    }
    project.moving = true;
    store.save();

    for (const r of relocated) {
      audit.append({
        actor: mover,
        projectId,
        action: 'evidence.relocate',
        detail: {
          evidenceId: r.rec.id,
          name: r.rec.name,
          sha256: r.rec.sha256,
          matchedBy: r.by,
          from: r.from,
          to: { provider: r.rec.provider, path: r.rec.path, version: r.rec.version },
        },
      });
    }
    for (const m of p.missing) {
      audit.append({
        actor: mover,
        projectId,
        action: 'evidence.left_behind',
        detail: { evidenceId: m.rec.id, name: m.rec.name, sha256: m.rec.sha256, path: m.rec.path },
      });
    }
    audit.append({
      actor: mover,
      projectId,
      action: 'project.moved',
      detail: {
        fromComputer: fromHere,
        entries: past.length,
        documents: relocated.length,
        leftBehind: p.missing.length,
        sessions: db.chats.filter(mine).length,
        findings: db.findings.filter(mine).length,
      },
    });
    await finish(project);
  };

  // ---------- A cloud folder whose documents are now somewhere else ----------
  // The folder was moved within the same account, or the account is no longer connected on this computer
  // (signed out, or a new computer). The reviewer chooses where the folder is now, possibly through a new
  // connection; each document on record is found there by its fingerprint and re-pointed. Recorded
  // fingerprints never change.

  const relocation = (projectId: string, sourceId: string, target: MoveTarget) => {
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) throw new Error('That project is no longer on this computer.');
    const source = project.sources.find((s) => s.id === sourceId);
    if (!source) throw new Error('That folder is no longer part of this project.');
    if (source.provider === 'local')
      throw new Error('Only a folder in cloud storage can be pointed at a new place. Add the new folder instead.');
    const conn = db.connections.find((c) => c.id === target.connectionId);
    if (!conn)
      throw new Error('That cloud account is no longer connected. Connect it again under Settings › Cloud storage.');
    if (conn.provider !== source.provider)
      throw new Error(`Choose a folder in ${CLOUD_LABEL[source.provider]}, where these documents came from.`);
    return { project, source, conn };
  };

  /** Where each document of a cloud folder is in the folder chosen for it now. Changes nothing. */
  const planRelocate = async (projectId: string, sourceId: string, target: MoveTarget): Promise<RelocatePlan> => {
    const { source } = relocation(projectId, sourceId, target);
    const { matched, missing } = await matchSource(projectId, source, target);
    return {
      matched: matched.map((m) => ({
        evidenceId: m.rec.id,
        name: m.rec.name,
        from: m.rec.path,
        to: m.entry.path,
        same: m.entry.ref === m.rec.fileRef && source.connectionId === target.connectionId,
      })),
      missing: missing.map((m) => ({
        evidenceId: m.rec.id,
        name: m.rec.name,
        from: m.rec.path,
        ...(m.changed ? { changed: m.changed } : {}),
      })),
    };
  };

  /** Point a cloud folder, and every document on record found in it, at the place chosen. */
  const relocateSource = async (
    projectId: string,
    sourceId: string,
    target: MoveTarget,
    actor: string,
  ): Promise<{ relocated: number; notFound: number }> => {
    const { source, conn } = relocation(projectId, sourceId, target);
    // The folder as the provider reports it, not as the screen sent it.
    const root = target.root ? await deps.connectorFor(conn.id).stat(target.root.ref) : null;
    if (root && root.kind !== 'folder') throw new Error('Choose a folder, not a file.');
    const { matched, missing } = await matchSource(projectId, source, { connectionId: conn.id, root });
    if (matched.length === 0 && missing.length > 0)
      throw new Error('None of the documents on record were found in that folder. Nothing was changed.');

    const formerConn = db.connections.find((c) => c.id === source.connectionId);
    const from = {
      connectionId: source.connectionId || null,
      account: formerConn?.label ?? null,
      folder: source.root?.path ?? '/',
      folderRef: source.root?.ref ?? null,
    };
    source.connectionId = conn.id;
    source.root = root;
    // In a shared project which account opens the folder is this person's own; record it as theirs.
    db.sourceConnections[source.id] = conn.id;
    // And which shared folder it is in, so teammates' apps find it again in their own Dropbox.
    await deps.anchorChosen?.(source, deps.connectorFor(conn.id)).catch(() => {
      delete source.anchor;
    });
    const moved: { m: Match; from: { fileRef: string; path: string; version: string | null } }[] = [];
    for (const m of matched) {
      if (m.entry.ref === m.rec.fileRef && m.entry.path === m.rec.path) continue;
      const before = { fileRef: m.rec.fileRef, path: m.rec.path, version: m.rec.version };
      repoint(m, source.provider, root);
      moved.push({ m, from: before });
    }
    store.save();
    deps.forgetFiles(projectId);

    for (const { m, from: was } of moved) {
      audit.append({
        actor,
        projectId,
        action: 'evidence.relocate',
        detail: {
          evidenceId: m.rec.id,
          name: m.rec.name,
          sha256: m.rec.sha256,
          matchedBy: m.by,
          from: { provider: source.provider, ...was },
          to: { provider: source.provider, fileRef: m.rec.fileRef, path: m.rec.path, version: m.rec.version },
        },
      });
    }
    for (const m of missing) {
      audit.append({
        actor,
        projectId,
        action: 'evidence.not_found',
        detail: {
          evidenceId: m.rec.id,
          name: m.rec.name,
          sha256: m.rec.sha256,
          path: m.rec.path,
          ...(m.changed ? { changedFile: m.changed } : {}),
        },
      });
    }
    audit.append({
      actor,
      projectId,
      action: 'source.relocate',
      detail: {
        sourceId: source.id,
        provider: source.provider,
        from,
        to: { connectionId: conn.id, account: conn.label, folder: root?.path ?? '/', folderRef: root?.ref ?? null },
        documents: matched.length,
        relocated: moved.length,
        notFound: missing.length,
      },
    });
    return { relocated: moved.length, notFound: missing.length };
  };

  return { listMovable, planMove, moveProject, planRelocate, relocateSource };
}
