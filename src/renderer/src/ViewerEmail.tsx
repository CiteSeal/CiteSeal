import { useMemo, useRef } from 'react';
import type { EmailView } from '../../shared/types';
import type { Span, ThreadMessage } from '../../shared/thread';
import { type Mark, MarkLayer, useTextMarks } from './ViewerPages';
import { Segmented } from './ui';

/**
 * An email, a mailbox or an email thread printed to PDF, shown as its messages: a card for each, its header lines
 * (From, Date, To, Subject) set out by what they are, its body under them, a quoted message indented by how deeply it
 * is quoted. Every character of the page's stored text is drawn once, in order, as text: what the app adds (the
 * sender's initials, what kind of message it is, the attachments) is drawn by the style sheet from attributes, so a
 * selection and a highlight read exactly as the stored text does and quotes are checked against it as anywhere else.
 */

const LABEL = /^(\s*>?[\s>]*)\**([^:*\n]{1,30})\**(\s*:\s*)(.*)$/;
const ROLE: [string, RegExp][] = [
  ['from', /^(from|de|von|da|van|från|fra|od)$/i],
  ['date', /^(sent|date|enviad[oa]|envoyé|gesendet|datum|inviato|data|fecha|verzonden|skickat|sendt)$/i],
  ['subject', /^(subject|assunto|objet|betreff|oggetto|asunto|onderwerp|ämne|emne)$/i],
  ['to', /^(to|para|à|a|an|aan|till|til|cc|bcc|kopie|copia|cópia)$/i],
  ['attachments', /^(attachments|anexos|pièces jointes|anhänge)$/i],
];

const BADGE: Record<ThreadMessage['how'], string> = {
  file: 'From the file’s headers',
  quoted: 'Quoted in the message above',
  forwarded: 'Forwarded in the message above',
  printed: 'Printed in this PDF',
  preface: '',
};

