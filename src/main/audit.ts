import fs from 'node:fs';
import path from 'node:path';
import type { AuditEntry, AuditVerification } from '../shared/types';
import { canonicalJson, now, sha256Hex } from './util';

const GENESIS = '0'.repeat(64);

export interface AuditInput {
  actor: string;
  projectId: string | null;
  action: string;
  detail?: Record<string, unknown>;
}

function entryHash(e: Omit<AuditEntry, 'hash'>): string {
  return sha256Hex(canonicalJson(e));
}

/**
 * Append-only, hash-chained log. Each entry's hash covers its content and the
 * previous entry's hash, so editing, removing or reordering any line breaks
 * verification from that point on.
 */
export class AuditLog {
  private lastHash = GENESIS;
  private seq = 0;
  /** The file's size after this process last read or wrote it. A different size means another process wrote to it. */
  private size = 0;
  /** Called after each entry is durably written; used to forward entries to a workspace server. */
  onAppend: ((entry: AuditEntry) => void) | null = null;

  constructor(private readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.catchUp();
  }

  /**
   * Continues from the last entry actually in the file. Done again before each append whenever the
   * file has changed size, so two copies of the app on the same data folder keep one unbroken chain
   * instead of each numbering from where it last saw the log.
   */
  private catchUp(): void {
    const size = fs.existsSync(this.file) ? fs.statSync(this.file).size : 0;
    if (size === this.size) return;
    const last = this.lastEntry(size);
    this.lastHash = last?.hash ?? GENESIS;
    this.seq = last?.seq ?? 0;
    this.size = size;
  }

  /** The last line of the file, read from its end so a long log is not read in full. */
  private lastEntry(size: number): AuditEntry | null {
    if (size === 0) return null;
    const fd = fs.openSync(this.file, 'r');
    try {
      for (let chunk = 64 * 1024; ; chunk *= 4) {
        const start = Math.max(0, size - chunk);
        const buf = Buffer.alloc(size - start);
        fs.readSync(fd, buf, 0, buf.length, start);
        const lines = buf.toString('utf8').split('\n').filter((l) => l.trim() !== '');
        // The first line of a chunk may be cut; the last one is whole unless it is the only one and the chunk is not the file.
        if (lines.length > 1 || start === 0) return lines.length ? (JSON.parse(lines[lines.length - 1]) as AuditEntry) : null;
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  append(input: AuditInput): AuditEntry {
    this.catchUp();
    const body: Omit<AuditEntry, 'hash'> = {
      seq: this.seq + 1,
      ts: now(),
      actor: input.actor,
      projectId: input.projectId,
      action: input.action,
      detail: input.detail ?? {},
      prevHash: this.lastHash,
    };
    const entry: AuditEntry = { ...body, hash: entryHash(body) };
    const line = `${JSON.stringify(entry)}\n`;
    fs.appendFileSync(this.file, line);
    this.size += Buffer.byteLength(line);
    this.seq = entry.seq;
    this.lastHash = entry.hash;
    this.onAppend?.(entry);
    return entry;
  }

  readAll(): AuditEntry[] {
    if (!fs.existsSync(this.file)) return [];
    return fs
      .readFileSync(this.file, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as AuditEntry);
  }

  /** Newest first. */
  list(projectId: string | null, limit: number): AuditEntry[] {
    const all = this.readAll();
    const filtered = projectId ? all.filter((e) => e.projectId === projectId) : all;
    return filtered.slice(-limit).reverse();
  }

  verify(): AuditVerification {
    let entries: AuditEntry[];
    try {
      entries = this.readAll();
    } catch {
      return { ok: false, count: 0, reason: 'The log contains a line that is not valid JSON.' };
    }
    let prev = GENESIS;
    let seq = 0;
    for (const entry of entries) {
      const { hash, ...body } = entry;
      if (entry.seq !== seq + 1) {
        return { ok: false, count: entries.length, brokenAtSeq: entry.seq, reason: 'Sequence gap: an entry was removed or reordered.' };
      }
      if (entry.prevHash !== prev) {
        return { ok: false, count: entries.length, brokenAtSeq: entry.seq, reason: 'Chain break: the previous entry was changed or removed.' };
      }
      if (entryHash(body) !== hash) {
        return { ok: false, count: entries.length, brokenAtSeq: entry.seq, reason: 'Entry content does not match its hash.' };
      }
      prev = hash;
      seq = entry.seq;
    }
    return { ok: true, count: entries.length };
  }
}
