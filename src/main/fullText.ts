import type { DatabaseSync } from 'node:sqlite';
import type { EvidenceRecord } from '../shared/types';
import type { ExtractedText } from './extract';
import { legacySkipKind, type SkipKind } from './skipReason';

/**
 * The words of every document the app has read, kept in the app's database for full-text search (SQLite FTS5).
 *
 * One row per page, holding that page's text; one row per file, saying which version was read, from which
 * document on record, or why it has no text. Only the newest version read of each file is kept. The index is a
 * copy of text the app already keeps beside each document, made so that a search looks words up instead of
 * reading every page: it can be deleted at any time and is filled again as documents are read.
 *
 * FTS5 finds the pages that hold every word asked for; the search itself then checks each of those pages against
 * the exact words (phrases, letters inside a word with *, accents), so the index narrows the pages to look at and
 * never decides what matches.
 */

export interface IndexedFile {
  projectId: string;
  /** "<source id>:<file ref>". */
  fileKey: string;
  sourceId: string;
  name: string;
  path: string;
  version: string | null;
  /** The document read; absent for a file that could not be. */
  evidenceId?: string;
  unit?: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
  /** Page numbers read by OCR. */
  ocr?: number[];
  pages: number;
  /** Why it has no text: an unsupported type, too large, could not be opened. */
  skipped?: string;
  /** The reason it has no text, as a code the app acts on; `skipped` is only the words shown. */
  skipKind?: SkipKind;
  /** No longer in the project's folders: its text is dropped, and it is not taken back from the record. */
  gone?: boolean;
  indexedAt: string;
}

export interface PageMatch {
  evidenceId: string;
  page: number;
  body: string;
  name: string;
  path: string;
  unit: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
  ocr: boolean;
}

/** The words of a term FTS5 can look for, as a query of its own; null when it cannot narrow anything. */
export function ftsTerm(term: string): string | null {
  // A word with * in it can be looked up by what comes before its first *, as a prefix; one that starts with * cannot.
  const words = term
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}*]+/u)
    .filter(Boolean)
    .map((w) => {
      const star = w.indexOf('*');
      if (star < 0) return `"${w}"`;
      const head = w.slice(0, star).replace(/\*/g, '');
      return head ? `"${head}"*` : null;
    });
  // A word that cannot be looked up ends the phrase there: the words before it still narrow the pages.
  const usable: string[] = [];
  for (const w of words) {
    if (w === null) break;
    usable.push(w);
  }
  if (usable.length === 0) return null;
  return usable.length === 1 ? usable[0] : `NEAR(${usable.join(' ')}, ${usable.length + 2})`;
}

