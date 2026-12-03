import { compoundStreams } from '../cfb';
import {
  type EmailAddress,
  type EmailAttachment,
  htmlToText,
  parseAddresses,
  parseEmail,
  type ParsedEmail,
} from './mime';

/**
 * Outlook messages (.msg): a compound file of MAPI properties ([MS-OXMSG]). Each property is a stream named for its
 * id and type ("__substg1.0_0037001F" is the subject, in UTF-16); dates and numbers are in a properties stream; each
 * recipient and each attachment has a folder of its own. Where the message keeps the internet headers it arrived
 * with, they are read too, for the addresses and the Date as sent.
 */

class Damaged extends Error {
  constructor(what: string) {
    super(`This .msg file is damaged or not an Outlook message (${what}).`);
  }
}

const RECIPIENT_TYPE = 0x0c15;
const ATTACH_METHOD = 0x3705;
const SUBMIT_TIME = 0x0039;
const DELIVERY_TIME = 0x0e06;

/** A FILETIME (100-nanosecond intervals since 1601) as an ISO time. */
const filetime = (lo: number, hi: number) => {
  const ms = (hi * 2 ** 32 + lo) / 10_000 - 11_644_473_600_000;
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;
};

/** The properties of one folder of the message (the message itself, a recipient, an attachment). */
function properties(streams: Map<string, Buffer>, folder: string, headerSize: number) {
  const prefix = folder ? `${folder}/` : '';
  const get = (id: number): Buffer | undefined => {
    const hex = id.toString(16).toUpperCase().padStart(4, '0');
    for (const type of ['001F', '001E', '0102']) {
      const b = streams.get(`${prefix}__substg1.0_${hex}${type}`);
      if (b) return Object.assign(b, { mapiType: type });
    }
    return undefined;
  };
  const text = (id: number): string | undefined => {
    const b = get(id) as (Buffer & { mapiType?: string }) | undefined;
    if (!b) return undefined;
    const s = b.mapiType === '001F' ? b.toString('utf16le') : b.mapiType === '001E' ? b.toString('latin1') : undefined;
    return s?.replace(/\0+$/, '');
  };
  // Fixed-size values (numbers, times) are 16-byte entries in the properties stream, after its header.
  const fixed = new Map<number, Buffer>();
  const props = streams.get(`${prefix}__properties_version1.0`);
  if (props)
    for (let at = headerSize; at + 16 <= props.length; at += 16)
      fixed.set(props.readUInt16LE(at + 2), props.subarray(at + 8, at + 16));
  const int = (id: number) => fixed.get(id)?.readUInt32LE(0);
  const time = (id: number) => {
    const v = fixed.get(id);
    return v ? filetime(v.readUInt32LE(0), v.readUInt32LE(4)) : undefined;
  };
  return { get, text, int, time };
}

/** The folders directly in a folder whose names start so ("__recip_version1.0_#00000000"), in order. */
const folders = (streams: Map<string, Buffer>, start: string) =>
  [...new Set([...streams.keys()].filter((k) => k.startsWith(start)).map((k) => k.split('/')[0]))].sort();

export function parseMsg(bytes: Buffer): ParsedEmail {
  const streams = compoundStreams(bytes, (what) => new Damaged(what), { paths: true });
  if (![...streams.keys()].some((k) => k.startsWith('__substg1.0_'))) throw new Damaged('no message properties');
  const msg = properties(streams, '', 32);

  // The internet headers it arrived with, if Outlook kept them: the addresses and Date as sent.
  const transport = msg.text(0x007d);
  const sent = transport
    ? parseEmail(Buffer.from(`${transport.replace(/\r?\n\r?\n[^]*$/, '')}\r\n\r\n`, 'utf8'))
    : null;

  const recipients: { type: number; address: EmailAddress }[] = folders(streams, '__recip_version1.0_').map((f) => {
    const r = properties(streams, f, 8);
    const name = r.text(0x3001);
    const address = r.text(0x39fe) ?? r.text(0x3003);
    return {
      type: r.int(RECIPIENT_TYPE) ?? 1,
      address: {
        ...(name ? { name } : {}),
        // An Exchange address (/O=…/CN=…) is no use to a reader; the SMTP address is.
        ...(address && address.includes('@') ? { address } : {}),
      },
    };
  });
  const listed = (type: number, display: number) => {
    const found = recipients.filter((r) => r.type === type).map((r) => r.address);
    return found.length ? found : parseAddresses(msg.text(display)?.replace(/;/g, ','));
  };

  const attachments: EmailAttachment[] = folders(streams, '__attach_version1.0_').flatMap((f): EmailAttachment[] => {
    const a = properties(streams, f, 8);
    const name = a.text(0x3707) ?? a.text(0x3704) ?? a.text(0x3001) ?? 'attachment';
    const data = a.get(0x3701);
    const method = a.int(ATTACH_METHOD);
    // An Outlook item attached whole (method 5) is a folder of its own; it is listed but not unpacked.
    if (!data || method === 5) {
      return method === 5
        ? [{ name: `${name}.msg`, contentType: 'application/vnd.ms-outlook', data: Buffer.alloc(0), message: true }]
        : [];
    }
    const contentId = a.text(0x3712);
    return [
      {
        name,
        contentType: a.text(0x370e) ?? 'application/octet-stream',
        data: Buffer.from(data),
        ...(contentId ? { inline: true } : {}),
      },
    ];
  });

  const senderName = msg.text(0x0c1a) ?? msg.text(0x0042);
  const senderAddress = msg.text(0x5d01) ?? msg.text(0x0c1f) ?? msg.text(0x0065);
  const from = sent?.from.length
    ? sent.from
    : senderName || senderAddress
      ? [
          {
            ...(senderName ? { name: senderName } : {}),
            ...(senderAddress?.includes('@') ? { address: senderAddress } : {}),
          },
        ]
      : [];
  const plain = msg.text(0x1000);
  const htmlBytes = msg.get(0x1013);
  const html = htmlBytes
    ? (htmlBytes as Buffer & { mapiType?: string }).mapiType === '001F'
      ? htmlBytes.toString('utf16le')
      : htmlBytes.toString('utf8')
    : undefined;
  const date = sent?.date ?? msg.time(SUBMIT_TIME) ?? msg.time(DELIVERY_TIME);
  const subject = msg.text(0x0037) ?? sent?.subject;
  const messageId = msg.text(0x1035) ?? sent?.messageId;
  const inReplyTo = msg.text(0x1042) ?? sent?.inReplyTo;
  return {
    from,
    to: sent?.to.length ? sent.to : listed(1, 0x0e04),
    cc: sent?.cc.length ? sent.cc : listed(2, 0x0e03),
    bcc: listed(3, 0x0e02),
    replyTo: sent?.replyTo ?? [],
    ...(sent?.dateText ? { dateText: sent.dateText } : date ? { dateText: date } : {}),
    ...(date ? { date } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(messageId ? { messageId } : {}),
    ...(inReplyTo ? { inReplyTo } : {}),
    references: sent?.references ?? [],
    body: plain?.trim() ? plain.replace(/\r\n?/g, '\n').trim() : html ? htmlToText(html) : '',
    ...(!plain?.trim() && html ? { fromHtml: true } : {}),
    attachments,
    headers: sent?.headers ?? [],
  };
}
