import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

export function atomicWrite(file: string, data: string | Buffer, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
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
