import { isCompoundFile } from '../cfb';
import { splitSections } from '../extract';
import { addressText, type EmailAddress, parseEmail, type ParsedEmail } from './mime';
import { parseMsg } from './msg';
import { sizeText } from '../util';

/**
 * Email files read as text the assistant can quote and the app can check: each message as its headers (From, To, Cc,
 * Date, Subject, and a list of its attachments) and then its body, as a reader of the message sees it.
 *
 * - .eml: one message;
 * - .msg: one Outlook message, which is told from its bytes (a compound file) whatever the file is called;
 * - .mbox: a mailbox of many, each a "message" of its own (message 1, message 2, …), in the order the mailbox keeps.
 */

export const EMAIL_EXT = new Set(['.eml', '.msg', '.mbox']);

/**
 * Outlook data files (.pst, and an offline copy of a mailbox, .ost): mailboxes like an .mbox, but read from the copy
 * on disk by their own reader (email/pst.ts), never as bytes in memory, so they are not among `EMAIL_EXT`.
 */
export const OUTLOOK_EXT = new Set(['.pst', '.ost']);

/** Whether a file is an Outlook data file, by its name. */
export const isOutlookDataFile = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 && OUTLOOK_EXT.has(name.slice(dot).toLowerCase());
};

/** A message longer than this is read in parts, on line boundaries, so one citation points at a small span. */
const PART_CHARS = 20_000;

/**
 * The messages in a mailbox, each as its bytes read as Latin-1 text: each starts on a "From " line; ">From " in a
 * body is unescaped (mboxrd). The mailbox is read into text once, and each message is a stretch of that text.
 */
export function splitMbox(bytes: Buffer): string[] {
  const text = bytes.toString('latin1');
  // Where each "From " line starts, and where the message under it does.
  const starts: { line: number; message: number }[] = [];
  const re = /^From [^\r\n]*\r?\n/gm;
  for (let m = re.exec(text); m; m = re.exec(text))
    if (m.index === 0 || text[m.index - 1] === '\n') starts.push({ line: m.index, message: m.index + m[0].length });
  if (starts.length === 0) return [text];
  return starts.map((start, i) =>
    text
      .slice(start.message, starts[i + 1]?.line ?? text.length)
      .replace(/^>(>*From )/gm, '$1')
      .replace(/\r?\n$/, ''),
  );
}

/** The messages in an email file, in order. */
export function emailMessages(bytes: Buffer, ext: string): ParsedEmail[] {
  if (isCompoundFile(bytes)) return [parseMsg(bytes)];
  if (ext === '.mbox') return splitMbox(bytes).map((message) => parseEmail(message));
  return [parseEmail(bytes)];
}

/** An attachment's size as the Attachments line gives it: "812 bytes", "34 KB", "2.1 MB". */
export const attachmentSize = (n: number) =>
  n < 1024 * 1024 * 1024 ? sizeText(n, 'listing') : `${(n / 1024 / 1024).toFixed(1)} MB`;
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
      ? `Attachments: ${attached.map((a) => `${a.name} (${a.message && !a.data.length ? 'an attached Outlook item' : attachmentSize(a.data.length)})`).join('; ')}`
      : '',
  ].filter(Boolean);
  return `${lines.join('\n')}\n\n${e.body.replace(/\r\n?/g, '\n').trim()}\n`;
}

/** An email file as pages of text: a message's parts, or in a mailbox one page per message. */
export function emailPages(bytes: Buffer, ext: string): { unit: 'section' | 'message'; pages: string[] } {
  if (ext === '.mbox' && !isCompoundFile(bytes))
    // A message at a time, so that one message's attachments are let go of before the next is read.
    return { unit: 'message', pages: splitMbox(bytes).map((message) => messageText(parseEmail(message))) };
  return { unit: 'section', pages: splitSections(messageText(emailMessages(bytes, ext)[0]), PART_CHARS) };
}
