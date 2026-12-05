import type { CloudEntry, CloudProvider, SourceAnchor } from '../../shared/types';
import { CloudApiError, type Connector, ensureOk, type FetchLike, ReadOnlyViolation } from './types';

/**
 * The one thing the app adds to a person's cloud storage: copies it derived from their documents (a
 * PDF frozen from a document's text, the text OCR or a model read from a scan, a frame captured
 * from a video), saved in a folder of the app's own inside the folder the project reads.
 *
 * This is kept apart from the connectors on purpose. A connector only reads, and it is what the AI
 * assistant's tools are given; nothing here is reachable from them. What is here can do exactly two
 * things: create a new file in that one folder, and read a file back from it. It cannot replace,
 * change, move, rename or delete anything, in that folder or outside it, and every request it makes
 * passes a check that refuses anything else.
 */

/** The folder, directly inside the project's source folder. The app lists and searches around it. */
export const DERIVED_FOLDER = '_CiteSeal';

export interface DerivedStore {
  /** Save `bytes` as a new file in the app's folder under `root`. If a file of that name is already there, it is left as it is. */
  save(root: CloudEntry | null, name: string, bytes: Buffer): Promise<void>;
  /**
   * Save `bytes` as a new file in the app's folder under `root`, under `name` or, if that is taken,
   * "name (2)", "name (3)" and so on. Never replaces anything. Returns the name it was saved under.
   */
  saveNew(root: CloudEntry | null, name: string, bytes: Buffer): Promise<string>;
  /** The file of that name in the app's folder, or null when there is none. */
  fetch(root: CloudEntry | null, name: string): Promise<Buffer | null>;
}

/** A file name every provider accepts, from one the app made up. */
export const derivedName = (evidenceId: string, name: string): string =>
  `${evidenceId} ${name}`
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
    .replace(/[. ]+$/, '');

/** True for a path the app's own folder is on, so listings and searches can leave it out. */
export const inDerivedFolder = (path: string): boolean => path.split('/').includes(DERIVED_FOLDER);

