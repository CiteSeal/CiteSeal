import { useMemo, useRef } from 'react';
import type { ChatView } from '../../shared/types';
import { type ChatMessage, parseChat } from '../../shared/whatsapp';
import { hue, initials } from './ViewerEmail';
import { type Mark, MarkLayer, useTextMarks } from './ViewerPages';

/**
 * A WhatsApp chat export, shown as its messages: each with its date and time, its sender in a color of their own, and
 * what they said; a sender's messages one after another kept together; a line where each section starts naming its
 * day; the lines WhatsApp writes itself set apart; a file sent with a message offered to open when the project has it.
 *
 * As in the email view, every character of a section's stored text is drawn once, in order, as text: the stamp and
 * the name are the file's own words, set out by what they are, and what the app adds (the day, the initials, "Open")
 * is drawn by the style sheet from attributes. A selection and a highlight read exactly as the stored text does, and
 * quotes are checked against it as anywhere else. The export does not say whose phone it came from, so no sender is
 * set to one side as "me": everyone is on the same side, told apart by name and color.
 */

/** How many sections of a long chat are laid out at once; the reader moves on a stretch at a time. */
export const CHAT_WINDOW = 20;

/** A day as a person reads it: "Tuesday, March 14, 2023", or the date as written when the order is not known. */
export function dayLabel(m: Pick<ChatMessage, 'day' | 'dateWritten'>): string {
  if (!m.day) return `${m.dateWritten} (day or month first: not told by the file)`;
  return new Date(`${m.day}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** A run of messages drawn together: one sender's, one after another, or one line WhatsApp wrote. */
interface Run {
  sender: string | null;
  messages: ChatMessage[];
}

/** One message: its stamp, its name and what was said, each the stored text's own characters. */
function Message(props: {
  text: string;
  m: ChatMessage;
  again: boolean;
  had: ChatView['attachments'];
  onAttachment(a: ChatView['attachments'][number]): void;
}) {
  const { text, m } = props;
  const name = m.name;
  const file = m.attachment;
  const opens = file ? props.had.find((a) => a.name.toLowerCase() === file.name.toLowerCase()) : undefined;
  const said = (from: number, to: number) => (from < to ? text.slice(from, to) : '');
  const classes = [
    'ch-msg',
    m.system ? 'ch-system' : '',
    props.again ? 'ch-again' : '',
    m.deleted ? 'ch-deleted' : '',
    m.omitted ? 'ch-omitted' : '',
    m.edited ? 'ch-edited' : '',
  ].filter(Boolean);
  return (
    <div className={classes.join(' ')} data-msg="">
      <span className="ch-stamp">{said(m.start, m.stampEnd)}</span>
      <span className="ch-body">
        {name && (
          <span className="ch-who">
            <span className="ch-name">{said(name.start, name.end)}</span>
            <span className="ch-colon">{said(name.end, m.textStart)}</span>
          </span>
        )}
        {file ? (
          <span className="ch-text">
            {said(m.textStart, file.start)}
            <span
              className={`ch-file${opens ? ' ch-had' : ''}`}
              title={opens ? undefined : `${file.name} is not in the project`}
            >
              {said(file.start, file.end)}
            </span>
            {opens && (
              <button
                className="ch-open"
                aria-label={`Open ${file.name}`}
                title={`Open ${file.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onAttachment(opens);
                }}
              />
            )}
            {said(file.end, m.end)}
          </span>
        ) : (
          <span className="ch-text">{said(m.textStart, m.end)}</span>
        )}
      </span>
    </div>
  );
}

