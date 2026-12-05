// Deleting a transcript or a text version the app made: from its document screen, or from its row on the Files tab.
import type { ReactNode } from 'react';
import type { EvidenceRecord, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { ConfirmButton, count } from './ui';

/** The copies the app made that can be deleted when they came out wrong. */
export function canDeleteCopy(r: EvidenceRecord): boolean {
  const m = r.derivedFrom?.method;
  return m === 'model-transcript' || m === 'speech-transcript' || m === 'ocr-text';
}

/** What it is, in a sentence: "transcript", "text version". */
export const copyNoun = (r: EvidenceRecord) => (r.derivedFrom?.method === 'ocr-text' ? 'text version' : 'transcript');

export function DeleteCopy({
  ctx,
  project,
  record,
  findings,
  label,
  className,
  ariaLabel,
  hint,
  onDeleted,
}: {
  ctx: Ctx;
  project: Project;
  record: EvidenceRecord;
  /** How many findings cite it, when known: they are deleted with it. */
  findings?: number;
  label: ReactNode;
  className?: string;
  ariaLabel?: string;
  hint?: string;
  onDeleted?(): void;
}) {
  const noun = copyNoun(record);
  const ocr = record.derivedFrom?.method === 'ocr-text';
  const remove = async () => {
    const done = await ctx.act(() => api.deleteTranscript(project.id, record.id));
    if (!done) return;
    ctx.notify(`${record.name} was deleted.`, 'info');
    onDeleted?.();
  };
  return (
    <ConfirmButton
      className={className}
      label={label}
      ariaLabel={ariaLabel}
      hint={hint}
      title={`Delete this ${noun}?`}
      confirm={`Delete ${noun}`}
      onConfirm={remove}
    >
      <p>
        {record.name} will be removed from the project: from Files, from search and from what the assistant can read.
        The original is not changed.{' '}
        {findings === undefined
          ? 'Findings that cite it are deleted with it.'
          : findings > 0
            ? `${count(findings, 'finding', 'findings')} that ${findings === 1 ? 'cites' : 'cite'} it ${findings === 1 ? 'is' : 'are'} deleted with it.`
            : ''}
      </p>
      <p className="muted small">
        {ocr
          ? 'The original is read again by text recognition the next time it is opened or searched, which makes a new text version. '
          : ''}
        The audit log keeps a record that you deleted it, with its name and fingerprint. This cannot be undone
        {ocr ? '.' : ', but you can make a new transcript from the original.'} A copy already saved beside the original
        in its folder stays there.
      </p>
    </ConfirmButton>
  );
}
