import { errorText } from '../shared/text';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CloudEntry,
  Project,
  ProviderSearch,
  SearchFileMatch,
  SearchHit,
  SearchResult,
  Source,
} from '../shared/types';
import type { AuditLog } from './audit';
import type { Connector } from './connectors/types';
import { MAX_DOWNLOAD_BYTES } from './connectors/types';
import type { AccessInfo, EvidenceStore } from './evidence';
import { atomicWrite, now, readJson } from './util';
import { termPattern, withoutWildcards } from '../shared/searchTerms';

/**
 * Search across every document in a project.
 *
 * Documents in cloud storage are never downloaded to be searched. The words are handed to the
 * storage provider's own search, limited to the project's folder, and what comes back is a list
 * of files. A file is fetched only when a person or the assistant then opens it.
 *
 * Folders on this computer are different: nothing has to be fetched, so each file is read where
 * it is, fingerprinted and recorded as evidence, and the words of each page are kept in an index
 * so later searches do not read every file again. That index is a copy of the documents' text; it
 * can be deleted at any time and is rebuilt on the next search. A file is read again only when it
 * has changed.
 */

interface IndexedFile {
  version: string | null;
  name: string;
  path: string;
  sourceId: string;
  evidenceId?: string;
  unit?: 'page' | 'section' | 'frame';
  pages?: string[];
  /** Page numbers read by OCR. */
  ocr?: number[];
  /** Why it has no text: an unsupported type, too large, could not be opened. */
  skipped?: string;
}
interface ProjectIndex {
  v: 1;
  builtAt: string;
  files: Record<string, IndexedFile>;
}

export interface IndexStatus {
  files: number;
  searchable: number;
  pages: number;
  skipped: number;
  builtAt: string | null;
  bytes: number;
}

const MAX_FILES = 3000;
/** How many files to ask each storage provider for. */
export const PROVIDER_MATCHES = 50;
/** A source whose files would have to be downloaded to be read. */
export const isCloudSource = (source: Source): boolean => source.provider !== 'local';
const key = (sourceId: string, ref: string) => `${sourceId}:${ref}`;

