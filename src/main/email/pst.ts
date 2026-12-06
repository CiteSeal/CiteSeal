import type Long from 'long';
import { PSTFile, type PSTAttachment, type PSTFolder, type PSTMessage } from 'pst-extractor';
import { PSTUtil } from 'pst-extractor/dist/PSTUtil.class';
import type { PSTTable7C } from 'pst-extractor/dist/PSTTable7C.class';
import type { DescriptorIndexNode } from 'pst-extractor/dist/DescriptorIndexNode.class';
import { IN_MEMORY_LIMIT, sizeText } from '../connectors/types';
import { UnsupportedDocument } from '../extract';
import { errorText } from '../../shared/text';
import { attachmentSize } from './read';
import { addressText, type EmailAddress, htmlToText, parseEmail } from './mime';

/**
 * Outlook data files (.pst, and the offline copy of a mailbox, .ost) read as one mailbox: one document whose text has
 * a "message" for each item the file holds, as an .mbox has, each written as its headers (From, To, Cc, Bcc, Date,
 * Subject, the folder it is in, its attachments) and then its body. Attachments are listed while the file is read but
 * their bytes are read only when one is unpacked (`pstAttachment`).
 *
 * The file is opened by path and read a piece at a time where each piece is (pst-extractor, MIT), so a file of any
 * size is never held in memory; a 20 GB mailbox is read from the copy kept on disk.
 *
 * What pst-extractor reads, as checked against its source (1.12.0): ANSI (Outlook 97–2002) and Unicode (Outlook 2003
 * and later) files, the 4 KB-page Unicode files Outlook 2013 and later write as .ost, and files with Outlook's default
 * "compressible" encoding or none. It does not read a file with Outlook's "high" encryption, and it says so. A
 * password set on a .pst in Outlook is a setting Outlook checks, not encryption of the contents: pst-extractor neither
 * asks for it nor needs it, so such a file is read like any other. It does not repair a damaged file.
 *
 * ## The order of the messages
 *
 * Message 1, 2, 3… are the file's items in this order, always the same for the same file: the folders depth first
 * from the top, in the order the file lists them (each folder's own items first, then its subfolders, each in turn),
 * and in each folder its items in the order the folder's contents table lists them. Every item of a folder is read as
 * a message: mail, and also appointments, contacts, tasks, notes and journal entries, which are labeled by kind in
 * their text. Search folders are not read (what they show is held in other folders, which are).
 *
 * ## Caps
 *
 * A mailbox's text is held as one list of pages, kept beside the copy as one file, searched page by page and shown
 * page by page on the document screen, so its size is capped (`PST_LIMITS`): at most 50,000 messages, at most 20,000
 * characters of any one message's body, and at most 50 million characters in all. Whatever a cap leaves out is said,
 * in the message it was cut from and in a note after the last message, never left out silently.
 */

export interface PstLimits {
  /** The most messages read. */
  messages: number;
  /** The most characters of one message's body kept as text. */
  messageChars: number;
  /** The most characters of text in all. */
  textChars: number;
}

export const PST_LIMITS: PstLimits = { messages: 50_000, messageChars: 20_000, textChars: 50_000_000 };

/** An attachment as it is listed, without its bytes. */
export interface PstListedAttachment {
  name: string;
  contentType: string;
  /** Its size as the file records it, in bytes. */
  size: number;
  /** Shown in the body (a picture in an HTML email) rather than attached. */
  inline?: boolean;
  /** An Outlook item attached whole (a message attached to a message), which is listed but not unpacked. */
  message?: boolean;
}

/**
 * Where an item is in the file: the place of each folder on the way down from the top (by the order the file lists
 * them), and its row in the folder's contents table. `listed` says the folder's table could not be read and the item
 * is the row-th of the folder's children as the file's index lists them.
 */
export interface PstLocator {
  folders: number[];
  row: number;
  listed?: true;
}

export interface PstReading {
  unit: 'message';
  /** A page for each message read, then, when anything was left out, a note saying what. */
  pages: string[];
  /** The attachments of each message, by message (from 0): what `pstAttachment` unpacks. */
  attachments: PstListedAttachment[][];
  /** Where each message is in the file, by message. */
  at: PstLocator[];
}

