import type { Annotation, PassageEnd, PassageLink, PassageLinkView, Project } from '../shared/types';
import type { AuditLog } from './audit';
import type { Store } from './store';
import { newId, now } from './util';

/**
 * Passages linked to each other: two highlights a person said belong together. A link joins highlights, never bare
 * words, so each end has already been checked against its page; it says nothing of its own about the documents.
 */

/** What the log keeps of one end: enough to say what was joined after the highlight is gone. */
const endDetail = (a: Annotation) => ({
  annotationId: a.id,
  evidenceId: a.evidenceId,
  page: a.page,
  quote: a.quote,
  ...(a.region ? { region: true } : {}),
  ...(a.point ? { point: a.point.n } : {}),
});

export function linkPassages(
  deps: { store: Store; audit: AuditLog },
  project: Project,
  fromId: string,
  toId: string,
  note: string | undefined,
  actor: string,
): PassageLink {
  const db = deps.store.db;
  const find = (id: string) => db.annotations.find((a) => a.id === id && a.projectId === project.id);
  const from = find(fromId);
  const to = find(toId);
  if (!from || !to) throw new Error('That highlight no longer exists.');
  if (from.id === to.id) throw new Error('Choose another passage: a passage cannot be linked to itself.');
  const already = db.passageLinks.find(
    (l) =>
      l.projectId === project.id && ((l.from === from.id && l.to === to.id) || (l.from === to.id && l.to === from.id)),
  );
  if (already) throw new Error('These two passages are already linked.');
  const words = note?.replace(/\s+/g, ' ').trim().slice(0, 500);
  const link: PassageLink = {
    id: newId('plink'),
    projectId: project.id,
    from: from.id,
    to: to.id,
    ...(words ? { note: words } : {}),
    by: actor,
    at: now(),
  };
  db.passageLinks = [...db.passageLinks, link];
  deps.store.save();
  deps.audit.append({
    actor,
    projectId: project.id,
    action: 'passage.link',
    detail: { linkId: link.id, from: endDetail(from), to: endDetail(to), ...(words ? { note: words } : {}) },
  });
  return link;
}

/** Says, or changes, why two passages are linked; an empty note takes the reason away. */
export function notePassageLink(
  deps: { store: Store; audit: AuditLog },
  project: Project,
  linkId: string,
  note: string | undefined,
  actor: string,
): PassageLink {
  const db = deps.store.db;
  const link = db.passageLinks.find((l) => l.id === linkId && l.projectId === project.id);
  if (!link) throw new Error('That link no longer exists.');
  const words = note?.replace(/\s+/g, ' ').trim().slice(0, 500) || undefined;
  if (words === link.note) return link;
  const { note: was, ...rest } = link;
  const changed: PassageLink = { ...rest, ...(words ? { note: words } : {}) };
  db.passageLinks = db.passageLinks.map((l) => (l.id === linkId ? changed : l));
  deps.store.save();
  const end = (id: string) => {
    const a = db.annotations.find((x) => x.id === id);
    return a ? endDetail(a) : { annotationId: id };
  };
  deps.audit.append({
    actor,
    projectId: project.id,
    action: 'passage.note',
    detail: {
      linkId,
      from: end(link.from),
      to: end(link.to),
      ...(words ? { note: words } : {}),
      ...(was ? { was } : {}),
    },
  });
  return changed;
}

export function unlinkPassages(
  deps: { store: Store; audit: AuditLog },
  project: Project,
  linkId: string,
  actor: string,
): void {
  const db = deps.store.db;
  const link = db.passageLinks.find((l) => l.id === linkId && l.projectId === project.id);
  if (!link) return;
  db.passageLinks = db.passageLinks.filter((l) => l.id !== linkId);
  deps.store.save();
  const end = (id: string) => {
    const a = db.annotations.find((x) => x.id === id);
    return a ? endDetail(a) : { annotationId: id };
  };
  deps.audit.append({
    actor,
    projectId: project.id,
    action: 'passage.unlink',
    detail: {
      linkId,
      from: end(link.from),
      to: end(link.to),
      ...(link.note ? { note: link.note } : {}),
      madeBy: link.by,
    },
  });
}

/** Drops the links to a highlight that is being removed. Returns how many there were. Saving is left to the caller. */
export function dropPassageLinks(store: Store, projectId: string, annotationId: string): number {
  const before = store.db.passageLinks.length;
  store.db.passageLinks = store.db.passageLinks.filter(
    (l) => !(l.projectId === projectId && (l.from === annotationId || l.to === annotationId)),
  );
  return before - store.db.passageLinks.length;
}

/**
 * Every passage link in a project with both its ends, oldest first; with `annotationIds`, only those touching one of
 * them. A link whose highlight is gone (removed on another computer, say) is left out.
 */
export function passageLinksOf(
  store: Store,
  projectId: string,
  unitOf: (evidenceId: string) => PassageEnd['unit'],
  annotationIds?: ReadonlySet<string>,
): PassageLinkView[] {
  const db = store.db;
  const byId = new Map(db.annotations.filter((a) => a.projectId === projectId).map((a) => [a.id, a]));
  const end = (a: Annotation): PassageEnd => ({
    annotationId: a.id,
    evidenceId: a.evidenceId,
    fileName: db.evidence.find((e) => e.id === a.evidenceId)?.name ?? 'A document no longer in the project',
    unit: unitOf(a.evidenceId),
    page: a.page,
    quote: a.quote,
    color: a.color,
    ...(a.region ? { region: true } : {}),
    ...(a.point ? { point: a.point.n } : {}),
  });
  const out: PassageLinkView[] = [];
  for (const l of db.passageLinks) {
    if (l.projectId !== projectId) continue;
    if (annotationIds && !annotationIds.has(l.from) && !annotationIds.has(l.to)) continue;
    const from = byId.get(l.from);
    const to = byId.get(l.to);
    if (!from || !to) continue;
    out.push({ ...l, ends: [end(from), end(to)] });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
