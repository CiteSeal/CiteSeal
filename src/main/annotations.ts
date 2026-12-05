import type { Annotation, EvidenceRecord, HighlightColor, PageRegion, Project, ScanWord } from '../shared/types';
import type { AuditLog } from './audit';
import type { AccessInfo, EvidenceStore } from './evidence';
import type { Store } from './store';
import { isMarkdownName, markdownText, quoteAppears } from './extract';
import { dropThread } from './threads';
import { dropPassageLinks } from './passages';
import { newId, now } from './util';
import { squash } from '../shared/text';
import { cleanTags } from '../shared/tags';
import { readingOrder } from '../shared/scanOrder';
import { lineText } from './forensics/layout';

/**
 * Highlights and comments. Each is anchored to a page and the exact words on it, and is refused
 * unless those words are really there, the same rule a finding's citation is held to.
 */

/**
 * Whether the words are on the page. In a Markdown file they are compared with the words as they read
 * once formatted too, since that is what is shown and selected: no heading hashes, bullets or asterisks.
 */
const onPage = (pageText: string, quote: string, markdown: boolean, dismissed?: string[]) =>
  squash(pageText).includes(squash(quote)) ||
  quoteAppears(pageText, quote, markdown, dismissed) ||
  (markdown && squash(markdownText(pageText)).includes(squash(quote)));

/**
 * A selection on a scanned page follows the order the words are laid over the page in (a row of a table across, a date
 * beside its description), which can differ from the order the recognizer wrote the page's text in (the dates down, then
 * the descriptions). The words are there on the page either way, so the selection is also checked against them.
 */
async function onScannedPage(
  scanLines: ((rec: EvidenceRecord, page: number) => Promise<ScanWord[][] | null>) | undefined,
  rec: EvidenceRecord,
  page: number,
  quote: string,
): Promise<boolean> {
  if (!scanLines) return false;
  try {
    const lines = await scanLines(rec, page);
    if (!lines) return false;
    const text = readingOrder(lines).map(lineText).join('\n');
    return onPage(text, quote, false);
  } catch {
    return false;
  }
}

export interface AnnotationInput {
  id?: string;
  evidenceId: string;
  page: number;
  quote: string;
  region?: PageRegion;
  /** A point on the page, as fractions of its width and height. Numbered when it is saved. */
  point?: { x: number; y: number };
  color?: HighlightColor;
  comment?: string;
  /** Its tags, all of them. Left out, the tags it has stay. */
  tags?: string[];
}

/** An area must be on the page and big enough to see. Kept to four decimals, enough for any page. */
function checkRegion(r: PageRegion): PageRegion {
  const round = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000;
  if (![r.x0, r.y0, r.x1, r.y1].every((v) => typeof v === 'number' && Number.isFinite(v)))
    throw new Error('That area is not on the page.');
  const out = {
    x0: round(Math.min(r.x0, r.x1)),
    y0: round(Math.min(r.y0, r.y1)),
    x1: round(Math.max(r.x0, r.x1)),
    y1: round(Math.max(r.y0, r.y1)),
  };
  if (out.x1 - out.x0 < 0.005 || out.y1 - out.y0 < 0.003) throw new Error('Drag a larger area to highlight it.');
  return out;
}

/** A point must be on the page. */
function checkPoint(p: { x: number; y: number }): { x: number; y: number } {
  if (![p.x, p.y].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1))
    throw new Error('That point is not on the page.');
  const round = (v: number) => Math.round(v * 10_000) / 10_000;
  return { x: round(p.x), y: round(p.y) };
}

