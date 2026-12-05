import type { EvidenceRecord } from './types';

/** A file unpacked from a ZIP archive: a document of its own, though the app made it. */
export const isArchiveEntry = (rec: Pick<EvidenceRecord, 'derivedFrom'>): boolean =>
  rec.derivedFrom?.method === 'archive-entry';

/**
 * Whether a document is read, searched and reviewed as a file of its own: an original from a folder, or a file
 * unpacked from an archive (which is one byte for byte, only listed by no folder). A copy the app made of either (a
 * text version, a frozen PDF) is not: it is read through the document it was made from.
 */
export const standsAlone = (rec: Pick<EvidenceRecord, 'derivedFrom'>): boolean =>
  !rec.derivedFrom || isArchiveEntry(rec);

/** Every part cut from a file, in page order: what the store lists for a file and what its screen shows. */
export function partsOfFile<T extends Pick<EvidenceRecord, 'derivedFrom'>>(records: readonly T[], fileId: string): T[] {
  return records
    .filter((e) => e.derivedFrom?.evidenceId === fileId && e.derivedFrom.method === 'split-pdf' && e.derivedFrom.pages)
    .sort((a, b) => a.derivedFrom!.pages![0] - b.derivedFrom!.pages![0]);
}

/**
 * The file a document belongs to, as the Files tab keeps files: a copy the app made belongs to its original, followed
 * to the top, and a part is its own, as is a file unpacked from an archive (the copies made of it are its). A chain
 * that runs back on itself stops where it would repeat.
 */
export function fileRecordIn<T extends Pick<EvidenceRecord, 'id' | 'derivedFrom'>>(records: readonly T[], rec: T): T {
  const seen = new Set<string>();
  let at = rec;
  while (at.derivedFrom && at.derivedFrom.method !== 'split-pdf' && !isArchiveEntry(at) && !seen.has(at.id)) {
    seen.add(at.id);
    const from = at.derivedFrom.evidenceId;
    const parent = records.find((e) => e.id === from);
    if (!parent) break;
    at = parent;
  }
  return at;
}
