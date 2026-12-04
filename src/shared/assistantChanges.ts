import type { AssistantChange, FindingStatus } from './types';

/** An entry the assistant may have corrected or withdrawn: a fact in the chronology, or an entry in who's who. */
interface Changeable {
  status: FindingStatus;
  reviewedBy?: string | null;
  amended?: AssistantChange;
  withdrawn?: AssistantChange;
}

/** Set aside by the assistant that proposed it, and not decided on by a person since. */
export function withdrawnByAssistant(r: Changeable): AssistantChange | null {
  return r.status === 'rejected' && !r.reviewedBy && r.withdrawn ? r.withdrawn : null;
}

/**
 * What the assistant did to an entry after proposing it, in a sentence each: that it withdrew it (while no person
 * has decided on it since) and that it amended it, with when and why. Empty when it did neither.
 */
export function assistantChanges(r: Changeable, when: (iso: string) => string): string[] {
  const why = (c: AssistantChange) => c.reason.trim().replace(/[.\s]+$/, '');
  const out: string[] = [];
  const gone = withdrawnByAssistant(r);
  if (gone) out.push(`Withdrawn by the assistant (${gone.by}) on ${when(gone.at)}: ${why(gone)}`);
  if (r.amended) out.push(`Amended by the assistant (${r.amended.by}) on ${when(r.amended.at)}: ${why(r.amended)}`);
  return out;
}
