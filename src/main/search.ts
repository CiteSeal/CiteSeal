import fs from 'node:fs';
import path from 'node:path';
import type { CloudEntry, Project, SearchHit, SearchResult, Source } from '../shared/types';
import type { AuditLog } from './audit';
import type { Connector } from './connectors/types';
import { MAX_DOWNLOAD_BYTES } from './connectors/types';
import type { AccessInfo, EvidenceStore } from './evidence';
import { atomicWrite, now, readJson } from './util';

/**
 * Search across every document in a project.
 *
 * To be searched a document has to be read, so indexing a project opens each file the same way
 * the reviewer would: it is fingerprinted and recorded as evidence. The words of each page are
 * then kept in an index on this computer, so later searches do not read every file again. That
 * index is a copy of the documents' text; it can be deleted at any time and is rebuilt on the
 * next search. A file is read again only when its version at the source has changed.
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
interface ProjectIndex { v: 1; builtAt: string; files: Record<string, IndexedFile> }

export interface IndexStatus { files: number; searchable: number; pages: number; skipped: number; builtAt: string | null; bytes: number }

const MAX_FILES = 3000;
const key = (sourceId: string, ref: string) => `${sourceId}:${ref}`;

export function createSearch(deps: { dataDir: string; evidence: EvidenceStore; audit: AuditLog; connectorFor(connectionId: string): Connector }) {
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
  async function refresh(project: Project, access: AccessInfo, onProgress?: (done: number, name: string) => void): Promise<{ read: number; unchanged: number; skipped: number }> {
    const index = load(project.id);
    const seen = new Set<string>();
    let read = 0;
    let unchanged = 0;
    let count = 0;
    for (const source of project.sources) {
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
          const rec = await deps.evidence.acquire({ projectId: project.id, source, connector, fileRef: entry.ref, actor: access.actor });
          deps.evidence.open(rec.id, project.id, access);
          const text = await deps.evidence.text(rec);
          index.files[k] = { ...base, evidenceId: rec.id, unit: text.unit, pages: text.pages, ...(text.ocr ? { ocr: Object.keys(text.ocr).map(Number) } : {}) };
          read += 1;
        } catch (err) {
          index.files[k] = { ...base, skipped: (err as Error).message.slice(0, 160) };
        }
        // Saved as it goes, so a long first pass that is interrupted does not start over.
        if (read % 10 === 0) atomicWrite(fileOf(project.id), JSON.stringify(index));
      }
    }
    for (const k of Object.keys(index.files)) if (!seen.has(k)) delete index.files[k];
    index.builtAt = now();
    atomicWrite(fileOf(project.id), JSON.stringify(index), 0o600);
    return { read, unchanged, skipped: Object.values(index.files).filter((f) => f.skipped).length };
  }

  /**
   * What to look for: words that must all be on the same page, and "phrases in quotes" that must
   * appear exactly. Case and spacing are ignored.
   */
  function parse(query: string): string[] {
    const terms: string[] = [];
    const rest = query.replace(/"([^"]+)"/g, (_m, phrase: string) => { terms.push(phrase); return ' '; });
    terms.push(...rest.split(/\s+/));
    return [...new Set(terms.map((t) => t.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).filter((t) => t.length > 0))];
  }

  function find(projectId: string, query: string, limit: number): SearchResult {
    const terms = parse(query);
    const index = load(projectId);
    const files = Object.values(index.files);
    const searchable = files.filter((f) => f.pages);
    if (terms.length === 0) throw new Error('Say what to search for.');
    const hits: (SearchHit & { score: number })[] = [];
    const perDocument = new Map<string, { evidenceId: string; name: string; path: string; pages: number }>();
    for (const f of searchable) {
      f.pages!.forEach((raw, i) => {
        const text = raw.normalize('NFKC').replace(/\s+/g, ' ');
        const lower = text.toLowerCase();
        let score = 0;
        let first = -1;
        for (const t of terms) {
          let at = lower.indexOf(t);
          if (at < 0) return;
          if (first < 0 || at < first) first = at;
          for (; at >= 0; at = lower.indexOf(t, at + t.length)) score += 1;
        }
        const doc = perDocument.get(f.evidenceId!) ?? { evidenceId: f.evidenceId!, name: f.name, path: f.path, pages: 0 };
        doc.pages += 1;
        perDocument.set(f.evidenceId!, doc);
        const from = Math.max(0, first - 110);
        // Transcripts print a column of line numbers down each page; in a snippet they are only noise.
        const around = text.slice(from, first + 230).replace(/(?:\b\d{1,2}\b\s+){6,}/g, ' ').trim();
        hits.push({
          evidenceId: f.evidenceId!, name: f.name, path: f.path, unit: f.unit!, page: i + 1, score,
          snippet: `${from > 0 ? '…' : ''}${around}${first + 230 < text.length ? '…' : ''}`,
          ...(f.ocr?.includes(i + 1) ? { ocr: true } : {}),
        });
      });
    }
    hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.page - b.page);
    return {
      query, terms,
      totalPages: hits.length,
      documents: [...perDocument.values()].sort((a, b) => b.pages - a.pages),
      hits: hits.slice(0, limit).map(({ score: _s, ...h }) => h),
      searched: { documents: searchable.length, pages: searchable.reduce((n, f) => n + f.pages!.length, 0), notSearchable: files.length - searchable.length },
    };
  }

  return {
    /** Update the index, then search it. */
    async search(project: Project, query: string, access: AccessInfo, limit = 30, onProgress?: (done: number, name: string) => void): Promise<SearchResult> {
      const built = await refresh(project, access, onProgress);
      const result = find(project.id, query, limit);
      deps.audit.append({
        actor: access.actor, projectId: project.id, action: 'project.search',
        detail: { query, pagesMatching: result.totalPages, documentsMatching: result.documents.length, documentsSearched: result.searched.documents, newlyRead: built.read, via: access.via },
      });
      return result;
    },
    status(projectId: string): IndexStatus {
      const index = load(projectId);
      const files = Object.values(index.files);
      const file = fileOf(projectId);
      return {
        files: files.length, searchable: files.filter((f) => f.pages).length, pages: files.reduce((n, f) => n + (f.pages?.length ?? 0), 0),
        skipped: files.filter((f) => f.skipped).length, builtAt: index.builtAt || null, bytes: fs.existsSync(file) ? fs.statSync(file).size : 0,
      };
    },
    /** Delete the kept text. The next search reads the documents again. */
    clear(projectId: string, actor: string): void {
      cache.delete(projectId);
      fs.rmSync(fileOf(projectId), { force: true });
      deps.audit.append({ actor, projectId, action: 'project.index_delete', detail: {} });
    },
  };
}

export type ProjectSearch = ReturnType<typeof createSearch>;