export async function saveAnnotation(
  deps: {
    store: Store;
    audit: AuditLog;
    evidence: EvidenceStore;
    /** The words kept for a scanned page, to check a selection against the order they are laid over it in. */
    scanLines?: (rec: EvidenceRecord, page: number) => Promise<ScanWord[][] | null>;
  },
  project: Project,
  input: AnnotationInput,
  access: AccessInfo,
): Promise<Annotation> {
  const { store, audit, evidence } = deps;
  // Editing an area highlight's color or comment keeps its area.
  const before = input.id
    ? store.db.annotations.find((a) => a.id === input.id && a.projectId === project.id)
    : undefined;
  // A mark made on a part and listed with its file (on the file's page) is edited where it was made.
  if (before && before.evidenceId !== input.evidenceId && before.origin?.evidenceId === input.evidenceId) {
    const made = store.db.evidence.find((e) => e.id === before.evidenceId);
    if (made?.derivedFrom?.method === 'split-pdf') input = { ...input, evidenceId: made.id, page: before.page };
  }
  const region = input.point ? undefined : input.region ? checkRegion(input.region) : before?.region;
  const spot = input.point ? checkPoint(input.point) : before?.point;
  // An area or a point marks a place on the page, not words, so there are no words to check.
  const place = Boolean(region || spot);
  const quote = place ? '' : input.quote.trim();
  if (!place && squash(quote).length < 2) throw new Error('Select some words to highlight.');
  if (!Number.isInteger(input.page) || input.page < 1) throw new Error('That page does not exist.');
  // Marking a document is reading it: logged against it, and against the document it was made from.
  const rec = evidence.open(input.evidenceId, project.id, access);
  const part = evidence.partOf(rec);
  if (part && input.page > part.to - part.from + 1)
    throw new Error(`"${rec.name}" has no page ${input.page}: it holds ${part.to - part.from + 1}.`);
  if (!place) {
    const text = await evidence.text(rec);
    const pageText = text.pages[input.page - 1];
    if (pageText === undefined) throw new Error(`"${rec.name}" has no ${text.unit} ${input.page}.`);
    if (
      !onPage(pageText, quote, isMarkdownName(rec.name), text.dismissed?.[input.page]) &&
      !(await onScannedPage(deps.scanLines, rec, input.page, quote))
    ) {
      throw new Error(
        `Those words do not appear on ${text.unit} ${input.page} of "${rec.name}", so they cannot be highlighted there.`,
      );
    }
  }

  // A mark on a copy is a mark on the original: find the same words in it.
  let origin: Annotation['origin'];
  const parent = evidence.parentOf(rec);
  if (part) {
    // A part's pages are the file's pages, so the place is worked out, not searched for: page 1 of a part that
    // starts on page 3 is page 3. It holds for an area or a point too, which have no words to search for.
    origin = { evidenceId: part.parent.id, name: part.parent.name, unit: 'page', page: part.from + input.page - 1 };
  } else if (parent && !place) {
    origin = { evidenceId: parent.id, name: parent.name };
    try {
      const parentText = await evidence.text(parent);
      const at = parentText.pages.findIndex((p, i) =>
        onPage(p, quote, isMarkdownName(parent.name), parentText.dismissed?.[i + 1]),
      );
      if (at >= 0) origin = { ...origin, unit: parentText.unit, page: at + 1 };
    } catch {
      /* the original cannot be read right now: the link to it stands without a place */
    }
  }

  const db = store.db;
  // A new point takes the next number on its document, counting every point ever placed there.
  const nextPoint = () =>
    1 +
    Math.max(
      db.pointsUsed[rec.id] ?? 0,
      ...db.annotations.filter((a) => a.evidenceId === rec.id && a.point).map((a) => a.point!.n),
    );
  const existing = input.id ? db.annotations.find((a) => a.id === input.id && a.projectId === project.id) : undefined;
  if (input.id && !existing) throw new Error('That highlight no longer exists.');
  const tags = input.tags ? cleanTags(input.tags) : (existing?.tags ?? []);
  const annotation: Annotation = {
    id: existing?.id ?? newId('ann'),
    projectId: project.id,
    evidenceId: rec.id,
    sha256: rec.sha256,
    page: input.page,
    quote,
    ...(region ? { region } : {}),
    // An edited point keeps its number.
    ...(spot ? { point: { x: spot.x, y: spot.y, n: before?.point?.n ?? nextPoint() } } : {}),
    color: input.color ?? existing?.color ?? 'yellow',
    comment: (input.comment ?? existing?.comment ?? '').trim(),
    ...(origin ? { origin } : {}),
    by: existing?.by ?? access.actor,
    at: existing?.at ?? now(),
    ...(existing ? { updatedAt: now() } : {}),
    // Resolving is its own step; changing the color or comment leaves the thread as it was.
    ...(existing?.resolved ? { resolved: existing.resolved } : {}),
    ...(tags.length ? { tags } : {}),
  };
  db.annotations = [...db.annotations.filter((a) => a.id !== annotation.id), annotation];
  if (annotation.point) db.pointsUsed[rec.id] = Math.max(db.pointsUsed[rec.id] ?? 0, annotation.point.n);
  store.save();
  audit.append({
    actor: access.actor,
    projectId: project.id,
    action: 'annotation.save',
    detail: {
      annotationId: annotation.id,
      evidenceId: rec.id,
      name: rec.name,
      sha256: rec.sha256,
      page: annotation.page,
      color: annotation.color,
      quote: annotation.quote,
      ...(region ? { region } : {}),
      ...(annotation.point ? { point: annotation.point } : {}),
      comment: annotation.comment,
      ...(tags.length ? { tags } : {}),
      ...(origin
        ? { originEvidenceId: origin.evidenceId, originName: origin.name, originPage: origin.page ?? null }
        : {}),
      edited: Boolean(existing),
    },
  });
  return annotation;
}

