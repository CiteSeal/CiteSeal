import { type ComponentProps, useMemo, useState } from 'react';
import type { Communications, MailMessage, MailParty, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { PeopleTab } from './ProjectPeople';
import { Empty, Icon, Loading } from './ui';
import { useLoader } from './useLoader';
import { initials } from './ViewerEmail';

/**
 * The People tab: the who's who, or who wrote to whom in the emails the project has read, by person and by
 * conversation, each message with every place it was found.
 */
export function PeopleViews(props: ComponentProps<typeof PeopleTab>) {
  const [view, setView] = useState<'who' | 'mail'>('who');
  return (
    <div className="people-views">
      <div className="people-views-switch">
        <span className="segmented" role="group" aria-label="Show">
          <button
            className={view === 'who' ? 'active' : ''}
            aria-pressed={view === 'who'}
            onClick={() => setView('who')}
          >
            Who&rsquo;s who
          </button>
          <button
            className={view === 'mail' ? 'active' : ''}
            aria-pressed={view === 'mail'}
            onClick={() => setView('mail')}
          >
            Who wrote to whom
          </button>
        </span>
      </div>
      {view === 'who' ? (
        <PeopleTab {...props} />
      ) : (
        <CommunicationsView ctx={props.ctx} project={props.project} openDocument={props.openDocument} />
      )}
    </div>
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

export function CommunicationsView({
  ctx,
  project,
  openDocument,
}: {
  ctx: Ctx;
  project: Project;
  openDocument(evidenceId: string, page?: number): void;
}) {
  const [data] = useLoader<Communications>(project.id, () => api.listCommunications(project.id), ctx.notify);
  const [by, setBy] = useState<'people' | 'conversations'>('people');
  const [words, setWords] = useState('');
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

  if (!data) return <Loading label="Reading who wrote to whom…" />;
  if (data.messages.length === 0)
    return (
      <div className="scroll pad-lg">
        <Empty icon="chat" title="No emails read yet">
          Emails (.eml, .msg, mailboxes) and PDFs of printed email threads appear here once the project has read them:
          open them, have the assistant read them, or run Check on the Automated checks tab.
        </Empty>
      </div>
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

  return (
    <div className="scroll pad-lg stack mail-view">
      <p className="muted small">
        {data.messages.length} {data.messages.length === 1 ? 'message' : 'messages'} in {data.documents}{' '}
        {data.documents === 1 ? 'document' : 'documents'}, between {data.parties.length} people and addresses, in{' '}
        {data.conversations.length} {data.conversations.length === 1 ? 'conversation' : 'conversations'}
        {repeated > 0 && `; ${repeated} found in more than one place, counted once`}. A message quoted or forwarded in
        another is counted as that email gives it.
      </p>
      <div className="filter-bar">
        <span className="segmented" role="group" aria-label="Group by">
          <button
            className={by === 'people' ? 'active' : ''}
            aria-pressed={by === 'people'}
            onClick={() => setBy('people')}
          >
            By people
          </button>
          <button
            className={by === 'conversations' ? 'active' : ''}
            aria-pressed={by === 'conversations'}
            onClick={() => setBy('conversations')}
          >
            By conversation
          </button>
        </span>
        <div className="filter-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label={by === 'people' ? 'Filter the people' : 'Filter the conversations'}
            placeholder={by === 'people' ? 'Filter by name or address' : 'Filter by subject, name or address'}
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
        </div>
      </div>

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
              No one matches this filter.{' '}
              <button className="link" onClick={() => setWords('')}>
                Clear filter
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
              No conversation matches this filter.{' '}
              <button className="link" onClick={() => setWords('')}>
                Clear filter
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
