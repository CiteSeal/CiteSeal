import type { Annotation, HighlightColor, Project } from '../shared/types';
import type { AuditLog } from './audit';
import type { AccessInfo, EvidenceStore } from './evidence';
import type { Store } from './store';
import { newId, now } from './util';

/**
 * Highlights and comments. Each is anchored to a page and the exact words on it, and is refused
 * unless those words are really there, the same rule a finding's citation is held to.
 */

/** Line breaks and spacing differ between renderings of the same page, so they are ignored when matching. */
const squash = (text: string) => text.normalize('NFKC').replace(/\s+/g, '');

export interface AnnotationInput {
  id?: string;
  evidenceId: string;
  page: number;
  quote: string;
  color?: HighlightColor;
  comment?: string;
}

export async function saveAnnotation(
  deps: { store: Store; audit: AuditLog; evidence: EvidenceStore }, project: Project, input: AnnotationInput,
  access: AccessInfo,
): Promise<Annotation> {
  const { store, audit, evidence } = deps;
  const quote = input.quote.trim();
  if (squash(quote).length < 2) throw new Error('Select some words to highlight.');
  // Marking a document is reading it: logged against it, and against the document it was made from.
  const rec = evidence.open(input.evidenceId, project.id, access);
  const text = await evidence.text(rec);
  const pageText = text.pages[input.page - 1];
  if (pageText === undefined) throw new Error(`"${rec.name}" has no ${text.unit} ${input.page}.`);
  if (!squash(pageText).includes(squash(quote))) {
    throw new Error(`Those words do not appear on ${text.unit} ${input.page} of "${rec.name}", so they cannot be highlighted there.`);
  }

  // A mark on a copy is a mark on the original: find the same words in it.
  let origin: Annotation['origin'];
  const parent = evidence.parentOf(rec);
  if (parent) {
    origin = { evidenceId: parent.id, name: parent.name };
    try {
      const parentText = await evidence.text(parent);
      const at = parentText.pages.findIndex((p) => squash(p).includes(squash(quote)));
      if (at >= 0) origin = { ...origin, unit: parentText.unit, page: at + 1 };
    } catch { /* the original cannot be read right now: the link to it stands without a place */ }
  }

  const db = store.db;
  const existing = input.id ? db.annotations.find((a) => a.id === input.id && a.projectId === project.id) : undefined;
  if (input.id && !existing) throw new Error('That highlight no longer exists.');
  const annotation: Annotation = {
    id: existing?.id ?? newId('ann'), projectId: project.id, evidenceId: rec.id, sha256: rec.sha256, page: input.page, quote,
    color: input.color ?? existing?.color ?? 'yellow', comment: (input.comment ?? existing?.comment ?? '').trim(),
    ...(origin ? { origin } : {}),
    by: existing?.by ?? access.actor, at: existing?.at ?? now(), ...(existing ? { updatedAt: now() } : {}),
  };
  db.annotations = [...db.annotations.filter((a) => a.id !== annotation.id), annotation];
  store.save();
  audit.append({
    actor: access.actor, projectId: project.id, action: 'annotation.save',
    detail: {
      annotationId: annotation.id, evidenceId: rec.id, name: rec.name, sha256: rec.sha256, page: annotation.page, color: annotation.color,
      quote: annotation.quote, comment: annotation.comment,
      ...(origin ? { originEvidenceId: origin.evidenceId, originName: origin.name, originPage: origin.page ?? null } : {}),
      edited: Boolean(existing),
    },
  });
  return annotation;
}

export function removeAnnotation(deps: { store: Store; audit: AuditLog }, project: Project, annotationId: string, actor: string): void {
  const db = deps.store.db;
  const gone = db.annotations.find((a) => a.id === annotationId && a.projectId === project.id);
  if (!gone) return;
  db.annotations = db.annotations.filter((a) => a.id !== annotationId);
  deps.store.save();
  // The words and the comment stay in the log: removing a highlight does not erase that it was made.
  deps.audit.append({
    actor, projectId: project.id, action: 'annotation.remove',
    detail: { annotationId, evidenceId: gone.evidenceId, page: gone.page, quote: gone.quote, comment: gone.comment, madeBy: gone.by },
  });
}

/** The highlights on a document, together with those made on copies derived from it. */
export function annotationsFor(store: Store, projectId: string, evidenceId: string): Annotation[] {
  return store.db.annotations
    .filter((a) => a.projectId === projectId && (a.evidenceId === evidenceId || a.origin?.evidenceId === evidenceId))
    .sort((a, b) => a.page - b.page || a.at.localeCompare(b.at));
}
