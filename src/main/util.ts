import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { errorText } from '../shared/text';

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Escapes text for HTML text and attribute values. */
export function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function now(): string {
  return new Date().toISOString();
}

type ReviewStatus = 'proposed' | 'confirmed' | 'rejected';

/** A reviewer's decision set on a record: its status, and who decided it and when, or nobody once it is proposed again. */
export function stampReview(
  record: { status: ReviewStatus; reviewedBy?: string | null; reviewedAt?: string | null },
  status: ReviewStatus,
  memberId: string,
  at: string = now(),
): void {
  record.status = status;
  record.reviewedBy = status === 'proposed' ? null : memberId;
  record.reviewedAt = status === 'proposed' ? null : at;
}

/** The named fields that differ between two versions of a record, each with what it was and what it is now. */
export function changedFields(
  before: object,
  after: object,
  keys: readonly string[],
): Record<string, { from: unknown; to: unknown }> {
  const was = before as Record<string, unknown>;
  const is = after as Record<string, unknown>;
  const changed: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of keys) {
    if (JSON.stringify(was[key] ?? null) !== JSON.stringify(is[key] ?? null))
      changed[key] = { from: was[key] ?? null, to: is[key] ?? null };
  }
  return changed;
}

/**
 * Rows as CSV: a field quoted when it holds a comma, a quote mark or a line break, lines ended as spreadsheet
 * programs expect, and a byte-order mark first so that they read it as UTF-8.
 */
export function csv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** JSON with object keys sorted at every level, so the same value always hashes the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as object).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}

/** Writes beside `file` and renames into place, so a failure leaves no half-written file; the temporary file is removed. */
function writeThenRename(file: string, data: string | Buffer, mode?: number): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, data, mode ? { mode } : undefined);
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // Nothing was written, or it is not ours to remove.
    }
    throw err;
  }
}

export function atomicWrite(file: string, data: string | Buffer, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeThenRename(file, data, mode);
}

/** A suggested file name from free text: letters, digits, dots and dashes kept, the rest underscores, 100 at most. */
export const fileNameBase = (text: string): string => text.replace(/[^\w.-]+/g, '_').slice(0, 100);

/**
 * Saves a file a person chose the place of: an export, a copy, a table. The bytes go to a temporary file beside it and
 * are renamed into place, so a disk that fills up or a folder that stops being writable leaves no half-written file
 * and leaves an earlier file of the same name as it was. A failure is told in a sentence a person can act on, in place
 * of the operating system's code and path.
 */
export function saveChosenFile(file: string, data: string | Buffer): void {
  try {
    writeThenRename(file, data);
  } catch (err) {
    const name = path.basename(file);
    const why: Record<string, string> = {
      EACCES: 'This app is not allowed to write in that folder.',
      EPERM: 'This app is not allowed to write in that folder.',
      EROFS: 'That folder is on a disk that cannot be written to.',
      ENOSPC: 'There is not enough room on that disk.',
      EDQUOT: 'There is not enough room on that disk.',
      ENOENT: 'That folder no longer exists.',
      ENAMETOOLONG: 'The file name is too long.',
      EISDIR: 'There is a folder with that name.',
    };
    const reason = why[(err as NodeJS.ErrnoException).code ?? ''];
    throw new Error(
      reason
        ? `"${name}" was not saved. ${reason} Choose another place.`
        : `"${name}" was not saved: ${errorText(err)}`,
      { cause: err },
    );
  }
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}… [${text.length - max} more chars]`;
}

/** A column's letters in a spreadsheet: 0 is A, 25 is Z, 26 is AA. */
export function columnName(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * A number of bytes as a person reads it. The default "limit" style trims a decimal only when there is one ("200 MB",
 * "1.5 GB"), which suits the acquisition limits. The "listing" style is the fixed shape of an archive or attachment
 * listing ("812 bytes", "14 KB" whole, "2.3 MB" with a decimal); it is kept apart because those lines are written into
 * text that is read, and hashed, as it stands.
 */
export function sizeText(bytes: number, style: 'limit' | 'listing' = 'limit'): string {
  if (style === 'listing') {
    return bytes < 1024
      ? `${bytes} bytes`
      : bytes < 1024 * 1024
        ? `${Math.round(bytes / 1024)} KB`
        : bytes < 1024 * 1024 * 1024
          ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
          : `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  }
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u += 1;
  }
  return `${u === 0 ? n : Number(n.toFixed(1))} ${units[u]}`;
}
