import fs from 'node:fs';
import type { PostEntriesBody } from '../../../server/protocol/wire.ts';
import path from 'node:path';
import { MAX_ENTRIES_PER_FETCH, MAX_ENTRIES_PER_REQUEST } from '../../../server/protocol/limits.ts';
import type { EntriesAnswer } from '../../../server/protocol/wire.ts';
import type {
  AuditVerification,
  Annotation,
  Board,
  PassageLink,
  AuditEntry,
  EvidenceRecord,
  FileLink,
  FileNote,
  TableDismissal,
  Fact,
  Finding,
  Person,
  ReviewCell,
  ReviewTable,
  FrameGrab,
  Role,
  Source,
  ThreadReply,
  ThreadTarget,
  TriageReport,
} from '../../shared/types';
import { anchorKey, NOT_FOUND_YET } from '../api/sourcePlaces';
import type { AuditLog } from '../audit';
import { chainHash, decrypt, encrypt, entrySigningInput, GENESIS_HASH, sha256Hex, sign, verify } from '../e2e';
import { pruneCells } from '../reviewTables';
import { type Store, upgradeReviewTables } from '../store';
import { type SyncClient, SyncHttpError } from '../sync';
import { dropThread, mayApplyReply, setResolution, threadTarget } from '../threads';
import { dropPassageLinks } from '../passages';
import type { ShareCore } from './core';

/**
 * A shared project's log: this computer's entries encrypted and sent, teammates' entries fetched,
 * checked against the server's chain, decrypted and applied, and a copy of the whole kept here.
 */

/** One line of a project's replicated log as kept on this computer: the server's chain fields plus the decrypted entry. */
export interface ReplicaLine {
  seq: number;
  id: string;
  deviceId: string;
  memberId: string;
  receivedAt: string;
  prevHash: string;
  hash: string;
  cipherSha: string;
  sig: string;
  entry: { ts: string; actor: string; action: string; detail: Record<string, unknown> };
  /** What the entry changed for the team, kept so the project can be rebuilt from this file alone. */
  attach?: Attachment;
}
interface Attachment {
  project?: {
    name: string;
    description: string;
    createdAt: string;
    createdBy: string;
    sources: Omit<Source, 'connectionId'>[];
  };
  evidence?: EvidenceRecord;
  /** A transcript the app made, deleted: its record goes from every computer. */
  evidenceRemoved?: string;
  /** A finding deleted with the transcript it cited. */
  findingRemoved?: string;
  finding?: Finding;
  fact?: Fact;
  person?: Person;
  /** A review table as it now stands; its cells for questions or documents it no longer has go with them. */
  reviewTable?: ReviewTable;
  reviewTableRemoved?: string;
  reviewCell?: ReviewCell;
  fileNote?: FileNote;
  fileLink?: FileLink;
  fileLinkRemoved?: string;
  /** A table a person said is not one, as stored; or one shown again, by id. */
  tableDismissal?: TableDismissal;
  tableDismissalRemoved?: string;
  annotation?: Annotation;
  annotationRemoved?: string;
  passageLink?: PassageLink;
  passageLinkRemoved?: string;
  /** A board as it now stands, whole: the last one saved is the one kept. */
  board?: Board;
  boardRemoved?: string;
  frameGrab?: FrameGrab;
  frameGrabRemoved?: string;
  crossCheck?: TriageReport;
  /** A reply added, changed or deleted: the whole reply, which only its writer can send. */
  reply?: ThreadReply;
  /** A thread resolved (with who and when) or reopened (null). Only this changes whether a thread is resolved. */
  threadState?: { target: ThreadTarget; resolved: { by: string; at: string } | null };
}
interface Payload {
  v: 1;
  entry: ReplicaLine['entry'];
  attach?: Attachment;
}

