import { createHash } from 'node:crypto';
import { sizeText } from '../util';
import type { CloudEntry, CloudPage, CloudProvider, SourceAnchor, SourceProvider } from '../../shared/types';

/** Re-exported for the callers that already take it from here. */
export { sizeText };

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ConnectorDeps {
  fetch: FetchLike;
  /** Returns a valid access token, refreshing it when needed. */
  getToken(): Promise<string>;
}

/** Every operation here reads. There is deliberately no write, move, rename or delete. */
export interface Connector {
  readonly provider: SourceProvider;
  account(): Promise<string>;
  list(folder: CloudEntry | null, cursor?: string): Promise<CloudPage>;
  /**
   * Providers that can list everything under a folder in one listing (Dropbox): the files and folders at every depth
   * under `root` (null: the whole drive), a page at a time. Far fewer requests than listing each folder in turn.
   */
  listAll?(root: CloudEntry | null, cursor?: string): Promise<CloudPage>;
  stat(ref: string): Promise<CloudEntry>;
  /** The provider's own search, limited to root. At most `limit` files (25 unless said). */
  search(query: string, root: CloudEntry | null, limit?: number): Promise<CloudEntry[]>;
  download(entry: CloudEntry): Promise<Buffer>;
  /**
   * The same bytes as `download`, as pieces in order: how a cloud file is acquired at any size, so the download is
   * never held whole in memory, and the only way a file too large to hold in memory is acquired (see
   * `acquisitionRoute`). A connector without it acquires files up to the in-memory limit whole. The pieces end with
   * an error, never short, when the download breaks off.
   */
  downloadStream?(entry: CloudEntry): AsyncIterable<Uint8Array>;
  /** Whether entry is the root itself or lies beneath it. A null root means the whole drive. */
  within(entry: CloudEntry, root: CloudEntry | null): boolean;
  /** Recompute the provider's content hash over bytes; null when the algorithm is not one we implement. */
  recomputeHash(algo: string, bytes: Buffer): string | null;
  /** `recomputeHash` a piece at a time, for `downloadStream`; null when the algorithm is not one we implement. */
  hasher?(algo: string): IncrementalHash | null;
  /** The address of a folder (null: the whole drive) on the provider's own website, for a person to open there. */
  webUrl?(folder: CloudEntry | null): Promise<string | null>;
  /**
   * Providers whose shared folders each member keeps at a place of their own (Dropbox): where a folder is inside its
   * shared folder (null if it is not in one), and the folder found again from that by another member's account.
   */
  anchorOf?(folder: CloudEntry): Promise<SourceAnchor | null>;
  locate?(anchor: SourceAnchor, ref?: string): Promise<CloudEntry>;
}

/** The account connected here cannot reach a project's folder; the message says what to do. */
export class FolderNotReachable extends Error {}

export class ReadOnlyViolation extends Error {}
export class CloudApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Rule {
  method: string;
  pattern: RegExp;
}

