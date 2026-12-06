import { type ComponentProps, type ReactNode, useMemo, useRef, useState } from 'react';
import type { Communications, MailMessage, MailParty, Person, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { Led, PeopleTab } from './ProjectPeople';
import { FilterBox, Tally, TabBar } from './TabBar';
import { Picker } from './Picker';
import { FoldMark, count, Empty, Icon, Loading, Segmented } from './ui';
import { useLoader } from './useLoader';
import { initials } from './ViewerEmail';

/**
 * The People tab: the who's who, or who wrote to whom in the emails and chats the project has read, by person and by
 * conversation, each message with every place it was found.
 */
export function PeopleViews(props: ComponentProps<typeof PeopleTab>) {
  const [view, setView] = useState<'who' | 'mail'>('who');
  const [words, setWords] = useState('');
  // The choice of view leads the row of filters of whichever view is shown, so the two share one line at the top.
  const lead = (
    <Segmented
      label="Show"
      options={[
        ['who', 'Who’s who'],
        ['mail', 'Who wrote to whom'],
      ]}
      value={view}
      onChange={setView}
    />
  );
  return view === 'who' ? (
    <PeopleTab {...props} lead={lead} words={words} onWords={setWords} />
  ) : (
    <CommunicationsView
      ctx={props.ctx}
      project={props.project}
      readOnly={props.readOnly}
      openDocument={props.openDocument}
      lead={lead}
      words={words}
      onWords={setWords}
    />
  );
}

const hueOf = (key: string) => {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
};

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "14 Mar 2023", or "14 Mar 2023, 09:30" with the time. */
function day(d: string | undefined, time = false): string {
  if (!d) return '';
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
  return `${dd} ${MONTH[m - 1]} ${y}${time && d.length > 10 ? `, ${d.slice(11, 16)}` : ''}`;
}
const span = (first?: string, last?: string) =>
  !first ? 'no dates read' : first.slice(0, 10) === last?.slice(0, 10) ? day(first) : `${day(first)} – ${day(last)}`;

/** A person or address, with their initials, and their who's-who name where they have one. */
function Party({ p }: { p: MailParty | undefined }) {
  if (!p) return <span className="muted">unknown</span>;
  const name = p.personName ?? p.label;
  return (
    <span className="mail-party" title={p.address ?? p.label}>
      <span className="mail-avatar" style={{ '--av': hueOf(p.key) } as React.CSSProperties} aria-hidden>
        {initials(name)}
      </span>
      <span className="mail-party-name">
        <span>
          {name}
          {p.personId && (
            <span className="mail-known" title="In the who's who">
              <Icon name="check" />
            </span>
          )}
        </span>
        {p.address && p.address !== name.toLowerCase() && <span className="mail-address">{p.address}</span>}
      </span>
    </span>
  );
}

/**
 * What a correspondent is matched under: their address when the emails give one, which is theirs alone, and
 * otherwise their name as written. It becomes one of the other names of the who's-who entry.
 */
export const matchName = (p: MailParty) => p.address ?? p.label;

/**
 * Someone who sent or received email and is not in the who's who. A person says who they are: the same as someone
 * listed, or someone to add. Choosing the match only proposes it, and the row says what it will do; Match takes the
 * place of Add until it is made or canceled, as on the names the chronology uses.
 */
export function UnmatchedRow({
  p,
  messages,
  standing,
  readOnly,
  me,
  onMatch,
  onAdd,
}: {
  p: MailParty;
  messages: number;
  standing: Person[];
  readOnly: boolean;
  /** Who is matching: an entry of someone else's that was confirmed goes back to proposed when it changes. */
  me?: string | null;
  onMatch(into: Person): Promise<void>;
  onAdd(): Promise<void>;
}) {
  const [intoId, setIntoId] = useState('');
  const [busy, setBusy] = useState(false);
  const into = standing.find((s) => s.id === intoId);
  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    try {
      await what();
    } finally {
      setBusy(false);
      setIntoId('');
    }
  };
  const as = matchName(p);
  return (
    <li className={`unlisted-row${into ? ' matching' : ''}`}>
      <Party p={p} />
      <span className="muted small">{count(messages, 'message', 'messages')}</span>
      <span className="grow" />
      {!readOnly && (
        <>
          {standing.length > 0 && (
            <Picker
              className="fit small"
              aria-label={`${as} is the same as`}
              value={intoId}
              disabled={busy}
              onChange={(v) => setIntoId(v)}
            >
              <option value="">Same as…</option>
              {standing.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Picker>
          )}
          {into ? (
            <>
              <button
                className="small primary"
                disabled={busy}
                aria-label={`Match ${as} to ${into.name}`}
                onClick={() => void run(() => onMatch(into))}
              >
                Match
              </button>
              <button className="small" disabled={busy} onClick={() => setIntoId('')}>
                Cancel
              </button>
            </>
          ) : (
            <button
              className="small"
              disabled={busy}
              aria-label={`Add ${p.label} to the who's who`}
              onClick={() => void run(onAdd)}
            >
              Add
            </button>
          )}
        </>
      )}
      {into && (
        <p className="unlisted-merge" role="status">
          “{as}” becomes another name for {into.name}, and{' '}
          {messages === 1 ? 'its message is' : `its ${messages} messages are`} shown under that name.
          {into.status === 'confirmed' && into.author !== me
            ? ` ${into.name} goes back to proposed, for someone to confirm as it then reads.`
            : ''}
        </p>
      )}
    </li>
  );
}

/** When the messages of a pair or a conversation were written, as marks along the whole range of the emails. */
function Timeline({ dates, from, to }: { dates: string[]; from: number; to: number }) {
  const width = 160;
  const at = (d: string) =>
    to > from ? ((Date.parse(d.slice(0, 10)) - from) / (to - from)) * (width - 6) + 3 : width / 2;
  return (
    <svg className="mail-timeline" width={width} height="14" viewBox={`0 0 ${width} 14`} aria-hidden>
      <line x1="0" x2={width} y1="7" y2="7" />
      {dates.map((d, i) => (
        <circle key={i} cx={at(d)} cy="7" r="3" />
      ))}
    </svg>
  );
}

const HOW: Record<MailMessage['copies'][number]['how'], string> = {
  file: 'the email itself',
  quoted: 'quoted',
  forwarded: 'forwarded',
  printed: 'printed',
  chat: 'the chat',
};

/** A message: when, who to whom, its subject, and each place it was found, as buttons that open it there. */
function MessageRow({
  m,
  party,
  openDocument,
}: {
  m: MailMessage;
  party(k: string): MailParty | undefined;
  openDocument(evidenceId: string, page?: number): void;
}) {
  const recipients = [...m.to, ...m.cc].map((k) => party(k)?.personName ?? party(k)?.label ?? k);
  return (
    <li className="mail-message">
      <div className="mail-message-head">
        <span className="mail-when">{m.date ? day(m.date, true) : (m.dateText ?? 'No date')}</span>
        <span className="mail-subject">{m.subject || '(no subject)'}</span>
      </div>
      <div className="small muted">
        {party(m.from ?? '')?.personName ?? party(m.from ?? '')?.label ?? 'Unknown sender'}
        {recipients.length > 0 && <> to {recipients.slice(0, 4).join(', ')}</>}
        {recipients.length > 4 && ` and ${recipients.length - 4} more`}
      </div>
      <div className="mail-copies">
        {m.copies.map((c, i) => (
          <button key={i} className="link small" onClick={() => openDocument(c.evidenceId, c.page)}>
            {c.name}
            {c.unit !== 'section' || c.page > 1 ? `, ${c.unit === 'page' ? 'p.' : c.unit} ${c.page}` : ''}
            <span className="muted"> · {HOW[c.how]}</span>
          </button>
        ))}
        {m.copies.length > 1 && <span className="badge">found in {m.copies.length} places</span>}
      </div>
    </li>
  );
}

/** How many people not in the who's who are listed at once; the filter finds the rest. */
const UNMATCHED_SHOWN = 50;

export function CommunicationsView({
  ctx,
  project,
  readOnly,
  openDocument,
  lead,
  words: sharedWords,
  onWords,
}: {
  /** The filter's words, kept by the People tab so they stay when its view changes. */
  words?: string;
  onWords?(words: string): void;
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number): void;
  /** Drawn first in the row of filters: the People tab's choice of view. */
  lead?: ReactNode;
}) {
  const [data, reload] = useLoader<Communications>(project.id, () => api.listCommunications(project.id), ctx.notify);
  const [people, reloadPeople] = useLoader<Person[]>(project.id, () => api.listPeople(project.id), ctx.notify);
  /** Whether the people not in the who's who are listed, and the last match made from them, which can be undone. */
  const [listing, setListing] = useState(false);
  const [matched, setMatched] = useState<{ as: string; into: string; intoName: string } | null>(null);
  /** The heading and the rows of the list of people not in the who's who, for where the keyboard's place goes. */
  const headRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  /** How many messages each person or address sent or received. */
  const messagesOf = useMemo(() => {
    const n = new Map<string, number>();
    for (const m of data?.messages ?? [])
      for (const k of new Set([m.from, ...m.to, ...m.cc])) if (k) n.set(k, (n.get(k) ?? 0) + 1);
    return n;
  }, [data]);
  const [by, setBy] = useState<'people' | 'conversations'>('people');
  const [ownWords, setOwnWords] = useState('');
  const words = sharedWords ?? ownWords;
  const setWords = onWords ?? setOwnWords;
  const [open, setOpen] = useState<string | null>(null);

  const index = useMemo(() => {
    const parties = new Map((data?.parties ?? []).map((p) => [p.key, p]));
    const messages = new Map((data?.messages ?? []).map((m) => [m.key, m]));
    const dates = (data?.messages ?? [])
      .map((m) => m.date)
      .filter((d): d is string => !!d)
      .sort();
    return {
      party: (k: string) => parties.get(k),
      message: (k: string) => messages.get(k)!,
      from: dates.length ? Date.parse(dates[0].slice(0, 10)) : 0,
      to: dates.length ? Date.parse(dates[dates.length - 1].slice(0, 10)) : 0,
    };
  }, [data]);

  if (!data)
    return (
      <Led lead={lead}>
        <Loading label="Reading who wrote to whom…" />
      </Led>
    );
  if (data.messages.length === 0)
    return (
      <Led lead={lead}>
        <Empty icon="chat" title="No emails or chats read yet">
          Emails (.eml, .msg, mailboxes), PDFs of printed email threads and WhatsApp chat exports appear here once the
          project has read them: open them, have the assistant read them, or run Check on the Automated checks tab.
        </Empty>
      </Led>
    );

  const q = words.trim().toLowerCase();
  const partyMatches = (k: string) => {
    const p = index.party(k);
    return !!p && [p.label, p.address, p.personName].some((x) => x?.toLowerCase().includes(q));
  };
  const links = data.links.filter((l) => !q || partyMatches(l.from) || partyMatches(l.to));
  const conversations = data.conversations.filter(
    (c) => !q || c.subject.toLowerCase().includes(q) || c.parties.some(partyMatches),
  );
  const repeated = data.messages.filter((m) => m.copies.length > 1).length;
  const standing = (people ?? []).filter((p) => p.status !== 'rejected').sort((a, b) => a.name.localeCompare(b.name));
  const unmatched = data.parties
    .filter((p) => !p.personId && (!q || partyMatches(p.key)))
    .sort((a, b) => (messagesOf.get(b.key) ?? 0) - (messagesOf.get(a.key) ?? 0) || a.label.localeCompare(b.label));
  const again = () => Promise.all([reload(), reloadPeople()]);
  /**
   * A row that is acted on leaves the list, and the keyboard's place would go with it: the place goes to the line
   * that says what was matched, or after an Add to the row that moved up into its place (the list's heading when
   * none did), so someone working down the list by keyboard stays in it.
   */
  const focusRow = (at: number) =>
    requestAnimationFrame(() => {
      const row = listRef.current?.children[at] ?? listRef.current?.lastElementChild;
      (row?.querySelector<HTMLElement>('button') ?? headRef.current)?.focus();
    });
  /** The address, or the name where there is none, becomes another name of someone listed: their messages follow. */
  const match = async (p: MailParty, into: Person) => {
    const as = matchName(p);
    if (await ctx.act(() => api.editPerson(into.id, { aliases: [...into.aliases, as] }))) {
      setMatched({ as, into: into.id, intoName: into.name });
      void again();
    }
  };
  /** Takes the name off again: the correspondent goes back among those not in the who's who. */
  const undoMatch = async () => {
    const into = people?.find((p) => p.id === matched?.into);
    if (!into || !matched) return;
    const aliases = into.aliases.filter((a) => a.trim().toLowerCase() !== matched.as.trim().toLowerCase());
    if (await ctx.act(() => api.editPerson(into.id, { aliases }))) {
      setMatched(null);
      await again();
      headRef.current?.focus();
    }
  };
  /** A new entry by the name the emails give, with the address among its other names so the messages follow. */
  const add = async (p: MailParty, at: number) => {
    // Some mail programs write a name in quotation marks, or the address itself as the name: neither is kept.
    const name =
      p.label
        .trim()
        .replace(/^['"‘’“”]+|['"‘’“”]+$/g, '')
        .trim() || p.label.trim();
    const named = p.address !== undefined && name.toLowerCase() !== p.address;
    const made = await ctx.act(() =>
      api.addPerson(project.id, {
        name,
        kind: 'person',
        aliases: named ? [p.address!] : [],
        citations: [],
      }),
    );
    if (made) {
      setMatched(null);
      ctx.notify(`${name} was added to the who’s who.`, 'info');
      await again();
      focusRow(at);
    }
  };

  return (
    <div className="tab-frame mail-view">
      <TabBar
        lead={lead}
        search={
          <FilterBox
            label={by === 'people' ? 'Filter the people' : 'Filter the conversations'}
            placeholder={by === 'people' ? 'Filter by name or address' : 'Filter by subject, name or address'}
            value={words}
            onChange={setWords}
          />
        }
        facets={
          <Segmented
            label="Group by"
            options={[
              ['people', 'By people'],
              ['conversations', 'By conversation'],
            ]}
            value={by}
            onChange={setBy}
          />
        }
        count={
          q ? (
            <Tally
              shown={by === 'people' ? links.length : conversations.length}
              total={by === 'people' ? data.links.length : data.conversations.length}
              unit={by === 'people' ? ['pair', 'pairs'] : ['conversation', 'conversations']}
              filtered
              onClear={() => setWords('')}
            />
          ) : (
            `${count(data.messages.length, 'message', 'messages')} · ${count(data.documents, 'document', 'documents')} · ${count(data.parties.length, 'person or address', 'people and addresses')} · ${count(data.conversations.length, 'conversation', 'conversations')}`
          )
        }
      />
      <div className="scroll tab-scroll stack">
        <p className="muted small mail-note">
          {repeated > 0 &&
            `${count(repeated, 'message was', 'messages were')} found in more than one place and counted once. `}
          A message quoted or forwarded in another is counted as that email gives it.
        </p>
        {by === 'people' && (unmatched.length > 0 || matched) && (
          <section className="card mail-unmatched" aria-label="Not in the who's who">
            <button
              ref={headRef}
              className="mail-unmatched-head"
              aria-expanded={listing}
              onClick={() => setListing(!listing)}
            >
              <FoldMark open={listing} />
              <span>
                <strong>{unmatched.length}</strong>{' '}
                {unmatched.length === 1 ? 'person or address is' : 'people and addresses are'} not in the who’s who
              </span>
              <span className="muted small">
                {readOnly ? 'Listed by how many messages each is in' : 'Say who each one is, or add them'}
              </span>
            </button>
            {matched && (
              <div
                key={`${matched.into}:${matched.as}`}
                className="unlisted-row merged"
                role="status"
                tabIndex={-1}
                ref={(el) => el?.focus({ preventScroll: true })}
              >
                <Icon name="check" size={14} />
                <span>
                  <strong>{matched.as}</strong> is now another name for <strong>{matched.intoName}</strong>.
                </span>
                <span className="grow" />
                <button className="small" onClick={() => void undoMatch()}>
                  Undo
                </button>
              </div>
            )}
            {listing && (
              <ol ref={listRef} className="mail-unmatched-list">
                {unmatched.slice(0, UNMATCHED_SHOWN).map((p, at) => (
                  <UnmatchedRow
                    key={p.key}
                    p={p}
                    messages={messagesOf.get(p.key) ?? 0}
                    standing={standing}
                    readOnly={readOnly}
                    me={ctx.state.workspace.currentMemberId}
                    onMatch={(into) => match(p, into)}
                    onAdd={() => add(p, at)}
                  />
                ))}
                {unmatched.length > UNMATCHED_SHOWN && (
                  <li className="unlisted-row muted small">
                    {unmatched.length - UNMATCHED_SHOWN} more, in fewer messages. Filter by a name or an address to find
                    one.
                  </li>
                )}
              </ol>
            )}
          </section>
        )}

        {by === 'people' && (
          <ul className="mail-list">
            {links.map((l) => {
              const id = `${l.from}>${l.to}`;
              const expanded = open === id;
              return (
                <li key={id} className={`card mail-link${expanded ? ' open' : ''}`}>
                  <button
                    className="mail-link-head"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : id)}
                  >
                    <FoldMark open={expanded} />
                    <Party p={index.party(l.from)} />
                    <span className="mail-arrow" aria-label="wrote to">
                      →
                    </span>
                    <Party p={index.party(l.to)} />
                    <span className="mail-count">
                      <strong>{l.messages.length}</strong> {l.messages.length === 1 ? 'message' : 'messages'}
                      <span className="muted small">
                        {l.copied > 0 && (l.direct > 0 ? ` · ${l.copied} as Cc` : ' · as Cc')} · {span(l.first, l.last)}
                      </span>
                    </span>
                    <Timeline
                      dates={l.messages.map((k) => index.message(k).date).filter((d): d is string => !!d)}
                      from={index.from}
                      to={index.to}
                    />
                  </button>
                  {expanded && (
                    <ol className="mail-messages">
                      {l.messages.map((k) => (
                        <MessageRow key={k} m={index.message(k)} party={index.party} openDocument={openDocument} />
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
            {links.length === 0 && (
              <li className="filter-none">
                No one matches these filters.{' '}
                <button className="link" onClick={() => setWords('')}>
                  Clear filters
                </button>
              </li>
            )}
          </ul>
        )}

        {by === 'conversations' && (
          <ul className="mail-list">
            {conversations.map((c) => {
              const expanded = open === c.id;
              return (
                <li key={c.id} className={`card mail-link${expanded ? ' open' : ''}`}>
                  <button
                    className="mail-conv-head"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : c.id)}
                  >
                    <FoldMark open={expanded} />
                    <span className="mail-conv-subject">{c.subject}</span>
                    <span className="mail-faces" aria-hidden>
                      {c.parties.slice(0, 6).map((k) => {
                        const p = index.party(k);
                        return (
                          <span
                            key={k}
                            className="mail-avatar"
                            style={{ '--av': hueOf(k) } as React.CSSProperties}
                            title={p?.personName ?? p?.label}
                          >
                            {initials(p?.personName ?? p?.label)}
                          </span>
                        );
                      })}
                    </span>
                    <span className="mail-count">
                      <strong>{c.messages.length}</strong> {c.messages.length === 1 ? 'message' : 'messages'}
                      <span className="muted small">
                        {' '}
                        · {c.parties.length} people · {span(c.first, c.last)}
                      </span>
                    </span>
                  </button>
                  {expanded && (
                    <ol className="mail-messages">
                      {c.messages.map((k) => (
                        <MessageRow key={k} m={index.message(k)} party={index.party} openDocument={openDocument} />
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
            {conversations.length === 0 && (
              <li className="filter-none">
                No conversation matches these filters.{' '}
                <button className="link" onClick={() => setWords('')}>
                  Clear filters
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
