import { useMemo, useState } from 'react';
import { chronologyConflicts, factWhen } from '../../shared/chronology';
import type { Fact, MissingDocument, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { FoldMark, count, errorText, Icon } from './ui';

/**
 * Leads the app finds in the chronology for a person to follow: facts that may contradict each other, and documents
 * the project's documents refer to that it does not hold. Neither is a finding: each says where to look.
 */
export function ChronologyLeads(props: {
  ctx: Ctx;
  project: Project;
  facts: Fact[];
  openDocument(evidenceId: string, page?: number): void;
  /** Scrolls the chronology to a fact. */
  onFact(id: string): void;
}) {
  const conflicts = useMemo(() => chronologyConflicts(props.facts), [props.facts]);
  const byId = useMemo(() => new Map(props.facts.map((f) => [f.id, f])), [props.facts]);
  const [open, setOpen] = useState<'conflicts' | 'missing' | null>(null);
  const [missing, setMissing] = useState<MissingDocument[] | null>(null);
  const [looking, setLooking] = useState(false);

  const look = async () => {
    setOpen('missing');
    if (missing || looking) return;
    setLooking(true);
    try {
      setMissing(await api.listMissingDocuments(props.project.id));
    } catch (err) {
      props.ctx.notify(errorText(err));
    } finally {
      setLooking(false);
    }
  };

  const FactLine = ({ id }: { id: string }) => {
    const f = byId.get(id);
    if (!f) return null;
    return (
      <div className="lead-fact">
        <span className="lead-when">{factWhen(f)}</span>
        <span className="lead-statement">{f.statement}</span>
        <button className="link small" onClick={() => props.onFact(id)}>
          Show
        </button>
      </div>
    );
  };

  return (
    <div className="chron-leads">
      <div className="row wrap">
        {conflicts.length > 0 && (
          <button
            className={`lead-toggle${open === 'conflicts' ? ' open' : ''}`}
            aria-expanded={open === 'conflicts'}
            onClick={() => setOpen(open === 'conflicts' ? null : 'conflicts')}
          >
            <Icon name="alert" size={14} />{' '}
            {count(
              conflicts.length,
              'pair of facts may contradict each other',
              'pairs of facts may contradict each other',
            )}{' '}
            <FoldMark open={open === 'conflicts'} />
          </button>
        )}
        <button
          className={`lead-toggle${open === 'missing' ? ' open' : ''}`}
          aria-expanded={open === 'missing'}
          onClick={() => (open === 'missing' ? setOpen(null) : void look())}
        >
          <Icon name="search" size={14} />{' '}
          {missing
            ? missing.length
              ? count(
                  missing.length,
                  'document referred to is not in the project',
                  'documents referred to are not in the project',
                )
              : 'Every document referred to is in the project'
            : 'Look for documents referred to but not in the project'}{' '}
          <FoldMark open={open === 'missing'} />
        </button>
      </div>

      {open === 'conflicts' && (
        <div className="lead-panel">
          <p className="muted small">
            Two facts about what reads as the same thing, dated apart, or dated alike with different figures. Found by
            the app from the facts&rsquo; words and dates: they may be two events, or the documents may disagree.
          </p>
          <ul className="lead-list">
            {conflicts.map((c) => (
              <li key={`${c.a}${c.b}`} className="lead-item">
                <div className="lead-kind">
                  {c.kind === 'date'
                    ? 'Dated apart'
                    : `Different figures: ${c.figures![0].join(', ')} and ${c.figures![1].join(', ')}`}
                </div>
                <FactLine id={c.a} />
                <FactLine id={c.b} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {open === 'missing' && (
        <div className="lead-panel">
          {looking && <p className="muted small">Looking through the documents read and the files in the folders…</p>}
          {missing && (
            <>
              <p className="muted small">
                File names, and exhibits, annexes, appendices and schedules by their number or letter, that the
                documents read so far mention and no file in the project&rsquo;s folders is named for. Each may be
                elsewhere, under another name, or not exist.
              </p>
              <ul className="lead-list">
                {missing.slice(0, 100).map((m) => (
                  <li key={`${m.kind}:${m.reference}`} className="lead-item">
                    <div className="lead-kind">
                      <strong>{m.reference}</strong>{' '}
                      <span className="muted small">
                        {m.kind === 'file' ? 'a file name' : 'a label'} · mentioned{' '}
                        {count(m.mentions.length, 'time', 'times')}
                      </span>
                    </div>
                    {m.mentions.slice(0, 3).map((x, i) => (
                      <div key={i} className="lead-fact">
                        <span className="lead-statement muted small">{x.snippet}</span>
                        <button className="link small" onClick={() => props.openDocument(x.evidenceId, x.page)}>
                          {x.name}, {x.unit === 'page' ? 'p.' : x.unit} {x.page}
                        </button>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
