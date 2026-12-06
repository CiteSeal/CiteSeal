import { openLink, openLinks } from '../../shared/brand';
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { withdrawnByAssistant } from '../../shared/assistantChanges';
import { ChronologyLeads } from './ChronologyLeads';
import { UnreadPassages } from './UnreadPassages';
import { FilterBox, TabBar } from './TabBar';
import { chronologyGaps, factDateBounds, factDateLabel, factWhenAfter, gapLength } from '../../shared/chronology';
import { nameIndex, nameKey } from '../../shared/people';
import type { EvidenceRecord, Fact, Person, Project } from '../../shared/types';
import {
  draftInput,
  draftOf,
  draftReady,
  EMPTY_DRAFT,
  type FactDraft,
  FactFields,
  type QuoteDraft,
  quoteCitations,
  QuoteRows,
  ReviewFoot,
} from './FactFields';
import { api } from './api';
import type { Ctx } from './App';
import type { Jump, Working } from './Project';
import { CitationQuote } from './ProjectFindings';
import { ExportChoices } from './ProjectMenu';
import { useDrawMore, useLoader } from './useLoader';
import { memberName } from './derived';
import { enterSaves, Busy, ConfirmDialog, count, Empty, errorText, Icon, Loading, SealCheck, StatusBadge } from './ui';
import { Picker } from './Picker';

// The Chronology tab: the project's dated events, each with the passages that show it.

/**
 * How many facts are drawn at first: several screens of them, few enough that the tab opens without a pause (150,
 * each with its quotes and buttons, held the window for over a tenth of a second). More are drawn, PAGE at a time,
 * as the list is scrolled near its end.
 */
const FIRST = 40;
const PAGE = 100;

