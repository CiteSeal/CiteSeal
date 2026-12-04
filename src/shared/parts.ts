import type { EvidenceRecord } from './types';

/** Every part cut from a file, in page order: what the store lists for a file and what its screen shows. */
export function partsOfFile<T extends Pick<EvidenceRecord, 'derivedFrom'>>(records: readonly T[], fileId: string): T[] {
  return records
    .filter((e) => e.derivedFrom?.evidenceId === fileId && e.derivedFrom.method === 'split-pdf' && e.derivedFrom.pages)
    .sort((a, b) => a.derivedFrom!.pages![0] - b.derivedFrom!.pages![0]);
}

/**
 * The file a document belongs to, as the Files tab keeps files: a copy the app made belongs to its original, followed
 * to the top, and a part is its own. A chain that runs back on itself stops where it would repeat.
 */
export function fileRecordIn<T extends Pick<EvidenceRecord, 'id' | 'derivedFrom'>>(records: readonly T[], rec: T): T {
  if (rec.derivedFrom?.method === 'split-pdf') return rec;
  const seen = new Set<string>();
  let at = rec;
  while (at.derivedFrom && !seen.has(at.id)) {
    seen.add(at.id);
    const from = at.derivedFrom.evidenceId;
    const parent = records.find((e) => e.id === from);
    if (!parent) break;
    at = parent;
  }
  return at;
}