export function ChatSection(props: {
  n: number;
  unit: string;
  text: string;
  chat: ChatView;
  marks: Mark[];
  active: string | null;
  onPick(id: string): void;
  onSelect(page: number, quote: string, at: { x: number; y: number }): void;
  onAttachment(a: ChatView['attachments'][number]): void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const { rects, onMouseUp, markAt } = useTextMarks(body, props.marks, props.text, props.n, props.onSelect);
  const onClick = (e: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed) return;
    const hit = markAt(e);
    if (hit) props.onPick(hit.id);
  };
  const { order, shape } = props.chat;
  // This section's messages, read in the order and form decided for the whole chat, gathered into runs.
  const { first, runs } = useMemo(() => {
    const { messages } = parseChat(props.text, { order, shape });
    const out: Run[] = [];
    for (const m of messages) {
      const sender = m.system ? null : (m.sender ?? null);
      const last = out[out.length - 1];
      if (last && sender !== null && last.sender === sender && last.messages[0].dateWritten === m.dateWritten)
        last.messages.push(m);
      else out.push({ sender, messages: [m] });
    }
    return { first: messages[0]?.start ?? props.text.length + 1, runs: out };
  }, [props.text, order, shape]);

  return (
    <div className="chat-section" data-page={props.n} onMouseUp={onMouseUp} onClick={onClick}>
      <div className="email-section-inner">
        <div ref={body} className="ch-paper">
          {/* Text before the first message: in an older reading of the chat, the end of a message begun in the section before. */}
          {first > 0 && (
            <div className="ch-msg ch-continued" data-msg="">
              {props.text.slice(0, first - 1)}
            </div>
          )}
          {runs.map((run, i) => {
            const lead = run.messages[0];
            const newDay = i === 0 || runs[i - 1].messages[0].dateWritten !== lead.dateWritten;
            const label = dayLabel(lead);
            return (
              <div key={lead.start} className="ch-run-wrap">
                {newDay && <div className="ch-day" role="separator" aria-label={label} data-day={label} />}
                <div
                  className={run.sender === null ? 'ch-run ch-run-system' : 'ch-run'}
                  style={run.sender === null ? undefined : ({ '--av': hue(run.sender) } as React.CSSProperties)}
                  data-initials={run.sender === null ? undefined : initials(run.sender)}
                  aria-label={run.sender === null ? 'Written by WhatsApp' : `From ${run.sender}`}
                >
                  {run.messages.map((m, k) => (
                    <Message
                      key={m.start}
                      text={props.text}
                      m={m}
                      again={k > 0}
                      had={props.chat.attachments}
                      onAttachment={props.onAttachment}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <MarkLayer rects={rects} active={props.active} />
      </div>
      <div className="page-number">
        {props.unit} {props.n}
      </div>
    </div>
  );
}

/** A moment of the chat as the bar says it: a date and time read, or as written. */
const when = (at: string) => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(at);
  if (!m) return at;
  const day = new Date(`${m[1]}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  return `${day}, ${m[2]}`;
};

/** Who wrote in a chat, how many messages and when, and how its dates were read. */
export function ChatBar({ chat }: { chat: ChatView }) {
  return (
    <div className="thread-bar" role="region" aria-label="WhatsApp chat">
      <div className="thread-bar-main">
        <span className="thread-count">
          WhatsApp chat · {chat.messages.toLocaleString('en-US')} {chat.messages === 1 ? 'message' : 'messages'}
        </span>
        <span className="thread-people">
          {chat.participants.slice(0, 8).map((p) => (
            <span
              key={p}
              className="thread-person"
              style={{ '--av': hue(p) } as React.CSSProperties}
              data-initials={initials(p)}
            >
              {p}
            </span>
          ))}
          {chat.participants.length > 8 && <span className="muted small">and {chat.participants.length - 8} more</span>}
        </span>
        {chat.first && chat.last && (
          <span className="muted small">
            {when(chat.first)} to {when(chat.last)}
          </span>
        )}
      </div>
      <p className="thread-note">
        {chat.orderNote} The export does not say whose phone it came from, so no one is shown as “me”.
      </p>
    </div>
  );
}

/** Which stretch of a long chat's sections is shown, and the way to the ones before and after. */
export function ChatWindow(props: { from: number; total: number; unit: string; onShow(from: number): void }) {
  const to = Math.min(props.total, props.from + CHAT_WINDOW);
  const n = (x: number) => x.toLocaleString('en-US');
  const units = `${props.unit}s`;
  return (
    <nav className="mailbox-window" aria-label="Sections shown">
      <button
        className="small"
        disabled={props.from === 0}
        onClick={() => props.onShow(Math.max(0, props.from - CHAT_WINDOW))}
      >
        Previous {CHAT_WINDOW}
      </button>
      <span className="muted small">
        {units[0].toUpperCase() + units.slice(1)} {n(props.from + 1)}–{n(to)} of {n(props.total)}, shown {CHAT_WINDOW}{' '}
        at a time
      </span>
      <button className="small" disabled={to >= props.total} onClick={() => props.onShow(to)}>
        Next {CHAT_WINDOW}
      </button>
    </nav>
  );
}
