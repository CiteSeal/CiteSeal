import { createHash } from 'node:crypto';
import type { CloudEntry, CloudPage, SourceAnchor } from '../../shared/types';
import {
  CloudApiError,
  type Connector,
  type ConnectorDeps,
  ensureOk,
  FolderNotReachable,
  type IncrementalHash,
  pathWithin,
  responsePieces,
} from './types';

const API = 'https://api.dropboxapi.com/2';
const CONTENT = 'https://content.dropboxapi.com/2';
const BLOCK = 4 * 1024 * 1024;

interface DbxMeta {
  '.tag': 'file' | 'folder' | 'deleted';
  id: string;
  name: string;
  path_display?: string;
  rev?: string;
  size?: number;
  server_modified?: string;
  content_hash?: string;
  /** Set when the item is in a shared folder; `shared_folder_id` only on a shared folder's own top. */
  sharing_info?: { shared_folder_id?: string; parent_shared_folder_id?: string };
}

function toEntry(m: DbxMeta): CloudEntry {
  return {
    ref: m.id,
    kind: m['.tag'] === 'folder' ? 'folder' : 'file',
    name: m.name,
    path: m.path_display ?? `/${m.name}`,
    size: m.size,
    modifiedAt: m.server_modified,
    version: m.rev,
    providerHash: m.content_hash ? { algo: 'dropbox-content-hash', value: m.content_hash } : undefined,
  };
}

/** Dropbox content hash: SHA-256 of the concatenated SHA-256 digests of each 4 MB block. */
export function dropboxContentHash(bytes: Buffer): string {
  const outer = createHash('sha256');
  for (let off = 0; off < bytes.length; off += BLOCK) {
    outer.update(
      createHash('sha256')
        .update(bytes.subarray(off, off + BLOCK))
        .digest(),
    );
  }
  return outer.digest('hex');
}

/**
 * The Dropbox content hash worked out a piece at a time, whatever size the pieces come in: each 4 MB block is hashed
 * as its bytes arrive, so no more than one block's digest is pending and nothing is held but the two hashes.
 */
export function dropboxContentHasher(): IncrementalHash {
  const outer = createHash('sha256');
  let block = createHash('sha256');
  let inBlock = 0;
  return {
    update(chunk) {
      let off = 0;
      while (off < chunk.length) {
        const take = Math.min(BLOCK - inBlock, chunk.length - off);
        block.update(chunk.subarray(off, off + take));
        inBlock += take;
        off += take;
        if (inBlock === BLOCK) {
          outer.update(block.digest());
          block = createHash('sha256');
          inBlock = 0;
        }
      }
    },
    digest() {
      if (inBlock > 0) outer.update(block.digest());
      return outer.digest('hex');
    },
  };
}

export class DropboxConnector implements Connector {
  async webUrl(folder: CloudEntry | null): Promise<string> {
    const p = folder?.path && folder.path !== '/' ? folder.path : '';
    return `https://www.dropbox.com/home${p.split('/').map(encodeURIComponent).join('/')}`;
  }

  readonly provider = 'dropbox' as const;
  constructor(private readonly deps: ConnectorDeps) {}

