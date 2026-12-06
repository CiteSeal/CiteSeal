import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { extractPages, UnsupportedDocument } from '../src/main/extract';
import { createFullText } from '../src/main/fullText';
import { legacySkipKind, TOO_LARGE_REASON } from '../src/main/skipReason';

const file = { projectId: 'p', fileKey: 's:/a.xyz', sourceId: 's', name: 'a.xyz', path: '/a.xyz', version: 'v1' };

describe('why a file has no text', () => {
  it('is a code on the error, not a reading of its wording', async () => {
    const err = await extractPages(Buffer.from([0, 1, 2, 3, 255, 254]), 'a.xyz').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnsupportedDocument);
    expect((err as UnsupportedDocument).kind).toBe('unsupported-type');
  });

  it('is kept beside the stored words, so rewording them changes nothing', () => {
    const fullText = createFullText(new DatabaseSync(':memory:'));
    fullText.putSkipped(
      file,
      'A completely reworded message, with none of the old words.',
      '2026-01-01',
      'unsupported-type',
    );
    expect(fullText.file('p', file.fileKey)?.skipKind).toBe('unsupported-type');
    fullText.putSkipped(file, 'could not be opened', '2026-01-01');
    expect(fullText.file('p', file.fileKey)?.skipKind).toBeUndefined();
  });

  it('still recognizes an entry stored before codes existed, by its old wording', () => {
    const db = new DatabaseSync(':memory:');
    const fullText = createFullText(db);
    const old = (key: string, reason: string) =>
      db
        .prepare(
          `INSERT INTO text_file (project_id, file_key, source_id, name, path, version, pages, skipped, indexed_at)
           VALUES ('p', ?, 's', 'a', '/a', 'v1', 0, ?, '2025-01-01')`,
        )
        .run(key, reason);
    old('k1', 'Text extraction is not supported for ".pst". Supported: PDF (including scans).');
    old('k2', 'larger than the acquisition limit');
    old('k3', 'Could not be opened');
    expect(fullText.file('p', 'k1')?.skipKind).toBe('unsupported-type');
    expect(fullText.file('p', 'k2')?.skipKind).toBe('too-large');
    expect(fullText.file('p', 'k3')?.skipKind).toBeUndefined();
    expect(legacySkipKind(TOO_LARGE_REASON)).toBe('too-large');
  });

  it('adds the column to a database made without it', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE text_file (
      project_id TEXT NOT NULL, file_key TEXT NOT NULL, source_id TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL,
      version TEXT, evidence_id TEXT, unit TEXT, ocr TEXT, pages INTEGER NOT NULL DEFAULT 0, skipped TEXT,
      indexed_at TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (project_id, file_key)) WITHOUT ROWID`);
    const fullText = createFullText(db);
    fullText.putSkipped(file, 'x', '2026-01-01', 'too-large');
    expect(fullText.file('p', file.fileKey)?.skipKind).toBe('too-large');
  });
});
