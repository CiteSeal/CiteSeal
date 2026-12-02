import { FACT_DATE_HINT, normalFactDate, splitList } from '../../shared/chronology';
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

/** Whether the draft can be saved: a date the chronology takes, and something said about it. */
export const draftReady = (d: FactDraft) =>
  normalFactDate(d.date) !== null && (!d.until.trim() || normalFactDate(d.until) !== null) && d.statement.trim() !== '';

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
  const wrong = (text: string) => text.trim() !== '' && normalFactDate(text) === null;
  return (
    <>
      <div className="fact-dates">
        <Field
          label="When"
          hint={wrong(draft.date) ? `Not a date the chronology takes. ${FACT_DATE_HINT}` : FACT_DATE_HINT}
        >
          <input
            id={`${idPrefix}-date`}
            className={wrong(draft.date) ? 'invalid' : undefined}
            placeholder="2019-03-04"
            value={draft.date}
            onChange={(e) => set({ date: e.target.value })}
            autoFocus={autoFocus}
          />
        </Field>
        <Field
          label="Until (optional)"
          hint={wrong(draft.until) ? 'Not a date the chronology takes.' : 'For something that lasted a while.'}
        >
          <input
            id={`${idPrefix}-until`}
            className={wrong(draft.until) ? 'invalid' : undefined}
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
      <Field label="What happened">
        <textarea
          id={`${idPrefix}-statement`}
          rows={2}
          value={draft.statement}
          onChange={(e) => set({ statement: e.target.value })}
        />
      </Field>
      <Field label="People (optional)" hint="Separate names with commas.">
        <input id={`${idPrefix}-people`} value={draft.people} onChange={(e) => set({ people: e.target.value })} />
      </Field>
      <Field label="Issues (optional)" hint="Short labels for what it bears on, separated with commas.">
        <input id={`${idPrefix}-issues`} value={draft.issues} onChange={(e) => set({ issues: e.target.value })} />
      </Field>
    </>
  );
}
