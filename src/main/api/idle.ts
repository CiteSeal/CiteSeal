import type { EvidenceStore } from '../evidence';

/**
 * Lets go of the copies downloaded to read a document, unless an assistant run is under way: its steps may be holding
 * them. Every call that reads a document ends with this, so nothing stays on disk once no review is running.
 */
export function releaseIfIdle(
  runs: ReadonlyMap<string, unknown>,
  evidence: Pick<EvidenceStore, 'releaseWorkingCopies'>,
): void {
  if (runs.size === 0) evidence.releaseWorkingCopies();
}
