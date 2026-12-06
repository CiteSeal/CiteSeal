import { FACT_DATE_FORMS, factDateBounds, normalFactDate, splitList } from '../../shared/chronology';
import { assistantChanges } from '../../shared/assistantChanges';
import type { AssistantChange, EvidenceRecord, Fact, FactInput, FindingStatus } from '../../shared/types';
import { CopyLink, Field, fmtDate } from './ui';
import { Picker } from './Picker';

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

// ---------- What a fact and an entry in who's who share: the quotes a person types, and the line of decisions ----------

/** A quote as a person types it for a fact or an entry: the document, and the page and words as typed. */
export interface QuoteDraft {
  evidenceId: string;
  page: string;
  quote: string;
}

/** The quotes typed, as the citations to check: those left empty are dropped, and a page not given is the first. */
export const quoteCitations = (quotes: QuoteDraft[]) =>
  quotes
    .filter((q) => q.quote.trim())
    .map((q) => ({ evidenceId: q.evidenceId, page: Math.max(1, Number(q.page) || 1), quote: q.quote }));

/** The quotes a person is typing, each with its document, its page and a way to take it out again. */
export function QuoteRows({
  docs,
  quotes,
  onChange,
  idPrefix,
}: {
  docs: EvidenceRecord[];
  quotes: QuoteDraft[];
  onChange(quotes: QuoteDraft[]): void;
  idPrefix: string;
}) {
  const change = (i: number, patch: Partial<QuoteDraft>) =>
    onChange(quotes.map((q, at) => (at === i ? { ...q, ...patch } : q)));
  return (
    <>
      {quotes.map((q, i) => (
        <div key={i} className="quote-row">
          <Field label="Document">
            <Picker id={`${idPrefix}-doc-${i}`} value={q.evidenceId} onChange={(v) => change(i, { evidenceId: v })}>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Picker>
          </Field>
          <Field label="Page, section or frame">
            <input
              id={`${idPrefix}-page-${i}`}
              type="number"
              min={1}
              value={q.page}
              onChange={(e) => change(i, { page: e.target.value })}
            />
          </Field>
          <Field label="Quote, exactly as written">
            <textarea
              id={`${idPrefix}-quote-${i}`}
              rows={2}
              value={q.quote}
              onChange={(e) => change(i, { quote: e.target.value })}
            />
          </Field>
          <button className="link" onClick={() => onChange(quotes.filter((_, at) => at !== i))}>
            Remove this quote
          </button>
        </div>
      ))}
    </>
  );
}

/**
 * Under a fact or an entry: who recorded it, who decided it and who changed it, and the buttons that decide it.
 * Where a decision is still waiting, Confirm is the one strong mark; a decided record's buttons stay quiet.
 */
export function ReviewFoot({
  className,
  record: r,
  name,
  readOnly,
  link,
  onEdit,
  onStatus,
}: {
  className: string;
  /** In a CiteSeal Cloud workspace: a link to this fact or entry for a teammate to open. */
  link?: string;
  record: {
    author?: string | null;
    proposedBy?: string | null;
    createdAt: string;
    reviewedBy?: string | null;
    reviewedAt?: string | null;
    status: FindingStatus;
    edited?: { by: string; at: string };
    amended?: AssistantChange;
    withdrawn?: AssistantChange;
  };
  name(id: string | null | undefined): string;
  readOnly: boolean;
  onEdit(): void;
  onStatus(status: FindingStatus): void;
}) {
  const decided = r.status !== 'proposed';
  return (
    <div className={className}>
      <span className="muted small">
        {r.author ? `Written by ${name(r.author)}` : `Proposed by ${r.proposedBy}`} · {fmtDate(r.createdAt)}
        {r.reviewedBy && !(r.reviewedBy === r.author && r.status === 'confirmed') && (
          <>
            {' '}
            · {r.status} by {name(r.reviewedBy)} {fmtDate(r.reviewedAt)}
          </>
        )}
        {r.edited && (
          <>
            {' '}
            · changed by {name(r.edited.by)} {fmtDate(r.edited.at)}
          </>
        )}
        {assistantChanges(r, fmtDate).map((line) => (
          <span key={line} className="review-foot-assistant">
            {line}
          </span>
        ))}
      </span>
      {(link || !readOnly) && (
        <div className="row tight">
          {link && <CopyLink href={link} />}
          {!readOnly && (
            <>
              <button className="small" onClick={onEdit}>
                Edit
              </button>
              {decided && (
                <button className="small" onClick={() => onStatus('proposed')}>
                  Reopen
                </button>
              )}
              {r.status !== 'rejected' && (
                <button className="small" onClick={() => onStatus('rejected')}>
                  Reject
                </button>
              )}
              {r.status !== 'confirmed' && (
                <button className={`small${decided ? '' : ' primary'}`} onClick={() => onStatus('confirmed')}>
                  Confirm
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
