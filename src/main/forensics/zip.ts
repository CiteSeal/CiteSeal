import zlib from 'node:zlib';
import { IN_MEMORY_LIMIT } from '../connectors/types';
import { errorText } from '../../shared/text';

/**
 * ZIP archives read as documents: what an archive holds, read from its central directory, and each file in it unpacked
 * byte for byte, one at a time, so the app can keep it as a document of its own.
 *
 * An archive is treated as hostile. Nothing is unpacked before its sizes have been read from the central directory and
 * checked against the limits below, each file is inflated on its own and never past the size the archive states for it,
 * and every file is checked against the checksum the archive records. A path inside an archive is only ever a label:
 * nothing here writes a file anywhere, and `entryName` makes the label safe to show and to use as a record's name.
 *
 * Only the ".zip" extension is an archive. Word documents, workbooks and other Office files are ZIP containers too,
 * and keep their own readers.
 */

/** The reader that unpacks archives, as the audit log and the records name it. */
export const ZIP_ENGINE = 'CiteSeal ZIP reader 1';

/** The kinds of file read as archives. */
export const ARCHIVE_EXT = new Set(['.zip']);

/** The most files unpacked from one archive; the rest are listed as not unpacked. */
export const MAX_ARCHIVE_FILES = 5000;

/** The most bytes unpacked from one archive, all its files together (2 GB), so an archive cannot fill the disk. */
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;

/** The largest file unpacked from an archive: the same as the largest file the app acquires from a folder. */
export const MAX_ENTRY_BYTES = IN_MEMORY_LIMIT;

/**
 * How deep archives inside archives are unpacked: an archive in a folder is 1, an archive inside it 2. The files of an
 * archive deeper than this are listed but not unpacked.
 */
export const MAX_ARCHIVE_DEPTH = 3;

/** How many entries one page of an archive's listing holds. */
const LISTING_PAGE = 400;

/** One file or folder as the archive's central directory describes it. */
export interface ZipEntry {
  /** Its path inside the archive, as the archive gives it (decoded to text): the key it is found by again. */
  path: string;
  /** Its size unpacked, as the archive states it. */
  size: number;
  /** Its size as stored in the archive. */
  packed: number;
  /** How it is compressed: 0 stored, 8 deflated; anything else is not unpacked. */
  method: number;
  /** The CRC-32 the archive records for its unpacked bytes. */
  crc: number;
  /** Protected by a password. */
  encrypted: boolean;
  /** A folder, not a file. */
  folder: boolean;
  /** When it was last changed, as the archive records it: in the time of the computer that made the archive. */
  modified: string | null;
  /** Where its local header starts in the archive. */
  offset: number;
}

/** An entry of an archive as it is listed: why it is not unpacked, when it is not. */
export interface ListedEntry extends ZipEntry {
  /** Where its stored bytes start, once its local header has been read. */
  dataStart?: number;
  /** Why it is not unpacked; absent for one that is. */
  skip?: string;
}

/** The bytes are not a ZIP archive, or its directory is damaged. */
export class NotAnArchive extends Error {}

/** Whether the bytes start as a ZIP archive does: a file's local header, or the end of an empty archive. */
export function looksLikeZip(bytes: Buffer): boolean {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  return (bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6);
}

/** Code page 437, the old DOS character set ZIP names were written in when not flagged as UTF-8: bytes 128 to 255. */
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

/**
 * A name as the archive stores it, as text: UTF-8 when the archive says so, or when it reads as UTF-8 (many tools write
 * it without saying), else code page 437.
 */
function decodeName(raw: Buffer, utf8: boolean): string {
  if (utf8 || raw.every((b) => b < 0x80)) return raw.toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return [...raw].map((b) => (b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80])).join('');
  }
}

/** A 64-bit size or offset, refused when it is past what a number holds exactly (no real archive here comes close). */
function readU64(bytes: Buffer, at: number): number {
  const n = bytes.readBigUInt64LE(at);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new NotAnArchive('The archive states a size too large to be real.');
  return Number(n);
}