export function createSearch(deps: {
  dataDir: string;
  evidence: EvidenceStore;
  audit: AuditLog;
  connectorFor(connectionId: string): Connector;
}) {
  const dir = path.join(deps.dataDir, 'index');
  fs.mkdirSync(dir, { recursive: true });
  const fileOf = (projectId: string) => path.join(dir, `${projectId.replace(/[^\w-]/g, '_')}.json`);
  const cache = new Map<string, ProjectIndex>();
  const load = (projectId: string): ProjectIndex => {
    let index = cache.get(projectId);
    if (!index) {
      index = readJson<ProjectIndex>(fileOf(projectId), { v: 1, builtAt: '', files: {} });
      cache.set(projectId, index);
    }
    return index;
  };

  /** Every file under a source's folder, walking into subfolders. */
  async function* walk(connector: Connector, source: Source): AsyncGenerator<CloudEntry> {
    const pending: (CloudEntry | null)[] = [source.root];
    while (pending.length > 0) {
      const folder = pending.shift()!;
      let cursor: string | undefined;
      do {
        const page = await connector.list(folder, cursor);
        for (const e of page.entries) {
          if (!connector.within(e, source.root)) continue;
          if (e.kind === 'folder') pending.push(e);
          else yield e;
        }
        cursor = page.nextCursor;
      } while (cursor);
    }
  }

  /** Bring the index up to date: read what is new or changed, drop what is gone. */
  async function refresh(
    project: Project,
    access: AccessInfo,
    onProgress?: (done: number, name: string) => void,
  ): Promise<{ read: number; unchanged: number; skipped: number }> {
    const index = load(project.id);
    const seen = new Set<string>();
    let read = 0;
    let unchanged = 0;
    let count = 0;
    let sinceSave = 0;
    for (const source of project.sources) {
      // Cloud files are searched where they are stored; text kept from them by an earlier version is dropped below.
      if (isCloudSource(source)) continue;
      let connector: Connector;
      try {
        connector = deps.connectorFor(source.connectionId);
      } catch {
        continue; // a shared source this person has no account for
      }
      for await (const entry of walk(connector, source)) {
        if (++count > MAX_FILES) break;
        const k = key(source.id, entry.ref);
        seen.add(k);
        const known = index.files[k];
        if (known && known.version !== null && known.version === (entry.version ?? null)) {
          unchanged += 1;
          continue;
        }
        const base = { version: entry.version ?? null, name: entry.name, path: entry.path, sourceId: source.id };
        onProgress?.(read + unchanged, entry.name);
        if ((entry.size ?? 0) > MAX_DOWNLOAD_BYTES) {
          index.files[k] = { ...base, skipped: 'larger than the acquisition limit' };
          continue;
        }
        try {
          // Reading a file to index it is opening it: fingerprinted, recorded, and logged like any other access.
          const rec = await deps.evidence.acquire({
            projectId: project.id,
            source,
            connector,
            fileRef: entry.ref,
            actor: access.actor,
          });
          deps.evidence.open(rec.id, project.id, access);
          const text = await deps.evidence.text(rec);
          index.files[k] = {
            ...base,
            evidenceId: rec.id,
            unit: text.unit,
            pages: text.pages,
            ...(text.ocr ? { ocr: Object.keys(text.ocr).map(Number) } : {}),
          };
          read += 1;
        } catch (err) {
          index.files[k] = { ...base, skipped: errorText(err).slice(0, 160) };
        }
        // Saved every ten files as it goes, so a long first pass that is interrupted does not start over.
        if (++sinceSave >= 10) {
          atomicWrite(fileOf(project.id), JSON.stringify(index));
          sinceSave = 0;
        }
      }
    }
    for (const k of Object.keys(index.files)) if (!seen.has(k)) delete index.files[k];
    index.builtAt = now();
    atomicWrite(fileOf(project.id), JSON.stringify(index), 0o600);
    return { read, unchanged, skipped: Object.values(index.files).filter((f) => f.skipped).length };
  }

  /** Ask each cloud source's provider to search its own copy of the project's folder. Nothing is downloaded. */
  async function atProviders(
    project: Project,
    query: string,
  ): Promise<{ files: SearchFileMatch[]; providers: ProviderSearch[] }> {
    const files: SearchFileMatch[] = [];
    const providers: ProviderSearch[] = [];
    for (const source of project.sources.filter(isCloudSource)) {
      const base = { sourceId: source.id, provider: source.provider, folder: source.root?.path ?? '/' };
      if (source.unreachable) {
        providers.push({ ...base, matches: 0, error: 'The account connected here has no access to this folder.' });
        continue;
      }
      let connector: Connector;
      try {
        connector = deps.connectorFor(source.connectionId);
      } catch {
        providers.push({ ...base, matches: 0, error: 'You have no account connected for this source.' });
        continue;
      }
      try {
        const words = withoutWildcards(query);
        if (!words) {
          providers.push({ ...base, matches: 0 });
          continue;
        }
        const found = (await connector.search(words, source.root, PROVIDER_MATCHES)).filter(
          (e) => e.kind === 'file' && connector.within(e, source.root),
        );
        for (const e of found) {
          files.push({
            sourceId: source.id,
            provider: source.provider,
            fileRef: e.ref,
            name: e.name,
            path: e.path,
            ...(e.size !== undefined ? { size: e.size } : {}),
            ...(e.modifiedAt ? { modifiedAt: e.modifiedAt } : {}),
          });
        }
        providers.push({
          ...base,
          matches: found.length,
          ...(found.length >= PROVIDER_MATCHES ? { capped: true } : {}),
        });
      } catch (err) {
        providers.push({ ...base, matches: 0, error: errorText(err).slice(0, 200) });
      }
    }
    return { files, providers };
  }

  /** Forget text kept from cloud files by an earlier version of the app. */
  function dropCloudText(project: Project): void {
    const cloud = new Set(project.sources.filter(isCloudSource).map((s) => s.id));
    const local = new Set(project.sources.filter((s) => !isCloudSource(s)).map((s) => s.id));
    const index = load(project.id);
    const stale = Object.keys(index.files).filter(
      (k) => cloud.has(index.files[k].sourceId) || !local.has(index.files[k].sourceId),
    );
    if (stale.length === 0) return;
    for (const k of stale) delete index.files[k];
    if (Object.keys(index.files).length === 0) {
      cache.delete(project.id);
      fs.rmSync(fileOf(project.id), { force: true });
    } else atomicWrite(fileOf(project.id), JSON.stringify(index), 0o600);
  }

  /**
   * What to look for: words that must all be on the same page, and "phrases in quotes" that must
   * appear exactly. A * inside a word stands for any letters. Case and spacing are ignored.
   */
  function parse(query: string): string[] {
    const terms: string[] = [];
    const rest = query.replace(/"([^"]+)"/g, (_m, phrase: string) => {
      terms.push(phrase);
      return ' ';
    });
    terms.push(...rest.split(/\s+/));
    return [
      ...new Set(
        terms
          .map((t) => t.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim())
          .filter((t) => t.replace(/\*/g, '').length > 0),
      ),
    ];
  }

  function find(project: Project, query: string, limit: number): Omit<SearchResult, 'files' | 'providers'> {
    const terms = parse(query);
    const index = load(project.id);
    // Folders on this computer come from the index; cloud documents only where the app has already read them.
    const cloud = new Set(project.sources.filter(isCloudSource).map((s) => s.id));
    const onRecord = deps.evidence.textsOnRecord(project.id, cloud).map(({ rec, text }) => ({
      name: rec.name,
      path: rec.path,
      sourceId: rec.sourceId,
      version: rec.version,
      evidenceId: rec.id,
      unit: text.unit,
      pages: text.pages,
      ...(text.ocr ? { ocr: Object.keys(text.ocr).map(Number) } : {}),
    }));
    const files = [...Object.values(index.files), ...onRecord];
    const searchable = files.filter((f) => f.pages);
    if (terms.length === 0) throw new Error('Say what to search for.');
    const patterns = terms.map((t) => new RegExp(termPattern(t), 'gu'));
    const hits: (SearchHit & { score: number })[] = [];
    const perDocument = new Map<string, { evidenceId: string; name: string; path: string; pages: number }>();
    for (const f of searchable) {
      f.pages!.forEach((raw, i) => {
        const text = raw.normalize('NFKC').replace(/\s+/g, ' ');
        const lower = text.toLowerCase();
        let score = 0;
        let first = -1;
        for (const re of patterns) {
          re.lastIndex = 0;
          let n = 0;
          for (let m = re.exec(lower); m; m = re.exec(lower)) {
            if (first < 0 || m.index < first) first = m.index;
            n += 1;
            if (m[0].length === 0) re.lastIndex += 1;
          }
          if (n === 0) return;
          score += n;
        }
        const doc = perDocument.get(f.evidenceId!) ?? {
          evidenceId: f.evidenceId!,
          name: f.name,
          path: f.path,
          pages: 0,
        };
        doc.pages += 1;
        perDocument.set(f.evidenceId!, doc);
        const from = Math.max(0, first - 110);
        // Transcripts print a column of line numbers down each page; in a snippet they are only noise.
        const around = text
          .slice(from, first + 230)
          .replace(/(?:\b\d{1,2}\b\s+){6,}/g, ' ')
          .trim();
        hits.push({
          evidenceId: f.evidenceId!,
          name: f.name,
          path: f.path,
          unit: f.unit!,
          page: i + 1,
          score,
          snippet: `${from > 0 ? '…' : ''}${around}${first + 230 < text.length ? '…' : ''}`,
          ...(f.ocr?.includes(i + 1) ? { ocr: true } : {}),
        });
      });
    }
    hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.page - b.page);
    return {
      query,
      terms,
      totalPages: hits.length,
      documents: [...perDocument.values()].sort((a, b) => b.pages - a.pages),
      hits: hits.slice(0, limit).map(({ score: _s, ...h }) => h),
      searched: {
        documents: searchable.length,
        pages: searchable.reduce((n, f) => n + f.pages!.length, 0),
        notSearchable: files.length - searchable.length,
      },
    };
  }

  return {
    /**
     * Read, fingerprint and record as evidence every file in the project's folders on this computer
     * that is new or changed, as the first search does. Cloud folders are left alone: nothing is downloaded.
     */
    async readLocalFolders(
      project: Project,
      access: AccessInfo,
      onProgress?: (done: number, name: string) => void,
    ): Promise<void> {
      if (project.sources.some((s) => !isCloudSource(s))) await refresh(project, access, onProgress);
    },
    /** Search folders on this computer through the index, and cloud folders through their provider. */
    async search(
      project: Project,
      query: string,
      access: AccessInfo,
      limit = 30,
      onProgress?: (done: number, name: string) => void,
    ): Promise<SearchResult> {
      if (query.trim().length === 0) throw new Error('Say what to search for.');
      dropCloudText(project);
      const hasLocal = project.sources.some((s) => !isCloudSource(s));
      const built = hasLocal ? await refresh(project, access, onProgress) : { read: 0 };
      const local = find(project, query, limit);
      const remote = await atProviders(project, query);
      const result: SearchResult = { ...local, ...remote };
      deps.audit.append({
        actor: access.actor,
        projectId: project.id,
        action: 'project.search',
        detail: {
          query,
          pagesMatching: result.totalPages,
          documentsMatching: result.documents.length,
          documentsSearched: result.searched.documents,
          newlyRead: built.read,
          via: access.via,
          // The words of the query left this computer for each provider named here.
          ...(remote.providers.length > 0
            ? {
                sentTo: remote.providers.map((p) => ({
                  sourceId: p.sourceId,
                  provider: p.provider,
                  folder: p.folder,
                  filesMatching: p.matches,
                  ...(p.error ? { error: p.error } : {}),
                })),
              }
            : {}),
        },
      });
      return result;
    },
    status(project: Project): IndexStatus {
      dropCloudText(project);
      const projectId = project.id;
      const index = load(projectId);
      const files = Object.values(index.files);
      const file = fileOf(projectId);
      return {
        files: files.length,
        searchable: files.filter((f) => f.pages).length,
        pages: files.reduce((n, f) => n + (f.pages?.length ?? 0), 0),
        skipped: files.filter((f) => f.skipped).length,
        builtAt: index.builtAt || null,
        bytes: fs.existsSync(file) ? fs.statSync(file).size : 0,
      };
    },
    /** Delete the kept text. The next search reads the documents again. */
    clear(projectId: string, actor: string): void {
      cache.delete(projectId);
      fs.rmSync(fileOf(projectId), { force: true });
      deps.audit.append({ actor, projectId, action: 'project.index_delete', detail: {} });
    },
    /** Forget a deleted project's kept text. Its deletion is recorded by the caller. */
    drop(projectId: string): void {
      cache.delete(projectId);
      fs.rmSync(fileOf(projectId), { force: true });
    },
  };
}

export type ProjectSearch = ReturnType<typeof createSearch>;
