import { addressText, type EmailAddress, parseEmail, type ParsedEmail } from './mime';
import { parseMsg } from './msg';

/**
 * Email files read as text the assistant can quote and the app can check: each message as its headers (From, To, Cc,
 * Date, Subject, and a list of its attachments) and then its body, as a reader of the message sees it.
 *
 * - .eml: one message;
 * - .msg: one Outlook message;
 * - .mbox: a mailbox of many, each a "message" of its own (message 1, message 2, …), in the order the mailbox keeps.
 */

export const EMAIL_EXT = new Set(['.eml', '.msg', '.mbox']);

/** A message longer than this is read in parts, on line boundaries, so one citation points at a small span. */
const PART_CHARS = 20_000;

/** The messages in a mailbox: each starts on a "From " line; ">From " in a body is unescaped (mboxrd). */
export function splitMbox(bytes: Buffer): Buffer[] {
  const text = bytes.toString('latin1');
  const starts: number[] = [];
  const re = /^From [^\r\n]*\r?\n/gm;
  for (let m = re.exec(text); m; m = re.exec(text))
    if (m.index === 0 || text[m.index - 1] === '\n') starts.push(m.index);
  if (starts.length === 0) return [bytes];
  return starts.map((start, i) => {
    const end = starts[i + 1] ?? text.length;
    const chunk = text
      .slice(start, end)
      .replace(/^From [^\r\n]*\r?\n/, '')
      .replace(/^>(>*From )/gm, '$1');
    return Buffer.from(chunk.replace(/\r?\n$/, ''), 'latin1');
  });
}

/** The messages in an email file, in order. */
export function emailMessages(bytes: Buffer, ext: string): ParsedEmail[] {
  if (ext === '.msg') return [parseMsg(bytes)];
  if (ext === '.mbox') return splitMbox(bytes).map(parseEmail);
  return [parseEmail(bytes)];
}

const size = (n: number) =>
  n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const list = (a: EmailAddress[]) => a.map(addressText).join(', ');

/** A message as text: its headers, a blank line, then its body. */
export function messageText(e: ParsedEmail): string {
  const attached = e.attachments.filter((a) => !a.inline);
  const lines = [
    e.from.length ? `From: ${list(e.from)}` : '',
    e.to.length ? `To: ${list(e.to)}` : '',
    e.cc.length ? `Cc: ${list(e.cc)}` : '',
    e.bcc.length ? `Bcc: ${list(e.bcc)}` : '',
    e.dateText ? `Date: ${e.dateText}` : '',
    `Subject: ${e.subject ?? ''}`,
    attached.length
      ? `Attachments: ${attached.map((a) => `${a.name} (${a.message && !a.data.length ? 'an attached Outlook item' : size(a.data.length)})`).join('; ')}`
      : '',
  ].filter(Boolean);
  return `${lines.join('\n')}\n\n${e.body.replace(/\r\n?/g, '\n').trim()}\n`;
}

/** Text split into parts of about PART_CHARS on line boundaries. */
function parts(text: string): string[] {
  if (text.length <= PART_CHARS) return [text];
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur && cur.length + line.length + 1 > PART_CHARS) {
      out.push(cur);
      cur = '';
    }
    cur += cur ? `\n${line}` : line;
    while (cur.length > PART_CHARS * 2) {
      out.push(cur.slice(0, PART_CHARS));
      cur = cur.slice(PART_CHARS);
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** An email file as pages of text: a message's parts, or in a mailbox one page per message. */
export function emailPages(bytes: Buffer, ext: string): { unit: 'section' | 'message'; pages: string[] } {
  const messages = emailMessages(bytes, ext);
  if (ext === '.mbox') return { unit: 'message', pages: messages.map(messageText) };
  return { unit: 'section', pages: parts(messageText(messages[0])) };
}
