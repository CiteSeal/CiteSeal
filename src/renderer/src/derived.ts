import type { EvidenceRecord, Member, Workspace } from '../../shared/types';
import { clock } from '../../shared/time';

/** The person using the app, among the workspace's members. */
export const currentMember = (w: Workspace): Member | undefined => w.members.find((m) => m.id === w.currentMemberId);

/** A member's name by their id, for a line that says who did something; a dash for nobody or someone unknown. */
export const memberName =
  (w: Workspace) =>
  (id: string | null | undefined): string =>
    w.members.find((m) => m.id === id)?.name ?? '—';

/** Whether it was made from one original (a document the assistant wrote stands on its own). */
export const hasParent = (r: EvidenceRecord): boolean => Boolean(r.derivedFrom?.evidenceId);

/** "based on a.pdf, b.pdf" for a document the assistant wrote, from the documents it names. */
export function basedOnText(r: EvidenceRecord, nameOf: (id: string) => string): string {
  const ids = r.derivedFrom?.basedOn ?? [];
  return ids.length
    ? `based on ${ids.slice(0, 5).map(nameOf).join(', ')}${ids.length > 5 ? ` and ${ids.length - 5} more` : ''}`
    : '';
}

/** What a document the app made is, in the words used wherever one is listed. */
/**
 * A plain-text version text recognition made of a scan. It is kept as evidence (quotes are checked against it, and
 * search reads it), but not listed: the scan itself, and a formatted transcript, are what a person reads.
 */
export const isTextVersion = (r: EvidenceRecord) => r.derivedFrom?.method === 'ocr-text';

export function derivedKind(r: EvidenceRecord): string {
  const d = r.derivedFrom!;
  if (d.method === 'frozen-pdf') return 'Frozen copy for highlighting';
  if (d.method === 'ocr-pdf') return 'Searchable PDF copy, with the OCR text laid over its pages';
  if (d.method === 'picture-copy') return 'PNG copy of the HEIC photograph, for viewing';
  if (d.method === 'email-attachment') return 'Attachment, unpacked from the email';
  if (d.method === 'archive-entry') return 'A file from the archive';
  if (d.method === 'split-pdf')
    return d.pages
      ? d.pages[0] === d.pages[1]
        ? `Page ${d.pages[0]} of the file`
        : `Pages ${d.pages[0]}–${d.pages[1]} of the file`
      : 'Part of the file';
  if (d.method === 'video-frame') return `Frame captured from the video at ${clock(d.atSeconds ?? 0)}`;
  if (d.method === 'assistant-document') return `Written by ${d.engine} in a session`;
  if (d.method === 'speech-transcript') return `Speech written out by ${d.engine}`;
  if (d.method === 'model-transcript') return `Formatted transcript written by ${d.engine}`;
  return `Text version made by OCR (${d.engine})`;
}

/** Who or what made a document the app made, for a line that says "made by": the recognizer, or the model. */
export function madeBy(r: EvidenceRecord): string {
  const d = r.derivedFrom;
  if (!d?.engine) return '';
  return d.method === 'ocr-text' || d.method === 'ocr-pdf' ? `OCR (${d.engine})` : d.engine;
}
