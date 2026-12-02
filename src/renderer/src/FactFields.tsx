import { FACT_DATE_FORMS, factDateBounds, normalFactDate, splitList } from '../../shared/chronology';
import type { Fact, FactInput } from '../../shared/types';
import { Field } from './ui';

// The fields of a fact in the chronology, as a person writes or changes one: on the Chronology tab and beside a document.

/** What the fields of a fact hold while a person writes it: text as typed. */
export interface FactDraft {
  date: string;
  until: string;
  approximate: boolean;
  statement: string;
  people: string;
  issues: string;
}

export const EMPTY_DRAFT: FactDraft = {
  date: '',
  until: '',
  approximate: false,
  statement: '',
  people: '',
  issues: '',
};

export const draftOf = (f: Fact): FactDraft => ({
  date: f.date.replace('T', ' '),
  until: (f.until ?? '').replace('T', ' '),
  approximate: Boolean(f.approximate),
  statement: f.statement,
  people: f.people.join(', '),
  issues: f.issues.join(', '),
});

/** The draft as the app takes it; quotations are added by the form that has them. */
export const draftInput = (d: FactDraft): Omit<FactInput, 'citations'> => ({
  date: d.date,
  ...(d.until.trim() ? { until: d.until } : {}),
  approximate: d.approximate,
  statement: d.statement,
  people: splitList(d.people),
  issues: splitList(d.issues),
});

/** What is wrong with the two dates as typed, if anything; empty dates are left to the Save button. */
function dateProblems(d: FactDraft): { date?: string; until?: string } {
  const date = d.date.trim() ? normalFactDate(d.date) : null;
  const until = d.until.trim() ? normalFactDate(d.until) : null;
  const unread = `Write it as ${FACT_DATE_FORMS}.`;
  return {
    ...(d.date.trim() && !date ? { date: unread } : {}),
    ...(d.until.trim() && !until ? { until: unread } : {}),
    ...(date && until && factDateBounds(until)[1] < factDateBounds(date)[0]
      ? { until: 'This is before the date above.' }
      : {}),
  };
}

/** Whether the draft can be saved: a date the chronology takes, an end that is not before it, and what happened. */
export const draftReady = (d: FactDraft) =>
  normalFactDate(d.date) !== null && Object.keys(dateProblems(d)).length === 0 && d.statement.trim() !== '';

/** A hint's example dates never break across lines: their hyphens are the kind a line does not break at. */
const keepDates = (text: string) => text.replace(/(\d)-(?=\d)/g, '$1\u2011');

/** The date, statement, people and issues of a fact, as fields. */
export function FactFields({
  draft,
  onChange,
  idPrefix,
  autoFocus,
}: {
  draft: FactDraft;
  onChange(next: FactDraft): void;
  idPrefix: string;
  autoFocus?: boolean;
}) {
  const set = (patch: Partial<FactDraft>) => onChange({ ...draft, ...patch });
  const wrong = dateProblems(draft);
  return (
    <>
      <div className="fact-dates">
        <Field
          label="When"
          hint={keepDates(
            wrong.date ?? `${FACT_DATE_FORMS}, as precise as the documents are. Add a time as 2019-03-04 14:30.`,
          )}
        >
          <input
            id={`${idPrefix}-date`}
            className={wrong.date ? 'invalid' : undefined}
            aria-invalid={Boolean(wrong.date)}
            placeholder="2019-03-04"
            value={draft.date}
            onChange={(e) => set({ date: e.target.value })}
            autoFocus={autoFocus}
          />
        </Field>
        <Field
          label="Until (optional)"
          hint={keepDates(wrong.until ?? 'When it ended, for something that lasted a while.')}
        >
          <input
            id={`${idPrefix}-until`}
            className={wrong.until ? 'invalid' : undefined}
            aria-invalid={Boolean(wrong.until)}
            value={draft.until}
            onChange={(e) => set({ until: e.target.value })}
          />
        </Field>
      </div>
      <label className="check">
        <input
          id={`${idPrefix}-approximate`}
          type="checkbox"
          checked={draft.approximate}
          onChange={(e) => set({ approximate: e.target.checked })}
        />{' '}
        The documents give this date only roughly
      </label>
      <Field label="What happened" hint="Who did what, in a sentence or two.">
        <textarea
          id={`${idPrefix}-statement`}
          rows={2}
          value={draft.statement}
          onChange={(e) => set({ statement: e.target.value })}
        />
      </Field>
      <Field label="People (optional)" hint="As the documents name them, separated with commas.">
        <input id={`${idPrefix}-people`} value={draft.people} onChange={(e) => set({ people: e.target.value })} />
      </Field>
      <Field label="Issues (optional)" hint="Short labels for the questions it bears on, separated with commas.">
        <input id={`${idPrefix}-issues`} value={draft.issues} onChange={(e) => set({ issues: e.target.value })} />
      </Field>
    </>
  );
}
