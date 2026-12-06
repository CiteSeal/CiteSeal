import { nameKey, namesOf } from '../shared/people';
import { splitThread, type ThreadMessage } from '../shared/thread';
import type { Communications, MailMessage, MailParty, Person } from '../shared/types';
import { parseAddresses } from './email/mime';

/**
 * Who wrote to whom, from the emails the project has read: every message an email file holds, every earlier message
 * an email quotes or forwards, and every message of a thread printed to PDF. The same message found in several places
 * is counted once, with its copies listed. Messages are grouped into conversations by subject, and senders and
 * recipients are matched to the project's who's who by name or address.
 *
 * Read from the documents' text as the app stores it, so nothing is fetched again. A quoted message is what the email
 * quoting it says it was, and is marked so.
 */

export interface MailSource {
  evidenceId: string;
  name: string;
  unit: string;
  pages: string[];
  /**
   * "email" for an .eml, .msg or attachment; "mailbox" for an .mbox or an Outlook data file (.pst, .ost), a message a
   * page; "pdf" for a PDF.
   */
  kind: 'email' | 'mailbox' | 'pdf';
  /**
   * Its messages, when they were worked out before from this same text (`sourceMessages`): `pages` is then not read
   * and may be empty.
   */
  messages?: SourceMessage[];
}

/** One message as a document's text gives it, before senders and recipients are matched to anyone. */
export interface SourceMessage {
  how: MailMessage['copies'][number]['how'];
  from?: string;
  to?: string;
  cc?: string;
  /** As written. */
  date?: string;
  subject: string;
  /** The page (or message of a mailbox) it is on. */
  page: number;
  /** The first words of its body, by which two copies of one message are told to be the same. */
  opening: string;
}

// ---------- Dates written any way a mail program writes them ----------

const MONTHS: Record<string, number> = {};
const names: string[][] = [
  ['january', 'janeiro', 'enero', 'janvier', 'januar', 'gennaio', 'januari', 'jan', 'ene', 'janv', 'gen'],
  ['february', 'fevereiro', 'febrero', 'février', 'februar', 'febbraio', 'februari', 'feb', 'fev', 'fév', 'févr'],
  ['march', 'março', 'marzo', 'mars', 'märz', 'maart', 'mar', 'mär', 'mrt'],
  ['april', 'abril', 'avril', 'aprile', 'apr', 'abr', 'avr'],
  ['may', 'maio', 'mayo', 'mai', 'maggio', 'mei', 'mag'],
  ['june', 'junho', 'junio', 'juin', 'juni', 'giugno', 'jun', 'giu'],
  ['july', 'julho', 'julio', 'juillet', 'juli', 'luglio', 'jul', 'juil', 'lug'],
  ['august', 'agosto', 'août', 'augustus', 'aug', 'ago', 'aoû'],
  ['september', 'setembro', 'septiembre', 'septembre', 'settembre', 'sep', 'sept', 'set'],
  ['october', 'outubro', 'octubre', 'octobre', 'oktober', 'ottobre', 'oct', 'out', 'okt', 'ott'],
  ['november', 'novembro', 'noviembre', 'novembre', 'nov'],
  ['december', 'dezembro', 'diciembre', 'décembre', 'dezember', 'dicembre', 'dec', 'dez', 'dic', 'déc'],
];
names.forEach((list, m) => list.forEach((n) => (MONTHS[n] = m + 1)));

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A date as a mail program writes it, as "2023-03-14T09:30" (or "2023-03-14" without a time), in the time it was
 * written in; null when it cannot be read without guessing (a day and month in numbers, either way round).
 */