export function createReplica(deps: {
  core: ShareCore;
  store: Store;
  audit: AuditLog;
  sync: SyncClient;
  /** The folder the copies of shared logs are kept in. */
  dir: string;
  /** Which of this user's own cloud connections opens a shared source. */
  resolveConnection(sourceId: string, provider: Source['provider']): string;
}) {
  const { core, store, audit, sync } = deps;
  const { serial, projectKey, isShared } = core;
  const db = store.db;
  const replicaFile = (projectId: string) => path.join(deps.dir, `${projectId.replace(/[^\w-]/g, '_')}.jsonl`);

  // ---------- publishing ----------

  const attachmentFor = (entry: AuditEntry): Attachment | undefined => {
    const d = entry.detail as {
      evidenceId?: string;
      findingId?: string;
      factId?: string;
      personId?: string;
      key?: string;
      linkId?: string;
    };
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
    if (entry.action === 'evidence.delete' && typeof d.evidenceId === 'string')
      return { evidenceRemoved: d.evidenceId };
    if (entry.action === 'finding.delete' && typeof d.findingId === 'string') return { findingRemoved: d.findingId };
    const t = entry.detail as { replyId?: string; target?: ThreadTarget };
    if (entry.action === 'thread.reply' || entry.action === 'thread.edit' || entry.action === 'thread.delete') {
      const reply = db.threadReplies.find((r) => r.id === t.replyId);
      return reply ? { reply } : undefined;
    }
    if ((entry.action === 'thread.resolve' || entry.action === 'thread.reopen') && t.target) {
      const on = threadTarget(store, entry.projectId ?? '', t.target);
      return { threadState: { target: t.target, resolved: on?.item.resolved ?? null } };
    }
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
    if (entry.action === 'passage.link' || entry.action === 'passage.note') {
      const passageLink = db.passageLinks.find((l) => l.id === d.linkId);
      return passageLink ? { passageLink } : undefined;
    }
    if (entry.action === 'passage.unlink' && d.linkId) return { passageLinkRemoved: d.linkId };
    const b = entry.detail as { boardId?: string };
    if (entry.action === 'board.create' || entry.action === 'board.save') {
      const board = db.boards.find((x) => x.id === b.boardId);
      return board ? { board } : undefined;
    }
    if (entry.action === 'board.delete' && b.boardId) return { boardRemoved: b.boardId };
    const dismissal = entry.detail as { dismissalId?: string };
    if (entry.action === 'document.table_dismiss') {
      const tableDismissal = db.tableDismissals.find((t) => t.id === dismissal.dismissalId);
      return tableDismissal ? { tableDismissal } : undefined;
    }
    if (entry.action === 'document.table_restore' && dismissal.dismissalId)
      return { tableDismissalRemoved: dismissal.dismissalId };
    if (/^(project|source)\./.test(entry.action)) {
      const p = db.projects.find((x) => x.id === entry.projectId);
      if (!p) return undefined;
      return {
        project: {
          name: p.name,
          description: p.description,
          createdAt: p.createdAt,
          createdBy: p.createdBy,
          // Which account opens a folder is each person's own, and so is whether it can; the folder itself is shared.
          sources: p.sources
            .filter((s) => s.provider !== 'local')
            .map(({ connectionId: _mine, unreachable: _here, ...rest }) => rest),
        },
      };
    }
    if (
      entry.action === 'evidence.acquire' ||
      entry.action === 'evidence.derive' ||
      entry.action === 'evidence.relocate' ||
      entry.action === 'evidence.positions'
    ) {
      const evidence = db.evidence.find((e) => e.id === d.evidenceId);
      return evidence ? { evidence } : undefined;
    }
    if (
      entry.action === 'finding.record' ||
      entry.action === 'finding.review' ||
      entry.action === 'finding.second_check' ||
      entry.action === 'finding.edit'
    ) {
      const finding = db.findings.find((f) => f.id === d.findingId);
      return finding ? { finding } : undefined;
    }
    if (['fact.record', 'fact.review', 'fact.edit', 'fact.amend', 'fact.withdraw'].includes(entry.action)) {
      const fact = db.facts.find((f) => f.id === d.factId);
      return fact ? { fact } : undefined;
    }
    if (
      ['person.record', 'person.review', 'person.edit', 'person.names', 'person.amend', 'person.withdraw'].includes(
        entry.action,
      )
    ) {
      const person = db.people.find((p) => p.id === d.personId);
      return person ? { person } : undefined;
    }
    const r = entry.detail as { tableId?: string; cellId?: string };
    if (entry.action === 'table.create' || entry.action === 'table.edit' || entry.action === 'table.assign') {
      const reviewTable = db.reviewTables.find((t) => t.id === r.tableId);
      return reviewTable ? { reviewTable } : undefined;
    }
    if (entry.action === 'table.delete' && r.tableId) return { reviewTableRemoved: r.tableId };
    if (['cell.record', 'cell.review', 'cell.edit'].includes(entry.action)) {
      const reviewCell = db.reviewCells.find((c) => c.id === r.cellId);
      return reviewCell ? { reviewCell } : undefined;
    }
    return undefined;
  };

  /** Encrypt a local audit entry for its project and queue it. Called for every entry as it is written. */
  const enqueue = (entry: AuditEntry): void => {
    if (!isShared(entry.projectId)) return;
    const projectId = entry.projectId;
    const id = `${sync.deviceId}-${entry.seq}`;
    const attach = attachmentFor(entry);
    const payload: Payload = {
      v: 1,
      entry: { ts: entry.ts, actor: entry.actor, action: entry.action, detail: entry.detail },
      ...(attach ? { attach } : {}),
    };
    const ciphertext = encrypt(projectKey(projectId)!, JSON.stringify(payload), `entry|${projectId}|${id}`);
    db.outbox.push({ id, projectId, ciphertext, sig: sign(sync.keys(), entrySigningInput(projectId, id, ciphertext)) });
    store.save();
    void flush().catch(() => {
      /* offline: kept in the queue */
    });
  };

  /** How many entries one request may carry. A server that says nothing about it takes 100 (older ones refuse more than 200). */
  let perRequest = 100;
  /** Servers refuse a request body over 25,000,000 bytes; one entry may be 400,000 characters. */
  const BATCH_BYTES = 20_000_000;
  const setBatchLimit = (n: number | undefined): void => {
    perRequest = n && n > 0 ? Math.min(n, MAX_ENTRIES_PER_FETCH) : 100;
  };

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
        await sync.request('POST', `/projects/${projectId}/entries`, {
          entries: batch.map(({ id, ciphertext, sig }) => ({ id, ciphertext, sig })),
        } satisfies PostEntriesBody);
      } catch (err) {
        // Offline, or a server fault: keep the queue. A plain refusal (no longer a member of the
        // project, say) will not improve on retry, so those entries are set aside and noted locally.
        if (!(err instanceof SyncHttpError) || err.status === 401 || err.status >= 500) throw err;
        audit.append({
          actor: 'system',
          projectId: null,
          action: 'app.sync_rejected',
          detail: { projectId, entries: batch.length, status: err.status, reason: err.message },
        });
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
    return fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as ReplicaLine);
  };

  const roleOf = (memberId: string): Role | null => db.workspace.members.find((m) => m.id === memberId)?.role ?? null;

  const applyAttachment = (projectId: string, line: ReplicaLine, attach: Attachment): void => {
    // What a viewer's computer publishes is recorded, but it cannot change what the team sees.
    const role = roleOf(line.memberId);
    if (role !== 'owner' && role !== 'reviewer') return;
    if (attach.project) {
      const p = db.projects.find((x) => x.id === projectId);
      if (p) {
        const mine = new Map(p.sources.map((s) => [s.id, s]));
        Object.assign(p, {
          name: attach.project.name,
          description: attach.project.description,
          createdAt: attach.project.createdAt,
          createdBy: attach.project.createdBy,
          sources: attach.project.sources.map((s): Source => {
            const here = mine.get(s.id);
            const connectionId = here?.connectionId || deps.resolveConnection(s.id, s.provider);
            // Where this computer's own account found the folder stands, for as long as it is the same folder.
            const place = db.sourceRoots[s.id];
            const same = place && place.connectionId === connectionId && place.anchor === anchorKey(s.anchor);
            if (same && place.root) return { ...s, connectionId, root: place.root };
            // Not found in this person's own Dropbox (yet): not read, rather than read by someone else's path.
            const unreachable = s.provider === 'dropbox' ? (here?.unreachable ?? NOT_FOUND_YET) : undefined;
            return { ...s, connectionId, ...(unreachable ? { unreachable } : {}) };
          }),
        });
      }
    }
    if (
      attach.evidence &&
      attach.evidence.projectId === projectId &&
      !db.evidence.some((e) => e.id === attach.evidence!.id)
    ) {
      db.evidence.push(attach.evidence);
    } else if (attach.evidence && attach.evidence.projectId === projectId) {
      // A document found somewhere else by its fingerprint: only where it is changes, never what it is.
      const rec = db.evidence.find((e) => e.id === attach.evidence!.id);
      const got = attach.evidence;
      // A text version given its word positions after it was made: only that is taken, and only where it has none.
      if (rec && rec.sha256 === got.sha256 && !rec.positions && got.positions) {
        rec.positions = got.positions;
        store.save();
      }
      if (
        rec &&
        rec.sha256 === got.sha256 &&
        rec.size === got.size &&
        got.relocatedFrom &&
        rec.fileRef !== got.fileRef
      ) {
        Object.assign(rec, {
          provider: got.provider,
          fileRef: got.fileRef,
          path: got.path,
          version: got.version,
          providerHash: got.providerHash,
          providerHashVerified: got.providerHashVerified,
          modifiedAt: got.modifiedAt,
          relocatedFrom: got.relocatedFrom,
        });
      }
    }
    // Whether a thread is resolved is changed only by resolving or reopening it (threadState below), so an edit
    // to a highlight made before its sender saw it resolved does not reopen it.
    const keepResolution = <T extends { id: string; resolved?: { by: string; at: string } }>(
      incoming: T,
      list: T[],
    ): T => {
      const { resolved: _theirs, ...rest } = incoming;
      const mine = list.find((x) => x.id === incoming.id)?.resolved;
      return (mine ? { ...rest, resolved: mine } : rest) as T;
    };
    if (attach.annotation && attach.annotation.projectId === projectId) {
      const annotation = keepResolution(attach.annotation, db.annotations);
      db.annotations = [...db.annotations.filter((a) => a.id !== annotation.id), annotation];
    }
    if (attach.annotationRemoved) {
      db.annotations = db.annotations.filter((a) => !(a.projectId === projectId && a.id === attach.annotationRemoved));
      dropThread(store, projectId, { kind: 'annotation', id: attach.annotationRemoved });
      dropPassageLinks(store, projectId, attach.annotationRemoved);
    }
    // A link made, or its reason changed: the link as it now stands takes the place of any copy kept.
    if (attach.passageLink && attach.passageLink.projectId === projectId) {
      const link = attach.passageLink;
      db.passageLinks = db.passageLinks.some((l) => l.id === link.id)
        ? db.passageLinks.map((l) => (l.id === link.id ? link : l))
        : [...db.passageLinks, link];
    }
    if (attach.passageLinkRemoved)
      db.passageLinks = db.passageLinks.filter(
        (l) => !(l.projectId === projectId && l.id === attach.passageLinkRemoved),
      );
    if (attach.board && attach.board.projectId === projectId)
      db.boards = [...db.boards.filter((x) => x.id !== attach.board!.id), attach.board];
    if (attach.boardRemoved)
      db.boards = db.boards.filter((x) => !(x.projectId === projectId && x.id === attach.boardRemoved));
    if (attach.frameGrab && attach.frameGrab.projectId === projectId) {
      const grab = keepResolution(attach.frameGrab, db.frameGrabs);
      db.frameGrabs = [...db.frameGrabs.filter((g) => g.id !== grab.id), grab];
    }
    if (attach.findingRemoved) {
      const gone = attach.findingRemoved;
      db.findings = db.findings.filter((f) => !(f.projectId === projectId && f.id === gone));
    }
    if (attach.evidenceRemoved) {
      const gone = attach.evidenceRemoved;
      db.evidence = db.evidence.filter((e) => !(e.projectId === projectId && e.id === gone));
      db.dirtyDerived = db.dirtyDerived.filter((id) => id !== gone);
    }
    if (attach.frameGrabRemoved) {
      db.frameGrabs = db.frameGrabs.filter((g) => !(g.projectId === projectId && g.id === attach.frameGrabRemoved));
      dropThread(store, projectId, { kind: 'frame', id: attach.frameGrabRemoved });
    }
    // A reply stands only under a highlight or frame that is still there, and only from the member who wrote it.
    if (
      attach.reply &&
      threadTarget(store, projectId, attach.reply.target) &&
      mayApplyReply(store, projectId, attach.reply, line.memberId)
    ) {
      const reply = attach.reply;
      // A changed reply keeps its place, which orders replies written in the same millisecond.
      db.threadReplies = db.threadReplies.some((r) => r.id === reply.id)
        ? db.threadReplies.map((r) => (r.id === reply.id ? reply : r))
        : [...db.threadReplies, reply];
    }
    if (attach.threadState && threadTarget(store, projectId, attach.threadState.target)) {
      setResolution(store, projectId, attach.threadState.target, attach.threadState.resolved);
    }
    if (attach.fileNote && attach.fileNote.projectId === projectId) {
      db.fileNotes = [
        ...db.fileNotes.filter((n) => !(n.projectId === projectId && n.key === attach.fileNote!.key)),
        attach.fileNote,
      ];
    }
    if (
      attach.fileLink &&
      attach.fileLink.projectId === projectId &&
      !db.fileLinks.some((l) => l.id === attach.fileLink!.id)
    ) {
      db.fileLinks.push(attach.fileLink);
    }
    if (attach.fileLinkRemoved)
      db.fileLinks = db.fileLinks.filter((l) => !(l.projectId === projectId && l.id === attach.fileLinkRemoved));
    // A dismissal is one decision with one id: seen twice it is the same one, and a person who took it back is heard.
    if (
      attach.tableDismissal &&
      attach.tableDismissal.projectId === projectId &&
      !db.tableDismissals.some((t) => t.id === attach.tableDismissal!.id)
    )
      db.tableDismissals.push(attach.tableDismissal);
    if (attach.tableDismissalRemoved)
      db.tableDismissals = db.tableDismissals.filter(
        (t) => !(t.projectId === projectId && t.id === attach.tableDismissalRemoved),
      );
    // The newest check wins, whichever computer ran it.
    if (attach.crossCheck && !(db.crossChecks[projectId]?.checkedAt > attach.crossCheck.checkedAt)) {
      db.crossChecks[projectId] = attach.crossCheck;
    }
    if (attach.finding && attach.finding.projectId === projectId) {
      db.findings = [...db.findings.filter((f) => f.id !== attach.finding!.id), attach.finding];
    }
    if (attach.fact && attach.fact.projectId === projectId) {
      db.facts = [...db.facts.filter((f) => f.id !== attach.fact!.id), attach.fact];
    }
    if (attach.person && attach.person.projectId === projectId) {
      db.people = [...db.people.filter((p) => p.id !== attach.person!.id), attach.person];
    }
    if (attach.reviewTable && attach.reviewTable.projectId === projectId) {
      const table = attach.reviewTable;
      db.reviewTables = [...db.reviewTables.filter((t) => t.id !== table.id), table];
      // A table from a computer still on the first kind (documents as rows) is brought to files as rows.
      upgradeReviewTables(db);
      pruneCells(store, table);
    }
    if (attach.reviewTableRemoved) {
      const gone = attach.reviewTableRemoved;
      db.reviewTables = db.reviewTables.filter((t) => !(t.projectId === projectId && t.id === gone));
      db.reviewCells = db.reviewCells.filter((c) => !(c.projectId === projectId && c.tableId === gone));
    }
    if (attach.reviewCell && attach.reviewCell.projectId === projectId) {
      const cell = attach.reviewCell;
      // A cell from a computer still on the first kind of table is given its row; the rest here already have theirs.
      upgradeReviewTables({ reviewTables: [], reviewCells: [cell], evidence: db.evidence });
      const table = db.reviewTables.find((t) => t.id === cell.tableId);
      // A cell is kept only where its table still asks its question of its file: one answered on another computer
      // just as the question or the file was taken out has no place to go.
      if (
        cell.rowKey &&
        table &&
        table.columns.some((c) => c.id === cell.columnId) &&
        table.rows.some((r) => r.key === cell.rowKey)
      ) {
        // One cell per file and question: an answer given on another computer replaces the one here.
        const kept = db.reviewCells.filter(
          (c) =>
            c.id !== cell.id &&
            !(c.tableId === cell.tableId && c.columnId === cell.columnId && c.rowKey === cell.rowKey),
        );
        kept.push(cell);
        db.reviewCells = kept;
      }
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
      const { entries, seenFrom: from } = await sync.request<EntriesAnswer>(
        'GET',
        `/projects/${projectId}/entries?after=${head.seq}&limit=${MAX_ENTRIES_PER_REQUEST}`,
      );
      seenFrom = from ?? seenFrom;
      if (entries.length === 0) return;
      const lines: ReplicaLine[] = [];
      let prev = head;
      for (const e of entries) {
        // The chain is recomputed here: a server that dropped, reordered or altered an entry is caught.
        if (
          e.seq !== prev.seq + 1 ||
          e.prevHash !== prev.hash ||
          chainHash(prev.hash, { projectId, ...e }) !== e.hash
        ) {
          throw new Error(
            `The server's log for this project does not check out at entry ${e.seq}: an entry was changed, dropped or reordered. Nothing after entry ${prev.seq} was accepted.`,
          );
        }
        const author = db.devices.find((d) => d.id === e.deviceId);
        if (author && !verify(author.signPub, entrySigningInput(projectId, e.id, e.ciphertext), e.sig)) {
          throw new Error(`Entry ${e.seq} in the server's log is not signed by the computer it is attributed to.`);
        }
        // Decryption fails unless the entry was made with this project's key and is unaltered.
        const payload = JSON.parse(
          decrypt(key, e.ciphertext, `entry|${projectId}|${e.id}`).toString('utf8'),
        ) as Payload;
        // Who wrote it is what the server authenticated, not what the entry claims.
        const claimed = payload.entry.actor;
        const actor =
          claimed === 'system' ? 'system' : claimed.startsWith('agent:') ? `agent:${e.memberId}` : e.memberId;
        const line: ReplicaLine = {
          seq: e.seq,
          id: e.id,
          deviceId: e.deviceId,
          memberId: e.memberId,
          receivedAt: e.receivedAt,
          prevHash: e.prevHash,
          hash: e.hash,
          cipherSha: sha256Hex(e.ciphertext),
          sig: e.sig,
          entry: { ...payload.entry, actor },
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
      if (entries.length < MAX_ENTRIES_PER_REQUEST) return;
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
      seq: l.seq,
      ts: l.entry.ts,
      actor: l.entry.actor,
      projectId,
      action: l.entry.action,
      detail: l.entry.detail,
      prevHash: l.prevHash,
      hash: l.hash,
    }));
    const queued = new Set(db.outbox.map((o) => o.id));
    const waiting = audit
      .readAll()
      .filter(
        (e) =>
          e.projectId === projectId &&
          !have.has(`${sync.deviceId}-${e.seq}`) &&
          queued.has(`${sync.deviceId}-${e.seq}`),
      );
    return [...fromServer, ...waiting.map((e) => ({ ...e, seq: 0 }))];
  };

  /** One shared project's own log, as held here, checked against the server's chain for it: nothing else is read. */
  const verifyReplica = (projectId: string): AuditVerification => {
    const p = db.projects.find((x) => x.id === projectId);
    let prev = { seq: 0, hash: GENESIS_HASH };
    let count = 0;
    for (const l of readReplica(projectId)) {
      if (l.seq !== prev.seq + 1 || l.prevHash !== prev.hash || chainHash(prev.hash, { projectId, ...l }) !== l.hash)
        return {
          ok: false,
          count,
          scope: 'project',
          brokenAtSeq: l.seq,
          reason: `The shared log of "${p?.name ?? 'this project'}" breaks at entry ${l.seq}: an entry was changed, removed or reordered.`,
        };
      prev = { seq: l.seq, hash: l.hash };
      count += 1;
    }
    return { ok: true, count, scope: 'project' };
  };

  /** Recheck every stored replica against its chain. */
  const verifyReplicas = (): { ok: boolean; count: number; reason?: string } => {
    let count = 0;
    for (const p of db.projects) {
      let prev = { seq: 0, hash: GENESIS_HASH };
      for (const l of readReplica(p.id)) {
        if (
          l.seq !== prev.seq + 1 ||
          l.prevHash !== prev.hash ||
          chainHash(prev.hash, { projectId: p.id, ...l }) !== l.hash
        ) {
          return { ok: false, count, reason: `The shared log of "${p.name}" breaks at entry ${l.seq}.` };
        }
        prev = { seq: l.seq, hash: l.hash };
        count += 1;
      }
    }
    return { ok: true, count };
  };

  /** Queue an entry written before the project was shared, as it was, with a note of how it was moved. */
  const enqueuePast = (entry: AuditEntry, moved: Record<string, unknown>): void => {
    if (!isShared(entry.projectId)) return;
    const projectId = entry.projectId;
    const id = `${sync.deviceId}-${entry.seq}`;
    if (db.outbox.some((o) => o.id === id)) return;
    const attach = attachmentFor(entry);
    const payload: Payload = {
      v: 1,
      entry: { ts: entry.ts, actor: entry.actor, action: entry.action, detail: { ...entry.detail, moved } },
      ...(attach ? { attach } : {}),
    };
    const ciphertext = encrypt(projectKey(projectId)!, JSON.stringify(payload), `entry|${projectId}|${id}`);
    db.outbox.push({ id, projectId, ciphertext, sig: sign(sync.keys(), entrySigningInput(projectId, id, ciphertext)) });
  };

  /** Drop this computer's copy of a project's log and its unsent entries. */
  const forget = (projectId: string): void => {
    db.outbox = db.outbox.filter((e) => e.projectId !== projectId);
    delete db.replica[projectId];
    fs.rmSync(replicaFile(projectId), { force: true });
  };

  return {
    enqueue,
    enqueuePast,
    flush,
    flushOnce,
    setBatchLimit,
    pull,
    rebuild,
    log,
    verifyReplicas,
    verifyReplica,
    roleOf,
    forget,
    /** The address the server last saw this computer calling from. */
    seenFrom: (): string | null => seenFrom,
  };
}

export type Replica = ReturnType<typeof createReplica>;
