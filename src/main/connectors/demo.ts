import fs from 'node:fs';
import path from 'node:path';
import type { CloudEntry, CloudPage, SourceProvider } from '../../shared/types';
import {
  type Connector,
  hexDigest,
  IN_MEMORY_LIMIT,
  type IncrementalHash,
  incrementalDigest,
  pathWithin,
} from './types';

/** How a file on disk is told to have changed: its modification time and size, as `version` gives them. */
const versionOf = (stat: fs.Stats) => `${stat.mtimeMs.toFixed(0)}-${stat.size}`;

/**
 * A folder on this computer, served read-only through the same interface as
 * the cloud providers. Used for projects that review local documents, and as
 * the development stand-in for a cloud drive (see main/index.ts).
 */
export class FolderDrive implements Connector {
  private readonly root: string;

  constructor(
    readonly provider: SourceProvider,
    root: string,
  ) {
    this.root = fs.realpathSync(root);
  }

  /** Refs are drive paths ("/Contracts/a.pdf"); resolve one without letting it escape the folder. */
  private resolve(ref: string): string {
    const full = path.resolve(this.root, `.${path.posix.normalize(`/${ref}`)}`);
    let real: string;
    try {
      real = fs.realpathSync(full);
    } catch (err) {
      // Said by its place in the folder, not in the system's words with the full path on this computer.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT')
        throw new Error(
          `There is no file or folder at "${path.posix.normalize(`/${ref}`)}" in this folder. List its folder to see what is there.`,
          { cause: err },
        );
      throw err;
    }
    if (real !== this.root && !real.startsWith(this.root + path.sep)) throw new Error(`Not found: ${ref}`);
    return real;
  }

  private entry(ref: string): CloudEntry {
    const clean = path.posix.normalize(`/${ref}`);
    const stat = fs.statSync(this.resolve(clean));
    const base = { ref: clean, name: path.posix.basename(clean), path: clean };
    if (stat.isDirectory()) return { ...base, kind: 'folder' };
    return {
      ...base,
      kind: 'file',
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      version: versionOf(stat),
      // The file is hashed when it is listed and again when it is read, so a change in between is caught. A file too
      // large to read into memory is not hashed on every listing: streaming it checks its version instead.
      ...(stat.size <= IN_MEMORY_LIMIT
        ? { providerHash: { algo: 'sha256', value: hexDigest('sha256', fs.readFileSync(this.resolve(clean))) } }
        : {}),
    };
  }

  async account(): Promise<string> {
    return this.provider === 'local' ? this.root : `Demo folder (${path.basename(this.root)})`;
  }

  async list(folder: CloudEntry | null): Promise<CloudPage> {
    const dir = folder?.path ?? '/';
    const names = fs
      .readdirSync(this.resolve(dir))
      .filter((n) => !n.startsWith('.'))
      .sort();
    return { entries: names.map((n) => this.entry(path.posix.join(dir, n))) };
  }

  async stat(ref: string): Promise<CloudEntry> {
    return this.entry(ref);
  }

  async search(query: string, root: CloudEntry | null, limit = 25): Promise<CloudEntry[]> {
    const needle = query.toLowerCase();
    const hits: CloudEntry[] = [];
    const walk = async (dir: CloudEntry | null): Promise<void> => {
      for (const e of (await this.list(dir)).entries) {
        if (hits.length >= limit) return;
        if (e.kind === 'folder') await walk(e);
        else if (e.name.toLowerCase().includes(needle)) hits.push(e);
      }
    };
    await walk(root);
    return hits;
  }

  async download(entry: CloudEntry): Promise<Buffer> {
    return fs.readFileSync(this.resolve(entry.ref));
  }

  /**
   * The file read a piece at a time. It must be the version that was listed, before and after: a file that changed
   * while it was being read fails rather than yield a mixture of two versions.
   */
  async *downloadStream(entry: CloudEntry): AsyncIterable<Uint8Array> {
    const file = this.resolve(entry.ref);
    const changed = () =>
      new Error(
        `"${entry.name}" changed while it was being read: it is not the version that was listed. Try again once nothing is writing to it.`,
      );
    if (entry.version && versionOf(fs.statSync(file)) !== entry.version) throw changed();
    for await (const piece of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) yield piece as Buffer;
    if (entry.version && versionOf(fs.statSync(file)) !== entry.version) throw changed();
  }

  within(entry: CloudEntry, root: CloudEntry | null): boolean {
    return root === null || pathWithin(entry.path, root.path);
  }

  recomputeHash(algo: string, bytes: Buffer): string | null {
    return algo === 'sha256' ? hexDigest('sha256', bytes) : null;
  }

  hasher(algo: string): IncrementalHash | null {
    return algo === 'sha256' ? incrementalDigest('sha256') : null;
  }
}
