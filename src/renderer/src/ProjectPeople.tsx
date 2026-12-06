import { openLink, openLinks } from '../../shared/brand';
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { factDateLabel, factWhen, splitList } from '../../shared/chronology';
import { type Appearance, appearances, nameKey, unlistedNames } from '../../shared/people';
import type { EvidenceRecord, Fact, Person, PersonInput, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import type { Jump, Working } from './Project';
import { type QuoteDraft, quoteCitations, QuoteRows, ReviewFoot } from './FactFields';
import { CitationQuote } from './ProjectFindings';
import { useDrawMore, useLoader } from './useLoader';
import { memberName } from './derived';
import { enterSaves, Busy, count, Empty, errorText, Field, Icon, Loading, StatusBadge } from './ui';
import { Picker } from './Picker';
import { FilterBox, TabBar } from './TabBar';

// The People tab: who's who in the documents, each entry with the chronology's facts that name them.

/** How many of a person's facts are listed before "Show all". */
const FACTS_SHOWN = 3;
/** How many entries are drawn at first, and how many more each time the list is scrolled near its end. */
const PAGE = 100;

export function PeopleTab({
  ctx,
  project,
  readOnly,
  openDocument,
  focus,
  goChronology,
  ask,
  changed = 0,
  working,
  lead,
  words: sharedWords,
  onWords,
}: {
  /** The filter's words, kept by the People tab so they stay when its view changes. */
  words?: string;
  onWords?(words: string): void;
  /** Drawn first in the row of filters: the People tab's choice of view. */
  lead?: ReactNode;
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number): void;
  focus: Jump | null;
  /** Opens the Chronology tab at a fact, or filtered to a person by their name. */
  goChronology(where: { factId?: string; person?: string }): void;
  ask?: (draft: string) => void;
  /** Moves each time a session saves a step: people and facts may have been added. */
  changed?: number;
  /** A session whose assistant is working now, which may be adding people. */
  working?: Working;
}) {
  /** In a CiteSeal Cloud workspace, each has a link a teammate can open. */
  const links = openLinks(ctx.state.sync);
  const [people, reload] = useLoader<Person[]>(project.id, () => api.listPeople(project.id), ctx.notify);
  const [facts, reloadFacts] = useLoader<Fact[]>(project.id, () => api.listFacts(project.id), ctx.notify);
  useEffect(() => {
    if (changed > 0) {
      void reload();
      void reloadFacts();
    }
  }, [changed, reload, reloadFacts]);
  const [ownWords, setOwnWords] = useState('');
  const words = sharedWords ?? ownWords;
  const setWords = onWords ?? setOwnWords;
  const [kind, setKind] = useState<'' | Person['kind']>('');
  const [status, setStatus] = useState<'open' | Person['status'] | 'all'>('open');
  const [advanced, setAdvanced] = useState(false);
  const [adding, setAdding] = useState<{ name: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [sealed, setSealed] = useState<string | null>(null);
  const [landed, setLanded] = useState<string | null>(null);
  /** Facts a merge has just joined to someone, marked as they arrive in that person's list. */
  const [joined, setJoined] = useState<Set<string>>(new Set());
  /** The last merge made from the names not listed yet, shown where its row was until the next one. */
  const [merged, setMerged] = useState<Merged | null>(null);
  const unlistedRef = useRef<HTMLElement>(null);
  const [limit, setLimit] = useState(PAGE);
  /** Counts each press of the link to the names not listed yet, which are drawn only once every entry is. */
  const [toUnlisted, setToUnlisted] = useState(0);

  const seen = useMemo(
    () => (people && facts ? appearances(people, facts) : new Map<string, Appearance>()),
    [people, facts],
  );
  const unlisted = useMemo(() => (people && facts ? unlistedNames(people, facts) : []), [people, facts]);
  // Typing stays quick in a long list: the entries catch up with the filter a moment later.
  const needle = useDeferredValue(words.trim().toLowerCase());
  // The words typed narrow the names not listed yet too.
  const unlistedShown = useMemo(
    () => (needle ? unlisted.filter((u) => u.name.toLowerCase().includes(needle)) : unlisted),
    [unlisted, needle],
  );
  // Each entry's words in one string, worked out once per load.
  const haystack = useMemo(
    () =>
      new Map(
        (people ?? []).map((p) => [p.id, [p.name, p.role ?? '', ...p.aliases, p.note ?? ''].join(' ').toLowerCase()]),
      ),
    [people],
  );
  // People first, then organizations, each by name: the order they are drawn in.
  const shown = useMemo(
    () =>
      (people ?? [])
        .filter(
          (p) =>
            (status === 'all' || (status === 'open' ? p.status !== 'rejected' : p.status === status)) &&
            (!kind || p.kind === kind) &&
            (!needle || haystack.get(p.id)!.includes(needle)),
        )
        .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'person' ? -1 : 1)),
    [people, haystack, status, kind, needle],
  );
  // A changed filter starts again from the top; an entry asked for, or just added, is drawn wherever it is.
  useEffect(() => setLimit(PAGE), [needle, kind, status]);
  const wantedAt = Math.max(
    landed ? shown.findIndex((p) => p.id === landed) : -1,
    focus?.personId ? shown.findIndex((p) => p.id === focus.personId) : -1,
  );
  const drawn = Math.max(limit, wantedAt + 1);
  const hasMore = drawn < shown.length;
  const ready = Boolean(people && facts);
  // `ready`: the list is drawn only once both the entries and the facts have arrived, which may be a render after
  // the entries alone made hasMore true.
  const { scroller, more } = useDrawMore(hasMore, drawn, () => setLimit((n) => n + PAGE), ready);
  useEffect(() => {
    if (toUnlisted === 0) return;
    // Entries drawn on the way take their real height as they come into view, which moves the section: look again.
    const look = () => unlistedRef.current?.scrollIntoView({ block: 'start' });
    look();
    const again = [100, 250, 500, 900].map((ms) => setTimeout(look, ms));
    return () => again.forEach(clearTimeout);
  }, [toUnlisted]);
  // Arriving from a search result, or after adding or changing someone: bring the entry into view.
  const target = landed ?? focus?.personId ?? null;
  useEffect(() => {
    if (!target) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById(`person-${target}`)
      ?.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  }, [target, people]);

  if (!people || !facts)
    return (
      <Led lead={lead}>
        <Loading label="Loading who's who…" />
      </Led>
    );
  const refresh = () => {
    reload();
    reloadFacts();
  };
  const name = memberName(ctx.state.workspace);
  const addButton = !readOnly && (
    <button id="person-add" onClick={() => setAdding({ name: '' })}>
      <Icon name="plus" size={14} /> Add someone
    </button>
  );
  const form = adding && (
    <PersonForm
      ctx={ctx}
      project={project}
      initialName={adding.name}
      onClose={() => setAdding(null)}
      onSaved={(p) => {
        setAdding(null);
        setLanded(p.id);
        refresh();
      }}
    />
  );
  const decide = async (id: string, to: Person['status']) => {
    try {
      await api.setPersonStatus(id, to);
      setSealed(to === 'confirmed' ? id : null);
      refresh();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  /**
   * A name the chronology uses becomes another name of someone listed, and their facts then include its facts. The
   * reviewer stays where they are, working down the names: a line where the row was says what was merged, with the
   * facts to look at and an undo. Only the entries are read again, as the chronology itself has not changed.
   */
  const merge = async (into: Person, alias: string, at: number) => {
    const joining = facts.filter((f) => f.status !== 'rejected' && f.people.some((n) => nameKey(n) === nameKey(alias)));
    if (await ctx.act(() => api.editPerson(into.id, { aliases: [...into.aliases, alias] }))) {
      setMerged({ alias, into: into.id, intoName: into.name, facts: joining.map((f) => f.id), at });
      // Nothing is brought into view: an entry shown earlier would otherwise be scrolled to again as the list reloads.
      setLanded(null);
      setJoined(new Set());
      reload();
    }
  };
  /** The merge's facts, marked in that person's list, which is brought into view. */
  const seeMerged = (m: Merged) => {
    setJoined(new Set(m.facts));
    setLanded(m.into);
  };
  const receipt = (m: Merged) => (
    <li key={`merged-${nameKey(m.alias)}`} className="unlisted-row merged" role="status" tabIndex={-1} ref={focusOnce}>
      <Icon name="check" size={14} />
      <span>
        <strong>{m.alias}</strong> is now another name for <strong>{m.intoName}</strong>
        {m.facts.length > 0 && <>: {count(m.facts.length, 'fact', 'facts')} joined</>}.
      </span>
      <span className="grow" />
      {m.facts.length > 0 && (
        <button className="small" onClick={() => seeMerged(m)}>
          See them
        </button>
      )}
      <button className="small" onClick={() => void undoMerge(m)}>
        Undo
      </button>
    </li>
  );
  /** Takes the name off again: it goes back among the names not listed yet, where it was. */
  const undoMerge = async (m: Merged) => {
    const into = people.find((p) => p.id === m.into);
    if (!into) return;
    const aliases = into.aliases.filter((a) => nameKey(a) !== nameKey(m.alias));
    if (await ctx.act(() => api.editPerson(into.id, { aliases }))) {
      setMerged(null);
      reload();
    }
  };

  if (people.length === 0 && unlisted.length === 0) {
    return adding ? (
      <Led lead={lead}>
        <div className="stack">{form}</div>
      </Led>
    ) : (
      <Led lead={lead}>
        <Empty
          icon="user"
          title="No one listed yet"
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
                        "Build a who's who of these documents: add each person and organization they name, with what the documents say they are and the other names they use for them.",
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
              The assistant is working in the session “{working.title}”. Anyone it adds appears here as it saves
              them.{' '}
            </>
          )}
          Who's who lists the people and organizations in the documents: what the documents say each one is, the other
          names they go by, and the facts in the chronology that name them. The assistant proposes entries for you to
          confirm, and you can add your own.
        </Empty>
      </Led>
    );
  }

  const standing = people.filter((p) => p.status !== 'rejected');
  const rejected = people.length - standing.length;
  const proposed = people.filter((p) => p.status === 'proposed').length;
  /** How many of the panel's filters are on, shown on its button. */
  const narrowed = [kind, status !== 'open'].filter(Boolean).length;
  const filtered = Boolean(needle || narrowed);
  const clearFilters = () => {
    setWords('');
    setKind('');
    setStatus('open');
  };
  const waiting = shown.filter((p) => p.status === 'proposed').length;
  const groups = (['person', 'organization'] as const)
    .map((k) => ({
      kind: k,
      rows: shown.slice(0, drawn).filter((p) => p.kind === k),
      total: shown.filter((p) => p.kind === k).length,
    }))
    .filter((g) => g.rows.length > 0);
  const persons = shown.filter((p) => p.kind === 'person').length;
  const orgs = shown.length - persons;

  return (
    <div className="tab-frame people">
      <TabBar
        lead={lead}
        search={
          <FilterBox
            label="Filter who's who"
            placeholder="Filter by name, role or other names"
            value={words}
            onChange={setWords}
          />
        }
        facets={
          <button
            className={`filter-toggle${advanced ? ' open' : ''}${narrowed ? ' set' : ''}`}
            aria-expanded={advanced}
            aria-controls="people-filters"
            onClick={() => setAdvanced((a) => !a)}
          >
            <Icon name="sliders" /> Filters{narrowed > 0 && <span className="filter-count">{narrowed}</span>}
          </button>
        }
        action={!adding && addButton}
        count={
          <>
            {filtered
              ? `${shown.length} of ${count(people.length, 'entry', 'entries')}`
              : people.length === 0
                ? 'No one in the who’s who yet'
                : `${count(persons, 'person', 'people')} · ${count(orgs, 'organization', 'organizations')}${waiting > 0 && status === 'open' ? ` · ${waiting} proposed` : ''}`}
            {unlisted.length > 0 && (
              <>
                {' · '}
                {filtered ? (
                  `${unlistedShown.length} of ${count(unlisted.length, 'name', 'names')} from the chronology`
                ) : (
                  <button
                    className="link"
                    onClick={() => {
                      setLimit(Infinity);
                      setToUnlisted((n) => n + 1);
                    }}
                  >
                    {count(unlisted.length, 'name', 'names')} from the chronology to add
                  </button>
                )}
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
              <div className="filter-panel two" id="people-filters" role="group" aria-label="More filters">
                <fieldset>
                  <legend>Kind</legend>
                  <Picker className="fit" aria-label="Kind" value={kind} onChange={(v) => setKind(v as typeof kind)}>
                    <option value="">People and organizations</option>
                    <option value="person">Only people</option>
                    <option value="organization">Only organizations</option>
                  </Picker>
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
                    <option value="all">Everyone</option>
                  </Picker>
                </fieldset>
              </div>
            )}
          </>
        }
      />
      <div ref={scroller} className="scroll tab-scroll stack">
        {filtered && shown.length === 0 && unlistedShown.length === 0 && (
          <div className="filter-none">No one matches these filters.</div>
        )}
        {form}
        {groups.map((g) => (
          <section key={g.kind} className="chron-section" aria-label={g.kind === 'person' ? 'People' : 'Organizations'}>
            <h2 className="chron-year">
              {g.kind === 'person' ? 'People' : 'Organizations'} <span className="chron-year-count">{g.total}</span>
            </h2>
            <ol className="chron-list card">
              {g.rows.map((p) =>
                editing === p.id ? (
                  <li key={p.id} id={`person-${p.id}`} className="person-row editing">
                    <EditPerson
                      ctx={ctx}
                      person={p}
                      own={p.author === ctx.state.workspace.currentMemberId}
                      onClose={() => setEditing(null)}
                      onSaved={() => {
                        setEditing(null);
                        setLanded(p.id);
                        refresh();
                      }}
                    />
                  </li>
                ) : (
                  <PersonRow
                    key={p.id}
                    link={links ? openLink(project.id, { kind: 'person', id: p.id }) : undefined}
                    p={p}
                    seen={seen.get(p.id)}
                    joined={landed === p.id ? joined : undefined}
                    className={`${focus?.personId === p.id ? ' found' : ''}${sealed === p.id ? ' just-sealed' : ''}${landed === p.id ? ' landed' : ''}`}
                    pressed={sealed === p.id}
                    readOnly={readOnly}
                    name={name}
                    onEdit={() => setEditing(p.id)}
                    onStatus={(to) => void decide(p.id, to)}
                    openDocument={openDocument}
                    goChronology={goChronology}
                  />
                ),
              )}
            </ol>
          </section>
        ))}
        {hasMore && (
          <div ref={more} className="muted small chron-more">
            {count(shown.length - drawn, 'more entry', 'more entries')} below
          </div>
        )}
        {!hasMore && (unlistedShown.length > 0 || merged) && (
          <section ref={unlistedRef} className="chron-section" aria-label="Named in the chronology, not listed yet">
            <h2 className="chron-year">
              Named in the chronology, not listed yet{' '}
              <span className="chron-year-count">
                {needle ? `${unlistedShown.length} of ${unlisted.length}` : unlisted.length}
              </span>
            </h2>
            <ol className="chron-list card">
              {unlistedShown.flatMap((u, i) => [
                ...(merged && !isUnlisted(unlisted, merged.alias) && i === Math.min(merged.at, unlistedShown.length - 1)
                  ? [receipt(merged)]
                  : []),
                <UnlistedRow
                  key={nameKey(u.name)}
                  name={u.name}
                  facts={u.facts}
                  standing={standing}
                  readOnly={readOnly}
                  me={ctx.state.workspace.currentMemberId}
                  onFacts={() => goChronology({ person: u.name })}
                  onAdd={() => setAdding({ name: u.name })}
                  onMerge={(into) => merge(into, u.name, i)}
                />,
              ])}
              {merged && !isUnlisted(unlisted, merged.alias) && merged.at >= unlistedShown.length && receipt(merged)}
            </ol>
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * A People view before its list is ready (loading, empty, or the first entry being written): the choice of view
 * still heads it, where the list's own filters will be.
 */
export function Led({ lead, children }: { lead?: ReactNode; children: ReactNode }) {
  if (!lead) return <>{children}</>;
  return (
    <div className="tab-frame">
      <TabBar lead={lead} />
      <div className="scroll tab-scroll">{children}</div>
    </div>
  );
}

/** A merge just made from the names not listed yet: what was joined to whom, and where its row was. */
interface Merged {
  alias: string;
  into: string;
  intoName: string;
  facts: string[];
  at: number;
}

const isUnlisted = (unlisted: { name: string }[], name: string) =>
  unlisted.some((u) => nameKey(u.name) === nameKey(name));

/** Moves focus to a note as it appears, so the keyboard carries on from where the row that was acted on stood. */
const focusOnce = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

/**
 * A name the chronology uses that no entry has. It is added as a new entry, or matched to someone listed. Choosing
 * the match only proposes it: the row says what the merge will do, and Merge takes the place of Add until it is
 * made or canceled, so the two never read as steps of one action.
 */
export function UnlistedRow({
  name,
  facts,
  standing,
  readOnly,
  me,
  onFacts,
  onAdd,
  onMerge,
}: {
  name: string;
  facts: number;
  standing: Person[];
  readOnly: boolean;
  /** Who is merging: an entry of someone else's that was confirmed goes back to proposed when it changes. */
  me?: string | null;
  onFacts(): void;
  onAdd(): void;
  onMerge(into: Person): Promise<void>;
}) {
  const [intoId, setIntoId] = useState('');
  const [busy, setBusy] = useState(false);
  const into = standing.find((p) => p.id === intoId);
  const go = async () => {
    if (!into) return;
    setBusy(true);
    try {
      await onMerge(into);
    } finally {
      setBusy(false);
      setIntoId('');
    }
  };
  return (
    <li className={`unlisted-row${into ? ' matching' : ''}`}>
      <span className="unlisted-name">{name}</span>
      <button className="link small" onClick={onFacts}>
        {count(facts, 'fact', 'facts')}
      </button>
      <span className="grow" />
      {!readOnly && (
        <>
          {standing.length > 0 && (
            <Picker
              className="fit small"
              aria-label={`${name} is the same as`}
              value={intoId}
              disabled={busy}
              onChange={(v) => setIntoId(v)}
            >
              <option value="">Same as…</option>
              {standing.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Picker>
          )}
          {into ? (
            <>
              <button
                className="small primary"
                disabled={busy}
                aria-label={`Merge ${name} into ${into.name}`}
                onClick={() => void go()}
              >
                Merge
              </button>
              <button className="small" disabled={busy} onClick={() => setIntoId('')}>
                Cancel
              </button>
            </>
          ) : (
            <button className="small" onClick={onAdd}>
              Add
            </button>
          )}
        </>
      )}
      {into && (
        <p className="unlisted-merge" role="status">
          “{name}” becomes another name for {into.name}, and its {count(facts, 'fact', 'facts')} join theirs.
          {into.status === 'confirmed' && into.author !== me
            ? ` ${into.name} goes back to proposed, for someone to confirm as it then reads.`
            : ''}
        </p>
      )}
    </li>
  );
}

/** One entry: who they are by the documents, the facts that name them, the passages behind it, and who decided. */
function PersonRow({
  link,
  p,
  seen,
  joined,
  className,
  pressed,
  readOnly,
  name,
  onEdit,
  onStatus,
  openDocument,
  goChronology,
}: {
  /** In a CiteSeal Cloud workspace: a link to this for a teammate to open. */
  link?: string;
  p: Person;
  seen: Appearance | undefined;
  /** Facts just joined to this entry by a merge. */
  joined?: Set<string>;
  className: string;
  pressed: boolean;
  readOnly: boolean;
  name(id: string | null | undefined): string;
  onEdit(): void;
  onStatus(status: Person['status']): void;
  openDocument(evidenceId: string, page?: number): void;
  goChronology(where: { factId?: string; person?: string }): void;
}) {
  const [allFacts, setAllFacts] = useState(false);
  const [allQuotes, setAllQuotes] = useState(false);
  const factList = seen?.facts ?? [];
  // Facts a merge just brought in are listed even past the first few, so the merge can be seen.
  const listed = allFacts ? factList : factList.filter((f, i) => i < FACTS_SHOWN || joined?.has(f.id));
  const quotes = allQuotes ? p.citations : p.citations.slice(0, 1);
  return (
    <li id={`person-${p.id}`} className={`person-row is-${p.status}${className}`}>
      <div className="person-who">
        <div className="person-head">
          <span className="person-mark" aria-hidden="true">
            <Icon name={p.kind === 'organization' ? 'building' : 'user'} size={16} />
          </span>
          <div className="person-title">
            <h3>{p.name}</h3>
            {p.role && <p className="person-role">{p.role}</p>}
          </div>
          <StatusBadge status={p.status} pressed={pressed} />
        </div>
        {p.aliases.length > 0 && (
          <p className="person-aliases">
            Also named <span>{p.aliases.join(' · ')}</span>
          </p>
        )}
        {quotes.map((c, at) => (
          <CitationQuote key={at} c={c} openDocument={openDocument} />
        ))}
        {p.citations.length > 1 && (
          <button className="link small fact-more" onClick={() => setAllQuotes(!allQuotes)}>
            {allQuotes
              ? 'Show the first passage only'
              : `Show ${count(p.citations.length - 1, 'more passage', 'more passages')}`}
          </button>
        )}
        {p.author && p.citations.length === 0 && (
          <p className="muted small">Added by a reviewer. No document passage is attached.</p>
        )}
        {p.note && (
          <p className="person-note">
            <span className="person-note-label">Reviewer’s note</span> {p.note}
          </p>
        )}
        <ReviewFoot
          className="person-foot"
          record={p}
          name={name}
          readOnly={readOnly}
          link={link}
          onEdit={onEdit}
          onStatus={onStatus}
        />
      </div>
      <div className="person-facts">
        {factList.length === 0 ? (
          <p className="muted small">
            No fact in the chronology names {p.kind === 'organization' ? 'it' : 'them'} yet.
          </p>
        ) : (
          <>
            <p className="person-facts-head">
              Named in {count(factList.length, 'fact', 'facts')},{' '}
              {seen!.first === seen!.last
                ? `dated ${factDateLabel(seen!.first!)}`
                : `from ${factDateLabel(seen!.first!)} to ${factDateLabel(seen!.last!)}`}
            </p>
            <ol className="person-fact-list">
              {listed.map((f) => (
                <li key={f.id} className={joined?.has(f.id) ? 'joined' : undefined}>
                  <button
                    className="person-fact"
                    title="Open this fact in the chronology"
                    onClick={() => goChronology({ factId: f.id })}
                  >
                    <span className="person-fact-date">{factWhen(f)}</span>
                    <span className="person-fact-text">{f.statement}</span>
                    {f.status !== 'confirmed' && <StatusBadge status={f.status} />}
                  </button>
                </li>
              ))}
            </ol>
            <div className="row wrap person-facts-more">
              {factList.length > FACTS_SHOWN && (
                <button className="link small" onClick={() => setAllFacts(!allFacts)}>
                  {allFacts ? `Show the first ${FACTS_SHOWN} only` : `Show all ${factList.length}`}
                </button>
              )}
              <button className="link small" onClick={() => goChronology({ person: p.name })}>
                Open in the chronology
              </button>
            </div>
            {seen!.documents.length > 0 && (
              <p className="person-docs small">
                Quoted from{' '}
                {seen!.documents.map((d, i) => (
                  // The comma stays with the name before it, so a line never starts with one.
                  <span key={d.evidenceId}>
                    <button className="doc-link" onClick={() => openDocument(d.evidenceId)}>
                      {d.name}
                    </button>
                    {i < seen!.documents.length - 1 && ', '}
                  </span>
                ))}
              </p>
            )}
            {seen!.issues.length > 0 && <p className="person-docs small">Bears on {seen!.issues.join(', ')}</p>}
          </>
        )}
      </div>
    </li>
  );
}

/** What the fields of an entry hold while a reviewer writes it. */
interface PersonDraft {
  name: string;
  kind: Person['kind'];
  role: string;
  aliases: string;
  note: string;
}

const draftInput = (d: PersonDraft): Omit<PersonInput, 'citations'> => ({
  name: d.name,
  kind: d.kind,
  role: d.role,
  aliases: splitList(d.aliases),
  note: d.note,
});

/** The name, kind, role, other names and note of an entry, as fields. */
function PersonFields({
  draft,
  onChange,
  idPrefix,
}: {
  draft: PersonDraft;
  onChange(next: PersonDraft): void;
  idPrefix: string;
}) {
  const set = (patch: Partial<PersonDraft>) => onChange({ ...draft, ...patch });
  return (
    <>
      <div className="fact-dates">
        <Field label="Name" hint="As the documents write it most often.">
          <input id={`${idPrefix}-name`} value={draft.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
        </Field>
        <Field label="This is">
          <Picker id={`${idPrefix}-kind`} value={draft.kind} onChange={(v) => set({ kind: v as Person['kind'] })}>
            <option value="person">A person</option>
            <option value="organization">An organization</option>
          </Picker>
        </Field>
      </div>
      <Field label="Role (optional)" hint="What the documents say they are, such as Chief Executive, Acme Corp.">
        <input id={`${idPrefix}-role`} value={draft.role} onChange={(e) => set({ role: e.target.value })} />
      </Field>
      <Field
        label="Other names (optional)"
        hint="Other ways the documents name them, separated with commas. Facts that use these names become theirs."
      >
        <input id={`${idPrefix}-aliases`} value={draft.aliases} onChange={(e) => set({ aliases: e.target.value })} />
      </Field>
      <Field label="Note (optional)" hint="Your own remark. It is shown as yours, not as what the documents say.">
        <textarea id={`${idPrefix}-note`} rows={2} value={draft.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </>
  );
}

/** Someone a reviewer adds. Quotes are optional; each one given is checked before it is saved. */
function PersonForm({
  ctx,
  project,
  initialName,
  onClose,
  onSaved,
}: {
  ctx: Ctx;
  project: Project;
  initialName: string;
  onClose(): void;
  onSaved(p: Person): void;
}) {
  const [evidence] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [draft, setDraft] = useState<PersonDraft>({
    name: initialName,
    kind: 'person',
    role: '',
    aliases: '',
    note: '',
  });
  const [quotes, setQuotes] = useState<QuoteDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const docs = evidence ?? [];
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.addPerson(project.id, {
        ...draftInput(draft),
        citations: quoteCitations(quotes),
      });
      onSaved(saved);
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };
  return (
    <section
      className="card stack fact-form"
      aria-label="Add someone to who's who"
      onKeyDown={enterSaves(() => void save(), !busy && !!draft.name.trim())}
    >
      <h2 className="h3">Add someone</h2>
      <p className="muted small">
        Add a quote that shows who they are, and the app checks it word for word against the document, as it does for
        the AI assistant. Either way the entry carries your name.
      </p>
      <PersonFields draft={draft} onChange={setDraft} idPrefix="person" />
      <QuoteRows docs={docs} quotes={quotes} onChange={setQuotes} idPrefix="person" />
      <div className="row between">
        {docs.length > 0 ? (
          <button onClick={() => setQuotes([...quotes, { evidenceId: docs[0].id, page: '1', quote: '' }])}>
            <Icon name="plus" size={14} /> Add a quote
          </button>
        ) : (
          <span className="muted small">
            No document has been opened in this project yet, so there is nothing to quote.
          </span>
        )}
        <div className="row">
          <button onClick={onClose}>Cancel</button>
          <button
            id="person-save"
            className="primary"
            disabled={busy || !draft.name.trim()}
            onClick={() => void save()}
          >
            <Busy on={busy} label="Checking the quotes…">
              Add to who's who
            </Busy>
          </button>
        </div>
      </div>
    </section>
  );
}

/** Changing an entry: its name, kind, role, other names and note. Its quotations stay as checked. */
function EditPerson({
  ctx,
  person,
  own,
  onClose,
  onSaved,
}: {
  ctx: Ctx;
  person: Person;
  own: boolean;
  onClose(): void;
  onSaved(): void;
}) {
  const [draft, setDraft] = useState<PersonDraft>({
    name: person.name,
    kind: person.kind,
    role: person.role ?? '',
    aliases: person.aliases.join(', '),
    note: person.note ?? '',
  });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    if (await ctx.act(() => api.editPerson(person.id, draftInput(draft)))) onSaved();
    setBusy(false);
  };
  return (
    <section
      className="stack fact-form"
      aria-label={`Edit ${person.name}`}
      onKeyDown={enterSaves(() => void save(), !busy && !!draft.name.trim())}
    >
      <h2 className="h3">Edit this entry</h2>
      <p className="muted small">
        Its quotations stay as they were checked.{' '}
        {own
          ? 'It stays confirmed in your name.'
          : 'Saving puts it back to proposed, for someone to confirm as it now reads, unless only the note changes.'}
      </p>
      <PersonFields draft={draft} onChange={setDraft} idPrefix="person-edit" />
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button
          id="person-edit-save"
          className="primary"
          disabled={busy || !draft.name.trim()}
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
