import { errorText } from '../shared/text';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CloudEntry,
  EvidenceRecord,
  Project,
  ProviderSearch,
  SearchFileMatch,
  SearchHit,
  SearchResult,
  Source,
} from '../shared/types';
import type { AuditLog } from './audit';
import type { Connector } from './connectors/types';
import { acquisitionRoute } from './connectors/types';
import { isOutlookDataFile } from './email/read';
import { DERIVED_FOLDER } from './connectors/derived';
import type { AccessInfo, EvidenceStore } from './evidence';
import { now } from './util';
import { fileKey } from './fileindex';
import { UnsupportedDocument } from './extract';
import { TOO_LARGE_REASON } from './skipReason';
import { SHEET_EXT } from './spreadsheet';
import { isArchiveEntry } from '../shared/parts';

/** Kinds of file earlier versions of the app passed over as unreadable, which it reads now. */
const READ_SINCE = new Set([
  ...SHEET_EXT,
  '.doc',
  '.msg',
  '.mbox',
  '.zip',
  '.pptx',
  '.pptm',
  '.ppsx',
  '.ppsm',
  '.ppt',
  '.pps',
]);
/**
 * Kinds of file the app reads more of than it did, with when: one indexed before then is read again once. A .docx
 * has been read with its tracked changes, hidden text, notes, headers and comments since this date; an .xls with the
 * text of its formulas and the rest of what it holds, and every workbook with time past a day as Excel shows it,
 * since December 6.
 */
const READ_AGAIN_IF_BEFORE: Record<string, string> = {
  '.docx': '2026-12-03T21:00:00.000Z',
  '.eml': '2026-12-03T21:40:00.000Z',
  ...Object.fromEntries(['.xls', '.xlsx', '.xlsm', '.ods'].map((ext) => [ext, '2026-12-06T01:00:00.000Z'])),
};
import type { FullText } from './fullText';
import type { MeaningIndex } from './meaning';
import { useIndexedPages } from './textCopies';
import { termPattern, withoutWildcards } from '../shared/searchTerms';

/**
 * Search across every document in a project, and the reading that makes it possible.
 *
 * The words of every document the app has read are kept in a full-text index in its database (`fullText.ts`), so a
 * search looks them up instead of reading every page. Folders on this computer are read into it as they are searched:
 * nothing has to be fetched, so each new or changed file is read where it is, fingerprinted and recorded as evidence.
 * Cloud files are read into it when the automated checks download the project's folders (`readAll`), or when a person
 * or the assistant opens one. A search also hands its words to each cloud provider's own search, limited to the
 * project's folder, so files not yet downloaded are still found by name and content there.
 */

export interface IndexStatus {
  files: number;
  searchable: number;
  pages: number;
  skipped: number;
  builtAt: string | null;
  bytes: number;
}

/** The most files one reading of a project's folders takes on. */
const MAX_FILES = 5000;
/** How much of a page is shown before and after the first match in a snippet: enough to read the sentence it is in. */
const SNIPPET_BEFORE = 110;
const SNIPPET_AFTER = 230;
/** How many files to ask each storage provider for. */
export const PROVIDER_MATCHES = 50;
/** A source whose files would have to be downloaded to be read. */
export const isCloudSource = (source: Source): boolean => source.provider !== 'local';

/** How a reading of the project's folders went, for the automated checks to report. */
export interface FolderReading {
  /** Files found in the folders. */
  files: number;
  /** Downloaded or read now: new, or changed since they were last read. */
  read: number;
  /** Already read at the version the folder has now. */
  unchanged: number;
  /** Files that could not be read, and why. */
  failed: { name: string; path: string; reason: string }[];
  /** Folders this computer could not reach, by name. */
  unreachable: string[];
  /** True when the folders held more files than one reading takes on. */
  truncated: boolean;
}