const SAFE_NAME = /^[^\\/:*?"<>|\u0000-\u001f]{1,200}$/;
const ok = (name: string) => SAFE_NAME.test(name) && name !== '.' && name !== '..';

/** HTTP header values must be ASCII; Dropbox takes the rest as \uXXXX. */
const headerJson = (value: unknown) =>
  JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const refuse = (method: string, url: string, why: string, cause?: unknown): never => {
  throw new ReadOnlyViolation(
    `Blocked ${method} ${url.split('?')[0]}: ${why}. The app may only add new files to its own "${DERIVED_FOLDER}" folder.`,
    cause === undefined ? undefined : { cause },
  );
};

/** A failed response as an error, telling a refused permission apart so the user knows to reconnect. */
async function fail(res: Response, what: string): Promise<never> {
  await ensureOk(res, what, (status, body) =>
    status === 401 ||
    status === 403 ||
    /insufficient_scope|missing_scope|accessDenied|access_denied_insufficient_permissions/i.test(body)
      ? `${what} was refused: this account has not allowed the app to add files. Disconnect and connect the account again under Settings > Cloud storage.`
      : null,
  );
  throw new CloudApiError(res.status, `${what} failed (${res.status})`); // only reached for a successful response, which callers never pass
}

/** What each provider does: create a file (false when the name is taken; never replaces) and read one back. */
interface Putter {
  put(root: CloudEntry | null, name: string, bytes: Buffer): Promise<boolean>;
  fetch(root: CloudEntry | null, name: string): Promise<Buffer | null>;
}

/** "Timeline.md", then "Timeline (2).md", "Timeline (3).md"… */
export const numberedName = (name: string, n: number): string => {
  if (n === 1) return name;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
};

// ---------- Dropbox ----------

const DBX_CONTENT = 'https://content.dropboxapi.com/2/files';

/** Dropbox: refuses everything but an upload that can only add, and a download, both inside the folder. */
function dropboxGuard(base: FetchLike): FetchLike {
  const inFolder = (path: unknown) =>
    typeof path === 'string' &&
    new RegExp(`/${DERIVED_FOLDER}/[^/]+$`).test(path) &&
    ok(path.slice(path.lastIndexOf('/') + 1));
  return (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    let arg: { path?: unknown; mode?: unknown; autorename?: unknown } = {};
    let parseError: unknown;
    try {
      arg = JSON.parse(
        (init?.headers as Record<string, string> | undefined)?.['Dropbox-API-Arg'] ?? '{}',
      ) as typeof arg;
    } catch (e) {
      parseError = e; // refused below, with this as the cause
    }
    if (method !== 'POST' || !inFolder(arg.path))
      return refuse(method, url, "not a file in the app's folder", parseError);
    if (url === `${DBX_CONTENT}/download`) return base(url, init);
    if (url === `${DBX_CONTENT}/upload` && arg.mode === 'add' && arg.autorename === false) return base(url, init);
    return refuse(method, url, 'not an upload that only adds');
  };
}

function dropbox(base: FetchLike, getToken: () => Promise<string>): Putter {
  const guarded = dropboxGuard(base);
  const pathOf = (root: CloudEntry | null, name: string) =>
    `${(root?.path ?? '').replace(/\/+$/, '')}/${DERIVED_FOLDER}/${name}`;
  return {
    async put(root, name, bytes) {
      const res = await guarded(`${DBX_CONTENT}/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await getToken()}`,
          'Content-Type': 'application/octet-stream',
          // "add" with no renaming: a name already taken is a conflict, never an overwrite or a second copy.
          'Dropbox-API-Arg': headerJson({
            path: pathOf(root, name),
            mode: 'add',
            autorename: false,
            mute: true,
            strict_conflict: true,
          }),
        },
        body: new Uint8Array(bytes),
      });
      if (res.ok) return true;
      if (
        res.status === 409 &&
        /conflict/.test(
          await res
            .clone()
            .text()
            .catch(() => ''),
        )
      )
        return false;
      return fail(res, 'Saving the derived copy to Dropbox');
    },
    async fetch(root, name) {
      const res = await guarded(`${DBX_CONTENT}/download`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await getToken()}`,
          'Dropbox-API-Arg': headerJson({ path: pathOf(root, name) }),
        },
      });
      if (res.status === 409) return null;
      if (!res.ok) await fail(res, 'Reading the derived copy from Dropbox');
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

// ---------- OneDrive ----------

const GRAPH = 'https://graph.microsoft.com/v1.0';

/** OneDrive: refuses everything but a create-only upload to, and a read from, a file directly inside the folder. */
function onedriveGuard(base: FetchLike): FetchLike {
  const TARGET = new RegExp(
    `^${GRAPH.replace(/\./g, '\\.')}/(me/drive/root|drives/[^/:?]+/items/[^/:?]+):/${DERIVED_FOLDER}/([^/:?]+):/content$`,
  );
  return (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const [bare, query = ''] = url.split('?');
    const m = TARGET.exec(bare);
    if (!m || !ok(decodeURIComponent(m[2]))) return refuse(method, url, "not a file in the app's folder");
    if (method === 'GET' && query === '') return base(url, init);
    // "fail" on a name already taken: never an overwrite.
    if (method === 'PUT' && query === '@microsoft.graph.conflictBehavior=fail') return base(url, init);
    return refuse(method, url, 'not an upload that only adds');
  };
}

function onedrive(base: FetchLike, getToken: () => Promise<string>): Putter {
  const guarded = onedriveGuard(base);
  const target = (root: CloudEntry | null, name: string) => {
    const i = root ? root.ref.indexOf('|') : -1;
    const at = root && i > 0 ? `drives/${root.ref.slice(0, i)}/items/${root.ref.slice(i + 1)}` : 'me/drive/root';
    return `${GRAPH}/${at}:/${DERIVED_FOLDER}/${encodeURIComponent(name)}:/content`;
  };
  return {
    async put(root, name, bytes) {
      const res = await guarded(`${target(root, name)}?@microsoft.graph.conflictBehavior=fail`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(bytes),
      });
      if (res.ok) return true;
      if (res.status === 409) return false;
      return fail(res, 'Saving the derived copy to OneDrive');
    },
    async fetch(root, name) {
      const res = await guarded(target(root, name), { headers: { Authorization: `Bearer ${await getToken()}` } });
      if (res.status === 404) return null;
      if (!res.ok) await fail(res, 'Reading the derived copy from OneDrive');
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

// ---------- Box ----------

const BOX = 'https://api.box.com/2.0';
const BOX_UPLOAD = 'https://upload.box.com/api/2.0/files/content';

/** Box: reading a folder's list and a file, making the app's folder, and creating a new file inside a folder known to be it. */
function boxGuard(base: FetchLike, ours: Set<string>): FetchLike {
  return (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const bare = url.split('?')[0];
    if (
      method === 'GET' &&
      (/^https:\/\/api\.box\.com\/2\.0\/folders\/\d+\/items$/.test(bare) ||
        /^https:\/\/api\.box\.com\/2\.0\/files\/\d+\/content$/.test(bare))
    )
      return base(url, init);
    if (method === 'POST' && bare === `${BOX}/folders`) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { name?: unknown };
      return body.name === DERIVED_FOLDER ? base(url, init) : refuse(method, url, "not the app's folder");
    }
    // This address only ever creates a new file; a new version of an existing one has a different address, which is not allowed here.
    if (method === 'POST' && bare === BOX_UPLOAD && init?.body instanceof FormData) {
      const attributes = JSON.parse(String(init.body.get('attributes') ?? '{}')) as {
        name?: unknown;
        parent?: { id?: unknown };
      };
      if (
        typeof attributes.name === 'string' &&
        ok(attributes.name) &&
        typeof attributes.parent?.id === 'string' &&
        ours.has(attributes.parent.id)
      )
        return base(url, init);
      return refuse(method, url, "not a file in the app's folder");
    }
    return refuse(method, url, 'not permitted');
  };
}

function box(base: FetchLike, getToken: () => Promise<string>): Putter {
  /** The ids of folders this store has found or made to be the app's folder. Uploads go nowhere else. */
  const ours = new Set<string>();
  const guarded = boxGuard(base, ours);
  const auth = async () => ({ Authorization: `Bearer ${await getToken()}` });
  const rootId = (root: CloudEntry | null) => (root ? root.ref.replace(/^d_/, '') : '0');
  const children = async (folderId: string): Promise<{ type: string; id: string; name: string }[]> => {
    const out: { type: string; id: string; name: string }[] = [];
    for (let offset = 0; ; offset += 1000) {
      const res = await guarded(`${BOX}/folders/${folderId}/items?fields=id,type,name&limit=1000&offset=${offset}`, {
        headers: await auth(),
      });
      if (!res.ok) await fail(res, 'Looking in the Box folder');
      const page = (await res.json()) as { entries: { type: string; id: string; name: string }[]; total_count: number };
      out.push(...page.entries);
      if (offset + 1000 >= page.total_count) return out;
    }
  };
  const folder = async (root: CloudEntry | null, make: boolean): Promise<string | null> => {
    const found = (await children(rootId(root))).find((e) => e.type === 'folder' && e.name === DERIVED_FOLDER);
    if (found) {
      ours.add(found.id);
      return found.id;
    }
    if (!make) return null;
    const res = await guarded(`${BOX}/folders`, {
      method: 'POST',
      headers: { ...(await auth()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: DERIVED_FOLDER, parent: { id: rootId(root) } }),
    });
    if (!res.ok) await fail(res, "Making the app's folder in Box");
    const made = (await res.json()) as { id: string };
    ours.add(made.id);
    return made.id;
  };
  return {
    async put(root, name, bytes) {
      const parent = (await folder(root, true))!;
      const form = new FormData();
      form.set('attributes', JSON.stringify({ name, parent: { id: parent } }));
      form.set('file', new Blob([new Uint8Array(bytes)]), name);
      const res = await guarded(BOX_UPLOAD, { method: 'POST', headers: await auth(), body: form });
      if (res.ok) return true;
      if (res.status === 409) return false;
      return fail(res, 'Saving the derived copy to Box');
    },
    async fetch(root, name) {
      const parent = await folder(root, false);
      if (!parent) return null;
      const file = (await children(parent)).find((e) => e.type === 'file' && e.name === name);
      if (!file) return null;
      const res = await guarded(`${BOX}/files/${file.id}/content`, { headers: await auth() });
      if (!res.ok) await fail(res, 'Reading the derived copy from Box');
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

/**
 * The check every request made here passes through, on its own, so it can be tested with requests
 * the code above would never make. `boxFolders` are the Box folder ids known to be the app's folder.
 */
export function derivedFetch(provider: CloudProvider, base: FetchLike, boxFolders: Set<string> = new Set()): FetchLike {
  return provider === 'dropbox'
    ? dropboxGuard(base)
    : provider === 'onedrive'
      ? onedriveGuard(base)
      : boxGuard(base, boxFolders);
}

export function createDerivedStore(
  provider: CloudProvider,
  getToken: () => Promise<string>,
  baseFetch: FetchLike = (url, init) => fetch(url, init),
): DerivedStore {
  const store =
    provider === 'dropbox'
      ? dropbox(baseFetch, getToken)
      : provider === 'onedrive'
        ? onedrive(baseFetch, getToken)
        : box(baseFetch, getToken);
  const bad = (name: string) => Promise.reject(new Error(`"${name}" is not a file name the app can save under.`));
  return {
    save: async (root, name, bytes) => {
      if (!ok(name)) return bad(name);
      await store.put(root, name, bytes);
    },
    async saveNew(root, name, bytes) {
      if (!ok(name)) return bad(name);
      for (let n = 1; n < 100; n++) {
        const tried = numberedName(name, n);
        if (ok(tried) && (await store.put(root, tried, bytes))) return tried;
      }
      throw new Error(`Too many files named "${name}" in the app's folder.`);
    },
    fetch: (root, name) => (ok(name) ? store.fetch(root, name) : Promise.resolve(null)),
  };
}

