import type { DatabaseSync } from 'node:sqlite';
import type { EvidenceRecord, Project } from '../shared/types';
import type { ExtractedText } from './extract';
import type { EvidenceStore } from './evidence';
import type { FullText } from './fullText';
import { MEANING_DIMS, MEANING_DTYPE, MEANING_MODEL, QUERY_PREFIX } from './meaningModel';
import { now } from './util';

/*
 * Search by meaning. Each readable document's pages are cut into passages of a couple of hundred words, overlapping a
 * little, and each passage is turned into a vector by the search model on this computer (meaningEmbed.ts). A search
 * turns the question into a vector the same way and finds the passages whose vectors point most nearly the same way.
 *
 * Nothing here reads a document: the text is the text the app already keeps, the pages kept for word search
 * (fullText.ts), and the transcripts the app made, which are kept on this computer. A document is turned into vectors
 * again only when its kept text changes (a new reading, a new version) or the model does. The vectors belong to this
 * computer, as the word index does: they can be deleted at any time and are made again.
 */

/** Words in a passage, and how far each starts after the one before: they overlap by the difference. */
const PASSAGE_WORDS = 180;
const PASSAGE_STEP = 150;
/** A page with fewer words than this (a cover, a blank) has nothing to search by meaning. */
const MIN_WORDS = 8;
/** Passages sent to the model at once. */
const BATCH = 16;
/** How near in meaning a passage must be to be offered at all, as the cosine of the angle between the two vectors. */
export const MIN_SCORE = 0.5;
/** Copies the app made whose text is theirs, not their original's, and kept on this computer: read for this. */
const TRANSCRIPTS = new Set(['model-transcript', 'speech-transcript', 'assistant-document']);

export interface MeaningHit {
  evidenceId: string;
  page: number;
  score: number;
  /** The passage found, cut short. */
  snippet: string;
}

export interface MeaningStatus {
  /** Search by meaning is on and its model is on this computer. */
  ready: boolean;
  /** Documents with vectors, and how many there are to have them. */
  documents: number;
  total: number;
  passages: number;
  /** Working through documents now. */
  working: boolean;
}

/** A document's text as passages: its page, where the passage starts in the page's words, and its words. */
export function passagesOf(pages: string[]): { page: number; start: number; body: string }[] {
  const out: { page: number; start: number; body: string }[] = [];
  pages.forEach((text, i) => {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length < MIN_WORDS) return;
    for (let start = 0; ; start += PASSAGE_STEP) {
      out.push({ page: i + 1, start, body: words.slice(start, start + PASSAGE_WORDS).join(' ') });
      if (start + PASSAGE_WORDS >= words.length) break;
    }
  });
  return out;
}

/** A vector as one byte a number: they are unit length, so each number is between -1 and 1. */
const pack = (v: ArrayLike<number>): Uint8Array => {
  const out = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.max(-127, Math.min(127, Math.round(v[i] * 127)));
  return new Uint8Array(out.buffer);
};