export interface PstReadOptions {
  limits?: PstLimits;
  /** Told how many items the file's folders list, and again as each is read. */
  onProgress?(done: number, total: number): void;
}

// ---------- Opening ----------

/**
 * pst-extractor keeps the names of a file's named properties in one map shared by every file it opens, so two files
 * open at once would mix theirs. Every use of a file (opening it, walking it, unpacking from it) goes through here, one
 * at a time; a long reading yields to the rest of the app as it goes, but no other file is opened meanwhile.
 */
let queue: Promise<unknown> = Promise.resolve();

async function withPst<T>(file: string, name: string, use: (pst: PSTFile) => Promise<T>): Promise<T> {
  const turn = queue.then(async () => {
    const pst = openPst(file, name);
    try {
      return await use(pst);
    } finally {
      pst.close();
    }
  });
  queue = turn.catch(() => undefined);
  return turn;
}

/** The file opened, or an error that says in words a person can act on why it cannot be. */
function openPst(file: string, name: string): PSTFile {
  try {
    return new PSTFile(file);
  } catch (err) {
    const why = errorText(err);
    if (/Invalid file header/.test(why))
      throw new UnsupportedDocument(
        `"${name}" is not an Outlook data file: it does not begin as a .pst or .ost file does. It may be another kind of file with that name, or damaged.`,
        { cause: err },
      );
    if (/encrypted/i.test(why))
      throw new UnsupportedDocument(
        `"${name}" is protected with Outlook's "high" encryption, which the app cannot read. Open it in Outlook and export the folders you need to a new .pst file, which Outlook saves without that encryption, then add that file.`,
        { cause: err },
      );
    if (/version/i.test(why))
      throw new UnsupportedDocument(
        `"${name}" is an Outlook data file of a version the app cannot read (${why.replace(/^PSTFile::open /, '')}).`,
        { cause: err },
      );
    throw new UnsupportedDocument(`"${name}" could not be read as an Outlook data file. It may be damaged (${why}).`, {
      cause: err,
    });
  }
}

/** The parts of a folder pst-extractor keeps to itself, which reading every row needs. */
interface FolderInside {
  emailsTable: PSTTable7C | null;
  fallbackEmailsTable: DescriptorIndexNode[] | null;
}
const inside = (folder: PSTFolder) => folder as unknown as FolderInside;

/** The class of the ids pst-extractor takes, from one it hands out, so that this module needs no copy of its own. */
const longOf = (pst: PSTFile, n: number): Long =>
  (pst.getRootFolder().descriptorNodeId.constructor as typeof Long).fromNumber(n);

/** Lets the rest of the app run between pieces of a long reading. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

// ---------- Walking the folders ----------

interface Tally {
  /** Rows of a folder's table with no item behind them: an .ost lists items it has not downloaded. */
  missing: number;
  /** Items that are there but could not be read. */
  unreadable: number;
  /** Folders whose subfolders could not be listed, by path. */
  folders: string[];
  /** Folders read, other than the top. */
  read: number;
}

const noTally = (): Tally => ({ missing: 0, unreadable: 0, folders: [], read: 0 });

const isSearchFolder = (folder: PSTFolder) => folder.getNodeType() === PSTUtil.NID_TYPE_SEARCH_FOLDER;

/** A folder's subfolders, in the order the file lists them; none for a search folder, which has none of its own. */
function subfoldersOf(folder: PSTFolder, where: string, tally: Tally): PSTFolder[] {
  if (isSearchFolder(folder) || !folder.hasSubfolders) return [];
  try {
    return folder.getSubFolders();
  } catch {
    tally.folders.push(where || 'the top folder');
    return [];
  }
}

/** How many items the folders under `folder` list, for the progress shown while a file is read. */
function listedUnder(folder: PSTFolder): number {
  let n = rowsOf(folder).rows;
  for (const sub of subfoldersOf(folder, '', noTally())) n += listedUnder(sub);
  return n;
}