export function mailDate(text: string | undefined): string | null {
  if (!text) return null;
  const t = text.toLowerCase().normalize('NFC');
  const iso = /\b(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2}))?/.exec(t);
  const year = /\b(19\d{2}|20\d{2})\b/.exec(t);
  let month = 0;
  let day = 0;
  if (iso) {
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (year) {
    for (const m of t.matchAll(/\p{L}+/gu)) {
      const found = MONTHS[m[0].replace(/\.$/, '')];
      if (found) {
        month = found;
        // The day is the number next to the month name, on either side, other than the year.
        const around = t.slice(Math.max(0, m.index - 6), m.index + m[0].length + 6);
        const d = [...around.matchAll(/\b(\d{1,2})\b/g)].map((x) => Number(x[1])).find((n) => n >= 1 && n <= 31);
        if (d) day = d;
        break;
      }
    }
  }
  const y = iso ? Number(iso[1]) : year ? Number(year[1]) : 0;
  if (!y || !month || !day) return null;
  const time = iso?.[4] ? [Number(iso[4]), Number(iso[5])] : null;
  const clock = /\b(\d{1,2})[:h](\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?/.exec(t.replace(/\b(19|20)\d{2}\b/g, ''));
  let hm = time;
  if (!hm && clock) {
    let h = Number(clock[1]);
    const ampm = clock[3]?.[0];
    if (ampm === 'p' && h < 12) h += 12;
    if (ampm === 'a' && h === 12) h = 0;
    if (h < 24) hm = [h, Number(clock[2])];
  }
  return `${y}-${pad(month)}-${pad(day)}${hm ? `T${pad(hm[0])}:${pad(hm[1])}` : ''}`;
}

// ---------- Subjects ----------

/** A subject without its "Re:", "Fwd:" and their translations, for grouping a conversation. */
export function baseSubject(subject: string | undefined): string {
  let s = (subject ?? '').trim();
  for (;;) {
    const next = s.replace(/^\s*(re|fw|fwd|aw|wg|sv|vs|rv|res|enc|tr|r|i|antw|doorst)\s*(\[\d+\])?\s*:\s*/i, '');
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s+/g, ' ').trim();
}

// ---------- Messages ----------

const textOf = (src: MailSource, spans: ThreadMessage['body']) =>
  spans.map((s) => src.pages[s.page - 1].slice(s.start, s.end)).join('\n');

/** The first words of a body, as two copies of one message share them. */
const opening = (body: string) =>
  body
    .replace(/^\s*>[> ]*/gm, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 120);

/**
 * The messages found in one document's text, as its text gives them: who to whom as written, the date as written, the
 * subject (a message quoted under a reply with no subject of its own takes the reply's), where it is, and its first
 * words. Nothing here depends on the who's who, so a document's messages can be worked out once and kept
 * (`MailSource.messages`) for as long as its text is the same; working them out is most of the cost of
 * `communications` for a large mailbox. A PDF with fewer than two messages is not a printed thread, and gives none.
 */
export function sourceMessages(src: MailSource): SourceMessage[] {
  const threads =
    src.kind === 'mailbox'
      ? src.pages.flatMap((page, p) =>
          splitThread([page], 'email').map((m) => ({
            ...m,
            head: m.head.map((s) => ({ ...s, page: p + 1 })),
            body: m.body.map((s) => ({ ...s, page: p + 1 })),
          })),
        )
      : splitThread(src.pages, src.kind === 'pdf' ? 'pdf' : 'email');
  const messages = threads.filter((m) => m.how !== 'preface');
  if (src.kind === 'pdf' && messages.length < 2) return [];
  let subjectHere = '';
  return messages.map((m) => {
    if (m.subject) subjectHere = m.subject;
    return {
      how: m.how as SourceMessage['how'],
      ...(m.from ? { from: m.from } : {}),
      ...(m.to ? { to: m.to } : {}),
      ...(m.cc ? { cc: m.cc } : {}),
      ...(m.date ? { date: m.date } : {}),
      subject: m.subject ?? subjectHere,
      page: (m.head[0] ?? m.body[0])?.page ?? 1,
      opening: opening(textOf(src, m.body)),
    };
  });
}

export function communications(sources: MailSource[], people: Person[]): Communications {
  // The who's who by every name and address it gives each entry.
  const known = new Map<string, Person>();
  for (const p of people) for (const n of namesOf(p)) if (!known.has(nameKey(n))) known.set(nameKey(n), p);

  const parties = new Map<string, MailParty>();
  /** A party by address; failing that by name; one written by name alone joins the one with that name and an address. */
  const byName = new Map<string, string>();
  const partyOf = (raw: { name?: string; address?: string }): string | null => {
    const address = raw.address?.toLowerCase().trim();
    const name = raw.name?.replace(/^['"]|['"]$/g, '').trim();
    if (!address && !name) return null;
    const key = address ?? byName.get(nameKey(name!)) ?? `name:${nameKey(name!)}`;
    let party = parties.get(key);
    if (!party) {
      party = { key, label: name || address!, ...(address ? { address } : {}) };
      parties.set(key, party);
    } else if (name && party.label === party.address) party.label = name;
    if (name && address && !byName.has(nameKey(name))) byName.set(nameKey(name), key);
    const person = (address && known.get(nameKey(address))) || (name && known.get(nameKey(name)));
    if (person && !party.personId) {
      party.personId = person.id;
      party.personName = person.name;
    }
    return key;
  };

  const found: (MailMessage & { opening: string })[] = [];
  for (const src of sources) {
    for (const m of src.messages ?? sourceMessages(src)) {
      const from = m.from ? partyOf(parseAddresses(m.from)[0] ?? { name: m.from }) : null;
      const list = (v: string | undefined) =>
        parseAddresses(v?.replace(/;/g, ','))
          .map(partyOf)
          .filter((k): k is string => k !== null && k !== from);
      found.push({
        key: '',
        from,
        to: [...new Set(list(m.to))],
        cc: [...new Set(list(m.cc))],
        ...(m.date ? { dateText: m.date } : {}),
        ...(mailDate(m.date) ? { date: mailDate(m.date)! } : {}),
        subject: m.subject,
        conversation: '',
        copies: [{ evidenceId: src.evidenceId, name: src.name, page: m.page, unit: src.unit, how: m.how }],
        opening: m.opening,
      });
    }
  }

  // The same message in several places (an email and a copy quoted in a reply, a mailbox and a printout): one message.
  const merged = new Map<string, MailMessage & { opening: string }>();
  for (const m of found) {
    const id = [
      m.from ?? '',
      m.date?.slice(0, 16) ?? m.dateText ?? '',
      baseSubject(m.subject).toLowerCase(),
      m.opening.slice(0, 80),
    ].join('|');
    const had = merged.get(id);
    if (!had) {
      merged.set(id, { ...m, key: `m${merged.size + 1}` });
      continue;
    }
    had.copies.push(...m.copies);
    // A copy from the file's own headers is the one to name first, and it knows the recipients best.
    if (m.copies[0].how === 'file' && had.copies[0].how !== 'file') {
      had.copies.unshift(had.copies.pop()!);
      had.to = m.to.length ? m.to : had.to;
      had.cc = m.cc.length ? m.cc : had.cc;
    } else {
      had.to = [...new Set([...had.to, ...m.to])];
      had.cc = [...new Set([...had.cc, ...m.cc])];
    }
  }
  const messages: MailMessage[] = [...merged.values()].map(({ opening: _o, ...m }) => m);

  // Conversations: by subject, or by the document for messages with none.
  const conversations = new Map<string, Communications['conversations'][number]>();
  for (const m of messages) {
    const subject = baseSubject(m.subject);
    const id = subject ? `s:${subject.toLowerCase()}` : `d:${m.copies[0].evidenceId}`;
    let c = conversations.get(id);
    if (!c) {
      c = { id: `c${conversations.size + 1}`, subject: subject || '(no subject)', messages: [], parties: [] };
      conversations.set(id, c);
    }
    c.messages.push(m.key);
    for (const k of [m.from, ...m.to, ...m.cc]) if (k && !c.parties.includes(k)) c.parties.push(k);
    m.conversation = c.id;
  }
  const dated = (keys: string[]) =>
    keys
      .map((k) => messages.find((m) => m.key === k)!.date)
      .filter((d): d is string => !!d)
      .sort();
  const convs = [...conversations.values()].map((c) => {
    const d = dated(c.messages);
    c.messages.sort((a, b) => {
      const [x, y] = [messages.find((m) => m.key === a)!, messages.find((m) => m.key === b)!];
      return (x.date ?? '9999').localeCompare(y.date ?? '9999');
    });
    return { ...c, ...(d.length ? { first: d[0], last: d[d.length - 1] } : {}) };
  });

  // Links: each sender to each recipient, To and Cc counted apart.
  const links = new Map<string, Communications['links'][number]>();
  for (const m of messages) {
    if (!m.from) continue;
    for (const [to, as] of [...m.to.map((k) => [k, 'to'] as const), ...m.cc.map((k) => [k, 'cc'] as const)]) {
      const id = `${m.from}>${to}`;
      let l = links.get(id);
      if (!l) {
        l = { from: m.from, to, messages: [], direct: 0, copied: 0 };
        links.set(id, l);
      }
      if (!l.messages.includes(m.key)) {
        l.messages.push(m.key);
        if (as === 'to') l.direct++;
        else l.copied++;
      }
    }
  }
  const linkList = [...links.values()]
    .map((l) => {
      const d = dated(l.messages);
      return { ...l, ...(d.length ? { first: d[0], last: d[d.length - 1] } : {}) };
    })
    .sort((a, b) => b.messages.length - a.messages.length || (a.first ?? '').localeCompare(b.first ?? ''));

  return {
    messages,
    parties: [...parties.values()],
    links: linkList,
    conversations: convs.sort(
      (a, b) => (b.last ?? '').localeCompare(a.last ?? '') || b.messages.length - a.messages.length,
    ),
    documents: new Set(messages.flatMap((m) => m.copies.map((c) => c.evidenceId))).size,
  };
}