export function removeAnnotation(
  deps: { store: Store; audit: AuditLog },
  project: Project,
  annotationId: string,
  actor: string,
): void {
  const db = deps.store.db;
  const gone = db.annotations.find((a) => a.id === annotationId && a.projectId === project.id);
  if (!gone) return;
  db.annotations = db.annotations.filter((a) => a.id !== annotationId);
  const replies = dropThread(deps.store, project.id, { kind: 'annotation', id: annotationId });
  // A link to a passage that is no longer marked goes with it; what it joined stays in the log.
  const links = dropPassageLinks(deps.store, project.id, annotationId);
  deps.store.save();
  // The words and the comment stay in the log: removing a highlight does not erase that it was made.
  deps.audit.append({
    actor,
    projectId: project.id,
    action: 'annotation.remove',
    detail: {
      annotationId,
      evidenceId: gone.evidenceId,
      page: gone.page,
      quote: gone.quote,
      ...(gone.region ? { region: gone.region } : {}),
      ...(gone.point ? { point: gone.point } : {}),
      comment: gone.comment,
      ...(replies ? { replies } : {}),
      ...(links ? { links } : {}),
      ...(gone.tags?.length ? { tags: gone.tags } : {}),
      madeBy: gone.by,
    },
  });
}

/**
 * The highlights on a document, together with those made on copies derived from it. One made on a part of the
 * document comes with the page it has in this document (`page`) and where it was made (`markedOn`), so it shows on
 * the right page of the volume and sorts among the volume's own.
 */
export function annotationsFor(store: Store, projectId: string, evidenceId: string): Annotation[] {
  return store.db.annotations
    .filter((a) => a.projectId === projectId && (a.evidenceId === evidenceId || a.origin?.evidenceId === evidenceId))
    .map((a) => {
      if (a.evidenceId === evidenceId || a.origin?.page === undefined) return a;
      const made = store.db.evidence.find((e) => e.id === a.evidenceId);
      return made?.derivedFrom?.method === 'split-pdf'
        ? { ...a, page: a.origin.page, markedOn: { evidenceId: made.id, name: made.name, page: a.page } }
        : a;
    })
    .sort((a, b) => a.page - b.page || a.at.localeCompare(b.at));
}
