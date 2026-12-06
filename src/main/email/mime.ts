/**
 * Internet email (RFC 5322 with MIME): a message as the .eml file and a mailbox hold it, read into its headers, the
 * text of its body and its attachments. Header words in other character sets (RFC 2047) and encoded file names
 * (RFC 2231) are decoded; bodies are decoded from base64 and quoted-printable and from their character set. A plain
 * text body is preferred; where there is only HTML, its text is taken as a reader would see it.
 */

export interface EmailAddress {
  name?: string;
  address?: string;
}

export interface EmailAttachment {
  name: string;
  contentType: string;
  data: Buffer;
  /** Shown in the body (a picture in an HTML email) rather than attached. */
  inline?: boolean;
  /** A message attached whole (forwarded as an attachment). */
  message?: boolean;
}

export interface ParsedEmail {
  from: EmailAddress[];
  to: EmailAddress[];
  cc: EmailAddress[];
  bcc: EmailAddress[];
  replyTo: EmailAddress[];
  /** The Date header as written, and as an ISO time when it can be read. */
  dateText?: string;
  date?: string;
  subject?: string;
  messageId?: string;
  inReplyTo?: string;
  references: string[];
  /** The body's text: the plain-text part, or the text of the HTML part when there is no plain one. */
  body: string;
  /** The body was taken from HTML. */
  fromHtml?: boolean;
  attachments: EmailAttachment[];
  /** Every header, in order, unfolded and decoded. */
  headers: [string, string][];
}

// ---------- Character sets and encodings ----------

const CHARSET_ALIASES: Record<string, string> = {
  'us-ascii': 'utf-8',
  ascii: 'utf-8',
  'iso-8859-8-i': 'iso-8859-8',
  'ks_c_5601-1987': 'euc-kr',
  'x-mac-roman': 'macintosh',
  unicode: 'utf-16le',
};

/** Bytes in a named character set as text; UTF-8 (then Windows-1252) when the name is not known. */
export function decodeCharset(bytes: Buffer, charset = 'utf-8'): string {
  const name = CHARSET_ALIASES[charset.trim().toLowerCase()] ?? charset.trim().toLowerCase();
  try {
    return new TextDecoder(name || 'utf-8').decode(bytes);
  } catch {
    return strictUtf8(bytes) ?? new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Bytes as text if they are valid UTF-8, or null. */
function strictUtf8(bytes: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** A hexadecimal digit's value from its character code, or -1. */
const hexDigit = (code: number) =>
  code >= 48 && code <= 57 ? code - 48 : (code | 32) >= 97 && (code | 32) <= 102 ? (code | 32) - 87 : -1;

/**
 * Text with each escape in it (`mark`, then two hexadecimal digits) as the byte it stands for. Every other character
 * is its own byte where it has one (below `single`: 256 for text read as Latin-1, 128 for ASCII), or its UTF-8.
 */
function unescapeHex(text: string, mark: string, single: number): Buffer {
  const escape = mark.charCodeAt(0);
  // A character is one byte unless it has none of its own, and then at most three.
  const wide = single === 256 ? /[^\x00-\xff]/ : /[^\x00-\x7f]/;
  const out = Buffer.allocUnsafe(wide.test(text) ? text.length * 3 : text.length);
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const high = code === escape ? hexDigit(text.charCodeAt(i + 1)) : -1;
    const low = high < 0 ? -1 : hexDigit(text.charCodeAt(i + 2));
    if (low >= 0) {
      out[n++] = high * 16 + low;
      i += 2;
    } else if (code < single) out[n++] = code;
    else n += out.write(text[i], n, 'utf8');
  }
  return out.subarray(0, n);
}

export function decodeQuotedPrintable(text: string): Buffer {
  return unescapeHex(text.replace(/=\r?\n/g, ''), '=', 256);
}

/** Header words written in another character set: =?charset?B?…?= and =?charset?Q?…?=. */
export function decodeWords(value: string): string {
  return value
    .replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?)/g, '$1')
    .replace(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g, (_m, charset: string, enc: string, text: string) => {
      const bytes =
        enc.toUpperCase() === 'B' ? Buffer.from(text, 'base64') : decodeQuotedPrintable(text.replace(/_/g, ' '));
      return decodeCharset(bytes, charset.split('*')[0]);
    });
}

// ---------- Headers ----------

/** Headers, unfolded, and where the body starts. */
function splitHeaders(raw: string): { headers: [string, string][]; body: string } {
  const end = raw.search(/\r?\n\r?\n/);
  const head = end < 0 ? raw : raw.slice(0, end);
  const body = end < 0 ? '' : raw.slice(end).replace(/^\r?\n\r?\n/, '');
  const headers: [string, string][] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1][1] += ` ${line.trim()}`;
    else {
      const colon = line.indexOf(':');
      if (colon > 0) headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
    }
  }
  return { headers, body };
}

const header = (headers: [string, string][], name: string) =>
  headers.find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];

