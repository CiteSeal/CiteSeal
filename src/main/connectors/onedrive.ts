import type { CloudEntry, CloudPage } from '../../shared/types';
import {
  type Connector,
  type ConnectorDeps,
  ensureOk,
  hexDigest,
  type IncrementalHash,
  incrementalDigest,
  pathWithin,
  responsePieces,
} from './types';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const SELECT = '$select=id,name,size,lastModifiedDateTime,eTag,cTag,file,folder,parentReference';

interface DriveItem {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  eTag?: string;
  cTag?: string;
  file?: { hashes?: { sha256Hash?: string; sha1Hash?: string; quickXorHash?: string } };
  folder?: unknown;
  parentReference?: { driveId?: string; path?: string };
}

function splitRef(ref: string): { driveId: string; itemId: string } {
  const i = ref.indexOf('|');
  if (i < 0) throw new Error(`Malformed OneDrive reference: ${ref}`);
  return { driveId: ref.slice(0, i), itemId: ref.slice(i + 1) };
}

function toEntry(item: DriveItem): CloudEntry | null {
  const driveId = item.parentReference?.driveId;
  const parentPath = item.parentReference?.path;
  // Without a drive id and a parent path the entry cannot be confined to a source folder.
  if (!driveId || parentPath === undefined) return null;
  const parent = decodeURIComponent(parentPath.slice(parentPath.indexOf('root:') + 5));
  const h = item.file?.hashes;
  const providerHash = h?.sha256Hash
    ? { algo: 'sha256', value: h.sha256Hash.toLowerCase() }
    : h?.sha1Hash
      ? { algo: 'sha1', value: h.sha1Hash.toLowerCase() }
      : h?.quickXorHash
        ? { algo: 'quickXorHash', value: h.quickXorHash }
        : undefined;
  return {
    ref: `${driveId}|${item.id}`,
    kind: item.folder ? 'folder' : 'file',
    name: item.name,
    path: `${parent}/${item.name}`,
    size: item.size,
    modifiedAt: item.lastModifiedDateTime,
    version: item.cTag ?? item.eTag,
    providerHash,
  };
}

export class OneDriveConnector implements Connector {
  /** OneDrive gives each item its own web address (personal and work accounts differ), so it is asked for. */
  async webUrl(folder: CloudEntry | null): Promise<string | null> {
    const url = folder ? `${this.itemUrl(folder.ref)}?$select=webUrl` : `${GRAPH}/me/drive/root?$select=webUrl`;
    const item = (await (await this.get(url)).json()) as { webUrl?: string };
    return typeof item.webUrl === 'string' && /^https:\/\//.test(item.webUrl) ? item.webUrl : null;
  }

  readonly provider = 'onedrive' as const;
  constructor(private readonly deps: ConnectorDeps) {}

  private async get(url: string): Promise<Response> {
    const res = await this.deps.fetch(url, { headers: { Authorization: `Bearer ${await this.deps.getToken()}` } });
    return ensureOk(res, 'OneDrive request');
  }

  private itemUrl(ref: string): string {
    const { driveId, itemId } = splitRef(ref);
    return `${GRAPH}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}`;
  }

  async account(): Promise<string> {
    const me = (await (await this.get(`${GRAPH}/me?$select=userPrincipalName,mail`)).json()) as {
      mail?: string;
      userPrincipalName?: string;
    };
    return me.mail ?? me.userPrincipalName ?? 'OneDrive account';
  }

  async list(folder: CloudEntry | null, cursor?: string): Promise<CloudPage> {
    const url = cursor ?? `${folder ? this.itemUrl(folder.ref) : `${GRAPH}/me/drive/root`}/children?${SELECT}&$top=200`;
    const r = (await (await this.get(url)).json()) as { value: DriveItem[]; '@odata.nextLink'?: string };
    return {
      entries: r.value.map(toEntry).filter((e): e is CloudEntry => e !== null),
      nextCursor: r['@odata.nextLink'],
    };
  }

  async stat(ref: string): Promise<CloudEntry> {
    const item = (await (await this.get(`${this.itemUrl(ref)}?${SELECT}`)).json()) as DriveItem;
    const entry = toEntry(item);
    if (!entry) throw new Error('OneDrive did not return a location for this item.');
    return entry;
  }

  async search(query: string, root: CloudEntry | null, limit = 25): Promise<CloudEntry[]> {
    const q = encodeURIComponent(query.replace(/'/g, "''"));
    const base = root ? this.itemUrl(root.ref) : `${GRAPH}/me/drive/root`;
    const r = (await (await this.get(`${base}/search(q='${q}')?${SELECT}&$top=${limit}`)).json()) as {
      value: DriveItem[];
    };
    const out: CloudEntry[] = [];
    for (const item of r.value) {
      let entry = toEntry(item);
      // Search hits sometimes omit the parent path; look the item up so it can be scope-checked.
      if (!entry && item.parentReference?.driveId) {
        entry = await this.stat(`${item.parentReference.driveId}|${item.id}`).catch(() => null);
      }
      if (entry) out.push(entry);
    }
    return out;
  }

  async download(entry: CloudEntry): Promise<Buffer> {
    return Buffer.from(await (await this.get(`${this.itemUrl(entry.ref)}/content`)).arrayBuffer());
  }

  /** The same download, read as it arrives (one request, which OneDrive answers by sending the file whole). */
  async *downloadStream(entry: CloudEntry): AsyncIterable<Uint8Array> {
    yield* responsePieces(await this.get(`${this.itemUrl(entry.ref)}/content`), 'OneDrive download');
  }

  within(entry: CloudEntry, root: CloudEntry | null): boolean {
    if (root === null) return true;
    return splitRef(entry.ref).driveId === splitRef(root.ref).driveId && pathWithin(entry.path, root.path);
  }

  recomputeHash(algo: string, bytes: Buffer): string | null {
    if (algo === 'sha256' || algo === 'sha1') return hexDigest(algo, bytes);
    return null; // quickXorHash (OneDrive for Business) is recorded but not recomputed yet.
  }

  hasher(algo: string): IncrementalHash | null {
    return algo === 'sha256' || algo === 'sha1' ? incrementalDigest(algo) : null;
  }
}
