import { z } from 'zod';
import type { AssistantChange, FindingStatus } from '../../../shared/types';

/**
 * What the assistant may correct: only an entry an assistant proposed that no person has written, edited, confirmed or
 * rejected. Everything a person put their name to stays theirs; the assistant can only tell them what is wrong.
 */
export function refuseUnlessOwnProposal(
  r: {
    status: FindingStatus;
    author?: string;
    reviewedBy?: string | null;
    edited?: { by: string; at: string };
    withdrawn?: AssistantChange;
  },
  what: string,
): void {
  const tell =
    'You cannot change or withdraw it: tell the reviewer in your answer what is wrong with it and how it should read.';
  if (r.author) throw new Error(`${what} was written by a reviewer, not proposed by the assistant. ${tell}`);
  if (r.status === 'confirmed') throw new Error(`${what} has been confirmed by a reviewer. ${tell}`);
  if (r.status === 'rejected')
    throw new Error(
      r.withdrawn && !r.reviewedBy
        ? `${what} has already been withdrawn. If it belongs in the record after all, add it again, correctly.`
        : `${what} has been rejected by a reviewer. ${tell}`,
    );
  if (r.edited) throw new Error(`${what} has been changed by a reviewer since it was proposed. ${tell}`);
}

export const reasonSchema = z
  .string()
  .min(3)
  .max(600)
  .describe('What was wrong, in one plain sentence. The reviewers see it.');