export function ChronologyTab({
  ctx,
  project,
  readOnly,
  openDocument,
  focus,
  changed,
  ask,
  working,
  openSession,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number): void;
  focus: Jump | null;
  /** Moves each time the document screen closes or a session saves a step: facts may have been added. */
  changed: number;
  ask?: (draft: string) => void;
  /** A session whose assistant is working now, which may be adding facts. */
  working?: Working;
  /** Opens one of the project's sessions. */
  openSession?(chatId: string): void;
}) {
  /** In a CiteSeal Cloud workspace, each has a link a teammate can open. */
  const links = openLinks(ctx.state.sync);
  const [facts, reload] = useLoader<Fact[]>(project.id, () => api.listFacts(project.id), ctx.notify);
  // Who's who: a fact naming someone by any of their names is theirs, so filtering by a person finds them all.
  const [listed] = useLoader<Person[]>(project.id, () => api.listPeople(project.id), ctx.notify);
  const canon = useMemo(() => {
    const index = nameIndex(listed ?? []);
    return (name: string) => index.get(nameKey(name))?.name ?? name.replace(/\s+/g, ' ').trim();
  }, [listed]);
  useEffect(() => {
    if (changed > 0) reload();
  }, [changed, reload]);
  const [words, setWords] = useState('');
  // Typing stays quick in a long chronology: the list catches up with the filter a moment later.
  const needle = useDeferredValue(words.trim().toLowerCase());
  const [person, setPerson] = useState('');
  // Arriving from the People tab: the chronology filtered to that person.
  useEffect(() => {
    if (focus?.person) setPerson(canon(focus.person));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the focus handed over, not the canon function's identity
  }, [focus]);
  const [issue, setIssue] = useState('');
  /** Which decisions to show: open (proposed and confirmed, the default), one status, or all of them. */
  const [status, setStatus] = useState<'open' | Fact['status'] | 'all'>('open');
  /** The date range the facts must fall in, as typed in the date fields (yyyy-mm-dd), and whether the panel is open. */
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  /** Facts just confirmed: the seal comes down on each, in order down the line when several were confirmed at once. */
  const [sealed, setSealed] = useState<string[]>([]);
  /** The batch just confirmed with Confirm all, for its Undo. */
  const [batch, setBatch] = useState<string[]>([]);
  const [confirmingAll, setConfirmingAll] = useState(false);
  /** Years just sealed while the tab is open: the seal comes down on their station. */
  const [sealingYears, setSealingYears] = useState<string[]>([]);
  const sealedBefore = useRef<Set<string> | null>(null);
  /** The fact just added or changed: brought into view where it now sits in time, and marked for a moment. */
  const [landed, setLanded] = useState<string | null>(null);
  const [limit, setLimit] = useState(FIRST);

  // Worked out once per load: the lists for the menus, and each fact's words in one string for the filter.
  const index = useMemo(() => {
    if (!facts) return null;
    const sorted = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b));
    return {
      people: sorted(facts.flatMap((f) => f.people.map(canon))),
      issues: sorted(facts.flatMap((f) => f.issues)),
      words: new Map(
        facts.map((f) => [
          f.id,
          [
            f.statement,
            ...f.people,
            ...f.people.map(canon),
            ...f.issues,
            ...f.citations.map((c) => `${c.quote} ${c.fileName}`),
          ]
            .join(' ')
            .toLowerCase(),
        ]),
      ),
      rejected: facts.filter((f) => f.status === 'rejected').length,
      proposed: facts.filter((f) => f.status === 'proposed').length,
    };
  }, [facts, canon]);
  /** How many of the panel's filters are on, shown on its button. */
  const narrowed = [person, issue, status !== 'open', from || to].filter(Boolean).length;
  const filtered = Boolean(needle || narrowed);
  const shown = useMemo(
    () =>
      (facts ?? []).filter(
        (f) =>
          (status === 'all' || (status === 'open' ? f.status !== 'rejected' : f.status === status)) &&
          (!from || factDateBounds(f.until ?? f.date)[1] >= factDateBounds(from)[0]) &&
          (!to || factDateBounds(f.date)[0] <= factDateBounds(to)[1]) &&
          (!person || f.people.some((n) => canon(n) === person)) &&
          (!issue || f.issues.includes(issue)) &&
          (!needle || index!.words.get(f.id)!.includes(needle)),
      ),
    [facts, index, needle, person, issue, status, from, to, canon],
  );
  // A long stretch with nothing on record is marked only on the whole chronology: with a filter on, it would
  // describe the filter.
  const gaps = useMemo(
    () =>
      new Map(filtered ? [] : chronologyGaps(shown.filter((f) => f.status !== 'rejected')).map((g) => [g.afterId, g])),
    [shown, filtered],
  );

  // When the last proposed fact of a year is confirmed, that year is sealed: mark it for the moment the seal comes down.
  // Years sealed when the tab opens, or when a filter changes what is shown, are simply there.
  const sealedNow = useMemo(() => {
    const years = new Map<string, boolean>();
    for (const f of shown) {
      const y = f.date.slice(0, 4);
      years.set(y, (years.get(y) ?? true) && f.status === 'confirmed');
    }
    return [...years].filter(([, all]) => all).map(([y]) => y);
  }, [shown]);
  const sealedKey = sealedNow.join(',');
  const viewKey = `${needle}|${person}|${issue}|${status}|${from}|${to}`;
  const lastView = useRef(viewKey);
  const loaded = facts !== null;
  useEffect(() => {
    // Nothing is compared until the facts have arrived: the years sealed then were sealed before the tab opened.
    if (!loaded) return;
    const now = new Set(sealedKey ? sealedKey.split(',') : []);
    const before = sealedBefore.current;
    sealedBefore.current = now;
    if (!before || lastView.current !== viewKey) {
      lastView.current = viewKey;
      return;
    }
    const fresh = [...now].filter((y) => !before.has(y));
    if (fresh.length === 0) return;
    setSealingYears(fresh);
    const done = setTimeout(() => setSealingYears([]), 1600);
    return () => clearTimeout(done);
  }, [sealedKey, viewKey, loaded]);

  // A changed filter starts again from the top of the list.
  useEffect(() => setLimit(FIRST), [needle, person, issue, status, from, to]);
  // A fact asked for by a search result, or just added, is drawn however far down it is.
  const focusAt = focus?.factId ? shown.findIndex((f) => f.id === focus.factId) : -1;
  const landedAt = landed ? shown.findIndex((f) => f.id === landed) : -1;
  const drawn = Math.max(limit, focusAt + 1, landedAt + 1);
  useEffect(() => {
    if (!landed) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(`fact-${landed}`)?.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  }, [landed, facts]);
  // Filtered to a person or an issue: how many facts, and the span of time they run over.
  const span = useMemo(() => {
    if (!person && !issue) return null;
    const kept = shown.filter((f) => f.status !== 'rejected');
    if (kept.length === 0) return null;
    const first = kept[0].date;
    const last = kept.reduce((end, f) => ((f.until ?? f.date) > end ? (f.until ?? f.date) : end), first);
    const when =
      first === last ? `dated ${factDateLabel(first)}` : `from ${factDateLabel(first)} to ${factDateLabel(last)}`;
    const n = count(kept.length, 'fact', 'facts');
    const about = issue ? ` about ${issue}` : '';
    return person ? `${person} is named in ${n}${about}, ${when}.` : `${n}${about}, ${when}.`;
  }, [shown, person, issue]);
  useEffect(() => {
    if (focus?.factId && loaded) document.getElementById(`fact-${focus.factId}`)?.scrollIntoView({ block: 'center' });
  }, [focus, loaded]);
  // More facts are drawn as the end of those drawn comes near.
  const hasMore = drawn < shown.length;
  const { scroller, more } = useDrawMore(hasMore, drawn, () => setLimit((n) => n + PAGE));

  // Facts already listed when the tab opens are simply there; one added while it is open arrives.
  const seen = useRef<{ list: Fact[] | null; ids: Set<string> | null; arrived: Set<string> }>({
    list: null,
    ids: null,
    arrived: new Set(),
  });
  if (facts && facts !== seen.current.list) {
    const was = seen.current.ids;
    seen.current = {
      list: facts,
      ids: new Set([...(was ?? []), ...facts.map((f) => f.id)]),
      arrived: new Set(was ? facts.filter((f) => !was.has(f.id)).map((f) => f.id) : []),
    };
  }
  const arrived = seen.current.arrived;
  if (!facts || !index) return <Loading label="Loading the chronology…" />;

  const name = memberName(ctx.state.workspace);
  const addButton = !readOnly && (
    <button id="fact-add" onClick={() => setAdding(true)}>
      <Icon name="plus" size={14} /> Add a fact
    </button>
  );
  const form = adding && (
    <FactForm
      ctx={ctx}
      project={project}
      onClose={() => setAdding(false)}
      onSaved={(fact) => {
        setAdding(false);
        setLanded(fact.id);
        reload();
      }}
    />
  );
  if (facts.length === 0) {
    return adding ? (
      <div className="scroll pad-lg stack">{form}</div>
    ) : (
      <Empty
        icon="timeline"
        title="No chronology yet"
        action={
          <div className="row">
            {working ? (
              <button className="primary" onClick={working.open}>
                Go to the session
              </button>
            ) : (
              ask && (
                <button
                  className="primary"
                  onClick={() =>
                    ask(
                      'Build a chronology of the events in these documents: add each dated event to the chronology, with the passage that shows it.',
                    )
                  }
                >
                  Ask the assistant to build one
                </button>
              )
            )}
            {addButton}
          </div>
        }
      >
        {working && (
          <>
            The assistant is working in the session “{working.title}”. Any events it adds appear here as it saves
            them.{' '}
          </>
        )}
        The chronology lists what happened and when, each event with the passage that shows it. The assistant proposes
        events for you to confirm; you can add your own, or select words in a document and press Add to chronology.
      </Empty>
    );
  }

  const decide = async (id: string, to: Fact['status']) => {
    try {
      await api.setFactStatus(id, to);
      setSealed(to === 'confirmed' ? [id] : []);
      setBatch([]);
      reload();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  const { people, issues, rejected, proposed } = index;
  const clearFilters = () => {
    setWords('');
    setPerson('');
    setIssue('');
    setStatus('open');
    setFrom('');
    setTo('');
  };
  // Of the facts shown, how many still wait for a decision.
  const waiting = shown.filter((f) => f.status === 'proposed').length;
  // Facts in sections by year, each year with how many facts it holds in this view (not only those drawn so far).
  // Each year's facts in this view, and how many of them are proposed.
  const perYear = new Map<string, { total: number; proposed: number }>();
  for (const f of shown) {
    const y = perYear.get(f.date.slice(0, 4)) ?? { total: 0, proposed: 0 };
    y.total += 1;
    if (f.status === 'proposed') y.proposed += 1;
    perYear.set(f.date.slice(0, 4), y);
  }
  /** A year whose every fact shown is confirmed: its station on the line carries the seal. */
  const sealedYears = new Set(sealedNow);
  const yearSealed = (year: string) => sealedYears.has(year);
  const yearSummary = (year: string) => {
    const y = perYear.get(year) ?? { total: 0, proposed: 0 };
    if (yearSealed(year)) return y.total === 1 ? '1 fact, confirmed' : `${y.total} facts, all confirmed`;
    return `${count(y.total, 'fact', 'facts')}${y.proposed > 0 ? `, ${y.proposed} proposed` : ''}`;
  };
  // The line of time starts at the first year's station and ends at the last fact, unless more are still to be drawn.
  const lastId = hasMore ? undefined : shown.at(-1)?.id;
  const years: { year: string; rows: Fact[] }[] = [];
  for (const f of shown.slice(0, drawn)) {
    const year = f.date.slice(0, 4);
    if (years.at(-1)?.year !== year) years.push({ year, rows: [] });
    years.at(-1)!.rows.push(f);
  }

  return (
    <div className="tab-frame chronology">
      <TabBar
        search={
          <FilterBox
            label="Filter the chronology"
            placeholder="Filter by words, people or issues"
            value={words}
            onChange={setWords}
          />
        }
        facets={
          <button
            className={`filter-toggle${advanced ? ' open' : ''}${narrowed ? ' set' : ''}`}
            aria-expanded={advanced}
            aria-controls="chron-filters"
            onClick={() => setAdvanced((a) => !a)}
          >
            <Icon name="sliders" /> Filters{narrowed > 0 && <span className="filter-count">{narrowed}</span>}
          </button>
        }
        action={!adding && addButton}
        menuLabel="More for the chronology"
        menu={[
          { label: 'Export…', icon: 'file', onSelect: () => setExporting(true) },
          !readOnly &&
            waiting > 0 && {
              label: `Confirm ${count(waiting, 'proposed fact', 'proposed facts')}…`,
              icon: 'check',
              apart: true,
              hint: filtered ? 'The proposed facts the filters show' : 'Every proposed fact in the chronology',
              onSelect: () => setConfirmingAll(true),
            },
        ]}
        // How much is shown, or, filtered to a person or an issue, the span of time their facts run over.
        count={
          <>
            {span ??
              `${
                filtered
                  ? `${shown.length.toLocaleString()} of ${count(facts.length, 'fact', 'facts')}`
                  : count(facts.length - rejected, 'fact', 'facts')
              }${waiting > 0 && status === 'open' ? ` · ${waiting.toLocaleString()} proposed` : ''}`}
            {batch.length > 0 && (
              <>
                {' · '}
                {count(batch.length, 'fact', 'facts')} confirmed just now.{' '}
                <button
                  className="link"
                  onClick={async () => {
                    if (await ctx.act(() => api.setFactsStatus(project.id, batch, 'proposed'))) {
                      setBatch([]);
                      setSealed([]);
                      reload();
                    }
                  }}
                >
                  Undo
                </button>
              </>
            )}
            {filtered && (
              <>
                {' · '}
                <button className="link" onClick={clearFilters}>
                  Clear filters
                </button>
              </>
            )}
          </>
        }
        panel={
          <>
            {advanced && (
              <div className="filter-panel" id="chron-filters" role="group" aria-label="More filters">
                <fieldset>
                  <legend>Who and what</legend>
                  <Picker className="fit" aria-label="Person" value={person} onChange={(v) => setPerson(v)}>
                    <option value="">All people</option>
                    {people.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </Picker>
                  <Picker className="fit" aria-label="Issue" value={issue} onChange={(v) => setIssue(v)}>
                    <option value="">All issues</option>
                    {issues.map((i) => (
                      <option key={i} value={i}>
                        {i}
                      </option>
                    ))}
                  </Picker>
                </fieldset>
                <fieldset>
                  <legend>When</legend>
                  <div className="row date-range">
                    <label>
                      <span className="muted small">From</span>
                      <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                    </label>
                    <label>
                      <span className="muted small">To</span>
                      <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
                    </label>
                  </div>
                  <span className="muted small">A fact counts when any part of its date falls in the range.</span>
                </fieldset>
                <fieldset>
                  <legend>Status</legend>
                  <Picker
                    className="fit"
                    aria-label="Status"
                    value={status}
                    onChange={(v) => setStatus(v as typeof status)}
                  >
                    <option value="open">Proposed and confirmed</option>
                    <option value="proposed">Only proposed ({proposed})</option>
                    <option value="confirmed">Only confirmed</option>
                    <option value="rejected">Only rejected ({rejected})</option>
                    <option value="all">Every fact</option>
                  </Picker>
                </fieldset>
              </div>
            )}
          </>
        }
      />
      <div ref={scroller} className="scroll tab-scroll stack">
        {shown.length === 0 && <div className="filter-none">No fact matches these filters.</div>}
        {form}
        {exporting && <ExportChronology ctx={ctx} project={project} onClose={() => setExporting(false)} />}
        {confirmingAll && (
          <ConfirmAll
            ctx={ctx}
            project={project}
            ids={shown.filter((f) => f.status === 'proposed').map((f) => f.id)}
            filtered={filtered}
            onClose={() => setConfirmingAll(false)}
            onDone={(ids) => {
              setConfirmingAll(false);
              setSealed(ids);
              setBatch(ids);
              reload();
            }}
          />
        )}
        {openSession && (
          <UnreadPassages
            pendingOnly
            ctx={ctx}
            project={project}
            readOnly={readOnly}
            openDocument={openDocument}
            openSession={openSession}
            changed={changed}
          />
        )}
        {facts && facts.length > 1 && !filtered && (
          <ChronologyLeads
            ctx={ctx}
            project={project}
            facts={facts}
            openDocument={openDocument}
            onFact={(id) =>
              document.getElementById(`fact-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            }
          />
        )}
        {years.length > 0 && (
          // One panel for the whole chronology, so the line of time runs unbroken from the first fact to the last:
          // each year is a heading row in it, kept at the top while its facts scroll under it.
          <ol className="chron-list card">
            {years.map(({ year, rows }) => (
              <Fragment key={year}>
                <li
                  className={`chron-row chron-year-row${yearSealed(year) ? ' is-sealed' : ''}${sealingYears.includes(year) ? ' sealing' : ''}`}
                >
                  <h2 className="fact-when chron-year-label">{year}</h2>
                  <span className="fact-spine" aria-hidden="true">
                    {/* The year's station on the line: an open ring, or the seal once every fact of the year is confirmed. */}
                    <span className="year-station">{yearSealed(year) && <SealCheck size={22} />}</span>
                  </span>
                  <span className="fact-body chron-year-count">{yearSummary(year)}</span>
                  <span className="year-shade" aria-hidden="true" />
                </li>
                {rows.map((f, i) => {
                  const gap = gaps.get(f.id);
                  // A day is said once: the facts after the first on the same day give only their time. A gap between
                  // two facts on the same day cannot happen, so the fact before is always the row above.
                  const when = factWhenAfter(f, rows[i - 1]);
                  const edge = f.id === lastId ? ' spine-end' : '';
                  return (
                    <Fragment key={f.id}>
                      {editing === f.id ? (
                        <li id={`fact-${f.id}`} className={`chron-row editing${edge}`}>
                          <EditFact
                            ctx={ctx}
                            fact={f}
                            own={f.author === ctx.state.workspace.currentMemberId}
                            onClose={() => setEditing(null)}
                            onSaved={() => {
                              setEditing(null);
                              setLanded(f.id);
                              reload();
                            }}
                          />
                        </li>
                      ) : (
                        <FactRow
                          f={f}
                          link={links ? openLink(project.id, { kind: 'fact', id: f.id }) : undefined}
                          when={when}
                          className={`${edge}${focus?.factId === f.id ? ' found' : ''}${sealed.includes(f.id) ? ' just-sealed' : ''}${arrived.has(f.id) ? ' arrived' : landed === f.id ? ' landed' : ''}`}
                          pressed={sealed.includes(f.id)}
                          // Several confirmed at once: the seals come down one after another, down the line of time.
                          delay={sealed.length > 1 ? Math.min(sealed.indexOf(f.id), 24) * 45 : 0}
                          readOnly={readOnly}
                          name={name}
                          person={person}
                          canon={canon}
                          issue={issue}
                          onPerson={setPerson}
                          onIssue={setIssue}
                          onEdit={() => setEditing(f.id)}
                          onStatus={(to) => void decide(f.id, to)}
                          openDocument={openDocument}
                        />
                      )}
                      {gap && (
                        <li className="chron-row chron-gap">
                          <span className="fact-when muted small">{gapLength(gap.days)}</span>
                          <span className="fact-spine" aria-hidden="true" />
                          <p className="fact-body">
                            Nothing on record between {factDateLabel(gap.from)} and {factDateLabel(gap.to)}.
                          </p>
                        </li>
                      )}
                    </Fragment>
                  );
                })}
              </Fragment>
            ))}
          </ol>
        )}
        {hasMore && (
          <div ref={more} className="muted small chron-more">
            {count(shown.length - drawn, 'more fact', 'more facts')} below
          </div>
        )}
      </div>
    </div>
  );
}

/** One fact: its date and status on the line of time, what happened, who and what it concerns, the passages that
 * show it, and who decided. */
function FactRow({
  link,
  f,
  when,
  className,
  pressed,
  delay,
  readOnly,
  name,
  person,
  canon,
  issue,
  onPerson,
  onIssue,
  onEdit,
  onStatus,
  openDocument,
}: {
  /** In a CiteSeal Cloud workspace: a link to this for a teammate to open. */
  link?: string;
  f: Fact;
  /** When it happened, said against the fact above: only its time when it is on the same day. */
  when: { text: string; sameDay: boolean };
  className: string;
  pressed: boolean;
  /** How long the seal waits before it comes down, in milliseconds. */
  delay: number;
  readOnly: boolean;
  name(id: string | null | undefined): string;
  person: string;
  /** The name someone is listed under in who's who, from any of their names. */
  canon(name: string): string;
  issue: string;
  onPerson(p: string): void;
  onIssue(i: string): void;
  onEdit(): void;
  onStatus(status: Fact['status']): void;
  openDocument(evidenceId: string, page?: number): void;
}) {
  // The first passage is shown; any more wait behind a button, so a fact quoted five times stays one fact tall.
  const [allQuotes, setAllQuotes] = useState(false);
  const quotes = allQuotes ? f.citations : f.citations.slice(0, 1);
  const hidden = f.citations.length - quotes.length;
  return (
    <li
      id={`fact-${f.id}`}
      className={`chron-row fact is-${f.status}${className}`}
      style={delay ? ({ '--seal-delay': `${delay}ms` } as React.CSSProperties) : undefined}
    >
      <div className="fact-when">
        {when.sameDay ? (
          when.text && (
            <span className="fact-date fact-time" title={factDateLabel(f.date)}>
              {when.text}
            </span>
          )
        ) : (
          <span className="fact-date">{when.text}</span>
        )}
        <span className="row tight">
          <StatusBadge status={f.status} label={withdrawnByAssistant(f) ? 'withdrawn' : undefined} />
          {f.author && f.citations.length === 0 && (
            <span
              className="badge kind-note"
              title="Written by a person. No document passage is attached."
              data-note="Written by a person. No document passage is attached."
              tabIndex={0}
            >
              note
            </span>
          )}
        </span>
      </div>
      <span className="fact-spine" aria-hidden="true">
        {f.status === 'confirmed' ? (
          <span className="fact-seal">
            <SealCheck size={16} pressed={pressed} />
          </span>
        ) : (
          <span className="fact-node" />
        )}
      </span>
      <div className="fact-body">
        <p className="fact-statement">{f.statement}</p>
        {(f.people.length > 0 || f.issues.length > 0) && (
          <div className="row wrap fact-tags">
            {f.people.map((p) => (
              <button
                key={`p-${p}`}
                className="chip person"
                aria-pressed={person === canon(p)}
                title={person === canon(p) ? 'Show every fact again' : `Show only the facts naming ${canon(p)}`}
                onClick={() => onPerson(person === canon(p) ? '' : canon(p))}
              >
                <Icon name="user" size={12} /> {p}
              </button>
            ))}
            {f.issues.map((x) => (
              <button
                key={`i-${x}`}
                className="chip"
                aria-pressed={issue === x}
                title={issue === x ? 'Show every fact again' : `Show only the facts about ${x}`}
                onClick={() => onIssue(issue === x ? '' : x)}
              >
                {x}
              </button>
            ))}
          </div>
        )}
        {quotes.map((c, at) => (
          <CitationQuote key={at} c={c} openDocument={openDocument} />
        ))}
        {f.citations.length > 1 && (
          <button className="link small fact-more" onClick={() => setAllQuotes(!allQuotes)}>
            {hidden > 0 ? `Show ${count(hidden, 'more passage', 'more passages')}` : 'Show the first passage only'}
          </button>
        )}
        <ReviewFoot
          className="fact-foot"
          record={f}
          name={name}
          readOnly={readOnly}
          link={link}
          onEdit={onEdit}
          onStatus={onStatus}
        />
      </div>
    </li>
  );
}

/** A fact a person adds from the Chronology tab. Quotes are optional; each one given is checked before it is saved. */
function FactForm({
  ctx,
  project,
  onClose,
  onSaved,
}: {
  ctx: Ctx;
  project: Project;
  onClose(): void;
  onSaved(fact: Fact): void;
}) {
  const [evidence] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [draft, setDraft] = useState<FactDraft>(EMPTY_DRAFT);
  const [quotes, setQuotes] = useState<QuoteDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const docs = evidence ?? [];
  const save = async () => {
    setBusy(true);
    try {
      const fact = await api.addFact(project.id, {
        ...draftInput(draft),
        citations: quoteCitations(quotes),
      });
      onSaved(fact);
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };
  return (
    <section
      className="card stack fact-form"
      aria-label="Add a fact to the chronology"
      onKeyDown={enterSaves(() => void save(), !busy && draftReady(draft))}
    >
      <h2 className="h3">Add a fact</h2>
      <p className="muted small">
        Add a quote and the app checks it word for word against the document, as it does for the AI assistant. Without
        one, the fact is marked as having no document behind it. Either way it carries your name.
      </p>
      <FactFields draft={draft} onChange={setDraft} idPrefix="fact" autoFocus />
      <QuoteRows docs={docs} quotes={quotes} onChange={setQuotes} idPrefix="fact" />
      <div className="row between">
        {docs.length > 0 ? (
          <button onClick={() => setQuotes([...quotes, { evidenceId: docs[0].id, page: '1', quote: '' }])}>
            <Icon name="plus" size={14} /> Add a quote
          </button>
        ) : (
          <span className="muted small">
            No document has been opened in this project yet, so there is nothing to quote from.
          </span>
        )}
        <div className="row">
          <button onClick={onClose}>Cancel</button>
          <button id="fact-save" className="primary" disabled={busy || !draftReady(draft)} onClick={() => void save()}>
            <Busy on={busy} label="Checking the quotes…">
              Add to chronology
            </Busy>
          </button>
        </div>
      </div>
    </section>
  );
}

/** Changing a fact already recorded: its date, statement, people and issues. Its quotations stay as checked. */
function EditFact({
  ctx,
  fact,
  own,
  onClose,
  onSaved,
}: {
  ctx: Ctx;
  fact: Fact;
  own: boolean;
  onClose(): void;
  onSaved(): void;
}) {
  const [draft, setDraft] = useState<FactDraft>(() => draftOf(fact));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const input = draftInput(draft);
    // An end date cleared is sent empty, so the one on record goes.
    if (await ctx.act(() => api.editFact(fact.id, { ...input, until: input.until ?? '' }))) onSaved();
    setBusy(false);
  };
  return (
    <section
      className="stack fact-form"
      aria-label="Edit this fact"
      onKeyDown={enterSaves(() => void save(), !busy && draftReady(draft))}
    >
      <h2 className="h3">Edit this fact</h2>
      <p className="muted small">
        Its quotations stay as they were checked; to quote other words, add a new fact.{' '}
        {own
          ? 'It stays confirmed in your name.'
          : 'Saving puts it back to proposed, for someone to confirm as it now reads.'}
      </p>
      <FactFields draft={draft} onChange={setDraft} idPrefix="fact-edit" autoFocus />
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button
          id="fact-edit-save"
          className="primary"
          disabled={busy || !draftReady(draft)}
          onClick={() => void save()}
        >
          <Busy on={busy} label="Saving…">
            Save changes
          </Busy>
        </button>
      </div>
    </section>
  );
}

/**
 * Confirming every proposed fact shown at once. Each is recorded as confirmed by this person, so the question says
 * so, and asks for it only when the passages have been read.
 */
function ConfirmAll({
  ctx,
  project,
  ids,
  filtered,
  onClose,
  onDone,
}: {
  ctx: Ctx;
  project: Project;
  ids: string[];
  filtered: boolean;
  onClose(): void;
  onDone(ids: string[]): void;
}) {
  const go = async () => {
    try {
      await api.setFactsStatus(project.id, ids, 'confirmed');
      onDone(ids);
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  return (
    <ConfirmDialog
      tone="go"
      title={`Confirm ${count(ids.length, 'proposed fact', 'proposed facts')}?`}
      confirm={`Confirm ${count(ids.length, 'fact', 'facts')}`}
      onConfirm={go}
      onClose={onClose}
    >
      <p>
        {filtered ? `Every proposed fact the filters show (${ids.length})` : `Every proposed fact (${ids.length})`} will
        be recorded as confirmed by you, now. The audit log names each one and notes they were confirmed together.
      </p>
      <p className="muted">
        Confirm them only if you have read the passages they quote. You can undo this straight afterwards, or reopen any
        fact later on its own.
      </p>
    </ConfirmDialog>
  );
}

/** Asks which kind of file to save the chronology as. */
function ExportChronology({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  return (
    <ExportChoices<'pdf' | 'docx' | 'csv'>
      ctx={ctx}
      title="Export the chronology"
      choices={[
        {
          format: 'pdf',
          title: 'PDF',
          busyTitle: 'Preparing…',
          text:
            'To read and hand over: each fact in date order with its quotations, their documents and fingerprints, ' +
            'and who recorded and confirmed it. Rejected facts are listed at the end.',
          saved: 'Chronology saved',
        },
        {
          format: 'docx',
          title: 'Word document',
          busyTitle: 'Preparing…',
          text:
            'To edit and send on: the same as the PDF, as a table in Word, with the stretches with nothing on record ' +
            'and any facts that may contradict each other.',
          saved: 'Chronology saved',
        },
        {
          format: 'csv',
          title: 'CSV, for a spreadsheet',
          busyTitle: 'Saving…',
          text: 'One fact a row, with every status, ready to open in Excel or Numbers.',
          saved: 'Spreadsheet saved',
        },
      ]}
      save={(format) => api.exportChronology(project.id, format)}
      note="No file includes the documents. Each export is noted in the audit log with its fingerprint."
      onClose={onClose}
    />
  );
}
