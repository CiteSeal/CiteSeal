import type { Annotation, FrameGrab, Project, ThreadReply, ThreadTarget } from '../shared/types';
import type { AuditLog } from './audit';
import type { Store } from './store';
import { newId, now } from './util';

/**
 * Threads of replies under highlights and captured frames. The highlight's or frame's own comment
 * opens the thread. Each reply is a record of its own, written and changed only by the person who
 * wrote it, so in a shared project two people replying at once on different computers both keep
 * their reply: neither overwrites the highlight, or the other's reply.
 */

export const MAX_REPLY = 8000;

type Deps = { store: Store; audit: AuditLog };

/** The highlight or frame a thread hangs from, in this project. */
export function threadTarget(
  store: Store,
  projectId: string,
  target: ThreadTarget,
): { kind: 'annotation'; item: Annotation } | { kind: 'frame'; item: FrameGrab } | null {
  if (target.kind === 'annotation') {
    const item = store.db.annotations.find((a) => a.id === target.id && a.projectId === projectId);
    return item ? { kind: 'annotation', item } : null;
  }
  if (target.kind === 'frame') {
    const item = store.db.frameGrabs.find((g) => g.id === target.id && g.projectId === projectId);
    return item ? { kind: 'frame', item } : null;
  }
  return null;
}

const sameTarget = (a: ThreadTarget, b: ThreadTarget) => a.kind === b.kind && a.id === b.id;

/** Where the thread is, for the audit log: the document, and the page or moment. */
function placeOf(store: Store, found: NonNullable<ReturnType<typeof threadTarget>>): Record<string, unknown> {
  const name = store.db.evidence.find((e) => e.id === found.item.evidenceId)?.name ?? null;
  return found.kind === 'annotation'
    ? { evidenceId: found.item.evidenceId, name, page: found.item.page, quote: found.item.quote }
    : { evidenceId: found.item.evidenceId, name, atSeconds: found.item.atSeconds };
}

function cleanBody(body: string): string {
  const text = String(body ?? '').trim();
  if (!text) throw new Error('Write a reply first.');
  if (text.length > MAX_REPLY) throw new Error(`A reply can be at most ${MAX_REPLY} characters.`);
  return text;
}

function needTarget(store: Store, projectId: string, target: ThreadTarget) {
  const found = threadTarget(store, projectId, target);
  if (!found)
    throw new Error(
      target.kind === 'frame' ? 'That captured frame no longer exists.' : 'That highlight no longer exists.',
    );
  return found;
}

export function replyToThread(
  deps: Deps,
  project: Project,
  target: ThreadTarget,
  body: string,
  actor: string,
): ThreadReply {
  const { store, audit } = deps;
  const found = needTarget(store, project.id, target);
  const reply: ThreadReply = {
    id: newId('rep'),
    projectId: project.id,
    target: { kind: target.kind, id: target.id },
    body: cleanBody(body),
    by: actor,
    at: now(),
  };
  store.db.threadReplies.push(reply);
  store.save();
  audit.append({
    actor,
    projectId: project.id,
    action: 'thread.reply',
    detail: { replyId: reply.id, target: reply.target, ...placeOf(store, found), body: reply.body },
  });
  return reply;
}

function ownReply(store: Store, projectId: string, replyId: string, actor: string): ThreadReply {
  const reply = store.db.threadReplies.find((r) => r.id === replyId && r.projectId === projectId);
  if (!reply || reply.deletedAt) throw new Error('That reply no longer exists.');
  if (reply.by !== actor) throw new Error('Only the person who wrote a reply can change it.');
  return reply;
}

export function editThreadReply(
  deps: Deps,
  project: Project,
  replyId: string,
  body: string,
  actor: string,
): ThreadReply {
  const { store, audit } = deps;
  const before = ownReply(store, project.id, replyId, actor);
  const text = cleanBody(body);
  if (text === before.body) return before;
  // A new object, not a change in place: the store tells changed rows by comparing them.
  const reply: ThreadReply = { ...before, body: text, editedAt: now() };
  store.db.threadReplies = store.db.threadReplies.map((r) => (r.id === reply.id ? reply : r));
  store.save();
  audit.append({
    actor,
    projectId: project.id,
    action: 'thread.edit',
    detail: { replyId, target: reply.target, before: before.body, body: reply.body },
  });
  return reply;
}

