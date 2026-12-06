/**
 * A WhatsApp chat export: the text file WhatsApp's "Export chat" writes (on an iPhone, "_chat.txt" inside a ZIP with
 * the media beside it; on Android, "WhatsApp Chat with Ana Diaz.txt"). Each message starts on a line of its own with
 * the date and time it was sent and who sent it; a line that does not start that way goes on with the message before.
 *
 *   iPhone:   [14/03/2023, 09:30:12] Ana Diaz: text
 *   Android:  14/03/2023, 09:30 - Ana Diaz: text
 *
 * Nothing here rewrites the text. A message is found where it is, as offsets into the text it was read from, so the
 * document's stored text stays the file's text and every quote is still checked against it. The module is pure and is
 * used by the main process (recognizing a chat, cutting it into sections, counting who wrote to whom, the assistant's
 * header) and by the document screen (drawing each section's messages).
 *
 * The date's order is the phone's: 14/03/2023 is day first, 3/14/23 month first. It is decided once for the whole
 * file from the file's own evidence (a first or second number over 12, or dates that only run forward read one way
 * and not the other). When the file gives no evidence either way, the order is not guessed: dates are kept as written,
 * as `mailDate` in the main process does for a date in numbers that could be read either way.
 */

/** How a chat's dates are written. "unknown" when every date could be read either way. */
export type DateOrder = 'day-first' | 'month-first' | 'year-first' | 'unknown';

/** One message of a chat, as offsets into the text it was read from. */
export interface ChatMessage {
  /** Where its first line starts (with any invisible marks WhatsApp put before the date). */
  start: number;
  /** Where its last line ends, before the line break after it. */
  end: number;
  /** Where the date and time in front of it end: "[14/03/2023, 09:30:12] " or "14/03/2023, 09:30 - ". */
  stampEnd: number;
  /** The name before the colon, as offsets, when there is one: the sender's, or on an iPhone a system line's chat name. */
  name?: { start: number; end: number };
  /** Where what was said starts: after "Name: ", or after the stamp for a line with no name. */
  textStart: number;
  /** Who sent it, its invisible marks taken out; absent for a system line. */
  sender?: string;
  /** The date and the time as written. */
  dateWritten: string;
  timeWritten: string;
  /** The day as YYYY-MM-DD, when the file's date order is known. */
  day?: string;
  /** The time on a 24-hour clock, "09:30" or "09:30:12". */
  time: string;
  /** A line WhatsApp wrote that no one sent: "Messages and calls are end-to-end encrypted…", "Ana created group…". */
  system: boolean;
  /** A file sent with it, by the name the export gives it ("00000012-PHOTO-2023-03-12-09-30-12.jpg"). */
  attachment?: { name: string; start: number; end: number };
  /** Media the export left out ("<Media omitted>", "image omitted"). */
  omitted?: boolean;
  /** "This message was deleted", "You deleted this message". */
  deleted?: boolean;
  /** The message carries WhatsApp's "<This message was edited>" mark. */
  edited?: boolean;
}

/** A chat read from a text. */
export interface ParsedChat {
  order: DateOrder;
  /** Why the order is what it is, in a sentence a reviewer can check. */
  orderNote: string;
  /** The line form every message of the file is written in (see `shapeOf`), to read its sections the same way. */
  shape: string;
  messages: ChatMessage[];
  /** Everyone who sent a message, in the order they first did. */
  participants: string[];
}