/** A DOS date and time as "2024-03-01 14:22:10", or null when it is not a real date. */
function dosTime(date: number, time: number): string | null {
  const y = 1980 + (date >> 9);
  const mo = (date >> 5) & 0x0f;
  const d = date & 0x1f;
  const h = time >> 11;
  const mi = (time >> 5) & 0x3f;
  const s = (time & 0x1f) * 2;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${y}-${two(mo)}-${two(d)} ${two(h)}:${two(mi)}:${two(s)}`;
}

/**
 * Every entry of an archive, in the order its central directory lists them. Throws `NotAnArchive` when the bytes are
 * not a ZIP archive, it is split across several files, or its directory is damaged.
 */
export function zipEntries(bytes: Buffer): ZipEntry[] {
  if (!looksLikeZip(bytes)) throw new NotAnArchive('This file is named as a ZIP archive but is not one.');
  // The end of the central directory: its fixed part is 22 bytes, after which comes a comment of up to 65,535.
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) <= bytes.length) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new NotAnArchive('The archive is damaged: the end of its list of files is missing.');
  if (bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0)
    throw new NotAnArchive('The archive is split across several files, which the app does not read.');
  let count = bytes.readUInt16LE(end + 10);
  let dirSize = bytes.readUInt32LE(end + 12);
  let dirAt = bytes.readUInt32LE(end + 16);
  // ZIP64: the counts and places that do not fit are in a record of their own, found through a locator just before.
  if (count === 0xffff || dirSize === 0xffffffff || dirAt === 0xffffffff) {
    const locator = end - 20;
    if (locator < 0 || bytes.readUInt32LE(locator) !== 0x07064b50)
      throw new NotAnArchive('The archive is damaged: the end of its list of files is missing.');
    const at = readU64(bytes, locator + 8);
    if (at + 56 > bytes.length || bytes.readUInt32LE(at) !== 0x06064b50)
      throw new NotAnArchive('The archive is damaged: the end of its list of files is missing.');
    count = readU64(bytes, at + 32);
    dirSize = readU64(bytes, at + 40);
    dirAt = readU64(bytes, at + 48);
  }
  if (dirAt + dirSize > bytes.length)
    throw new NotAnArchive('The archive is damaged: its list of files runs past its end.');
  const entries: ZipEntry[] = [];
  let at = dirAt;
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== 0x02014b50)
      throw new NotAnArchive('The archive is damaged: its list of files is cut short.');
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const time = bytes.readUInt16LE(at + 12);
    const date = bytes.readUInt16LE(at + 14);
    const crc = bytes.readUInt32LE(at + 16);
    let packed = bytes.readUInt32LE(at + 20);
    let size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const external = bytes.readUInt32LE(at + 38);
    let offset = bytes.readUInt32LE(at + 42);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > bytes.length) throw new NotAnArchive('The archive is damaged: its list of files is cut short.');
    const path = decodeName(bytes.subarray(at + 46, at + 46 + nameLength), (flags & 0x800) !== 0);
    // ZIP64 sizes and offset, each present only when its field above is full.
    for (let x = at + 46 + nameLength; x + 4 <= at + 46 + nameLength + extraLength;) {
      const id = bytes.readUInt16LE(x);
      const length = bytes.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let y = x + 4;
        const take = () => {
          if (y + 8 > x + 4 + length) throw new NotAnArchive('The archive is damaged: a file’s sizes are cut short.');
          const n = readU64(bytes, y);
          y += 8;
          return n;
        };
        if (size === 0xffffffff) size = take();
        if (packed === 0xffffffff) packed = take();
        if (offset === 0xffffffff) offset = take();
      }
      x += 4 + length;
    }
    const folder = /[/\\]$/.test(path) || ((external & 0x10) !== 0 && size === 0 && packed === 0);
    entries.push({
      path,
      size,
      packed,
      method,
      crc,
      // Bit 0 of the flags; method 99 is WinZip's AES, which always is.
      encrypted: (flags & 0x1) !== 0 || method === 99,
      folder,
      modified: dosTime(date, time),
      offset,
    });
    at = next;
  }
  return entries;
}

/** Files a Mac adds when it makes an archive: its resource forks and folder settings, never a document. */
export function isClutter(path: string): boolean {
  const parts = path.split(/[/\\]/);
  return parts.includes('__MACOSX') || parts.at(-1) === '.DS_Store';
}

/**
 * The name a file in an archive is recorded under: its path inside the archive, made safe to show and to use as a
 * name. Folders are kept as "/"; characters no file system takes, control characters, and the "." and ".." of a path
 * that would climb out of the archive are not. Never empty.
 */
export function entryName(path: string, fallback = 'file'): string {
  const parts = path
    .split(/[/\\]+/)
    .map((p) =>
      p
        .replace(/[:*?"<>|\u0000-\u001f\u007f]/g, '_')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((p) => p !== '' && p !== '.' && p !== '..');
  return parts.join('/').slice(-240) || fallback;
}

/** A size in words: "812 bytes", "14 KB", "2.3 MB". */
export function sizeText(n: number): string {
  return n < 1024
    ? `${n} bytes`
    : n < 1024 * 1024
      ? `${Math.round(n / 1024)} KB`
      : n < 1024 * 1024 * 1024
        ? `${(n / 1024 / 1024).toFixed(1)} MB`
        : `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * The files of an archive, each with why it is not unpacked when it is not, in the archive's order; folders are left
 * out. `depth` is how deep the archive is (1 for one in a folder). Only the central directory and each file's local
 * header are read: nothing is unpacked here.
 */
export function planArchive(bytes: Buffer, depth = 1): ListedEntry[] {
  const files = zipEntries(bytes).filter((e) => !e.folder);
  const out: ListedEntry[] = [];
  const seen = new Set<string>();
  let unpacked = 0;
  let total = 0;
  for (const e of files) {
    const listed: ListedEntry = { ...e };
    out.push(listed);
    const skip = (why: string) => {
      listed.skip = why;
    };
    if (depth > MAX_ARCHIVE_DEPTH) {
      skip(
        `the archive is inside ${depth - 1} others, one in another; the app unpacks archives ${MAX_ARCHIVE_DEPTH} deep at most`,
      );
      continue;
    }
    if (isClutter(e.path)) {
      skip('clutter a Mac adds to an archive (a resource fork or folder settings), not a document');
      continue;
    }
    if (seen.has(e.path)) {
      skip('another file earlier in the archive has the same path');
      continue;
    }
    seen.add(e.path);
    if (e.encrypted) {
      skip('protected by a password');
      continue;
    }
    if (e.method !== 0 && e.method !== 8) {
      skip(`compressed in a way the app cannot unpack (method ${e.method})`);
      continue;
    }
    if (e.size > MAX_ENTRY_BYTES) {
      skip(`larger than ${sizeText(MAX_ENTRY_BYTES)}, the most the app reads of one file`);
      continue;
    }
    if (unpacked >= MAX_ARCHIVE_FILES) {
      skip(`past the first ${count(MAX_ARCHIVE_FILES, 'file', 'files')}, the most the app unpacks from one archive`);
      continue;
    }
    if (total + e.size > MAX_ARCHIVE_BYTES) {
      skip(`it would take what is unpacked from this archive past ${sizeText(MAX_ARCHIVE_BYTES)}`);
      continue;
    }
    // The local header says where its bytes start; they must lie within the archive.
    const at = e.offset;
    if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== 0x04034b50) {
      skip('damaged: the archive does not hold it where its list of files says');
      continue;
    }
    const dataStart = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
    if (dataStart + e.packed > bytes.length) {
      skip('damaged: its data runs past the end of the archive');
      continue;
    }
    listed.dataStart = dataStart;
    unpacked += 1;
    total += e.size;
  }
  // Two files whose stored bytes overlap: the way a "zip bomb" multiplies a little data into a great deal. The later
  // of each such pair is not unpacked.
  const placed = out.filter((e) => e.dataStart !== undefined).sort((a, b) => a.offset - b.offset);
  let reach = 0;
  for (const e of placed) {
    if (e.offset < reach) {
      e.skip = 'its data overlaps another file’s, a sign of a damaged or hostile archive';
      delete e.dataStart;
      continue;
    }
    reach = e.dataStart! + e.packed;
  }
  return out;
}