export function deleteThreadReply(deps: Deps, project: Project, replyId: string, actor: string): void {
  const { store, audit } = deps;
  const before = ownReply(store, project.id, replyId, actor);
  // Kept in its place, emptied: the thread still reads in order, and what it said is in the log.
  const reply: ThreadReply = { ...before, body: '', deletedAt: now() };
  store.db.threadReplies = store.db.threadReplies.map((r) => (r.id === reply.id ? reply : r));
  store.save();
  audit.append({
    actor,
    projectId: project.id,
    action: 'thread.delete',
    detail: { replyId, target: reply.target, body: before.body },
  });
}

export function resolveThread(
  deps: Deps,
  project: Project,
  target: ThreadTarget,
  resolved: boolean,
  actor: string,
): void {
  const { store, audit } = deps;
  const found = needTarget(store, project.id, target);
  if (Boolean(found.item.resolved) === resolved) return;
  setResolution(store, project.id, target, resolved ? { by: actor, at: now() } : null);
  store.save();
  audit.append({
    actor,
    projectId: project.id,
    action: resolved ? 'thread.resolve' : 'thread.reopen',
    detail: { target: { kind: target.kind, id: target.id }, ...placeOf(store, found) },
  });
}

/** Mark a thread resolved or open. Replaces the highlight or frame with a new object, as the store expects. */
export function setResolution(
  store: Store,
  projectId: string,
  target: ThreadTarget,
  resolution: { by: string; at: string } | null,
): void {
  const db = store.db;
  const apply = <T extends { id: string; projectId: string; resolved?: { by: string; at: string } }>(x: T): T => {
    if (x.id !== target.id || x.projectId !== projectId) return x;
    const { resolved: _was, ...rest } = x;
    return (resolution ? { ...rest, resolved: resolution } : rest) as T;
  };
  if (target.kind === 'annotation') db.annotations = db.annotations.map(apply);
  else db.frameGrabs = db.frameGrabs.map(apply);
}

/** Replies under one highlight or frame, oldest first. */
export function repliesTo(store: Store, projectId: string, target: ThreadTarget): ThreadReply[] {
  return store.db.threadReplies
    .filter((r) => r.projectId === projectId && sameTarget(r.target, target))
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

/** Replies under any of these highlights and frames, oldest first. */
export function repliesUnder(store: Store, projectId: string, targets: ThreadTarget[]): ThreadReply[] {
  const keys = new Set(targets.map((t) => `${t.kind}:${t.id}`));
  return (
    store.db.threadReplies
      .filter((r) => r.projectId === projectId && keys.has(`${r.target.kind}:${r.target.id}`))
      // Replies written in the same millisecond keep the order they were added in (the sort is stable); their
      // random ids would put them in any order.
      .sort((a, b) => a.at.localeCompare(b.at))
  );
}

/** When a highlight or frame is removed, its thread goes with it. The removal's log entry counts what went. */
export function dropThread(store: Store, projectId: string, target: ThreadTarget): number {
  const before = store.db.threadReplies.length;
  store.db.threadReplies = store.db.threadReplies.filter(
    (r) => !(r.projectId === projectId && sameTarget(r.target, target)),
  );
  return before - store.db.threadReplies.length;
}

/**
 * Whether a teammate's reply, as their computer published it, may be taken in. It must be written by
 * the member whose computer sent it (or their assistant), and may only replace a reply by the same writer.
 */
export function mayApplyReply(store: Store, projectId: string, reply: ThreadReply, memberId: string): boolean {
  if (reply.projectId !== projectId) return false;
  if (reply.by !== memberId && reply.by !== `agent:${memberId}`) return false;
  const existing = store.db.threadReplies.find((r) => r.id === reply.id);
  return !existing || (existing.projectId === projectId && existing.by === reply.by);
}
