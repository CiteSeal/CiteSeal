/**
 * The messages of an email thread found in a text: the earlier messages an email quotes under its own, or the
 * messages of a thread printed to PDF. Nothing is rewritten: each message is where it is in the text, as ranges of
 * the pages' own characters, so the thread is a way of showing the document, and every quotation from it is still
 * checked against the document's text.
 *
 * It recognizes the header blocks mail programs write above a quoted or forwarded message ("From: … Sent: … To: …
 * Subject: …", in English and other European languages), the "On <date>, <name> wrote:" line, the separators above
 * them ("-----Original Message-----", "---------- Forwarded message ---------"), and the sender-and-date line a
 * printed Gmail thread puts above each message.
 */

/** Where a stretch of a message is: on which page (from 1), from and to which character of that page's text. */
export interface Span {
  page: number;
  start: number;
  end: number;
}

export interface ThreadMessage {
  /**
   * "file": the email file's own message, from its headers. "quoted": a message the text quotes under a reply.
   * "forwarded": one it forwards. "printed": one of a thread printed in a PDF. "preface": text before the first
   * message (a printed thread's title line), shown as it is.
   */
  how: 'file' | 'quoted' | 'forwarded' | 'printed' | 'preface';
  from?: string;
  to?: string;
  cc?: string;
  date?: string;
  subject?: string;
  /** How deep in ">" quoting it is: 0 for a message not quoted that way. */
  depth: number;
  /** Its header lines (or "wrote:" line), and its body, in the text. */
  head: Span[];
  body: Span[];
}

type Field = 'from' | 'date' | 'to' | 'cc' | 'subject' | 'other';

const LABELS: [Field, RegExp][] = [
  ['from', /^(from|de|von|da|van|från|fra|od)$/i],
  ['date', /^(sent|date|enviad[oa]|envoyé|gesendet|datum|inviato|data|fecha|verzonden|skickat|sendt|enviado el)$/i],
  ['to', /^(to|para|à|a|an|aan|till|til|destinatário|destinatarios)$/i],
  ['cc', /^(cc|kopie|copia|cópia|kopia)$/i],
  ['subject', /^(subject|assunto|objet|betreff|oggetto|asunto|onderwerp|ämne|emne)$/i],
  ['other', /^(bcc|cco|reply-to|importance|importância|attachments|anexos|pièces jointes|anhänge)$/i],
];
const fieldOf = (label: string): Field | null => LABELS.find(([, re]) => re.test(label.trim()))?.[0] ?? null;