/**
 * One file of an archive unpacked: its bytes, never more than the size the archive states, checked against the size
 * and the CRC-32 the archive records. Throws, saying why in words fit for the listing, when it cannot be.
 */
export function inflateEntry(bytes: Buffer, e: ListedEntry): Buffer {
  if (e.dataStart === undefined) throw new Error(e.skip ?? 'it is not one the app unpacks');
  const stored = bytes.subarray(e.dataStart, e.dataStart + e.packed);
  let out: Buffer;
  if (e.method === 0) out = Buffer.from(stored);
  else {
    try {
      out = zlib.inflateRawSync(stored, { maxOutputLength: Math.max(1, e.size) });
    } catch (err) {
      if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE')
        throw new Error('it unpacks to more than the size the archive states for it', { cause: err });
      throw new Error('damaged: its compressed data cannot be unpacked', { cause: err });
    }
  }
  if (out.length !== e.size) throw new Error('damaged: it unpacks to a different size than the archive states');
  if (zlib.crc32(out) !== e.crc)
    throw new Error('damaged: its contents do not match the checksum the archive records for it');
  return out;
}

/**
 * One file of an archive found by its path and unpacked, under the same limits it was first unpacked with: the way a
 * file unpacked before is taken from its archive again. Throws when it is not there or is not one the app unpacks.
 */