/** One item of a folder, by its row: the item, null when the row has none behind it, or an error when it cannot be read. */
function itemAt(pst: PSTFile, folder: PSTFolder, row: number, listed: boolean): PSTMessage | null | Error {
  const own = inside(folder);
  try {
    if (listed) {
      const node = own.fallbackEmailsTable?.[row];
      return node ? (PSTUtil.detectAndLoadPSTObject(pst, node) as PSTMessage) : null;
    }
    const entry = own.emailsTable?.getItems(row, 1)[0]?.get(0x67f2);
    if (!entry || entry.itemIndex === -1) return null;
    let node: DescriptorIndexNode;
    try {
      node = pst.getDescriptorIndexNode(longOf(pst, entry.entryValueReference));
    } catch {
      // The row names an item the file's index does not have: an .ost lists items it has not downloaded this way too.
      return null;
    }
    return PSTUtil.detectAndLoadPSTObject(pst, node) as PSTMessage;
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

/** How many rows a folder's items take, and whether they are its contents table's or the file index's. */
function rowsOf(folder: PSTFolder): { rows: number; listed: boolean } {
  if (isSearchFolder(folder)) return { rows: 0, listed: false };
  // Asking for the count reads the folder's contents table, or failing that its children from the file's index.
  void folder.emailCount;
  const own = inside(folder);
  if (own.emailsTable) return { rows: own.emailsTable.rowCount, listed: false };
  return { rows: own.fallbackEmailsTable?.length ?? 0, listed: true };
}

interface Found {
  item: PSTMessage;
  folder: string;
  at: PstLocator;
}

/** Every item of the file, in the order described above, with the folder it is in and where it is. */
async function* itemsOf(pst: PSTFile, tally: Tally): AsyncGenerator<Found> {
  let since = 0;
  async function* walk(folder: PSTFolder, where: string, path: number[]): AsyncGenerator<Found> {
    const { rows, listed } = rowsOf(folder);
    for (let row = 0; row < rows; row++) {
      const got = itemAt(pst, folder, row, listed);
      if (got === null) tally.missing += 1;
      else if (got instanceof Error) tally.unreadable += 1;
      else yield { item: got, folder: where, at: { folders: path, row, ...(listed ? { listed: true as const } : {}) } };
      if (++since % 25 === 0) await breathe();
    }
    const subs = subfoldersOf(folder, where, tally);
    for (const [i, sub] of subs.entries()) {
      tally.read += 1;
      const name = sub.displayName || '(no name)';
      yield* walk(sub, where ? `${where}/${name}` : name, [...path, i]);
    }
  }
  yield* walk(pst.getRootFolder(), '', []);
}

/** The item at a place in the file, found without reading anything else. */
function itemAtPlace(pst: PSTFile, at: PstLocator): PSTMessage | null {
  let folder = pst.getRootFolder();
  for (const i of at.folders) {
    const sub = subfoldersOf(folder, '', noTally())[i];
    if (!sub) return null;
    folder = sub;
  }
  rowsOf(folder);
  const got = itemAt(pst, folder, at.row, at.listed === true);
  return got instanceof Error ? null : got;
}

// ---------- One item as text ----------

/** What a kind of Outlook item is called, by its message class; undefined for mail (messages, meeting requests, reports). */
export function itemKind(messageClass: string): string | undefined {
  const c = messageClass.toLowerCase();
  if (c.startsWith('ipm.appointment') || c === 'ipm.ole.class.{00061055-0000-0000-c000-000000000046}')
    return 'Appointment';
  if (c.startsWith('ipm.contact')) return 'Contact';
  if (c.startsWith('ipm.distlist')) return 'Contact group';
  if (c.startsWith('ipm.task')) return 'Task';
  if (c.startsWith('ipm.stickynote')) return 'Note';
  if (c.startsWith('ipm.activity')) return 'Journal entry';
  return undefined;
}

const iso = (d: Date | null | undefined) => (d && Number.isFinite(d.getTime()) ? d.toISOString() : undefined);
const list = (a: EmailAddress[]) => a.map(addressText).join(', ');
/** A property read through pst-extractor, or undefined when the item does not have it or it cannot be read. */
const tryRead = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

/**
 * The text of an RTF body, for an item that has nothing else: its words as an RTF reader shows them, with paragraphs
 * kept. Groups marked as not for display (fonts, colors, styles, pictures, and the HTML that Outlook tucks into RTF in
 * `\*\htmltag` groups) are left out; characters written as `\'hh` are read as Windows-1252, and `\uN` as Unicode.
 */
export function rtfToText(rtf: string): string {
  const out: string[] = [];
  // For each open group: whether its text is shown, and how many characters after a \uN stand for it (\uc).
  const stack: { hidden: boolean; uc: number }[] = [];
  let hidden = false;
  let uc = 1;
  let skip = 0;
  const bytes: number[] = [];
  const flush = () => {
    if (bytes.length) out.push(new TextDecoder('windows-1252').decode(Uint8Array.from(bytes)));
    bytes.length = 0;
  };
  const SKIPPED = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'themedata']);
  for (let i = 0; i < rtf.length; i++) {
    const ch = rtf[i];
    if (ch === '{') {
      flush();
      stack.push({ hidden, uc });
      if (rtf.startsWith('{\\*', i)) hidden = true;
      continue;
    }
    if (ch === '}') {
      flush();
      ({ hidden, uc } = stack.pop() ?? { hidden: false, uc: 1 });
      continue;
    }
    if (ch === '\\') {
      const next = rtf[i + 1];
      if (next === "'") {
        const code = parseInt(rtf.slice(i + 2, i + 4), 16);
        i += 3;
        if (skip > 0) skip -= 1;
        else if (!hidden && Number.isFinite(code)) bytes.push(code);
        continue;
      }
      if (next === '\\' || next === '{' || next === '}') {
        i += 1;
        if (!hidden) bytes.push(next.charCodeAt(0));
        continue;
      }
      const m = /^([a-z]+)(-?\d+)? ?/i.exec(rtf.slice(i + 1, i + 40));
      if (!m) {
        i += 1;
        continue;
      }
      i += m[0].length;
      const [, word, arg] = m;
      flush();
      if (SKIPPED.has(word)) hidden = true;
      else if (hidden) continue;
      else if (word === 'par' || word === 'line') out.push('\n');
      else if (word === 'tab') out.push('\t');
      else if (word === 'uc') uc = Number(arg ?? 1);
      else if (word === 'u' && arg !== undefined) {
        const n = Number(arg);
        out.push(String.fromCharCode(n < 0 ? n + 65536 : n));
        skip = uc;
      }
      continue;
    }
    if (ch === '\r' || ch === '\n') continue;
    if (skip > 0) {
      skip -= 1;
      continue;
    }
    if (!hidden) bytes.push(ch.charCodeAt(0) & 0xff);
  }
  flush();
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** An item's body as text: its plain-text body, else its HTML as a reader sees it, else its RTF. */
function bodyOf(item: PSTMessage): string {
  const plain = tryRead(() => item.body) ?? '';
  if (plain.trim()) return plain.replace(/\r\n?/g, '\n').trim();
  const html = tryRead(() => item.bodyHTML) ?? '';
  if (html.trim()) return htmlToText(html);
  const rtf = tryRead(() => item.bodyRTF) ?? '';
  return rtf.trim() ? rtfToText(rtf) : '';
}

/** The attachments of an item that can be listed, each with its number among the item's own. */
function attachmentsOf(item: PSTMessage): { n: number; listed: PstListedAttachment }[] {
  const count = tryRead(() => item.numberOfAttachments) ?? 0;
  const out: { n: number; listed: PstListedAttachment }[] = [];
  for (let n = 0; n < count; n++) {
    const a = tryRead(() => item.getAttachment(n));
    if (!a) continue;
    const method = tryRead(() => a.attachMethod) ?? 0;
    const name = (tryRead(() => a.longFilename) || tryRead(() => a.filename) || tryRead(() => a.displayName) || '')
      .replace(/\0/g, '')
      .trim();
    if (method === 5) {
      // A message attached whole, as a .msg holds one: listed, not unpacked.
      out.push({
        n,
        listed: {
          name: `${(name || 'Attached item').replace(/[\\/:*?"<>|]/g, '_').slice(0, 100)}.msg`,
          contentType: 'application/vnd.ms-outlook',
          size: 0,
          message: true,
        },
      });
      continue;
    }
    // Only an attachment whose bytes the file holds (attached by value, or an embedded object); a link to a file
    // elsewhere holds none.
    if (method !== 1 && method !== 6) continue;
    const contentType = tryRead(() => a.mimeTag) || 'application/octet-stream';
    // A picture with a content id is one the HTML body shows. Outlook gives other attachments content ids too (a PDF,
    // an invitation), and those are attachments a reader opens, so only a picture counts as shown in the body.
    const inline = Boolean(tryRead(() => a.contentId)) && contentType.toLowerCase().startsWith('image/');
    out.push({
      n,
      listed: {
        name: name || `attachment-${out.length + 1}`,
        contentType,
        size: tryRead(() => a.filesize) ?? tryRead(() => a.size) ?? 0,
        ...(inline ? { inline: true } : {}),
      },
    });
  }
  return out;
}

/**
 * A message's date as its headers give it, once: some mail systems wrote the Date header as two dates run together
 * with a comma ("Thu, 23 Aug 2001 15:49:51 -0700 (PDT),Thu, 23 Aug 2001 15:49:51 -0600"), and the first is the one
 * the sender's own system wrote.
 */
export function firstDate(dateText: string | undefined): string | undefined {
  return dateText?.split(/,\s*(?=(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s)/)[0].trim() || undefined;
}

/** The people on an item: its sender, and its recipients by kind, from the headers it arrived with where it kept them. */
function partiesOf(item: PSTMessage) {
  const transport = tryRead(() => item.transportMessageHeaders) ?? '';
  const sent = transport.trim()
    ? parseEmail(Buffer.from(`${transport.replace(/\r?\n\r?\n[^]*$/, '')}\r\n\r\n`, 'utf8'))
    : null;
  const recipients: { type: number; address: EmailAddress }[] = [];
  const count = tryRead(() => item.numberOfRecipients) ?? 0;
  for (let i = 0; i < count; i++) {
    const r = tryRead(() => item.getRecipient(i));
    if (!r) continue;
    const name = (tryRead(() => r.displayName) ?? '').trim();
    const smtp = tryRead(() => r.smtpAddress) ?? '';
    const other = tryRead(() => r.emailAddress) ?? '';
    // An Exchange address (/O=…/CN=…) is no use to a reader; the SMTP address is.
    const address = smtp.includes('@') ? smtp : other.includes('@') ? other : '';
    recipients.push({
      type: tryRead(() => r.recipientType) ?? 1,
      address: { ...(name ? { name } : {}), ...(address ? { address } : {}) },
    });
  }
  const of = (type: number) => recipients.filter((r) => r.type === type).map((r) => r.address);
  const senderName = (tryRead(() => item.senderName) ?? '').trim();
  const senderAddress = tryRead(() => item.senderEmailAddress) ?? '';
  const from: EmailAddress[] = sent?.from.length
    ? sent.from
    : senderName || senderAddress.includes('@')
      ? [
          {
            ...(senderName ? { name: senderName } : {}),
            ...(senderAddress.includes('@') ? { address: senderAddress } : {}),
          },
        ]
      : [];
  const date = iso(tryRead(() => item.clientSubmitTime)) ?? iso(tryRead(() => item.messageDeliveryTime));
  return {
    from,
    to: sent?.to.length ? sent.to : of(1),
    cc: sent?.cc.length ? sent.cc : of(2),
    bcc: of(3),
    date: firstDate(sent?.dateText) ?? date,
  };
}

/** The lines an item of a kind other than mail has in place of a sender and recipients. */
function kindLines(item: PSTMessage, kind: string): string[] {
  const x = item as unknown as Record<string, unknown>;
  const get = (key: string): string | undefined => {
    const v = tryRead(() => x[key]);
    if (v instanceof Date) return iso(v);
    return typeof v === 'string' && v.trim() ? v.replace(/\0/g, '').trim() : undefined;
  };
  const line = (label: string, key: string) => (get(key) ? `${label}: ${get(key)}` : '');
  if (kind === 'Appointment')
    return [
      line('Start', 'startTime'),
      line('End', 'endTime'),
      line('Location', 'location'),
      line('Attendees', 'allAttendees'),
    ];
  if (kind === 'Contact')
    return [
      line('Email', 'email1EmailAddress'),
      line('Email', 'email2EmailAddress'),
      line('Email', 'email3EmailAddress'),
      line('Company', 'companyName'),
      line('Business phone', 'businessTelephoneNumber'),
      line('Mobile phone', 'mobileTelephoneNumber'),
    ];
  if (kind === 'Task') return [line('Due', 'taskDueDate')];
  return [];
}

/** A number as it is written in the text: 50,000. */
const count = (n: number) => n.toLocaleString('en-US');

/**
 * An item as the text of its page: its headers, a blank line, then its body. Mail has the lines a message has (From,
 * To, Cc, Bcc, Date, Subject); any other kind of item says what it is ("Item: Appointment") and has its own lines
 * (when an appointment starts, a contact's addresses) instead of a sender and recipients. Every item says what folder
 * it is in. A body longer than `messageChars` is cut there, and the text says so.
 */
function itemText(item: PSTMessage, folder: string, attachments: PstListedAttachment[], limits: PstLimits) {
  const messageClass = tryRead(() => item.messageClass) ?? '';
  const kind = itemKind(messageClass);
  const subject = (tryRead(() => item.subject) ?? '').replace(/\0/g, '');
  const attached = attachments.filter((a) => !a.inline);
  const head: string[] = [];
  if (kind) head.push(`Item: ${kind}`, ...kindLines(item, kind));
  else {
    const p = partiesOf(item);
    head.push(
      p.from.length ? `From: ${list(p.from)}` : '',
      p.to.length ? `To: ${list(p.to)}` : '',
      p.cc.length ? `Cc: ${list(p.cc)}` : '',
      p.bcc.length ? `Bcc: ${list(p.bcc)}` : '',
      p.date ? `Date: ${p.date}` : '',
    );
  }
  head.push(
    `Subject: ${subject}`,
    folder ? `Folder: ${folder}` : '',
    attached.length
      ? `Attachments: ${attached.map((a) => `${a.name} (${a.message ? 'an attached Outlook item' : attachmentSize(a.size)})`).join('; ')}`
      : '',
  );
  let body = bodyOf(item);
  let cut = false;
  if (body.length > limits.messageChars) {
    const left = body.length - limits.messageChars;
    body = `${body.slice(0, limits.messageChars).trimEnd()}\n\n[The rest of this message's text, ${count(left)} more characters, is not read: the app keeps at most ${count(limits.messageChars)} characters of one message of an Outlook data file.]`;
    cut = true;
  }
  return { text: `${head.filter(Boolean).join('\n')}\n\n${body}\n`, cut };
}

// ---------- Reading a file ----------

/**
 * An Outlook data file read as a mailbox: a page of text for each item, in the order described at the top, the
 * attachments of each, and where each is in the file. Reading stops at the caps in `limits`; a note after the last
 * message says what was not read and why, as it does for items the file lists but does not hold, items that could
 * not be read, and folders whose subfolders could not be listed.
 */
export async function readPst(file: string, name: string, options: PstReadOptions = {}): Promise<PstReading> {
  const limits = options.limits ?? PST_LIMITS;
  return withPst(file, name, async (pst) => {
    const tally = noTally();
    const listed = listedUnder(pst.getRootFolder());
    const pages: string[] = [];
    const attachments: PstListedAttachment[][] = [];
    const at: PstLocator[] = [];
    let chars = 0;
    let cut = 0;
    let seen = 0;
    let stopped: string | null = null;
    options.onProgress?.(0, listed);
    for await (const found of itemsOf(pst, tally)) {
      seen += 1;
      if (pages.length >= limits.messages) {
        stopped = `the app reads at most ${count(limits.messages)} messages of one Outlook data file`;
        break;
      }
      const listing = attachmentsOf(found.item).map((a) => a.listed);
      const { text, cut: wasCut } = itemText(found.item, found.folder, listing, limits);
      if (chars + text.length > limits.textChars) {
        stopped = `the app keeps at most ${count(limits.textChars)} characters of text of one Outlook data file`;
        break;
      }
      chars += text.length;
      if (wasCut) cut += 1;
      pages.push(text);
      attachments.push(listing);
      at.push(found.at);
      options.onProgress?.(Math.min(seen, listed), Math.max(listed, seen));
    }
    const notes: string[] = [];
    if (stopped)
      notes.push(
        `Reading stopped after message ${count(pages.length)}, because ${stopped}. The items after it are not read: about ${count(Math.max(0, listed - tally.missing - tally.unreadable - pages.length))} more by the count of the file's folders. To read them, export the folders after this one to a smaller Outlook data file in Outlook and add that.`,
      );
    if (cut)
      notes.push(
        `${cut === 1 ? 'One message is' : `${count(cut)} messages are`} longer than ${count(limits.messageChars)} characters; each says where its text stops.`,
      );
    if (tally.missing)
      notes.push(
        `${count(tally.missing)} ${tally.missing === 1 ? 'item listed in a folder is' : 'items listed in its folders are'} not held in the file. An offline Outlook data file (.ost) lists every item of the mailbox but holds only those it has downloaded.`,
      );
    if (tally.unreadable)
      notes.push(
        `${count(tally.unreadable)} ${tally.unreadable === 1 ? 'item could' : 'items could'} not be read and ${tally.unreadable === 1 ? 'is' : 'are'} left out; the file may be damaged there.`,
      );
    if (tally.folders.length)
      notes.push(
        `The folders inside ${tally.folders.map((f) => `"${f}"`).join(', ')} could not be listed; anything in them is not read.`,
      );
    if (notes.length)
      pages.push(
        `About this mailbox (written by the app, not part of the file)\n\n${count(pages.length)} ${pages.length === 1 ? 'message was' : 'messages were'} read from "${name}", from ${count(tally.read)} folders.\n\n${notes.map((n) => `- ${n}`).join('\n')}\n`,
      );
    return { unit: 'message', pages, attachments, at };
  });
}

/**
 * The bytes of attachment "m.a" of an Outlook data file: the m-th message's a-th listed attachment, from 0, the same
 * numbering `readPst` lists them by. `at` is where the message is in the file, as `readPst` gave it; without it the
 * file is walked to the message, which for a large file takes as long as reading it. Only this one attachment's
 * bytes are read.
 */
export async function pstAttachment(
  file: string,
  name: string,
  part: string,
  at?: PstLocator,
): Promise<{ name: string; contentType: string; data: Buffer }> {
  const [m, a] = part.split('.').map(Number);
  return withPst(file, name, async (pst) => {
    let item: PSTMessage | null = null;
    if (at) item = itemAtPlace(pst, at);
    else {
      let i = 0;
      for await (const found of itemsOf(pst, noTally())) {
        if (i++ === m) {
          item = found.item;
          break;
        }
      }
    }
    const found = item ? attachmentsOf(item)[a] : undefined;
    if (!item || !found) throw new Error(`"${name}" has no attachment ${part}.`);
    if (found.listed.message)
      throw new Error(`"${found.listed.name}" is an Outlook item attached whole, which the app cannot unpack.`);
    const attachment: PSTAttachment = item.getAttachment(found.n);
    const stream = attachment.fileInputStream;
    if (!stream) throw new Error(`"${found.listed.name}" in "${name}" holds no bytes to unpack.`);
    const length = stream.length.toNumber();
    if (length > IN_MEMORY_LIMIT)
      throw new Error(
        `"${found.listed.name}" is ${sizeText(length)}, larger than the ${sizeText(IN_MEMORY_LIMIT)} the app can unpack from an email.`,
      );
    const data = Buffer.alloc(length);
    if (length > 0) stream.readCompletely(data);
    return { name: found.listed.name, contentType: found.listed.contentType, data };
  });
}
