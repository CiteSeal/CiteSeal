import { createHash } from 'node:crypto';
import type { CloudEntry, CloudPage, CloudProvider, SourceAnchor, SourceProvider } from '../../shared/types';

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
  /** Whether entry is the root itself or lies beneath it. A null root means the whole drive. */
  within(entry: CloudEntry, root: CloudEntry | null): boolean;
  /** Recompute the provider's content hash over bytes; null when the algorithm is not one we implement. */
  recomputeHash(algo: string, bytes: Buffer): string | null;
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

export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
