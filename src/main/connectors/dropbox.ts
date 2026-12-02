import { createHash } from 'node:crypto';
import type { CloudEntry, CloudPage } from '../../shared/types';
import { type Connector, type ConnectorDeps, ensureOk, pathWithin } from './types';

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
    // Download by rev so the bytes are exactly the version that was just stat'ed.
    const target = entry.version ? `rev:${entry.version}` : entry.ref;
    const res = await this.deps.fetch(`${CONTENT}/files/download`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await this.deps.getToken()}`,
        'Dropbox-API-Arg': JSON.stringify({ path: target }),
      },
    });
    return Buffer.from(await (await ensureOk(res, 'Dropbox download')).arrayBuffer());
  }

  within(entry: CloudEntry, root: CloudEntry | null): boolean {
    return root === null || pathWithin(entry.path, root.path);
  }

  recomputeHash(algo: string, bytes: Buffer): string | null {
    return algo === 'dropbox-content-hash' ? dropboxContentHash(bytes) : null;
  }
}