const ALLOW: Record<CloudProvider, Rule[]> = {
  dropbox: [
    {
      method: 'POST',
      pattern: /^https:\/\/api\.dropboxapi\.com\/2\/files\/(list_folder|list_folder\/continue|get_metadata|search_v2)$/,
    },
    { method: 'POST', pattern: /^https:\/\/api\.dropboxapi\.com\/2\/users\/get_current_account$/ },
    { method: 'POST', pattern: /^https:\/\/content\.dropboxapi\.com\/2\/files\/download$/ },
  ],
  onedrive: [{ method: 'GET', pattern: /^https:\/\/graph\.microsoft\.com\/v1\.0\// }],
  box: [{ method: 'GET', pattern: /^https:\/\/api\.box\.com\/2\.0\// }],
};

/**
 * Second line of defense behind the read-only OAuth scopes: a fetch that
 * refuses any request that is not on the provider's list of read endpoints.
 */
export function readOnlyFetch(provider: CloudProvider, base: FetchLike): FetchLike {
  return (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const bare = url.split('?')[0];
    if (!ALLOW[provider].some((r) => r.method === method && r.pattern.test(bare))) {
      throw new ReadOnlyViolation(`Blocked ${method} ${bare}: not a permitted read-only ${provider} endpoint.`);
    }
    return base(url, init);
  };
}

/**
 * The response if it succeeded; otherwise throws a CloudApiError. `explain` may give a more specific
 * message for a failure it recognizes (from the status and body); otherwise the generic one is used.
 */
export async function ensureOk(
  res: Response,
  what: string,
  explain?: (status: number, body: string) => string | null,
): Promise<Response> {
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  throw new CloudApiError(
    res.status,
    explain?.(res.status, body) ?? `${what} failed (${res.status}): ${body.slice(0, 300)}`,
  );
}

export function pathWithin(entryPath: string, rootPath: string): boolean {
  const e = entryPath.toLowerCase();
  const r = rootPath.toLowerCase().replace(/\/+$/, '');
  return r === '' || e === r || e.startsWith(`${r}/`);
}

export function hexDigest(algo: 'sha1' | 'sha256', bytes: Buffer): string {
  return createHash(algo).update(bytes).digest('hex');
}

/**
 * A response's body as pieces in order, for `downloadStream`, read as it arrives and never gathered into one Buffer.
 * A body that is missing is an error; one that breaks off ends with the error the network gave.
 */
export async function* responsePieces(res: Response, what: string): AsyncIterable<Uint8Array> {
  if (!res.body) throw new Error(`${what} came back with no content.`);
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    // Stopped early (an error while writing, a hash that will not match): the rest is not downloaded.
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * A hash worked out a piece at a time, for bytes that are never held whole in memory: `update` with each piece in
 * order, then `digest` once, which gives what `recomputeHash` would have given for all of them together.
 */
export interface IncrementalHash {
  update(chunk: Uint8Array): void;
  digest(): string;
}

/** An incremental SHA-1 or SHA-256, as lowercase hex. */
export function incrementalDigest(algo: 'sha1' | 'sha256'): IncrementalHash {
  const h = createHash(algo);
  return {
    update: (chunk) => void h.update(chunk),
    digest: () => h.digest('hex'),
  };
}

/**
 * The largest file read whole into memory: everything the app reads as a Buffer (every reader today) is limited to
 * this. A cloud file up to this size is streamed to disk as it is downloaded when the connector reads a piece at a
 * time (`downloadStream`); a file in a folder on this computer is read whole and hashed, as always.
 */
export const IN_MEMORY_LIMIT = 200 * 1024 * 1024;

/**
 * The largest file of a kind that has a reader working from the file on disk (`LARGE_FILE_KINDS`). 50 GB is the
 * largest Outlook data file Outlook itself makes (its default cap since Outlook 2010), the kind this is for; anything
 * larger is more likely a disk image or an archive, which no reader here opens.
 */
export const LARGE_FILE_LIMIT = 50 * 1024 * 1024 * 1024;

/**
 * Kinds of file (by extension, lowercase, with the dot) that have a reader working from the file on disk through
 * `EvidenceStore.verifiedPath`, and so may be acquired up to `LARGE_FILE_LIMIT`, streamed to disk and never held
 * whole in memory: Outlook data files, read as mailboxes by email/pst.ts. Video and sound are not here, because the
 * screen that plays them and the speech reader both take the whole file as a Buffer. A reader that works from disk
 * adds its kinds here.
 */
export const LARGE_FILE_KINDS: ReadonlySet<string> = new Set<string>(['.pst', '.ost']);

/** The limits `acquisitionRoute` decides by; tests give smaller ones. */
export interface AcquisitionLimits {
  /** See IN_MEMORY_LIMIT. */
  inMemory: number;
  /** See LARGE_FILE_LIMIT. */
  large: number;
  /** See LARGE_FILE_KINDS. */
  largeKinds: ReadonlySet<string>;
}

export const DEFAULT_LIMITS: AcquisitionLimits = {
  inMemory: IN_MEMORY_LIMIT,
  large: LARGE_FILE_LIMIT,
  largeKinds: LARGE_FILE_KINDS,
};

/**
 * Whether a file may be acquired, and how it may be read: `memory` is a file small enough to hold whole as a Buffer
 * (every file up to the in-memory limit, whatever its kind; a cloud file is still streamed to disk as it is acquired
 * when the connector reads a piece at a time); `stream` copies it to disk a piece at a time, hashing as it goes (a
 * file over that limit of a kind with a reader that works from disk, up to the large limit); `refuse` is anything
 * else. A size the source does not give counts as 0, as it always has: the download then says how large it is.
 */
export function acquisitionRoute(
  name: string,
  size: number | undefined,
  limits: AcquisitionLimits = DEFAULT_LIMITS,
): 'memory' | 'stream' | 'refuse' {
  const bytes = size ?? 0;
  if (bytes <= limits.inMemory) return 'memory';
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  return limits.largeKinds.has(ext) && bytes <= limits.large ? 'stream' : 'refuse';
}

/** Why a file `acquisitionRoute` refuses is not acquired, in words a person can act on. */
export function refusalText(
  name: string,
  size: number | undefined,
  limits: AcquisitionLimits = DEFAULT_LIMITS,
): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  const limit = limits.largeKinds.has(ext) ? limits.large : limits.inMemory;
  return `"${name}" is ${sizeText(size ?? 0)}, larger than the ${sizeText(limit)} the app can acquire for this kind of file.`;
}