export function createMeaningIndex(deps: {
  db: DatabaseSync;
  fullText: FullText;
  evidence: EvidenceStore;
  projects(): Project[];
  /** Turned on here, and the model on this computer. */
  ready(): boolean;
  /** An assistant is at work: the model waits, so as not to slow it. */
  busy(): boolean;
  embed(texts: string[]): Promise<number[]>;
  onProgress?(status: MeaningStatus): void;
}) {
  const { db, fullText, evidence } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS meaning_doc (
      project_id TEXT NOT NULL, evidence_id TEXT NOT NULL, version TEXT NOT NULL, model TEXT NOT NULL,
      passages INTEGER NOT NULL, indexed_at TEXT NOT NULL, PRIMARY KEY (project_id, evidence_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS meaning_passage (
      project_id TEXT NOT NULL, evidence_id TEXT NOT NULL, page INTEGER NOT NULL, start INTEGER NOT NULL,
      body TEXT NOT NULL, vec BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS meaning_passage_doc ON meaning_passage (project_id, evidence_id);
  `);
  const model = `${MEANING_MODEL.id}@${MEANING_MODEL.revision} ${MEANING_DTYPE}`;

  /** What a project has to search by meaning: each document, the version of its text, and how to get its pages. */
  const candidates = (project: Project) => {
    const out = new Map<string, { version: string; pages: () => Promise<string[] | null> }>();
    for (const f of fullText.searchable(project.id))
      out.set(f.evidenceId, {
        version: `kept ${f.indexedAt}`,
        pages: async () => fullText.filePages(project.id, f.fileKey)?.pages ?? null,
      });
    for (const rec of evidence.recordsOf(project.id)) {
      const method = rec.derivedFrom?.method;
      if (method && TRANSCRIPTS.has(method))
        out.set(rec.id, { version: `sha ${rec.sha256}`, pages: () => textOf(rec, true) });
      else if (method === 'email-attachment')
        out.set(rec.id, { version: `sha ${rec.sha256}`, pages: () => textOf(rec, false) });
      // A file from an archive is in the search index as a file of its own once read; one read only by being opened
      // is covered by the text kept beside it.
      else if (method === 'archive-entry' && !out.has(rec.id))
        out.set(rec.id, { version: `sha ${rec.sha256}`, pages: () => textOf(rec, false) });
    }
    return out;
  };
  /** A copy's pages: read when its text is its own and kept here, else only what is already kept, never by reading. */
  const textOf = async (rec: EvidenceRecord, read: boolean): Promise<string[] | null> => {
    try {
      const text: ExtractedText | null = read ? await evidence.text(rec) : evidence.keptText(rec);
      return text?.pages ?? null;
    } catch {
      return null;
    }
  };

  const status = (): MeaningStatus => {
    let documents = 0;
    let total = 0;
    let passages = 0;
    for (const p of deps.projects()) {
      total += candidates(p).size;
      const row = db
        .prepare(
          'SELECT COUNT(*) AS n, COALESCE(SUM(passages), 0) AS k FROM meaning_doc WHERE project_id = ? AND model = ?',
        )
        .get(p.id, model) as { n: number; k: number };
      documents += row.n;
      passages += row.k;
    }
    return { ready: deps.ready(), documents: Math.min(documents, total), total, passages, working };
  };

  // ---------- Turning documents into vectors, in the background ----------
  let working = false;
  let again = false;
  const told = () => deps.onProgress?.(status());

  /** Each project's vectors kept in memory for searching, made again when its documents change. */
  const loaded = new Map<string, { rows: number[]; evidence: string[]; pages: number[]; vecs: Int8Array }>();

  const sync = async (project: Project): Promise<void> => {
    const want = candidates(project);
    const have = db
      .prepare('SELECT evidence_id, version, model FROM meaning_doc WHERE project_id = ?')
      .all(project.id) as { evidence_id: string; version: string; model: string }[];
    // Documents gone from the project, or whose text or the model changed, lose their vectors.
    for (const h of have) {
      const w = want.get(h.evidence_id);
      if (w && w.version === h.version && h.model === model) {
        want.delete(h.evidence_id);
        continue;
      }
      db.prepare('DELETE FROM meaning_passage WHERE project_id = ? AND evidence_id = ?').run(project.id, h.evidence_id);
      db.prepare('DELETE FROM meaning_doc WHERE project_id = ? AND evidence_id = ?').run(project.id, h.evidence_id);
      loaded.delete(project.id);
    }
    for (const [evidenceId, doc] of want) {
      if (!deps.ready()) return;
      const pages = await doc.pages();
      const passages = passagesOf(pages ?? []);
      const vecs: Uint8Array[] = [];
      for (let i = 0; i < passages.length; i += BATCH) {
        // While an assistant answers, the model waits: its answer comes first.
        while (deps.busy()) await new Promise((r) => setTimeout(r, 3000));
        if (!deps.ready()) return;
        const flat = await deps.embed(passages.slice(i, i + BATCH).map((p) => p.body));
        for (let k = 0; k * MEANING_DIMS < flat.length; k++)
          vecs.push(pack(flat.slice(k * MEANING_DIMS, (k + 1) * MEANING_DIMS)));
      }
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM meaning_passage WHERE project_id = ? AND evidence_id = ?').run(project.id, evidenceId);
        const put = db.prepare(
          'INSERT INTO meaning_passage (project_id, evidence_id, page, start, body, vec) VALUES (?, ?, ?, ?, ?, ?)',
        );
        passages.forEach((p, i) => put.run(project.id, evidenceId, p.page, p.start, p.body, vecs[i]));
        db.prepare(
          'INSERT OR REPLACE INTO meaning_doc (project_id, evidence_id, version, model, passages, indexed_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(project.id, evidenceId, doc.version, model, passages.length, now());
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      loaded.delete(project.id);
      told();
    }
  };

  /** Work through every project's documents that have no vectors yet, once; asked again while working, once more after. */
  const kick = (): void => {
    if (!deps.ready()) return;
    if (working) {
      again = true;
      return;
    }
    working = true;
    told();
    void (async () => {
      try {
        for (const p of deps.projects()) await sync(p);
      } catch (err) {
        console.warn('[meaning] documents not turned into vectors', err);
      } finally {
        working = false;
        told();
        if (again) {
          again = false;
          setTimeout(kick, 1000);
        }
      }
    })();
  };

  // ---------- Searching ----------
  const load = (projectId: string) => {
    let kept = loaded.get(projectId);
    if (kept) return kept;
    const rows = db
      .prepare('SELECT rowid, evidence_id, page, vec FROM meaning_passage WHERE project_id = ?')
      .all(projectId) as { rowid: number; evidence_id: string; page: number; vec: Uint8Array }[];
    const vecs = new Int8Array(rows.length * MEANING_DIMS);
    rows.forEach((r, i) => vecs.set(new Int8Array(r.vec.buffer, r.vec.byteOffset, MEANING_DIMS), i * MEANING_DIMS));
    kept = {
      rows: rows.map((r) => r.rowid),
      evidence: rows.map((r) => r.evidence_id),
      pages: rows.map((r) => r.page),
      vecs,
    };
    loaded.set(projectId, kept);
    return kept;
  };

  /**
   * The pages nearest in meaning to `query`, best first, each once with its nearest passage, and only those near
   * enough (MIN_SCORE). Null when search by meaning is not ready.
   */
  const search = async (projectId: string, query: string, limit = 10): Promise<MeaningHit[] | null> => {
    if (!deps.ready()) return null;
    const kept = load(projectId);
    if (kept.rows.length === 0) return [];
    const q = await deps.embed([QUERY_PREFIX + query]);
    const n = kept.rows.length;
    const scores = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const at = i * MEANING_DIMS;
      for (let d = 0; d < MEANING_DIMS; d++) s += q[d] * kept.vecs[at + d];
      scores[i] = s / 127;
    }
    const order = [...scores.keys()].filter((i) => scores[i] >= MIN_SCORE).sort((a, b) => scores[b] - scores[a]);
    const best = new Map<string, number>();
    for (const i of order) {
      const key = `${kept.evidence[i]}|${kept.pages[i]}`;
      if (!best.has(key)) best.set(key, i);
      if (best.size >= limit) break;
    }
    const body = db.prepare('SELECT body FROM meaning_passage WHERE rowid = ?');
    return [...best.values()].map((i) => {
      const text = (body.get(kept.rows[i]) as { body: string }).body;
      return {
        evidenceId: kept.evidence[i],
        page: kept.pages[i],
        score: Math.round(scores[i] * 1000) / 1000,
        snippet: text.length > 320 ? `${text.slice(0, 320)}…` : text,
      };
    });
  };

  /** Every project's vectors deleted: search by meaning turned off. The model stays on this computer. */
  const clear = (): void => {
    db.exec('DELETE FROM meaning_passage; DELETE FROM meaning_doc;');
    loaded.clear();
    told();
  };

  return { kick, search, status, clear };
}

export type MeaningIndex = ReturnType<typeof createMeaningIndex>;
