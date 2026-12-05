import type { CloudEntry, CloudPage } from '../../shared/types';
import {
  type Connector,
  type ConnectorDeps,
  ensureOk,
  hexDigest,
  type IncrementalHash,
  incrementalDigest,
  responsePieces,
} from './types';

const API = 'https://api.box.com/2.0';
const FIELDS = 'fields=id,type,name,size,modified_at,sha1,etag,file_version,path_collection';

interface BoxItem {
  type: 'file' | 'folder' | 'web_link';
  id: string;
  name: string;
  size?: number;
  modified_at?: string;
  sha1?: string;
  etag?: string;
  file_version?: { id: string };
  path_collection?: { entries: { id: string; name: string }[] };
}

// Box ids are only unique per type, so refs carry it: "f_<id>" for files, "d_<id>" for folders.
const fileRef = (id: string) => `f_${id}`;
const folderRef = (id: string) => `d_${id}`;

function parseRef(ref: string): { kind: 'file' | 'folder'; id: string } {
  if (ref.startsWith('f_')) return { kind: 'file', id: ref.slice(2) };
  if (ref.startsWith('d_')) return { kind: 'folder', id: ref.slice(2) };
  throw new Error(`Malformed Box reference: ${ref}`);
}

function toEntry(item: BoxItem): CloudEntry | null {
  if (item.type !== 'file' && item.type !== 'folder') return null;
  const ancestors = (item.path_collection?.entries ?? []).filter((a) => a.id !== '0');
  const parentPath = ancestors.map((a) => `/${a.name}`).join('');
  return {
    ref: item.type === 'file' ? fileRef(item.id) : folderRef(item.id),
    kind: item.type,
    name: item.name,
    path: `${parentPath}/${item.name}`,
    size: item.size,
    modifiedAt: item.modified_at,
    version: item.file_version?.id ?? item.etag,
    providerHash: item.sha1 ? { algo: 'sha1', value: item.sha1.toLowerCase() } : undefined,
    ancestorRefs: ancestors.map((a) => folderRef(a.id)),
  };
}

export class BoxConnector implements Connector {
  async webUrl(folder: CloudEntry | null): Promise<string> {
    return `https://app.box.com/folder/${folder ? parseRef(folder.ref).id : '0'}`;
  }

  readonly provider = 'box' as const;
  constructor(private readonly deps: ConnectorDeps) {}

  private async get(url: string): Promise<Response> {
    const res = await this.deps.fetch(url, { headers: { Authorization: `Bearer ${await this.deps.getToken()}` } });
    return ensureOk(res, 'Box request');
  }

  async account(): Promise<string> {
    const me = (await (await this.get(`${API}/users/me?fields=login,name`)).json()) as {
      login?: string;
      name?: string;
    };
    return me.login ?? me.name ?? 'Box account';
  }

  async list(folder: CloudEntry | null, cursor?: string): Promise<CloudPage> {
    const id = folder ? parseRef(folder.ref).id : '0';
    const offset = cursor ? Number(cursor) : 0;
    const limit = 200;
    const r = (await (
      await this.get(`${API}/folders/${encodeURIComponent(id)}/items?${FIELDS}&limit=${limit}&offset=${offset}`)
    ).json()) as { entries: BoxItem[]; total_count: number };
    return {
      entries: r.entries.map(toEntry).filter((e): e is CloudEntry => e !== null),
      nextCursor: offset + limit < r.total_count ? String(offset + limit) : undefined,
    };
  }

  async stat(ref: string): Promise<CloudEntry> {
    const { kind, id } = parseRef(ref);
    const item = (await (await this.get(`${API}/${kind}s/${encodeURIComponent(id)}?${FIELDS}`)).json()) as BoxItem;
    const entry = toEntry(item);
    if (!entry) throw new Error('Unsupported Box item type.');
    return entry;
  }

  async search(query: string, root: CloudEntry | null, limit = 25): Promise<CloudEntry[]> {
    const scope = root ? `&ancestor_folder_ids=${encodeURIComponent(parseRef(root.ref).id)}` : '';
    const r = (await (
      await this.get(`${API}/search?query=${encodeURIComponent(query)}&type=file&limit=${limit}&${FIELDS}${scope}`)
    ).json()) as { entries: BoxItem[] };
    return r.entries.map(toEntry).filter((e): e is CloudEntry => e !== null);
  }

  async download(entry: CloudEntry): Promise<Buffer> {
    const { id } = parseRef(entry.ref);
    return Buffer.from(await (await this.get(`${API}/files/${encodeURIComponent(id)}/content`)).arrayBuffer());
  }

  /** The same download, read as it arrives (one request, which Box answers by sending the file whole). */
  async *downloadStream(entry: CloudEntry): AsyncIterable<Uint8Array> {
    const { id } = parseRef(entry.ref);
    yield* responsePieces(await this.get(`${API}/files/${encodeURIComponent(id)}/content`), 'Box download');
  }

  within(entry: CloudEntry, root: CloudEntry | null): boolean {
    if (root === null) return true;
    return entry.ref === root.ref || (entry.ancestorRefs ?? []).includes(root.ref);
  }

  recomputeHash(algo: string, bytes: Buffer): string | null {
    return algo === 'sha1' ? hexDigest('sha1', bytes) : null;
  }

  hasher(algo: string): IncrementalHash | null {
    return algo === 'sha1' ? incrementalDigest('sha1') : null;
  }
}