/** "-----Original Message-----", "---------- Forwarded message ---------", "Begin forwarded message:", a rule. */
const SEPARATOR =
  /^[\s\-_*=]*(original message|forwarded message|mensagem original|mensagem encaminhada|message d'origine|message transféré|ursprüngliche nachricht|weitergeleitete nachricht|mensaje original|mensaje reenviado|messaggio originale|messaggio inoltrato|oorspronkelijk bericht|doorgestuurd bericht|begin forwarded message|início da mensagem encaminhada)[\s\-_*=:]*$/i;
const RULE = /^\s*(_{8,}|-{8,})\s*$/;
const FORWARD = /forward|encaminhad|transféré|weitergeleitet|reenviado|inoltrato|doorgestuurd/i;

/** "On Tue, 14 Mar 2023 at 09:30, J. Smith <j@acme.com> wrote:" and its translations. */
const WROTE =
  /^(on|em|le|am|el|il|op|den|på|w dniu)\s+(.{4,300}?)\s+(wrote|escreveu|a écrit|schrieb|escribió|ha scritto|schreef|skrev|napisał)\s*:\s*$/i;

/** A printed Gmail message's first line: the sender, then the date. */
const PRINTED_SENDER = /^(.{1,100}?<[^<>\s]+@[^<>\s]+>)\s{2,}(.*\d.*)$/;

interface Line {
  /** Where it starts in the whole text, and its text without the ">" quoting in front of it. */
  at: number;
  end: number;
  text: string;
  depth: number;
}

interface Found {
  at: number;
  headEnd: number;
  how: ThreadMessage['how'];
  depth: number;
  fields: Partial<Record<Field, string>>;
}

function lines(full: string): Line[] {
  const out: Line[] = [];
  let at = 0;
  for (const raw of full.split('\n')) {
    const quote = /^((?:>[ \t]?)*)/.exec(raw)![1];
    out.push({ at, end: at + raw.length, text: raw.slice(quote.length), depth: (quote.match(/>/g) ?? []).length });
    at += raw.length + 1;
  }
  return out;
}

/** A header block starting at line i ("From:" first), or null: its fields and the line after it. */
function headerBlock(ls: Line[], i: number): { fields: Partial<Record<Field, string>>; next: number } | null {
  const first = /^\s*\**([^:*]{1,30})\**\s*:\s*(.*)$/.exec(ls[i].text);
  if (!first || fieldOf(first[1]) !== 'from') return null;
  const fields: Partial<Record<Field, string>> = { from: first[2].trim() };
  let last: Field = 'from';
  let j = i + 1;
  for (; j < ls.length && j < i + 16; j++) {
    const t = ls[j].text;
    if (!t.trim()) {
      // A printed thread may leave a blank line between header lines; one is allowed when a header line follows.
      const after = ls[j + 1] && /^\s*\**([^:*]{1,30})\**\s*:/.exec(ls[j + 1].text);
      if (after && fieldOf(after[1]) && fieldOf(after[1]) !== 'from' && !fields.subject) continue;
      break;
    }
    const m = /^\s*\**([^:*]{1,30})\**\s*:\s*(.*)$/.exec(t);
    const f = m ? fieldOf(m[1]) : null;
    if (f === 'from') break;
    if (f) {
      if (f !== 'other') fields[f] = m![2].trim();
      last = f;
      continue;
    }
    // A long list of addresses wraps onto the next lines.
    if ((last === 'to' || last === 'cc') && /[@;,]/.test(t) && !/[.!?]$/.test(t.trim())) {
      fields[last] = `${fields[last]} ${t.trim()}`.trim();
      continue;
    }
    break;
  }
  return fields.from && (fields.date || fields.subject) && (fields.to || fields.subject || fields.date)
    ? { fields, next: j }
    : null;
}

/** The sender and date in an "On … wrote:" line. */
function wroteFields(said: string): Partial<Record<Field, string>> {
  const withAddress = /^(.*?),?\s+((?:"?[^",]*"?\s*)?<[^>]+>|[^\s,]+@[^\s,]+)\s*$/.exec(said);
  if (withAddress) return { date: withAddress[1].trim().replace(/,$/, ''), from: withAddress[2].trim() };
  const comma = said.lastIndexOf(',');
  return comma > 0 ? { date: said.slice(0, comma).trim(), from: said.slice(comma + 1).trim() } : { from: said };
}

/** The messages in a document's pages. `context` says what the document is, `fileHeaders` that it starts with its own. */
export function splitThread(
  pages: string[],
  context: 'email' | 'pdf',
  fileHeaders = context === 'email',
): ThreadMessage[] {
  const full = pages.join('\n');
  const ls = lines(full);
  const found: Found[] = [];
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    // A separator line just above a header block belongs to it.
    const sep = SEPARATOR.test(l.text) || RULE.test(l.text);
    let k = i;
    if (sep) {
      k = i + 1;
      while (k < ls.length && k < i + 3 && !ls[k].text.trim()) k++;
    }
    const block = k < ls.length ? headerBlock(ls, k) : null;
    if (block) {
      const forwarded = sep && FORWARD.test(l.text);
      found.push({
        at: l.at,
        headEnd: ls[block.next - 1].end,
        how: forwarded ? 'forwarded' : context === 'pdf' ? 'printed' : 'quoted',
        depth: ls[k].depth,
        fields: block.fields,
      });
      i = block.next - 1;
      continue;
    }
    if (sep && SEPARATOR.test(l.text) && FORWARD.test(l.text)) {
      // "Begin forwarded message:" with the headers below it in a form not recognized: still a forwarded message.
      continue;
    }
    // "On … wrote:", which a narrow mail program may wrap over two lines.
    const one = WROTE.exec(l.text.trim());
    const two = !one && ls[i + 1] ? WROTE.exec(`${l.text.trim()} ${ls[i + 1].text.trim()}`) : null;
    const wrote = one ?? two;
    if (wrote && (!two || ls[i + 1].depth === l.depth)) {
      const end = two ? ls[i + 1].end : l.end;
      found.push({ at: l.at, headEnd: end, how: 'quoted', depth: l.depth, fields: wroteFields(wrote[2]) });
      if (two) i += 1;
      continue;
    }
    // A printed Gmail message: "Name <address>    date", then "To:" on one of the next lines.
    const printed = PRINTED_SENDER.exec(l.text.trim());
    if (printed && context === 'pdf') {
      let j = i + 1;
      const fields: Partial<Record<Field, string>> = { from: printed[1].trim(), date: printed[2].trim() };
      for (; j < ls.length && j < i + 4; j++) {
        const m = /^\s*([^:]{1,10})\s*:\s*(.*)$/.exec(ls[j].text);
        const f = m ? fieldOf(m[1]) : null;
        if (f === 'to' || f === 'cc') fields[f] = m![2].trim();
        else break;
      }
      if (fields.to) {
        found.push({ at: l.at, headEnd: ls[j - 1].end, how: 'printed', depth: 0, fields });
        i = j - 1;
      }
    }
  }
  if (found.length === 0) return [];
  if (fileHeaders && found[0].at === 0) found[0].how = 'file';

  // Each message runs to the next; text before the first is a preface.
  const toSpans = (start: number, end: number): Span[] => {
    const out: Span[] = [];
    let offset = 0;
    for (const [p, text] of pages.entries()) {
      const s = Math.max(start, offset);
      const e = Math.min(end, offset + text.length);
      if (s < e) out.push({ page: p + 1, start: s - offset, end: e - offset });
      offset += text.length + 1;
    }
    return out;
  };
  const messages: ThreadMessage[] = [];
  if (found[0].at > 0) messages.push({ how: 'preface', depth: 0, head: [], body: toSpans(0, found[0].at) });
  for (const [n, f] of found.entries()) {
    const end = found[n + 1]?.at ?? full.length;
    const { other: _other, ...fields } = f.fields;
    messages.push({
      how: f.how,
      depth: f.depth,
      ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v)),
      head: toSpans(f.at, f.headEnd),
      body: toSpans(f.headEnd, end),
    });
  }
  return messages;
}
