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
  /** Called after each entry is durably written; used to forward entries to a workspace server. */
  onAppend: ((entry: AuditEntry) => void) | null = null;

  constructor(private readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const entries = this.readAll();
    const last = entries[entries.length - 1];
    if (last) {
      this.lastHash = last.hash;
      this.seq = last.seq;
    }
  }

  append(input: AuditInput): AuditEntry {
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
    fs.appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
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