export function createSearch(deps: {
  dataDir: string;
  evidence: EvidenceStore;
  audit: AuditLog;
  fullText: FullText;
  /** Search by meaning, asked after the words are looked up. */
  meaning?: MeaningIndex;
  connectorFor(connectionId: string): Connector;
  /** Let go of downloaded copies no longer needed, when nothing else is using them. */
  releaseWhenIdle?(): void;
}) {
  const { fullText } = deps;
  // Text copies are compared by the pages the index keeps, once a document's own kept text is gone.
  useIndexedPages((projectId, fileKey) => fullText.filePages(projectId, fileKey));
  // An earlier version kept each project's text in a JSON file here; the index in the database replaces it.
  fs.rmSync(path.join(deps.dataDir, 'index'), { recursive: true, force: true });

  /** Every file under a source's folder, walking into subfolders, leaving out the copies the app keeps for itself. */
  async function* walk(connector: Connector, source: Source): AsyncGenerator<CloudEntry> {
    const pending: (CloudEntry | null)[] = [source.root];
    while (pending.length > 0) {
      const folder = pending.shift()!;
      let cursor: string | undefined;
      do {
        const page = await connector.list(folder, cursor);
        for (const e of page.entries) {
          if (!connector.within(e, source.root)) continue;
          if (e.kind === 'folder') {
            if (e.name !== DERIVED_FOLDER) pending.push(e);
          } else yield e;
        }
        cursor = page.nextCursor;
      } while (cursor);
    }
  }

  /** The label a folder is named by when it cannot be reached. */
  const label = (source: Source) =>
    source.uploads
      ? 'Files added to this project'
      : source.provider === 'local'
        ? (source.localPath ?? 'a folder')
        : (source.root?.path ?? 'Entire drive');

  /**
   * Bring the index up to date with the project's folders: read (and, for cloud folders, download) each file that is
   * new or changed, fingerprint it and record it as evidence, keep its text, and forget files that are gone. Only the
   * sources `which` lets through are read.
   */
  async function readFolders(
    project: Project,
    access: AccessInfo,
    which: (source: Source) => boolean,
    /** `downloaded` is whether the file comes from cloud storage (downloaded) or a folder on this computer (read where it is). */
    onProgress?: (done: number, total: number, name: string, downloaded: boolean) => void,
  ): Promise<FolderReading> {
    const reading: FolderReading = { files: 0, read: 0, unchanged: 0, failed: [], unreachable: [], truncated: false };
    // First every file is listed, so the reading can say how far it has got.
    const todo: { source: Source; connector: Connector; entry: CloudEntry }[] = [];
    const walked = new Set<string>();
    const sources = project.sources.filter(which);
    for (const source of sources) {
      if (source.unreachable) {
        reading.unreachable.push(label(source));
        continue;
      }
      try {
        const connector = deps.connectorFor(source.connectionId);
        for await (const entry of walk(connector, source)) {
          if (todo.length >= MAX_FILES) {
            reading.truncated = true;
            break;
          }
          todo.push({ source, connector, entry });
          walked.add(fileKey(source.id, entry.ref));
        }
      } catch {
        // No account for this source on this computer, or it cannot be reached right now.
        reading.unreachable.push(label(source));
      }
    }
    reading.files = todo.length;
    for (const [i, { source, connector, entry }] of todo.entries()) {
      const k = fileKey(source.id, entry.ref);
      const known = fullText.file(project.id, k);
      // The same version as last read: nothing is fetched again.
      // A workbook or a Word 97–2003 document passed over before the app could read them is read now, and a file
      // whose kind the app has since learned to read more of is read again once.
      const ext = path.extname(entry.name).toLowerCase();
      // An Outlook data file passed over before the app read them (as unsupported, or as too large) is read now.
      const outlookSince =
        isOutlookDataFile(entry.name) && (known?.skipKind === 'unsupported-type' || known?.skipKind === 'too-large');
      const readableSince =
        outlookSince ||
        (known?.skipKind === 'unsupported-type' && READ_SINCE.has(ext)) ||
        (known !== null && !known.skipped && known.indexedAt < (READ_AGAIN_IF_BEFORE[ext] ?? ''));
      if (
        known &&
        !known.gone &&
        !readableSince &&
        known.version !== null &&
        known.version === (entry.version ?? null)
      ) {
        reading.unchanged += 1;
        onProgress?.(i + 1, todo.length, entry.name, isCloudSource(source));
        // An archive read before, by a person or the assistant, may have files whose text is not kept yet.
        const archive = known.evidenceId
          ? deps.evidence.recordsOf(project.id).find((e) => e.id === known.evidenceId)
          : undefined;
        if (archive && deps.evidence.isArchive(archive)) await readArchive(project, archive, access);
        continue;
      }
      onProgress?.(i, todo.length, entry.name, isCloudSource(source));
      const base = {
        projectId: project.id,
        fileKey: k,
        sourceId: source.id,
        name: entry.name,
        path: entry.path,
        version: entry.version ?? null,
      };
      // A file too large for memory is read for search only when it is of a kind read from disk (an Outlook data file,
      // streamed into the store and read from there); anything else that large is not acquired at all.
      if (acquisitionRoute(entry.name, entry.size, deps.evidence.limits) === 'refuse') {
        fullText.putSkipped(base, TOO_LARGE_REASON, now(), 'too-large');
        reading.failed.push({ name: entry.name, path: entry.path, reason: TOO_LARGE_REASON });
        continue;
      }
      try {
        // Reading a file is opening it: downloaded where it is stored elsewhere, fingerprinted, recorded, and logged.
        const rec = await deps.evidence.acquire({
          projectId: project.id,
          source,
          connector,
          fileRef: entry.ref,
          actor: access.actor,
          ...(access.byApp && access.user ? { forUser: access.user } : {}),
        });
        deps.evidence.open(rec.id, project.id, access);
        const text = await deps.evidence.text(rec);
        fullText.putDocument(rec, k, text, now());
        reading.read += 1;
        // An archive was unpacked as it was read: each file in it is read in turn, as a file of its own.
        if (deps.evidence.isArchive(rec)) await readArchive(project, rec, access);
      } catch (err) {
        const reason = errorText(err).slice(0, 160);
        fullText.putSkipped(base, reason, now(), err instanceof UnsupportedDocument ? err.kind : undefined);
        reading.failed.push({ name: entry.name, path: entry.path, reason });
      } finally {
        // A downloaded copy is not kept past its reading unless sealed copies are kept.
        deps.releaseWhenIdle?.();
      }
    }
    // Files gone from folders that were read in full are forgotten; a folder not reached keeps what it had.
    if (!reading.truncated) {
      const reached = new Set(sources.filter((s) => !reading.unreachable.includes(label(s))).map((s) => s.id));
      fullText.keepOnly(project.id, reached, walked, now());
    }
    return reading;
  }

  /**
   * Read the files unpacked from an archive into the index, each under its own key, as files of their own: opened (and
   * so logged) and read as any file is. A file whose text is kept already is not read again. An archive among them is
   * read in turn, which unpacks it, as deep as archives are unpacked. The files of earlier versions of the same archive
   * are taken out of the index, so a search finds only what the archive holds now.
   */
  async function readArchive(project: Project, archive: EvidenceRecord, access: AccessInfo): Promise<void> {
    const key = fileKey(archive.sourceId, archive.fileRef);
    if (!archive.derivedFrom)
      for (const earlier of deps.evidence.recordsOf(project.id))
        if (earlier.id !== archive.id && !earlier.derivedFrom && fileKey(earlier.sourceId, earlier.fileRef) === key)
          for (const gone of entriesUnder(earlier)) fullText.forgetDocument(project.id, gone.id);
    for (const file of deps.evidence.entriesOf(archive)) {
      const k = fileKey(file.sourceId, file.fileRef);
      try {
        if (!fullText.hasDocument(project.id, file.id)) {
          deps.evidence.open(file.id, project.id, access);
          fullText.putDocument(file, k, await deps.evidence.text(file), now());
        }
      } catch (err) {
        fullText.putSkipped(
          {
            projectId: project.id,
            fileKey: k,
            sourceId: file.sourceId,
            name: file.name,
            path: file.path,
            version: file.version,
          },
          errorText(err).slice(0, 160),
          now(),
          err instanceof UnsupportedDocument ? err.kind : undefined,
        );
      } finally {
        deps.releaseWhenIdle?.();
      }
      if (deps.evidence.isArchive(file)) await readArchive(project, file, access);
    }
  }

  /** Every file unpacked from an archive, and from the archives in it. */
  function entriesUnder(archive: EvidenceRecord, seen = new Set<string>()): EvidenceRecord[] {
    if (seen.has(archive.id)) return [];
    seen.add(archive.id);
    return deps.evidence.entriesOf(archive).flatMap((e) => [e, ...entriesUnder(e, seen)]);
  }

  /**
   * Whether a file from an archive is one of what its archive holds now: the archive it was unpacked from, followed up to
   * the file in the folder, is the newest version of that file on record. True for anything not from an archive.
   */
  function current(rec: EvidenceRecord): boolean {
    let top = rec;
    for (let i = 0; i < 20 && isArchiveEntry(top); i++) {
      const parent = deps.evidence.parentOf(top);
      if (!parent) return false;
      top = parent;
    }
    if (top === rec) return true;
    const key = fileKey(top.sourceId, top.fileRef);
    return !deps.evidence
      .recordsOf(rec.projectId)
      .some((e) => !e.derivedFrom && fileKey(e.sourceId, e.fileRef) === key && e.acquiredAt > top.acquiredAt);
  }

  /** The tables dismissed on each file the index was last made with, by the file's evidence id; a file's pages are kept again when this changes. */
  const indexedWith = new Map<string, string>();

  /** A document's pages kept again in the index, for a document whose text changed: a table dismissed or shown again. */
  function retext(projectId: string, root: EvidenceRecord): void {
    for (const rec of [root, ...deps.evidence.partsOf(root)]) {
      if (!fullText.hasDocument(projectId, rec.id)) continue;
      const text = deps.evidence.keptText(rec);
      if (text?.pages.length) fullText.putDocument(rec, fileKey(rec.sourceId, rec.fileRef), text, now());
    }
    indexedWith.set(
      root.id,
      deps.evidence
        .dismissalsOf(projectId)
        .filter((d) => d.evidenceId === root.id)
        .map((d) => d.id)
        .join(','),
    );
  }

  /** A dismissal a teammate made (or took back) arrives without this computer having kept the file's pages again. */
  function refreshDismissed(project: Project): void {
    const marks = new Map<string, string[]>();
    for (const d of deps.evidence.dismissalsOf(project.id))
      marks.set(d.evidenceId, [...(marks.get(d.evidenceId) ?? []), d.id]);
    for (const id of new Set([...marks.keys(), ...indexedWith.keys()])) {
      if ((indexedWith.get(id) ?? '') === (marks.get(id) ?? []).join(',')) continue;
      const root = deps.evidence.recordsOf(project.id).find((e) => e.id === id);
      if (root) retext(project.id, root);
      else indexedWith.delete(id);
    }
  }

  /**
   * Keep the text of documents read some other way (opened by a person or the assistant) for files the index has
   * not got at that version. Only the text already kept beside each document is used; nothing is read here.
   */
  function keepRecorded(project: Project): void {
    refreshDismissed(project);
    const latest = new Map<string, EvidenceRecord>();
    for (const e of deps.evidence.recordsOf(project.id)) {
      // A part cut from a file is a document of its own, searched under its own name; its pages are the file's. So is
      // a file unpacked from an archive, while the archive is the version of its file on record now.
      if (e.derivedFrom && e.derivedFrom.method !== 'split-pdf' && !(isArchiveEntry(e) && current(e))) continue;
      const k = fileKey(e.sourceId, e.fileRef);
      const had = latest.get(k);
      if (!had || had.acquiredAt < e.acquiredAt) latest.set(k, e);
    }
    for (const [k, rec] of latest) {
      if (fullText.hasDocument(project.id, rec.id)) continue;
      // A file found gone from its folder stays out, unless it was opened again since.
      const kept = fullText.file(project.id, k);
      if (kept?.gone && rec.acquiredAt <= kept.indexedAt) continue;
      const text = deps.evidence.keptText(rec);
      if (text?.pages.length) fullText.putDocument(rec, k, text, now());
    }
  }

  /**
   * The pages near in meaning to the query, left out those the words already found, with how far search by meaning
   * has got. Nothing when it is off; a failure of the search model leaves the word search as it is.
   */
  async function near(
    project: Project,
    query: string,
    found: SearchHit[],
  ): Promise<Pick<SearchResult, 'meaning' | 'meaningCoverage'>> {
    const meaning = deps.meaning;
    if (!meaning) return {};
    const s = meaning.status();
    if (!s.ready) return {};
    const coverage = { meaningCoverage: { documents: s.documents, total: s.total, working: s.working } };
    let hits: Awaited<ReturnType<MeaningIndex['search']>>;
    try {
      hits = await meaning.search(project.id, query, 12);
    } catch (err) {
      console.warn('[search] by meaning', err);
      return coverage;
    }
    const seen = new Set(found.map((h) => `${h.evidenceId}|${h.page}`));
    const records = new Map(deps.evidence.recordsOf(project.id).map((e) => [e.id, e]));
    return {
      ...coverage,
      meaning: (hits ?? [])
        .filter((h) => !seen.has(`${h.evidenceId}|${h.page}`) && records.has(h.evidenceId))
        .map((h) => {
          const rec = records.get(h.evidenceId)!;
          const part = deps.evidence.partOf(rec);
          return {
            evidenceId: rec.id,
            name: rec.name,
            path: rec.path,
            unit: 'page' as const,
            page: h.page,
            snippet: h.snippet,
            score: h.score,
            ...(part
              ? { partOf: { evidenceId: part.parent.id, name: part.parent.name, from: part.from, to: part.to } }
              : {}),
          };
        }),
    };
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
    if (terms.length === 0) throw new Error('Say what to search for.');
    // The index finds the pages holding every word; each is then checked here against the exact terms.
    const candidates = fullText.pages(project.id, terms);
    const stats = fullText.stats(project.id);
    const patterns = terms.map((t) => new RegExp(termPattern(t), 'gu'));
    const hits: (SearchHit & { score: number })[] = [];
    const perDocument = new Map<string, { evidenceId: string; name: string; path: string; pages: number }>();
    // Parts cut from files, as far as their text is kept. A page that is in a part is found in the part, which says
    // which file and pages it came from, and not also in the file: the same passage is listed once, under the more
    // specific document. Pages of the file that are in no part are found in the file as before.
    const partsById = new Map<string, { evidenceId: string; name: string; from: number; to: number }>();
    const covered = new Map<string, { from: number; to: number }[]>();
    for (const e of deps.evidence.recordsOf(project.id)) {
      const part = deps.evidence.partOf(e);
      if (!part || !fullText.hasDocument(project.id, e.id)) continue;
      partsById.set(e.id, { evidenceId: part.parent.id, name: part.parent.name, from: part.from, to: part.to });
      covered.set(part.parent.id, [...(covered.get(part.parent.id) ?? []), { from: part.from, to: part.to }]);
    }
    for (const f of candidates) {
      if (covered.get(f.evidenceId)?.some((r) => f.page >= r.from && f.page <= r.to)) continue;
      const text = f.body.normalize('NFKC').replace(/\s+/g, ' ');
      const lower = text.toLowerCase();
      let score = 0;
      let first = -1;
      let all = true;
      for (const re of patterns) {
        re.lastIndex = 0;
        let n = 0;
        for (let m = re.exec(lower); m; m = re.exec(lower)) {
          if (first < 0 || m.index < first) first = m.index;
          n += 1;
          if (m[0].length === 0) re.lastIndex += 1;
        }
        if (n === 0) {
          all = false;
          break;
        }
        score += n;
      }
      if (!all) continue;
      const doc = perDocument.get(f.evidenceId) ?? { evidenceId: f.evidenceId, name: f.name, path: f.path, pages: 0 };
      doc.pages += 1;
      perDocument.set(f.evidenceId, doc);
      const from = Math.max(0, first - SNIPPET_BEFORE);
      // Transcripts print a column of line numbers down each page; in a snippet they are only noise.
      const around = text
        .slice(from, first + SNIPPET_AFTER)
        .replace(/(?:\b\d{1,2}\b\s+){6,}/g, ' ')
        .trim();
      hits.push({
        evidenceId: f.evidenceId,
        name: f.name,
        path: f.path,
        unit: f.unit,
        page: f.page,
        score,
        snippet: `${from > 0 ? '…' : ''}${around}${first + 230 < text.length ? '…' : ''}`,
        ...(f.ocr ? { ocr: true } : {}),
        ...(partsById.has(f.evidenceId) ? { partOf: partsById.get(f.evidenceId) } : {}),
      });
    }
    hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.page - b.page);
    return {
      query,
      terms,
      totalPages: hits.length,
      documents: [...perDocument.values()].sort((a, b) => b.pages - a.pages),
      hits: hits.slice(0, limit).map(({ score: _s, ...h }) => h),
      searched: { documents: stats.searchable, pages: stats.pages, notSearchable: stats.skipped },
    };
  }

  return {
    /**
     * Read every file in the project's folders on this computer that is new or changed, as the first search does.
     * Cloud folders are left alone: nothing is downloaded.
     */
    async readLocalFolders(
      project: Project,
      access: AccessInfo,
      onProgress?: (done: number, total: number, name: string, downloaded: boolean) => void,
    ): Promise<FolderReading | null> {
      if (!project.sources.some((s) => !isCloudSource(s))) return null;
      return readFolders(project, access, (s) => !isCloudSource(s), onProgress);
    },
    /**
     * Download and read every file in every one of the project's folders that is new or changed since it was last
     * read: each is fingerprinted, recorded as evidence and its text kept for search. The automated checks run this.
     */
    async readAll(
      project: Project,
      access: AccessInfo,
      onProgress?: (done: number, total: number, name: string, downloaded: boolean) => void,
    ): Promise<FolderReading> {
      return readFolders(project, access, () => true, onProgress);
    },
    /** Search the index, after reading folders on this computer, and ask each cloud folder's provider too. */
    async search(
      project: Project,
      query: string,
      access: AccessInfo,
      limit = 30,
      onProgress?: (done: number, name: string) => void,
    ): Promise<SearchResult> {
      if (query.trim().length === 0) throw new Error('Say what to search for.');
      const built = project.sources.some((s) => !isCloudSource(s))
        ? await readFolders(
            project,
            // New and changed files are read into the index by the app itself, for whoever searched: logged as the app's.
            access.user ? { ...access, byApp: true } : access,
            (s) => !isCloudSource(s),
            (done, _total, name) => onProgress?.(done, name),
          )
        : { read: 0 };
      keepRecorded(project);
      const local = find(project, query, limit);
      const remote = await atProviders(project, query);
      const result: SearchResult = { ...local, ...remote, ...(await near(project, query, local.hits)) };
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
          ...(result.meaning ? { nearInMeaning: result.meaning.length } : {}),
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
    retext,
    status(project: Project): IndexStatus {
      const st = fullText.stats(project.id);
      return { ...st, bytes: fullText.textBytes(project.id) };
    },
    /** What the automated checks keep of each document between runs, by its fingerprint. */
    kept: {
      get: (projectId: string, sha256: string) => fullText.features(projectId, sha256),
      put: (projectId: string, sha256: string, json: string) => fullText.keepFeatures(projectId, sha256, json),
    },
    /** Delete the kept text. The next search, or the next automated check, reads the documents again. */
    clear(projectId: string, actor: string): void {
      fullText.clear(projectId);
      deps.audit.append({ actor, projectId, action: 'project.index_delete', detail: {} });
    },
    /** Forget a deleted project's kept text. Its deletion is recorded by the caller. */
    drop(projectId: string): void {
      fullText.clear(projectId);
    },
  };
}

export type ProjectSearch = ReturnType<typeof createSearch>;
