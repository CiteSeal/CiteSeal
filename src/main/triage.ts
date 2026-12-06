import { errorText } from '../shared/text';
import type { EvidenceRecord } from '../shared/types';
import type { AccessInfo, EvidenceStore } from './evidence';
import { fileKey } from './fileindex';
import { inspectMetadata } from './forensics/metadata';
import { docFeatures, type DocFeatures, triage, type TriageDoc, type TriageReport } from './forensics/triage';
import type { Store } from './store';
import { textCopiesIn } from './textCopies';

const FEATURES_KEY = 'triage.v1.json';

/**
 * The documents a project's cross-file checks look at: each file's latest acquired copy, not the copies
 * the app made from them (text versions, transcripts, stills).
 */
export function triageRecords(store: Store, projectId: string): EvidenceRecord[] {
  const latest = new Map<string, EvidenceRecord>();
  for (const r of store.db.evidence) {
    if (r.projectId !== projectId || r.derivedFrom) continue;
    const key = `${r.sourceId}:${r.fileRef}`;
    const known = latest.get(key);
    if (!known || r.acquiredAt > known.acquiredAt) latest.set(key, r);
  }
  return [...latest.values()];
}

/**
 * Run the project's cross-file checks over every acquired document. Each document is opened (and
 * logged) as an access; what is worked out from it is kept beside its copy, so a second run only
 * reads documents added since.
 */
export async function runTriage(
  store: Store,
  evidence: EvidenceStore,
  projectId: string,
  access: AccessInfo,
  onProgress?: (done: number, total: number, name: string) => void,
  /**
   * What earlier runs worked out from each document, kept in the database by its fingerprint. A document found there
   * is not fetched again; without it, a document whose copy is not kept would be downloaded on every run.
   */
  kept?: {
    get(projectId: string, sha256: string): string | null;
    put(projectId: string, sha256: string, json: string): void;
  },
): Promise<TriageReport> {
  const records = triageRecords(store, projectId);
  // A plain-text copy of another file on record is someone else's reading of it, not a version of it. The pairing
  // the Files tab marks (textCopies.ts) decides which, so the two lists agree on what is a copy.
  const byKey = new Map(records.map((r) => [fileKey(r.sourceId, r.fileRef), r]));
  const copyOf = new Map<string, string>();
  for (const c of textCopiesIn(store.db, evidence, projectId)) {
    const original = byKey.get(c.of);
    if (original) copyOf.set(c.copy, original.id);
  }
  const docs: TriageDoc[] = [];
  for (const [i, rec] of records.entries()) {
    onProgress?.(i, records.length, rec.name);
    const original = copyOf.get(fileKey(rec.sourceId, rec.fileRef));
    const base = {
      evidenceId: rec.id,
      name: rec.name,
      path: rec.path,
      sha256: rec.sha256,
      ...(original ? { textCopyOf: original } : {}),
    };
    try {
      evidence.open(rec.id, projectId, access);
      const known = kept?.get(projectId, rec.sha256);
      if (known) {
        docs.push({ ...base, features: JSON.parse(known) as DocFeatures });
        continue;
      }
      const raw = await evidence.derived(rec, FEATURES_KEY, async (bytes) => {
        const pages = await evidence
          .text(rec)
          .then((t) => t.pages)
          .catch(() => null);
        const meta = await inspectMetadata(bytes, rec.name).catch(() => null);
        return Buffer.from(JSON.stringify(docFeatures(pages, meta)));
      });
      kept?.put(projectId, rec.sha256, raw.toString('utf8'));
      docs.push({ ...base, features: JSON.parse(raw.toString('utf8')) as DocFeatures });
    } catch (err) {
      docs.push({ ...base, features: null, skipped: errorText(err).slice(0, 200) });
    }
  }
  onProgress?.(records.length, records.length, '');
  return triage(docs);
}