/**
 * A connector that passes over the app's own folder: it is not listed, not searched, and nothing in
 * it can be opened as a document. What is in there are copies, already on record as derived from
 * their originals; read as documents in their own right they would be mistaken for originals.
 */
export function aroundDerived(c: Connector): Connector {
  const ours = (e: CloudEntry) => inDerivedFolder(e.path);
  const no = () =>
    new Error(
      `That is in "${DERIVED_FOLDER}", the folder where the app keeps copies it made. Open the original document instead.`,
    );
  return {
    provider: c.provider,
    account: () => c.account(),
    async list(folder, cursor) {
      if (folder && ours(folder)) throw no();
      const page = await c.list(folder, cursor);
      return { ...page, entries: page.entries.filter((e) => !ours(e)) };
    },
    ...(c.listAll
      ? {
          async listAll(root: CloudEntry | null, cursor?: string) {
            if (root && ours(root)) throw no();
            const page = await c.listAll!(root, cursor);
            return { ...page, entries: page.entries.filter((e) => !ours(e)) };
          },
        }
      : {}),
    async stat(ref) {
      const entry = await c.stat(ref);
      if (ours(entry)) throw no();
      return entry;
    },
    search: async (query, root, limit) => (await c.search(query, root, limit)).filter((e) => !ours(e)),
    download: (entry) => (ours(entry) ? Promise.reject(no()) : c.download(entry)),
    ...(c.downloadStream
      ? {
          async *downloadStream(entry: CloudEntry) {
            if (ours(entry)) throw no();
            yield* c.downloadStream!(entry);
          },
        }
      : {}),
    within: (entry, root) => c.within(entry, root),
    recomputeHash: (algo, bytes) => c.recomputeHash(algo, bytes),
    ...(c.hasher ? { hasher: (algo: string) => c.hasher!(algo) } : {}),
    ...(c.anchorOf ? { anchorOf: (folder: CloudEntry) => c.anchorOf!(folder) } : {}),
    ...(c.locate ? { locate: (anchor: SourceAnchor, ref?: string) => c.locate!(anchor, ref) } : {}),
  };
}
