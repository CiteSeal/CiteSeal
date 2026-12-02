import type { CloudEntry, FileLink, FileNote, Project } from '../shared/types';
import type { AuditLog } from './audit';
import type { Store } from './store';
import { newId, now } from './util';

/**
 * Labels on files: a title, a category, tags, the date a document was written, and stated links between
 * files. They belong to the project, not to the files: nothing is written to the source.
 */

export const fileKey = (sourceId: string, fileRef: string) => `${sourceId}:${fileRef}`;

const DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
const clean = (tag: string) => tag.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);

export interface NotePatch {
  title?: string;
  category?: string;
  tags?: string[];
  addTags?: string[];
  removeTags?: string[];
  authoredAt?: string;
  authoredBasis?: string;
}

export function noteFile(
  store: Store,
  audit: AuditLog,
  actor: string,
  project: Project,
  file: { sourceId: string; entry: Pick<CloudEntry, 'ref' | 'name' | 'path'> },
  patch: NotePatch,
): FileNote {
  if (patch.authoredAt && !DATE.test(patch.authoredAt)) {
    throw new Error(`"${patch.authoredAt}" is not a date this accepts. Use YYYY, YYYY-MM or YYYY-MM-DD.`);
  }
  const db = store.db;
  const key = fileKey(file.sourceId, file.entry.ref);
  let note = db.fileNotes.find((n) => n.projectId === project.id && n.key === key);
  if (!note) {
    note = {
      key,
      projectId: project.id,
      sourceId: file.sourceId,
      fileRef: file.entry.ref,
      name: file.entry.name,
      path: file.entry.path,
      tags: [],
      updatedBy: actor,
      updatedAt: now(),
    };
    db.fileNotes.push(note);
  }
  let tags = patch.tags ? patch.tags.map(clean) : [...note.tags, ...(patch.addTags ?? []).map(clean)];
  const drop = new Set((patch.removeTags ?? []).map(clean));
  tags = [...new Set(tags.filter((t) => t && !drop.has(t)))].sort();
  const set = <K extends 'title' | 'category' | 'authoredAt' | 'authoredBasis'>(
    field: K,
    value: string | undefined,
  ) => {
    if (value === undefined) return;
    if (value.trim() === '') delete note![field];
    else note![field] = value.trim();
  };
  set('title', patch.title?.replace(/\s+/g, ' ').slice(0, 200));
  set('category', patch.category?.toLowerCase());
  set('authoredAt', patch.authoredAt);
  set('authoredBasis', patch.authoredBasis);
  Object.assign(note, { tags, name: file.entry.name, path: file.entry.path, updatedBy: actor, updatedAt: now() });
  store.save();
  audit.append({
    actor,
    projectId: project.id,
    action: 'file.label',
    detail: {
      key,
      name: note.name,
      path: note.path,
      title: note.title ?? null,
      category: note.category ?? null,
      tags: note.tags,
      authoredAt: note.authoredAt ?? null,
      authoredBasis: note.authoredBasis ?? null,
    },
  });
  return note;
}

export function linkFiles(
  store: Store,
  audit: AuditLog,
  actor: string,
  project: Project,
  a: { sourceId: string; entry: Pick<CloudEntry, 'ref' | 'name' | 'path'> },
  b: { sourceId: string; entry: Pick<CloudEntry, 'ref' | 'name' | 'path'> },
  relation: string,
  note?: string,
): FileLink {
  const from = fileKey(a.sourceId, a.entry.ref);
  const to = fileKey(b.sourceId, b.entry.ref);
  if (from === to) throw new Error('A file cannot be linked to itself.');
  const db = store.db;
  // Both ends appear in the file list even if they carry no other label yet.
  for (const f of [a, b]) {
    if (!db.fileNotes.some((n) => n.projectId === project.id && n.key === fileKey(f.sourceId, f.entry.ref))) {
      db.fileNotes.push({
        key: fileKey(f.sourceId, f.entry.ref),
        projectId: project.id,
        sourceId: f.sourceId,
        fileRef: f.entry.ref,
        name: f.entry.name,
        path: f.entry.path,
        tags: [],
        updatedBy: actor,
        updatedAt: now(),
      });
    }
  }
  const existing = db.fileLinks.find(
    (l) => l.projectId === project.id && l.from === from && l.to === to && l.relation === relation.trim(),
  );
  if (existing) return existing;
  const link: FileLink = {
    id: newId('lnk'),
    projectId: project.id,
    from,
    to,
    relation: relation.trim().slice(0, 80),
    ...(note?.trim() ? { note: note.trim() } : {}),
    by: actor,
    at: now(),
  };
  db.fileLinks.push(link);
  store.save();
  audit.append({
    actor,
    projectId: project.id,
    action: 'file.link',
    detail: {
      linkId: link.id,
      from,
      to,
      fromName: a.entry.name,
      toName: b.entry.name,
      relation: link.relation,
      note: link.note ?? null,
    },
  });
  return link;
}
