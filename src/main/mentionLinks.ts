import { deriveMentionLinks, type MentionSource } from '../shared/mentionLinks';
import type { DocumentLink, EvidenceRecord, FileLink, FileNote } from '../shared/types';
import { fileRecordIn } from '../shared/parts';
import { fileKey } from './fileindex';
import type { Store } from './store';

/**
 * The links that mentions make between files, worked out from the texts each time and never stored, synced or
 * audited: the texts themselves are, and a link follows them. A text is counted where it can be edited away:
 * a highlight's comment, a reply that is not deleted, a note on a captured frame, and a finding a person has not
 * rejected. Facts, people's notes and review-table cells take no mentions, so they are not read.
 */

type Db = Store['db'];

/** The file a document belongs to, as the Files tab keeps files: a copy the app made belongs to its original, a part is its own. */
function fileRecordOf(db: Db, projectId: string, evidenceId: string): EvidenceRecord | null {
  const rec = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
  return rec ? fileRecordIn(db.evidence, rec) : null;
}

/** The text of every highlight, reply, finding and frame note in a project, each with the documents it is written on. */
export function mentionSources(db: Db, projectId: string): MentionSource[] {
  const sources: MentionSource[] = [];
  const has = (text: string | undefined): text is string => Boolean(text?.includes('@['));
  const annotations = new Map<string, Db['annotations'][number]>();
  for (const a of db.annotations) {
    if (a.projectId !== projectId) continue;
    annotations.set(a.id, a);
    if (has(a.comment))
      sources.push({
        where: 'highlight',
        id: a.id,
        text: a.comment,
        on: [{ evidenceId: a.evidenceId, page: a.page }],
        by: a.by,
        at: a.at,
      });
  }
  const grabs = new Map<string, Db['frameGrabs'][number]>();
  for (const g of db.frameGrabs) {
    if (g.projectId !== projectId) continue;
    grabs.set(g.id, g);
    if (has(g.comment))
      sources.push({
        where: 'frame',
        id: g.id,
        text: g.comment,
        on: [{ evidenceId: g.evidenceId, atSeconds: g.atSeconds }],
        by: g.by,
        at: g.at,
      });
  }
  for (const r of db.threadReplies) {
    if (r.projectId !== projectId || r.deletedAt || !has(r.body)) continue;
    const a = r.target.kind === 'annotation' ? annotations.get(r.target.id) : undefined;
    const g = r.target.kind === 'frame' ? grabs.get(r.target.id) : undefined;
    const on = a
      ? { evidenceId: a.evidenceId, page: a.page }
      : g
        ? { evidenceId: g.evidenceId, atSeconds: g.atSeconds }
        : null;
    // A reply whose highlight is gone is on nothing.
    if (on) sources.push({ where: 'reply', id: r.id, text: r.body, on: [on], by: r.by, at: r.at });
  }
  for (const f of db.findings) {
    if (f.projectId !== projectId || f.status === 'rejected') continue;
    const text = [f.title, f.summary].filter(has).join('\n');
    if (!text) continue;
    const on = [
      ...f.citations.map((c) => ({ evidenceId: c.evidenceId, page: c.page })),
      ...(f.about ? [{ evidenceId: f.about.evidenceId }] : []),
    ];
    sources.push({ where: 'finding', id: f.id, text, on, by: f.author ?? f.proposedBy, at: f.createdAt });
  }
  return sources;
}

/** The links mentions make between the project's files. */
export function mentionLinks(db: Db, projectId: string): FileLink[] {
  const sources = mentionSources(db, projectId);
  if (sources.length === 0) return [];
  const keys = new Map<string, string | null>();
  return deriveMentionLinks(projectId, sources, (evidenceId) => {
    if (!keys.has(evidenceId)) {
      const file = fileRecordOf(db, projectId, evidenceId);
      keys.set(evidenceId, file ? fileKey(file.sourceId, file.fileRef) : null);
    }
    return keys.get(evidenceId)!;
  });
}

/** Every link of a project: those a person or the assistant stated, then those mentions make. */
export function allLinks(db: Db, projectId: string): FileLink[] {
  return [...db.fileLinks.filter((l) => l.projectId === projectId), ...mentionLinks(db, projectId)];
}

/**
 * A file as the links name it: its labels when it has any, else just where it is. Nothing is saved for it; a file
 * joined only by a mention is not labeled by that.
 */
export function notesByKey(db: Db, projectId: string): (key: string) => FileNote | null {
  const labeled = new Map<string, FileNote>();
  for (const n of db.fileNotes) if (n.projectId === projectId && !labeled.has(n.key)) labeled.set(n.key, n);
  let byFile: Map<string, EvidenceRecord> | null = null;
  return (key) => {
    const note = labeled.get(key);
    if (note) return note;
    if (!byFile) {
      byFile = new Map();
      for (const e of db.evidence) {
        const k = fileKey(e.sourceId, e.fileRef);
        if (e.projectId === projectId && !byFile.has(k)) byFile.set(k, e);
      }
    }
    const rec = byFile.get(key);
    const file = rec && fileRecordIn(db.evidence, rec);
    if (!file || fileKey(file.sourceId, file.fileRef) !== key) return null;
    return {
      key,
      projectId,
      sourceId: file.sourceId,
      fileRef: file.fileRef,
      name: file.name,
      path: file.path,
      tags: [],
      updatedBy: file.acquiredBy,
      updatedAt: file.acquiredAt,
    };
  };
}

/** The links that join a file to others, read from the file's side. */
export function linksOfFile(db: Db, projectId: string, key: string): DocumentLink[] {
  const noteOf = notesByKey(db, projectId);
  return allLinks(db, projectId)
    .filter((l) => l.from === key || l.to === key)
    .map((link) => {
      const outgoing = link.from === key;
      return { link, outgoing, other: noteOf(outgoing ? link.to : link.from) };
    });
}

/** The same links, as one string to tell whether a change to a text moved any of them. */
export const mentionSignature = (db: Db, projectId: string): string => JSON.stringify(mentionLinks(db, projectId));