export function unpackByPath(bytes: Buffer, path: string, depth = 1): Buffer {
  const e = planArchive(bytes, depth).find((x) => x.path === path);
  if (!e) throw new Error(`The archive holds no file "${path}".`);
  if (e.skip) throw new Error(`"${path}" is not unpacked: ${e.skip}.`);
  return inflateEntry(bytes, e);
}

/**
 * Every file of an archive planned, then each that may be unpacked inflated in turn and handed to `onFile` (which keeps
 * it), one at a time so only one is held at once. A file that fails to unpack, or that `onFile` cannot keep, is listed
 * as not unpacked, with why. Returns the entries as listed.
 */
export async function unpackArchive(
  bytes: Buffer,
  depth: number,
  onFile?: (e: ListedEntry, data: Buffer) => Promise<void> | void,
): Promise<ListedEntry[]> {
  const entries = planArchive(bytes, depth);
  for (const e of entries) {
    if (e.skip) continue;
    try {
      const data = inflateEntry(bytes, e);
      await onFile?.(e, data);
    } catch (err) {
      e.skip = errorText(err).replace(/\.$/, '');
    }
  }
  return entries;
}

/**
 * An archive's listing, as the text the assistant, search and the viewer read for it: a line saying what it holds,
 * then each file in the archive's order with its size and when it was changed, and for one not unpacked, why. A long
 * listing is in pages of 400 files.
 */
export function archiveListing(name: string, entries: ListedEntry[]): string[] {
  const unpacked = entries.filter((e) => !e.skip).length;
  const head =
    entries.length === 0
      ? `ZIP archive "${name}": it holds no files.`
      : `ZIP archive "${name}": ${count(entries.length, 'file', 'files')}, ${unpacked === entries.length ? (entries.length === 1 ? 'unpacked as a document of its own' : 'each unpacked as a document of its own') : `${count(unpacked, 'unpacked as a document of its own', 'unpacked as documents of their own')}; ${count(entries.length - unpacked, 'file is', 'files are')} not, as said beside each`}.`;
  const lines = entries.map(
    (e) =>
      `${e.path} · ${sizeText(e.size)}${e.modified ? ` · ${e.modified}` : ''}${e.skip ? ` · not unpacked: ${e.skip}` : ''}`,
  );
  const pages: string[] = [];
  for (let i = 0; i < Math.max(1, lines.length); i += LISTING_PAGE) {
    const body = lines.slice(i, i + LISTING_PAGE).join('\n');
    pages.push(i === 0 ? (body ? `${head}\n\n${body}` : head) : body);
  }
  return pages;
}