/** A header's value and its parameters: `text/plain; charset="utf-8"`, with RFC 2231 names put together. */
export function parseParams(value: string): { value: string; params: Record<string, string> } {
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of value) {
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  const continued: Record<string, { n: number; v: string; encoded: boolean }[]> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq < 0) continue;
    const key = p.slice(0, eq).trim().toLowerCase();
    let v = p.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1');
    const m = /^(.+?)\*(\d+)(\*?)$/.exec(key);
    if (m) (continued[m[1]] ??= []).push({ n: Number(m[2]), v, encoded: m[3] === '*' });
    else if (key.endsWith('*')) params[key.slice(0, -1)] = rfc2231(v, true);
    else params[key] = decodeWords(v);
  }
  for (const [key, list] of Object.entries(continued)) {
    list.sort((a, b) => a.n - b.n);
    const encoded = list[0]?.encoded;
    params[key] = rfc2231(list.map((x) => x.v).join(''), encoded);
  }
  return { value: parts[0].trim().toLowerCase(), params };
}

/** An RFC 2231 value: charset'language'percent-encoded. */
function rfc2231(v: string, encoded: boolean): string {
  if (!encoded) return decodeWords(v);
  const m = /^([^']*)'[^']*'(.*)$/.exec(v);
  const charset = m?.[1] || 'utf-8';
  return decodeCharset(unescapeHex(m ? m[2] : v, '%', 128), charset);
}

/** A list of addresses: `"Smith, J." <j@acme.com>, k@acme.com, Team: a@x.com, b@x.com;`. */
export function parseAddresses(value: string | undefined): EmailAddress[] {
  if (!value) return [];
  const out: EmailAddress[] = [];
  let cur = '';
  let quoted = false;
  let angle = 0;
  const flush = () => {
    const raw = cur
      .trim()
      .replace(/^[^:<"]*:\s*/, (m) => (/@/.test(m) ? m : ''))
      .replace(/;$/, '');
    cur = '';
    if (!raw) return;
    const m = /^(.*?)<([^>]*)>/.exec(raw);
    if (m) {
      const name = decodeWords(
        m[1]
          .trim()
          .replace(/^"(.*)"$/, '$1')
          .replace(/\\(.)/g, '$1'),
      );
      out.push({ ...(name ? { name } : {}), ...(m[2].trim() ? { address: m[2].trim() } : {}) });
    } else if (/@/.test(raw)) {
      const name = /\(([^)]*)\)/.exec(raw)?.[1];
      out.push({ address: raw.replace(/\([^)]*\)/, '').trim(), ...(name ? { name: decodeWords(name) } : {}) });
    } else out.push({ name: decodeWords(raw.replace(/^"(.*)"$/, '$1')) });
  };
  for (const ch of value) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === '<') angle++;
    if (!quoted && ch === '>') angle = Math.max(0, angle - 1);
    if (!quoted && !angle && (ch === ',' || ch === ';')) flush();
    else cur += ch;
  }
  flush();
  return out;
}

export const addressText = (a: EmailAddress) =>
  a.name && a.address ? `${a.name} <${a.address}>` : (a.address ?? a.name ?? '');

// ---------- HTML ----------

const NAMED: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  sect: '§',
  para: '¶',
  middot: '·',
  bull: '•',
  deg: '°',
  times: '×',
  divide: '÷',
  shy: '',
  zwnj: '',
  zwj: '',
};
const decodeHtmlEntities = (s: string) =>
  s.replace(/&(#x[0-9A-Fa-f]+|#\d+|[A-Za-z]+);/g, (m, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : (NAMED[e] ?? NAMED[e.toLowerCase()] ?? m),
  );

/** The text of HTML as a reader sees it: paragraphs and line breaks kept, table cells apart, nothing hidden kept. */
export function htmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<!--[^]*?-->/g, '')
      .replace(/<(head|style|script|title|xml)\b[^]*?<\/\1\s*>/gi, '')
      .replace(/<br\b[^>]*>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table|pre)\s*>/gi, '\n')
      .replace(/<(p|div|tr|li|h[1-6]|blockquote|table|pre|hr)\b[^>]*>/gi, '\n')
      .replace(/<\/t[dh]\s*>/gi, '\t')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r/g, '')
    .replace(/[ \t\xa0]+\n/g, '\n')
    .replace(/\n[ \t\xa0]+/g, '\n')
    .replace(/[ \xa0]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------- Parts ----------

function decodeBody(body: string, encoding: string | undefined): Buffer {
  const enc = (encoding ?? '').trim().toLowerCase();
  if (enc === 'base64') return Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') return decodeQuotedPrintable(body);
  return Buffer.from(body, 'latin1');
}

interface Collected {
  plain: string[];
  html: string[];
  attachments: EmailAttachment[];
}

/** Read the parts of a message (or of one part), collecting body text and attachments. */
function walk(headers: [string, string][], body: string, into: Collected, depth = 0): void {
  const type = parseParams(header(headers, 'Content-Type') ?? 'text/plain');
  const disposition = parseParams(header(headers, 'Content-Disposition') ?? '');
  const encoding = header(headers, 'Content-Transfer-Encoding');
  const name = disposition.params.filename ?? type.params.name;
  if (type.value.startsWith('multipart/') && type.params.boundary && depth < 20) {
    const b = type.params.boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pieces = body.split(new RegExp(`^--${b}(?:--)?[ \\t]*\\r?$`, 'm'));
    // The first piece is the preamble; after the closing boundary comes the epilogue.
    const closing = body.search(new RegExp(`^--${b}--`, 'm'));
    let offset = pieces[0].length;
    for (const piece of pieces.slice(1)) {
      const at = body.indexOf(piece, offset);
      offset = at + piece.length;
      if (closing >= 0 && at > closing) break;
      const part = splitHeaders(piece.replace(/^\r?\n/, ''));
      if (part.headers.length === 0 && !part.body.trim()) continue;
      walk(part.headers, part.body, into, depth + 1);
    }
    return;
  }
  const data = decodeBody(body, encoding);
  if (type.value === 'message/rfc822' || type.value === 'message/global') {
    into.attachments.push({
      // Named after its subject when it has no file name; read only then, as that reads the whole message.
      name:
        name ?? `${(parseEmail(data).subject ?? 'Attached message').replace(/[\\/:*?"<>|]/g, '_').slice(0, 100)}.eml`,
      contentType: 'message/rfc822',
      data,
      message: true,
    });
    return;
  }
  const isText = type.value === 'text/plain' || type.value === 'text/html' || type.value === '';
  if (isText && disposition.value !== 'attachment' && !(name && disposition.value !== 'inline')) {
    const text = decodeCharset(data, type.params.charset);
    if (type.value === 'text/html') into.html.push(text);
    else into.plain.push(text);
    return;
  }
  into.attachments.push({
    name:
      name ??
      `attachment-${into.attachments.length + 1}${type.value.includes('/') ? `.${type.value.split('/')[1].split('+')[0]}` : ''}`,
    contentType: type.value || 'application/octet-stream',
    data,
    ...(disposition.value === 'inline' || (!disposition.value && header(headers, 'Content-ID'))
      ? { inline: true }
      : {}),
  });
}

/**
 * The internet headers Outlook kept for a message, read as a message of their own: the addresses and Date as sent.
 * They are cut at the first blank line and closed with one, so a body stored after them is not read as part of them.
 */
export function parseTransportHeaders(transport: string): ParsedEmail {
  return parseEmail(Buffer.from(`${transport.replace(/\r?\n\r?\n[^]*$/, '')}\r\n\r\n`, 'utf8'));
}

/** A message from its bytes, or from its bytes already read as Latin-1 text (a message of a mailbox). */
export function parseEmail(message: Buffer | string): ParsedEmail {
  // Read as Latin-1 so every byte survives; each part is decoded from its own character set.
  const raw = typeof message === 'string' ? message : message.toString('latin1');
  const { headers: rawHeaders, body } = splitHeaders(raw);
  // Header values may carry 8-bit UTF-8 without encoded words (RFC 6532); one that is not UTF-8 is kept as it is.
  const headers = rawHeaders.map(([n, v]): [string, string] => [n, strictUtf8(Buffer.from(v, 'latin1')) ?? v]);
  const into: Collected = { plain: [], html: [], attachments: [] };
  walk(headers, body, into);
  const plain = into.plain.join('\n').replace(/\r\n?/g, '\n').trim();
  const fromHtml = !plain && into.html.length > 0;
  const dateText = header(headers, 'Date');
  const parsed = dateText ? Date.parse(dateText.replace(/\s*\([^)]*\)\s*$/, '')) : NaN;
  const ids = (v: string | undefined) => (v ? (v.match(/<[^>]+>/g) ?? []) : []);
  return {
    from: parseAddresses(header(headers, 'From')),
    to: parseAddresses(header(headers, 'To')),
    cc: parseAddresses(header(headers, 'Cc')),
    bcc: parseAddresses(header(headers, 'Bcc')),
    replyTo: parseAddresses(header(headers, 'Reply-To')),
    ...(dateText ? { dateText } : {}),
    ...(Number.isFinite(parsed) ? { date: new Date(parsed).toISOString() } : {}),
    ...(header(headers, 'Subject') !== undefined ? { subject: decodeWords(header(headers, 'Subject')!) } : {}),
    ...(header(headers, 'Message-ID')
      ? { messageId: ids(header(headers, 'Message-ID'))[0] ?? header(headers, 'Message-ID') }
      : {}),
    ...(header(headers, 'In-Reply-To') ? { inReplyTo: ids(header(headers, 'In-Reply-To'))[0] } : {}),
    references: ids(header(headers, 'References')),
    body: fromHtml ? htmlToText(into.html.join('\n')) : plain,
    ...(fromHtml ? { fromHtml: true } : {}),
    attachments: into.attachments,
    headers: headers.map(([n, v]) => [n, decodeWords(v)]),
  };
}