export function createFullText(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS text_file (
      project_id TEXT NOT NULL, file_key TEXT NOT NULL, source_id TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL,
      version TEXT, evidence_id TEXT, unit TEXT, ocr TEXT, pages INTEGER NOT NULL DEFAULT 0, skipped TEXT,
      indexed_at TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (project_id, file_key)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS text_file_evidence ON text_file (evidence_id);
    CREATE TABLE IF NOT EXISTS doc_features (
      project_id TEXT NOT NULL, sha256 TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (project_id, sha256)) WITHOUT ROWID;
    CREATE VIRTUAL TABLE IF NOT EXISTS text_page USING fts5(
      body, project_id UNINDEXED, file_key UNINDEXED, page UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
  `);
  // A database made before reasons had codes lacks the column: those rows are read by their wording (legacySkipKind).
  if (!(db.prepare('PRAGMA table_info(text_file)').all() as { name: string }[]).some((c) => c.name === 'skip_kind'))
    db.exec('ALTER TABLE text_file ADD COLUMN skip_kind TEXT');
  const getFile = db.prepare('SELECT * FROM text_file WHERE project_id = ? AND file_key = ?');
  const putFile = db.prepare(
    `INSERT OR REPLACE INTO text_file (project_id, file_key, source_id, name, path, version, evidence_id, unit, ocr, pages, skipped, indexed_at, skip_kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deletePages = db.prepare('DELETE FROM text_page WHERE project_id = ? AND file_key = ?');
  const putPage = db.prepare('INSERT INTO text_page (body, project_id, file_key, page) VALUES (?, ?, ?, ?)');
  const indexedEvidence = db.prepare(
    'SELECT 1 FROM text_file WHERE project_id = ? AND evidence_id = ? AND gone = 0 LIMIT 1',
  );

  type FileRow = {
    project_id: string;
    file_key: string;
    source_id: string;
    name: string;
    path: string;
    version: string | null;
    evidence_id: string | null;
    unit: string | null;
    ocr: string | null;
    pages: number;
    skipped: string | null;
    skip_kind: string | null;
    indexed_at: string;
    gone: number;
  };
  /**
   * Drops a file's pages. The delete reads the whole of text_page, whose columns other than the text have no
   * index, so it is run only for a file that has pages: text_file counts them, written in the same transaction.
   */
  const dropPages = {
    run(projectId: string, fileKey: string): void {
      const had = getFile.get(projectId, fileKey) as FileRow | undefined;
      if (had && had.pages > 0) deletePages.run(projectId, fileKey);
    },
  };
  const skipKindOf = (r: FileRow): { skipKind?: SkipKind } => {
    const kind = (r.skip_kind as SkipKind | null) ?? legacySkipKind(r.skipped);
    return kind ? { skipKind: kind } : {};
  };
  const fromRow = (r: FileRow): IndexedFile => ({
    projectId: r.project_id,
    fileKey: r.file_key,
    sourceId: r.source_id,
    name: r.name,
    path: r.path,
    version: r.version,
    ...(r.evidence_id ? { evidenceId: r.evidence_id } : {}),
    ...(r.unit ? { unit: r.unit as IndexedFile['unit'] } : {}),
    ...(r.ocr ? { ocr: JSON.parse(r.ocr) as number[] } : {}),
    pages: r.pages,
    ...(r.skipped ? { skipped: r.skipped } : {}),
    ...skipKindOf(r),
    ...(r.gone ? { gone: true } : {}),
    indexedAt: r.indexed_at,
  });

  const inTransaction = (fn: () => void) => {
    db.exec('BEGIN');
    try {
      fn();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  return {
    /** What is kept of a file, if anything. */
    file(projectId: string, fileKey: string): IndexedFile | null {
      const r = getFile.get(projectId, fileKey) as FileRow | undefined;
      return r ? fromRow(r) : null;
    },

    /** The text kept of a file's pages, in page order, or null when none is kept. */
    filePages(projectId: string, fileKey: string): { indexedAt: string; pages: string[] } | null {
      const f = getFile.get(projectId, fileKey) as FileRow | undefined;
      if (!f || f.pages === 0 || f.gone) return null;
      const rows = db
        .prepare('SELECT body FROM text_page WHERE project_id = ? AND file_key = ? ORDER BY page')
        .all(projectId, fileKey) as { body: string }[];
      return rows.length ? { indexedAt: f.indexed_at, pages: rows.map((r) => r.body) } : null;
    },

    /** Whether this document's text is the one kept for its file. */
    hasDocument(projectId: string, evidenceId: string): boolean {
      return indexedEvidence.get(projectId, evidenceId) !== undefined;
    },

    /** Told each time a document's text is kept, so search by meaning can turn its passages into vectors. */
    onPut: null as ((projectId: string) => void) | null,

    /** The files of a project whose text is kept, each with the document read and when its text was kept. */
    searchable(projectId: string): { fileKey: string; evidenceId: string; indexedAt: string }[] {
      return (
        db
          .prepare(
            'SELECT file_key, evidence_id, indexed_at FROM text_file WHERE project_id = ? AND gone = 0 AND pages > 0 AND evidence_id IS NOT NULL',
          )
          .all(projectId) as { file_key: string; evidence_id: string; indexed_at: string }[]
      ).map((r) => ({ fileKey: r.file_key, evidenceId: r.evidence_id, indexedAt: r.indexed_at }));
    },

    /** Keep a document's text as its file's, in place of any earlier version's. */
    putDocument(rec: EvidenceRecord, fileKey: string, text: ExtractedText, at: string): void {
      inTransaction(() => {
        dropPages.run(rec.projectId, fileKey);
        text.pages.forEach((body, i) => putPage.run(body, rec.projectId, fileKey, i + 1));
        putFile.run(
          rec.projectId,
          fileKey,
          rec.sourceId,
          rec.name,
          rec.path,
          rec.version,
          rec.id,
          text.unit,
          text.ocr ? JSON.stringify(Object.keys(text.ocr).map(Number)) : null,
          text.pages.length,
          null,
          at,
          null,
        );
      });
      this.onPut?.(rec.projectId);
    },

    /** Note a file that has no text to keep, and why, so it is not tried again until it changes. */
    putSkipped(
      f: { projectId: string; fileKey: string; sourceId: string; name: string; path: string; version: string | null },
      reason: string,
      at: string,
      kind?: SkipKind,
    ): void {
      inTransaction(() => {
        dropPages.run(f.projectId, f.fileKey);
        putFile.run(
          f.projectId,
          f.fileKey,
          f.sourceId,
          f.name,
          f.path,
          f.version,
          null,
          null,
          null,
          0,
          reason,
          at,
          kind ?? null,
        );
      });
    },

    /**
     * Mark files no longer in the project's folders as gone, other than those named: their text is dropped, and the
     * row stays so a document of theirs still on record is not taken back into the index.
     */
    keepOnly(projectId: string, sourceIds: Set<string>, keys: Set<string>, at: string): number {
      const rows = db
        .prepare('SELECT file_key, source_id FROM text_file WHERE project_id = ? AND gone = 0')
        .all(projectId) as { file_key: string; source_id: string }[];
      // A part cut from a file is no file in a folder: it is kept for as long as its file is.
      const gone = rows.filter(
        (r) => sourceIds.has(r.source_id) && !keys.has(r.file_key) && !r.file_key.startsWith(`${r.source_id}:derived:`),
      );
      if (gone.length === 0) return 0;
      inTransaction(() => {
        const mark = db.prepare(
          `UPDATE text_file SET gone = 1, pages = 0, evidence_id = NULL, skipped = NULL, indexed_at = ?
           WHERE project_id = ? AND file_key = ?`,
        );
        for (const r of gone) {
          dropPages.run(projectId, r.file_key);
          mark.run(at, projectId, r.file_key);
        }
      });
      return gone.length;
    },

    /**
     * The pages of a project that hold every term FTS5 can look for (each term a word, a phrase, or a word with *).
     * With no term it can look for, every page: the search checks each one itself.
     */
    pages(projectId: string, terms: string[]): PageMatch[] {
      const queries = terms.map(ftsTerm).filter((q): q is string => q !== null);
      const sql = `SELECT p.body, p.page, f.evidence_id, f.name, f.path, f.unit, f.ocr
        FROM text_page p JOIN text_file f ON f.project_id = p.project_id AND f.file_key = p.file_key
        WHERE p.project_id = ?${queries.length ? ' AND text_page MATCH ?' : ''}`;
      const rows = (
        queries.length ? db.prepare(sql).all(projectId, queries.join(' AND ')) : db.prepare(sql).all(projectId)
      ) as {
        body: string;
        page: number;
        evidence_id: string;
        name: string;
        path: string;
        unit: string;
        ocr: string | null;
      }[];
      // A document's list of pages read by OCR is the same on each of its rows: parsed once.
      const ocrPages = new Map<string, Set<number>>();
      const byOcr = (list: string, page: number) => {
        let pages = ocrPages.get(list);
        if (!pages) ocrPages.set(list, (pages = new Set(JSON.parse(list) as number[])));
        return pages.has(page);
      };
      return rows.map((r) => ({
        evidenceId: r.evidence_id,
        page: Number(r.page),
        body: r.body,
        name: r.name,
        path: r.path,
        unit: (r.unit ?? 'page') as PageMatch['unit'],
        ocr: r.ocr ? byOcr(r.ocr, Number(r.page)) : false,
      }));
    },

    /** How much is kept for a project. */
    stats(projectId: string): {
      files: number;
      searchable: number;
      pages: number;
      skipped: number;
      builtAt: string | null;
    } {
      const r = db
        .prepare(
          `SELECT count(*) AS files, sum(CASE WHEN pages > 0 THEN 1 ELSE 0 END) AS searchable, coalesce(sum(pages), 0) AS pages,
           sum(CASE WHEN skipped IS NOT NULL THEN 1 ELSE 0 END) AS skipped, max(indexed_at) AS built FROM text_file
           WHERE project_id = ? AND gone = 0`,
        )
        .get(projectId) as {
        files: number;
        searchable: number | null;
        pages: number;
        skipped: number | null;
        built: string | null;
      };
      return {
        files: Number(r.files),
        searchable: Number(r.searchable ?? 0),
        pages: Number(r.pages),
        skipped: Number(r.skipped ?? 0),
        builtAt: r.built,
      };
    },

    /** The bytes the project's pages take, roughly: the length of their text. */
    textBytes(projectId: string): number {
      const r = db
        .prepare('SELECT coalesce(sum(length(body)), 0) AS n FROM text_page WHERE project_id = ?')
        .get(projectId) as {
        n: number;
      };
      return Number(r.n);
    },

    /**
     * What the automated checks worked out from a document (its numbers, sums, dates and how the file was made), by
     * the fingerprint of its bytes, so a document not changed since is not downloaded again to be compared.
     */
    features(projectId: string, sha256: string): string | null {
      const r = db
        .prepare('SELECT json FROM doc_features WHERE project_id = ? AND sha256 = ?')
        .get(projectId, sha256) as { json: string } | undefined;
      return r?.json ?? null;
    },
    keepFeatures(projectId: string, sha256: string, json: string): void {
      db.prepare('INSERT OR REPLACE INTO doc_features (project_id, sha256, json) VALUES (?, ?, ?)').run(
        projectId,
        sha256,
        json,
      );
    },

    /** Forget the pages kept of one document: one deleted from the project. */
    forgetDocument(projectId: string, evidenceId: string): void {
      const rows = db
        .prepare('SELECT file_key FROM text_file WHERE project_id = ? AND evidence_id = ?')
        .all(projectId, evidenceId) as { file_key: string }[];
      if (rows.length === 0) return;
      inTransaction(() => {
        for (const r of rows) {
          deletePages.run(projectId, r.file_key);
          db.prepare('DELETE FROM text_file WHERE project_id = ? AND file_key = ?').run(projectId, r.file_key);
        }
      });
    },

    /** Forget everything kept for a project. */
    clear(projectId: string): void {
      inTransaction(() => {
        db.prepare('DELETE FROM doc_features WHERE project_id = ?').run(projectId);
        db.prepare('DELETE FROM text_page WHERE project_id = ?').run(projectId);
        db.prepare('DELETE FROM text_file WHERE project_id = ?').run(projectId);
      });
    },
  };
}

export type FullText = ReturnType<typeof createFullText>;