/** Marks WhatsApp writes that take no room: left-to-right and right-to-left marks, embeddings, isolates, a BOM. */
const INVISIBLE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const LEADING_INVISIBLE = /^[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]*/;
/** A space, a no-break space, or the narrow no-break space an iPhone puts before AM and PM. */
const S = '[ \\u00a0\\u202f]';
const DATE = '(?<date>(?<a>\\d{1,4})(?<sep>[./-])(?<b>\\d{1,2})\\k<sep>(?<c>\\d{2,4}))';
/** A time, with or without seconds, on a 24-hour clock or with AM/PM (am, a.m., a. m.). */
const TIME = `(?<time>(?<h>\\d{1,2})[:.](?<m>\\d{2})(?:[:.](?<s>\\d{2}))?(?:${S}?(?<ap>[AaPp])\\.?${S}?[Mm]\\.?)?)`;
/** iPhone: "[14/03/2023, 09:30:12] ". */
const BRACKET = new RegExp(`^\\[${DATE},?${S}+${TIME}\\]${S}?`);
/** Android: "14/03/2023, 09:30 - ". */
const DASH = new RegExp(`^${DATE},?${S}+${TIME}${S}[-–]${S}`);
/** A line that begins as a date does, which a message's first line must then be. */
const DATE_LIKE = /^\[?\d{1,4}[./-]\d{1,2}[./-]\d{2,4}/;

/** The fewest message lines a text needs to be taken for a chat. */
export const MIN_CHAT_MESSAGES = 3;
/** Of the lines that begin with a date, how many must be message lines in the file's own form. */
const DATE_LINES_SHARE = 0.9;

interface Stamp {
  /** Where the stamp ends in the line, invisible marks before it counted. */
  length: number;
  shape: string;
  dateWritten: string;
  timeWritten: string;
  a: number;
  b: number;
  year: number;
  yearFirst: boolean;
  hour: number;
  minute: number;
  second?: number;
}

/** The stamp a line starts with, or null when it does not start like a message. */
function stampOf(line: string): Stamp | null {
  const lead = LEADING_INVISIBLE.exec(line)![0].length;
  const rest = line.slice(lead);
  const bracket = BRACKET.exec(rest);
  const m = bracket ?? DASH.exec(rest);
  if (!m?.groups) return null;
  const g = m.groups;
  const yearFirst = g.a.length === 4;
  if (!yearFirst && (g.a.length > 2 || g.c.length === 3)) return null;
  if (yearFirst && g.c.length > 2) return null;
  const a = Number(g.a);
  const b = Number(g.b);
  const c = Number(g.c);
  const year = yearFirst ? a : g.c.length === 2 ? 2000 + c : c;
  let hour = Number(g.h);
  const minute = Number(g.m);
  const second = g.s === undefined ? undefined : Number(g.s);
  if (minute > 59 || (second ?? 0) > 59) return null;
  if (g.ap) {
    if (hour < 1 || hour > 12) return null;
    const pm = g.ap.toLowerCase() === 'p';
    hour = (hour % 12) + (pm ? 12 : 0);
  } else if (hour > 23) return null;
  // The day and month must be possible whichever way round they are written.
  if (yearFirst ? b < 1 || b > 12 || c < 1 || c > 31 : a < 1 || b < 1 || a > 31 || b > 31 || (a > 12 && b > 12))
    return null;
  return {
    length: lead + m[0].length,
    shape: `${bracket ? 'bracket' : 'dash'}${g.sep}${yearFirst ? 'y' : ''}${g.ap ? '12' : '24'}`,
    dateWritten: g.date,
    timeWritten: g.time,
    a: yearFirst ? b : a,
    b: yearFirst ? c : b,
    year,
    yearFirst,
    hour,
    minute,
    ...(second === undefined ? {} : { second }),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The day of a stamp as YYYY-MM-DD, read in `order`, or undefined when the order is not known. */
function dayOf(s: Stamp, order: DateOrder): string | undefined {
  if (order === 'unknown') return undefined;
  // A year-first stamp keeps its month in `a` and its day in `b`.
  const [month, day] = order === 'day-first' ? [s.b, s.a] : [s.a, s.b];
  if (month > 12 || day > 31) return undefined;
  return `${s.year}-${pad(month)}-${pad(day)}`;
}

/** Whether the days only run forward, read in `order`. */
function forward(stamps: Stamp[], order: 'day-first' | 'month-first'): boolean {
  let last = '';
  for (const s of stamps) {
    const d = dayOf(s, order);
    if (!d) return false;
    if (d < last) return false;
    last = d;
  }
  return true;
}

/** The date order of a file's stamps and why; null when its dates contradict each other (some only day first, some only month first). */
function decideOrder(stamps: Stamp[]): { order: DateOrder; note: string } | null {
  if (stamps.length === 0)
    return { order: 'unknown', note: 'The chat has no dated messages, so the order of its dates cannot be told.' };
  if (stamps[0].yearFirst)
    return { order: 'year-first', note: 'The dates are written year first, which can be read only one way.' };
  const dayEvidence = stamps.find((s) => s.a > 12);
  const monthEvidence = stamps.find((s) => s.b > 12);
  if (dayEvidence && monthEvidence) return null;
  if (dayEvidence)
    return {
      order: 'day-first',
      note: `The dates are day first: "${dayEvidence.dateWritten}" starts with ${dayEvidence.a}, which can only be a day.`,
    };
  if (monthEvidence)
    return {
      order: 'month-first',
      note: `The dates are month first: "${monthEvidence.dateWritten}" has ${monthEvidence.b} second, which can only be a day.`,
    };
  const dayFirst = forward(stamps, 'day-first');
  const monthFirst = forward(stamps, 'month-first');
  if (dayFirst && !monthFirst)
    return {
      order: 'day-first',
      note: 'The dates are day first: read that way they only run forward, and read month first they would go back.',
    };
  if (monthFirst && !dayFirst)
    return {
      order: 'month-first',
      note: 'The dates are month first: read that way they only run forward, and read day first they would go back.',
    };
  return {
    order: 'unknown',
    note: 'Every date in the chat could be day first or month first, and the file does not say which: the dates are kept as written and not read as dates.',
  };
}

const ATTACHED = /<attached: ([^>\n]+)>/;
/** Android's "IMG-20230312-WA0003.jpg (file attached)", in English and a few languages. */
const FILE_ATTACHED =
  /^(.+?\.[A-Za-z0-9]{1,5}) \((?:file attached|archivo adjunto|arquivo anexado|Datei angehängt|fichier joint)\)/;
const OMITTED =
  /^(?:<Media omitted>|<Multimedia omitido>|<Mídia oculta>|<Medien ausgeschlossen>)$|\b(?:image|video|audio|sticker|GIF|document|Contact card) omitted$/i;
const DELETED = /^(?:This message was deleted|You deleted this message)\.?$/;
const EDITED = /<This message was edited>\s*$/;

/** A sender's name as a person reads it: the invisible marks out, the spaces as one. */
export const cleanName = (raw: string) => raw.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();

/** Where each line starts, and the line without a carriage return at its end. */
function linesOf(text: string): { at: number; line: string }[] {
  const out: { at: number; line: string }[] = [];
  let at = 0;
  for (const raw of text.split('\n')) {
    out.push({ at, line: raw.endsWith('\r') ? raw.slice(0, -1) : raw });
    at += raw.length + 1;
  }
  return out;
}

/** The form most message lines take: bracketed or with a dash, the date's separator, year first or not, the clock. */
function shapeOf(stamps: (Stamp | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const s of stamps) if (s) counts.set(s.shape, (counts.get(s.shape) ?? 0) + 1);
  let best: string | null = null;
  for (const [shape, n] of counts) if (best === null || n > counts.get(best)!) best = shape;
  return best;
}

/**
 * The messages of a chat's text. `known` gives the order and form decided for the whole file, for reading one section
 * of it; without it they are decided from this text. Lines before the first message are not in any message. Never
 * fails: a text with no message lines gives none.
 */
export function parseChat(text: string, known?: { order: DateOrder; shape: string }): ParsedChat {
  return readChat(text, known).chat;
}

/** `parseChat`, saying as well whether the dates contradict each other, which no chat's do. */
function readChat(
  text: string,
  known?: { order: DateOrder; shape: string },
): { chat: ParsedChat; contradictory: boolean } {
  const lines = linesOf(text);
  const stamps = lines.map((l) => stampOf(l.line));
  const shape = known?.shape ?? shapeOf(stamps) ?? '';
  const heads: number[] = [];
  stamps.forEach((s, i) => {
    if (s && s.shape === shape) heads.push(i);
  });
  const told = known ? { order: known.order, note: '' } : decideOrder(heads.map((i) => stamps[i]!));
  const decided = told ?? {
    order: 'unknown' as const,
    note: 'Some dates can only be day first and others only month first, so the order of the dates cannot be told.',
  };
  const messages: ChatMessage[] = [];
  const participants: string[] = [];
  for (const [k, i] of heads.entries()) {
    const s = stamps[i]!;
    const last = (heads[k + 1] ?? lines.length) - 1;
    const start = lines[i].at;
    const end = lines[last].at + lines[last].line.length;
    const stampEnd = start + s.length;
    const rest = lines[i].line.slice(s.length);
    const colon = rest.indexOf(': ');
    const named = colon > 0 && colon <= 80 && !/["“”]/.test(rest.slice(0, colon)) && cleanName(rest.slice(0, colon));
    const textStart = named ? stampEnd + colon + 2 : stampEnd;
    const said = text.slice(textStart, end);
    const bare = said.replace(INVISIBLE, '');
    const firstLine = bare.split('\n')[0].replace(/\r$/, '').trim();
    const message: ChatMessage = {
      start,
      end,
      stampEnd,
      textStart,
      dateWritten: s.dateWritten,
      timeWritten: s.timeWritten,
      ...(dayOf(s, decided.order) ? { day: dayOf(s, decided.order) } : {}),
      time: `${pad(s.hour)}:${pad(s.minute)}${s.second === undefined ? '' : `:${pad(s.second)}`}`,
      system: !named,
    };
    if (named) message.name = { start: stampEnd, end: stampEnd + colon };
    const attached = ATTACHED.exec(said);
    const fileAttached = attached ? null : FILE_ATTACHED.exec(said.slice(LEADING_INVISIBLE.exec(said)![0].length));
    if (attached) {
      const at = textStart + attached.index + attached[0].length - 1 - attached[1].length;
      message.attachment = { name: cleanName(attached[1]), start: at, end: at + attached[1].length };
    } else if (fileAttached) {
      const at = textStart + LEADING_INVISIBLE.exec(said)![0].length;
      message.attachment = { name: cleanName(fileAttached[1]), start: at, end: at + fileAttached[1].length };
    }
    if (OMITTED.test(firstLine)) message.omitted = true;
    if (DELETED.test(firstLine)) message.deleted = true;
    if (EDITED.test(bare)) message.edited = true;
    // On an iPhone a line WhatsApp writes carries the chat's name as if it had sent it, and its words start with a
    // left-to-right mark. A file or a deleted message starts with one too, and is the sender's.
    if (
      named &&
      /^\u200e/.test(said) &&
      !message.attachment &&
      !message.omitted &&
      !message.deleted &&
      !/^<This message was edited>$/.test(firstLine)
    )
      message.system = true;
    if (!message.system) {
      message.sender = named as string;
      if (!participants.includes(message.sender)) participants.push(message.sender);
    }
    messages.push(message);
  }
  return {
    chat: { order: decided.order, orderNote: decided.note, shape, messages, participants },
    contradictory: told === null,
  };
}

/**
 * The chat a text is, or null when it is not one. A text is taken for a WhatsApp export only when all of these hold:
 * its first line with words on it is a message line; it has at least `MIN_CHAT_MESSAGES` message lines, all in one
 * form (bracketed or with a dash, one date separator, one clock); at least one message has a sender; of the lines
 * that begin with a date, nine in ten or more are such message lines; and its dates do not contradict each other (some
 * readable only day first, others only month first). Anything else is read as ordinary text.
 */
export function recognizeChat(text: string): ParsedChat | null {
  const lines = linesOf(text);
  const first = lines.find((l) => l.line.replace(INVISIBLE, '').trim() !== '');
  if (!first || !stampOf(first.line)) return null;
  const { chat, contradictory } = readChat(text);
  if (contradictory) return null;
  if (chat.messages.length < MIN_CHAT_MESSAGES || chat.participants.length === 0) return null;
  if (stampOf(first.line)!.shape !== chat.shape) return null;
  const dated = lines.filter((l) => DATE_LIKE.test(l.line.replace(LEADING_INVISIBLE, ''))).length;
  if (chat.messages.length / Math.max(1, dated) < DATE_LINES_SHARE) return null;
  return chat;
}

/** How long a chat's sections are, at most, unless one message is longer; about as long as a plain text's. */
export const CHAT_SECTION_CHARS = 3000;

/**
 * A chat's text cut into sections that each start with a message, never in the middle of one. A section is closed
 * before a message that would take it past `max` characters; a single message longer than that is a section of its
 * own. Lines before the first message go with the first section. Joined with line breaks, the sections are the text.
 *
 * This is the rule a plain text is cut by (`splitSections` in the main process), taken a whole message at a time
 * rather than a line at a time. A chat read as plain text before chats were recognized was cut that way, so where no
 * message ran across a cut its sections are the same now, and the section numbers its highlights and quotes give still
 * point at the same words. Breaking between days instead would have moved them all.
 */
export function chatSections(text: string, chat: ParsedChat, max = CHAT_SECTION_CHARS): string[] {
  const starts = chat.messages.map((m) => m.start);
  if (starts.length === 0) return [text];
  starts[0] = 0;
  const sections: string[] = [];
  let from = 0;
  for (let k = 1; k < starts.length; k++) {
    const here = starts[k] - 1 - from;
    const next = (starts[k + 1] ?? text.length + 1) - starts[k];
    if (here + next > max) {
      sections.push(text.slice(from, starts[k] - 1));
      from = starts[k];
    }
  }
  sections.push(text.slice(from));
  return sections;
}

/** Common names an export's file or archive is given, with whom the chat is. */
const TITLE: RegExp[] = [
  /^WhatsApp Chat (?:with|mit|con|com|avec|met) (.+)$/i,
  /^WhatsApp Chat ?[-–] ?(.+)$/i,
  /^Conversa do WhatsApp com (.+)$/i,
  /^Chat de WhatsApp con (.+)$/i,
];

/**
 * Who a chat is with, from the name of its file or of the archive it came from ("WhatsApp Chat with Ana Diaz.txt",
 * "WhatsApp Chat - Ana Diaz.zip"), or null when neither says. Each part of a path is tried, the file's own first.
 */
export function chatWith(...names: (string | undefined)[]): string | null {
  for (const name of names) {
    for (const part of (name ?? '').split('/').reverse()) {
      const base = part.replace(/\.(txt|zip)$/i, '').trim();
      for (const re of TITLE) {
        const m = re.exec(base);
        if (m?.[1].trim()) return m[1].trim();
      }
    }
  }
  return null;
}

/** What a chat is called where its messages are listed together: who it is with, or else who wrote in it. */
export function chatTitle(chat: Pick<ParsedChat, 'participants'>, ...names: (string | undefined)[]): string {
  const withWhom = chatWith(...names);
  if (withWhom) return `WhatsApp chat: ${withWhom}`;
  return `WhatsApp chat: ${chat.participants.join(', ') || 'no senders'}`;
}

/** The first and last moments of a chat, as YYYY-MM-DDTHH:MM when its order is known, or as written. */
export function chatSpan(chat: ParsedChat): { first: string; last: string } | null {
  const dated = chat.messages;
  if (dated.length === 0) return null;
  const at = (m: ChatMessage) => (m.day ? `${m.day}T${m.time.slice(0, 5)}` : `${m.dateWritten}, ${m.timeWritten}`);
  return { first: at(dated[0]), last: at(dated[dated.length - 1]) };
}