/** The first letters of a sender's name, or of their address. */
export function initials(from: string | undefined): string {
  const name =
    (from ?? '')
      .replace(/<[^>]*>/g, '')
      .replace(/["']/g, '')
      .trim() || (from ?? '').replace(/[<>]/g, '');
  const words = name
    .split(/[\s,.@_-]+/)
    .filter((w) => /\p{L}/u.test(w))
    .slice(0, 2);
  // "Smith, J." is surname first: the initials still read as written.
  return words.map((w) => w[0]!.toUpperCase()).join('') || '?';
}

/** A steady color for a sender, so each person in a thread keeps theirs. */
function hue(from: string | undefined): number {
  const key = (from ?? '').toLowerCase().match(/<([^>]+)>/)?.[1] ?? (from ?? '').toLowerCase();
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

const size = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** The kind of file an attachment is, for its chip. */
const kindOf = (name: string, type: string) => {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf' || type === 'application/pdf') return 'PDF';
  if (/^(xlsx?|xlsm|ods|csv)$/.test(ext)) return 'Sheet';
  if (/^(docx?|odt|rtf)$/.test(ext)) return 'Doc';
  if (/^(eml|msg)$/.test(ext) || type.startsWith('message/')) return 'Mail';
  if (type.startsWith('image/')) return 'Image';
  return ext.slice(0, 4).toUpperCase() || 'File';
};

/** Header lines, each set out by what it says. */
function HeadLines({ text }: { text: string }) {
  return (
    <div className="em-head">
      {text.split('\n').map((line, i) => {
        const m = LABEL.exec(line);
        const role = m ? (ROLE.find(([, re]) => re.test(m[2].trim()))?.[0] ?? 'other') : 'other';
        if (!m || !line.trim())
          return (
            <div key={i} className={`em-line em-role-${line.trim() ? 'note' : 'blank'}`}>
              {line}
            </div>
          );
        return (
          <div key={i} className={`em-line em-role-${role}`}>
            {m[1]}
            <span className="em-label">{m[2]}</span>
            {m[3]}
            <span className="em-value">{m[4]}</span>
          </div>
        );
      })}
    </div>
  );
}

/** A body, its ">" quoted lines set apart. */
function Body({ text }: { text: string }) {
  const lines = text.split('\n');
  // Blank lines before and after the words are kept in the page (they are its text) but take no room.
  const first = lines.findIndex((l) => l.trim());
  const last = lines.length - 1 - [...lines].reverse().findIndex((l) => l.trim());
  if (first < 0) return null;
  return (
    <div className="em-body">
      {lines.map((line, i) => (
        <span key={i} className={i < first || i > last ? 'em-gap' : /^\s*>/.test(line) ? 'em-quoted-line' : undefined}>
          {line}
          {i < lines.length - 1 && i >= first && i < last ? '\n' : ''}
        </span>
      ))}
    </div>
  );
}

/** What of a message is on this page, in order. */
const onPage = (spans: Span[], page: number) => spans.filter((s) => s.page === page);

export function EmailSection(props: {
  n: number;
  unit: string;
  text: string;
  thread: ThreadMessage[];
  /** The attachments of the message the file holds on this page, if any. */
  attachments: EmailView['attachments'];
  marks: Mark[];
  active: string | null;
  onPick(id: string): void;
  onSelect(page: number, quote: string, at: { x: number; y: number }): void;
  onAttachment(part: string): void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const { rects, onMouseUp, markAt } = useTextMarks(body, props.marks, props.text, props.n, props.onSelect);
  const onClick = (e: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed) return;
    const hit = markAt(e);
    if (hit) props.onPick(hit.id);
  };
  // The messages on this page, each with its stretches of the page's text; anything before the first is drawn as it is.
  const parts = useMemo(() => {
    const out: { m: ThreadMessage | null; head: string; body: string; start: number }[] = [];
    for (const m of props.thread) {
      const head = onPage(m.head, props.n);
      const bodyHere = onPage(m.body, props.n);
      if (!head.length && !bodyHere.length) continue;
      const cut = (s: Span[]) => s.map((x) => props.text.slice(x.start, x.end)).join('');
      out.push({ m, head: cut(head), body: cut(bodyHere), start: (head[0] ?? bodyHere[0]).start });
    }
    out.sort((a, b) => a.start - b.start);
    // Text not in any message (a page that starts before the thread does).
    const first = out[0]?.start ?? props.text.length;
    if (first > 0) out.unshift({ m: null, head: '', body: props.text.slice(0, first), start: 0 });
    return out;
  }, [props.thread, props.n, props.text]);

  return (
    <div className="email-section" data-page={props.n} onMouseUp={onMouseUp} onClick={onClick}>
      <div className="email-section-inner">
        <div ref={body} className="email-messages">
          {parts.map(({ m, head, body: text }, i) => {
            if (!m || m.how === 'preface')
              return (
                <div key={i} className="em-preface">
                  {text}
                </div>
              );
            // A message continued from the page before has no header here.
            const continued = !head;
            const files = m.how === 'file' ? props.attachments.filter((a) => !a.inline) : [];
            return (
              <article
                key={i}
                className={`em-card em-how-${m.how}${continued ? ' em-continued' : ''}`}
                style={{ '--depth': Math.min(m.depth, 6), '--av': hue(m.from) } as React.CSSProperties}
                data-badge={continued ? 'Continued' : BADGE[m.how]}
                data-initials={initials(m.from)}
                aria-label={`${m.how === 'file' ? 'Message' : BADGE[m.how]}${m.from ? `, from ${m.from}` : ''}`}
              >
                {!continued && <HeadLines text={head} />}
                <Body text={text} />
                {files.length > 0 && !continued && (
                  <div className="em-attachments">
                    {files.map((a) => (
                      <button
                        key={a.part}
                        className="em-attachment"
                        disabled={a.item}
                        data-kind={kindOf(a.name, a.contentType)}
                        data-name={a.name}
                        data-size={a.item ? 'Outlook item' : size(a.size)}
                        title={
                          a.item
                            ? `${a.name}: an Outlook item attached whole, which the app cannot unpack`
                            : `Open ${a.name}: it is unpacked from this email as a document of its own`
                        }
                        aria-label={`Open the attachment ${a.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onAttachment(a.part);
                        }}
                      />
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
        {/* After the cards, so it is drawn over their paper and blended with the words on it. */}
        <MarkLayer rects={rects} active={props.active} />
      </div>
      <div className="page-number">
        {props.unit} {props.n}
      </div>
    </div>
  );
}

/**
 * How many messages of a mailbox the document screen shows at once. An Outlook data file can hold tens of thousands,
 * more than a screen can lay out together, so a long mailbox is shown this many at a time, with a bar to move on.
 */
export const MAILBOX_WINDOW = 200;

/** The first message (from 0) of the stretch of `MAILBOX_WINDOW` messages that holds message `page` (from 1). */
export const windowAt = (page: number) => Math.floor((Math.max(1, page) - 1) / MAILBOX_WINDOW) * MAILBOX_WINDOW;

/** Which stretch of a long mailbox's messages is shown, and the way to the ones before and after. */
export function MailboxWindow(props: { from: number; total: number; onShow(from: number): void }) {
  const to = Math.min(props.total, props.from + MAILBOX_WINDOW);
  const n = (x: number) => x.toLocaleString('en-US');
  return (
    <nav className="mailbox-window" aria-label="Messages shown">
      <button
        className="small"
        disabled={props.from === 0}
        onClick={() => props.onShow(Math.max(0, props.from - MAILBOX_WINDOW))}
      >
        Previous {MAILBOX_WINDOW}
      </button>
      <span className="muted small">
        Messages {n(props.from + 1)}–{n(to)} of {n(props.total)}, shown {MAILBOX_WINDOW} at a time
      </span>
      <button className="small" disabled={to >= props.total} onClick={() => props.onShow(to)}>
        Next {MAILBOX_WINDOW}
      </button>
    </nav>
  );
}

/** Who wrote in a thread and when, and for a PDF the choice of showing its pages or its messages. */
export function ThreadBar(props: {
  email: EmailView;
  pdf: boolean;
  showing: 'pages' | 'thread';
  onShow(what: 'pages' | 'thread'): void;
}) {
  const messages = props.email.thread.filter((m) => m.how !== 'preface');
  const people = [
    ...new Set(
      messages
        .map((m) =>
          (m.from ?? '')
            .replace(/\s*<[^>]*>/, '')
            .replace(/"/g, '')
            .trim(),
        )
        .filter(Boolean),
    ),
  ];
  const rebuilt = messages.filter((m) => m.how !== 'file').length;
  /** The messages the file itself holds: one for an email, many for a mailbox. */
  const own = messages.length - rebuilt;
  const attachments = props.email.attachments.filter((a) => !a.inline).length;
  return (
    <div className="thread-bar" role="region" aria-label="Email thread">
      <div className="thread-bar-main">
        <span className="thread-count">
          {messages.length} {messages.length === 1 ? 'message' : 'messages'}
        </span>
        {people.length > 0 && (
          <span className="thread-people">
            {people.slice(0, 4).map((p) => (
              <span
                key={p}
                className="thread-person"
                style={{ '--av': hue(p) } as React.CSSProperties}
                data-initials={initials(p)}
              >
                {p}
              </span>
            ))}
            {people.length > 4 && <span className="muted small">and {people.length - 4} more</span>}
          </span>
        )}
        {attachments > 0 && (
          <span className="muted small">
            {attachments} {attachments === 1 ? 'attachment' : 'attachments'}
          </span>
        )}
        {props.pdf && (
          <Segmented
            className="thread-toggle"
            label="Show"
            options={[
              ['pages', 'Pages'],
              ['thread', 'Thread'],
            ]}
            value={props.showing}
            onChange={props.onShow}
          />
        )}
      </div>
      {rebuilt > 0 && (props.showing === 'thread' || !props.pdf) && (
        <p className="thread-note">
          {props.pdf
            ? 'The messages are found in the PDF’s printed text, each shown where it is printed. Quotes are checked against the PDF’s pages.'
            : `${rebuilt === 1 ? 'One earlier message is' : `${rebuilt} earlier messages are`} rebuilt from the text ${own > 1 ? 'these emails quote' : 'this email quotes'}: they are what ${own > 1 ? 'the emails say' : 'it says'} they were, not the messages themselves.`}
        </p>
      )}
    </div>
  );
}
