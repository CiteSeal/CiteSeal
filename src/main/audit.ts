import fs from 'node:fs';
import path from 'node:path';
import type { AuditEntry, AuditVerification } from '../shared/types';
import { canonicalJson, now, sha256Hex } from './util';
import { AUDIT_GENESIS as GENESIS } from '../shared/auditText';

export interface AuditInput {
  actor: string;
  projectId: string | null;
  action: string;
  detail?: Record<string, unknown>;
}

export function entryHash(e: Omit<AuditEntry, 'hash'>): string {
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
  /**
   * The entries read so far and the file size they cover. The log only grows, so a later read parses only what was
   * added since; a file that shrank or was replaced is read again from the start.
   */
  private read: { entries: AuditEntry[]; size: number; head: string } | null = null;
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
        const lines = buf
          .toString('utf8')
          .split('\n')
          .filter((l) => l.trim() !== '');
        // The first line of a chunk may be cut; the last one is whole unless it is the only one and the chunk is not the file.
        if (lines.length > 1 || start === 0)
          return lines.length ? (JSON.parse(lines[lines.length - 1]) as AuditEntry) : null;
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

  /**
   * Every entry as the file holds it now, read in full. For checking the chain and for anything that leaves this
   * computer: an entry changed in place since it was first read is seen here, never the copy read earlier.
   */
  readFresh(): AuditEntry[] {
    if (!fs.existsSync(this.file)) return [];
    return fs
      .readFileSync(this.file, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as AuditEntry);
  }

  /**
   * Every entry, oldest first, for showing and counting: what was read before is kept, and only what was added
   * since is read. The array is a copy; the entries are shared and must not be changed. Use readFresh to check.
   */
  readAll(): AuditEntry[] {
    if (!fs.existsSync(this.file)) {
      this.read = null;
      return [];
    }
    const size = fs.statSync(this.file).size;
    const fd = fs.openSync(this.file, 'r');
    try {
      // The first bytes say whether this is still the file that was read: a log replaced by one of the same
      // length or longer is read again in full.
      const head = Buffer.alloc(Math.min(size, 256));
      fs.readSync(fd, head, 0, head.length, 0);
      const same = this.read && this.read.head === head.toString('latin1') && size >= this.read.size;
      const from = same ? this.read!.size : 0;
      const added = Buffer.alloc(size - from);
      fs.readSync(fd, added, 0, added.length, from);
      // Only whole lines are taken: a line still being written is read next time.
      const text = added.toString('utf8');
      const end = text.lastIndexOf('\n') + 1;
      const fresh = text
        .slice(0, end)
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as AuditEntry);
      this.read = {
        entries: same ? [...this.read!.entries, ...fresh] : fresh,
        size: from + Buffer.byteLength(text.slice(0, end)),
        head: head.toString('latin1'),
      };
      return [...this.read.entries];
    } finally {
      fs.closeSync(fd);
    }
  }

  /** Newest first. */
  list(projectId: string | null, limit: number): AuditEntry[] {
    const all = this.readAll();
    const filtered = projectId ? all.filter((e) => e.projectId === projectId) : all;
    return filtered.slice(-limit).reverse();
  }

  /**
   * Check every entry against its hash, and that each links to an entry before it. A log normally
   * forms one chain. Where two copies of the app wrote at once (before 2026-12-01), it split: two
   * entries name the same predecessor, and one side stops when that copy closed. Such a split is
   * reported as a fork, not a break, when every entry on both sides is intact and links back to an
   * earlier one. A changed, removed or reordered entry is still a break.
   */
  verify(): AuditVerification {
    let entries: AuditEntry[];
    try {
      entries = this.readFresh();
    } catch {
      return { ok: false, count: 0, reason: 'The log contains a line that is not valid JSON.' };
    }
    const seen = new Map<string, AuditEntry>([[GENESIS, { seq: 0 } as AuditEntry]]);
    const children = new Map<string, AuditEntry[]>();
    const broken = (entry: AuditEntry, reason: string): AuditVerification => ({
      ok: false,
      count: entries.length,
      brokenAtSeq: entry.seq,
      brokenAt: entry.ts,
      reason,
    });
    for (const entry of entries) {
      const { hash, ...body } = entry;
      if (entryHash(body) !== hash) return broken(entry, 'Entry content does not match its hash.');
      const parent = seen.get(entry.prevHash);
      if (!parent) return broken(entry, 'Chain break: the entry before it was changed or removed.');
      if (entry.seq !== parent.seq + 1) return broken(entry, 'Sequence gap: an entry was removed or reordered.');
      seen.set(hash, entry);
      children.set(entry.prevHash, [...(children.get(entry.prevHash) ?? []), entry]);
    }
    // The main chain runs back from the last entry written; anything not on it is a side branch.
    const main = new Set<string>();
    for (let e: AuditEntry | undefined = entries.at(-1); e && e.prevHash !== undefined; e = seen.get(e.prevHash))
      main.add(e.hash);
    const forks: NonNullable<AuditVerification['forks']> = [];
    for (const kids of children.values()) {
      if (kids.length < 2) continue;
      for (const kid of kids.filter((k) => !main.has(k.hash))) {
        // Follow the side branch to its end.
        const branch: AuditEntry[] = [];
        for (let e: AuditEntry | undefined = kid; e; e = (children.get(e.hash) ?? []).find((c) => !main.has(c.hash)))
          branch.push(e);
        forks.push({ from: branch[0].ts, to: branch.at(-1)!.ts, entries: branch.length });
      }
    }
    forks.sort((a, b) => a.from.localeCompare(b.from));
    return { ok: true, count: entries.length, ...(forks.length ? { forks } : {}) };
  }
}