  private async rpc<T>(endpoint: string, body: unknown): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.deps.getToken()}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await this.deps.fetch(`${API}${endpoint}`, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await ensureOk(res, `Dropbox ${endpoint}`)).json() as Promise<T>;
  }

  async account(): Promise<string> {
    const a = await this.rpc<{ email: string }>('/users/get_current_account', undefined);
    return a.email;
  }

  async list(folder: CloudEntry | null, cursor?: string): Promise<CloudPage> {
    const r = cursor
      ? await this.rpc<{ entries: DbxMeta[]; cursor: string; has_more: boolean }>('/files/list_folder/continue', {
          cursor,
        })
      : await this.rpc<{ entries: DbxMeta[]; cursor: string; has_more: boolean }>('/files/list_folder', {
          path: folder?.ref ?? '',
          limit: 200,
        });
    return {
      entries: r.entries.filter((e) => e['.tag'] !== 'deleted').map(toEntry),
      nextCursor: r.has_more ? r.cursor : undefined,
    };
  }

  async listAll(root: CloudEntry | null, cursor?: string): Promise<CloudPage> {
    const r = cursor
      ? await this.rpc<{ entries: DbxMeta[]; cursor: string; has_more: boolean }>('/files/list_folder/continue', {
          cursor,
        })
      : await this.rpc<{ entries: DbxMeta[]; cursor: string; has_more: boolean }>('/files/list_folder', {
          path: root?.ref ?? '',
          recursive: true,
          limit: 2000,
        });
    return {
      entries: r.entries.filter((e) => e['.tag'] !== 'deleted').map(toEntry),
      nextCursor: r.has_more ? r.cursor : undefined,
    };
  }

  async stat(ref: string): Promise<CloudEntry> {
    return toEntry(await this.rpc<DbxMeta>('/files/get_metadata', { path: ref }));
  }

  async search(query: string, root: CloudEntry | null, limit = 25): Promise<CloudEntry[]> {
    const r = await this.rpc<{ matches: { metadata: { metadata: DbxMeta } }[] }>('/files/search_v2', {
      query,
      options: { path: root?.path ?? '', max_results: limit, file_status: 'active' },
    });
    return r.matches.map((m) => toEntry(m.metadata.metadata));
  }

  async download(entry: CloudEntry): Promise<Buffer> {
    return Buffer.from(await (await this.fetchContent(entry)).arrayBuffer());
  }

  /** The same download, read as it arrives (one request: Dropbox sends the whole file in its answer). */
  async *downloadStream(entry: CloudEntry): AsyncIterable<Uint8Array> {
    yield* responsePieces(await this.fetchContent(entry), 'Dropbox download');
  }

  private async fetchContent(entry: CloudEntry): Promise<Response> {
    // Download by rev so the bytes are exactly the version that was just stat'ed.
    const target = entry.version ? `rev:${entry.version}` : entry.ref;
    const res = await this.deps.fetch(`${CONTENT}/files/download`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await this.deps.getToken()}`,
        'Dropbox-API-Arg': JSON.stringify({ path: target }),
      },
    });
    return ensureOk(res, 'Dropbox download');
  }

  /**
   * The shared folder `folder` is in, and where inside it; null for a folder that is not shared. A member keeps a
   * shared folder wherever they like in their own Dropbox, but its id is the same for everyone, so this is how
   * another member's app finds the same folder (`locate`).
   */
  async anchorOf(folder: CloudEntry): Promise<SourceAnchor | null> {
    const meta = await this.rpc<DbxMeta>('/files/get_metadata', { path: folder.ref });
    const at = meta.path_display ?? folder.path;
    const own = meta.sharing_info?.shared_folder_id;
    if (own) return { sharedFolderId: own, inside: '', seenAt: at };
    const parent = meta.sharing_info?.parent_shared_folder_id;
    if (!parent) return null;
    // Walk up to the shared folder's top, to know where inside it this folder is.
    const parts = at.split('/').filter(Boolean);
    for (let n = parts.length - 1; n > 0; n--) {
      const up = `/${parts.slice(0, n).join('/')}`;
      const m = await this.rpc<DbxMeta>('/files/get_metadata', { path: up });
      if (m.sharing_info?.shared_folder_id === parent)
        return { sharedFolderId: parent, inside: at.slice(up.length), seenAt: at };
    }
    // No folder above it is the shared folder: the account's own top is (a team space), which every member sees alike.
    return { sharedFolderId: parent, inside: at, seenAt: at };
  }

  /**
   * The anchored folder as this account sees it: by the id it was added with, which Dropbox may give every member,
   * else by the shared folder's namespace. Throws FolderNotReachable when this account cannot reach it.
   */
  async locate(anchor: SourceAnchor, ref?: string): Promise<CloudEntry> {
    const asFolder = (m: DbxMeta): CloudEntry | null => (m['.tag'] === 'folder' && m.path_display ? toEntry(m) : null);
    if (ref) {
      const byId = await this.rpc<DbxMeta>('/files/get_metadata', { path: ref }).catch(() => null);
      const found = byId && asFolder(byId);
      if (found) return found;
    }
    let m: DbxMeta;
    try {
      m = await this.rpc<DbxMeta>('/files/get_metadata', { path: `ns:${anchor.sharedFolderId}${anchor.inside}` });
    } catch (err) {
      if (err instanceof CloudApiError && [400, 403, 404, 409].includes(err.status)) {
        throw new FolderNotReachable(
          'This folder is in a Dropbox shared folder that the Dropbox account connected here has not been given, or the folder is no longer there. Ask whoever shared the project to share the Dropbox folder with this account, add it to your Dropbox, then try again.',
          { cause: err },
        );
      }
      throw err;
    }
    const found = asFolder(m);
    if (!found)
      throw new FolderNotReachable(
        'This folder is in a Dropbox shared folder that has not been added to the Dropbox account connected here. Add it to your Dropbox (on dropbox.com, under Shared), then try again.',
      );
    return found;
  }

  within(entry: CloudEntry, root: CloudEntry | null): boolean {
    return root === null || pathWithin(entry.path, root.path);
  }

  recomputeHash(algo: string, bytes: Buffer): string | null {
    return algo === 'dropbox-content-hash' ? dropboxContentHash(bytes) : null;
  }

  hasher(algo: string): IncrementalHash | null {
    return algo === 'dropbox-content-hash' ? dropboxContentHasher() : null;
  }
}
