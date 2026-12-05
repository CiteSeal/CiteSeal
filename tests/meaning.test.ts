import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { meaningCovers } from '../src/main/agent/tools/browse';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { createFullText } from '../src/main/fullText';
import { createMeaningIndex, passagesOf } from '../src/main/meaning';
import { MEANING_DIMS, QUERY_PREFIX } from '../src/main/meaningModel';
import { Store } from '../src/main/store';
import type { EvidenceRecord, Project } from '../src/shared/types';
import { tempDir } from './helpers';

/** A stand-in for the search model: each word adds to a few numbers, so texts sharing words point the same way. */
function wordsModel() {
  const asked: string[] = [];
  const vec = (text: string) => {
    const v = new Float64Array(MEANING_DIMS);
    for (const w of text
      .replace(QUERY_PREFIX, '')
      .toLowerCase()
      .match(/[a-z]+/g) ?? []) {
      let h = 0;
      for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0;
      v[h % MEANING_DIMS] += 1;
    }
    const len = Math.hypot(...v) || 1;
    return [...v].map((x) => x / len);
  };
  return { asked, embed: async (texts: string[]) => (asked.push(...texts), texts.flatMap(vec)) };
}

const settle = async (index: { status(): { working: boolean } }) => {
  for (let i = 0; i < 200 && index.status().working; i++) await new Promise((r) => setTimeout(r, 5));
};

describe('search by meaning', () => {
  it('cuts pages into overlapping passages, leaving out pages with nothing on them', () => {
    const long = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ');
    const ps = passagesOf([
      'Cover',
      long,
      'Seven words are not quite enough here.',
      'Eight words make a passage worth turning into vectors.',
    ]);
    expect(ps.map((p) => [p.page, p.start])).toEqual([
      [2, 0],
      [2, 150],
      [2, 300],
      [4, 0],
    ]);
    expect(ps[1].body.split(' ')[0]).toBe('w150');
  });

  it('turns kept text into vectors in the background, finds pages near in meaning, and starts again when text changes', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fullText = createFullText(store.database());
    const project = { id: 'p1', name: 'P', sources: [] } as unknown as Project;
    const rec = (id: string) =>
      ({
        id,
        projectId: 'p1',
        sourceId: 's',
        fileRef: `/${id}`,
        name: `${id}.pdf`,
        path: `/${id}.pdf`,
        version: 'v1',
        sha256: id,
      }) as unknown as EvidenceRecord;
    fullText.putDocument(
      rec('ev_report'),
      's:/report',
      {
        unit: 'page',
        pages: [
          'The investigators photographed the garage floor and collected spent cartridge casings near the compressor.',
          'Detectives found a vehicle key under a pair of slippers on the bedroom floor during the search.',
        ],
      } as never,
      '2026-12-05T10:00:00Z',
    );
    fullText.putDocument(
      rec('ev_jury'),
      's:/jury',
      {
        unit: 'page',
        pages: [
          'The jury questionnaire asked each prospective juror about media coverage and prior opinions of the case.',
        ],
      } as never,
      '2026-12-05T10:00:00Z',
    );
    const model = wordsModel();
    let on = true;
    let busy = false;
    const index = createMeaningIndex({
      db: store.database(),
      fullText,
      evidence,
      projects: () => [project],
      ready: () => on,
      busy: () => busy,
      embed: model.embed,
    });
    // As the app does: each document whose text is kept is turned into vectors.
    fullText.onPut = () => index.kick();
    index.kick();
    await settle(index);
    expect(index.status()).toMatchObject({ ready: true, documents: 2, total: 2, passages: 3, working: false });

    const hits = await index.search('p1', 'where was the key found in the bedroom');
    expect(hits?.[0]).toMatchObject({ evidenceId: 'ev_report', page: 2 });
    expect(hits?.[0].snippet).toContain('slippers');
    expect(hits?.every((h) => h.score >= 0.5)).toBe(true);
    // The question is sent as a question, the passages as they are.
    expect(model.asked.at(-1)).toBe(`${QUERY_PREFIX}where was the key found in the bedroom`);

    // A document is turned into vectors again only when its kept text changes.
    const before = model.asked.length;
    index.kick();
    await settle(index);
    expect(model.asked.length).toBe(before);
    fullText.putDocument(
      rec('ev_jury'),
      's:/jury',
      { unit: 'page', pages: ['A new reading of the jury questionnaire about media coverage.'] } as never,
      '2026-12-05T11:00:00Z',
    );
    await settle(index);
    expect(model.asked.length).toBe(before + 1);

    // While an assistant answers, the model waits.
    busy = true;
    fullText.putDocument(
      rec('ev_jury'),
      's:/jury',
      { unit: 'page', pages: ['Yet another reading of the jury questionnaire for this test.'] } as never,
      '2026-12-05T12:00:00Z',
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(model.asked.length).toBe(before + 1);
    busy = false;
    await new Promise((r) => setTimeout(r, 3100));
    await settle(index);
    expect(model.asked.length).toBe(before + 2);

    // Turned off: nothing is searched, and its vectors can be cleared.
    on = false;
    expect(await index.search('p1', 'key')).toBeNull();
    index.clear();
    expect(index.status().passages).toBe(0);
  });
});

describe('what the assistant is told search by meaning covers', () => {
  it('says when every document is covered, and warns while some are not yet', () => {
    expect(meaningCovers({ documents: 242, total: 242, working: false })).toBe(
      'All 242 documents with readable text are searchable by meaning.',
    );
    const partial = meaningCovers({ documents: 131, total: 242, working: true });
    expect(partial).toMatch(/^131 of 242 documents/);
    expect(partial).toContain('may just not have been reached');
    // A new document being worked through still counts as not covered.
    expect(meaningCovers({ documents: 242, total: 242, working: true })).toMatch(/still being worked through/);
  });
});

describe('a document deleted from the project', () => {
  it('leaves the word index, and only it', () => {
    const dir = tempDir();
    const store = new Store(dir);
    const fullText = createFullText(store.database());
    const rec = (id: string) =>
      ({
        id,
        projectId: 'p1',
        sourceId: 's',
        fileRef: `/${id}`,
        name: `${id}.md`,
        path: `/${id}.md`,
        version: 'v1',
        sha256: id,
      }) as unknown as EvidenceRecord;
    const page = (text: string) => ({ unit: 'page', pages: [text] }) as never;
    fullText.putDocument(
      rec('ev_bad'),
      's:/bad',
      page('The garbled transcript of the interview.'),
      '2026-12-05T10:00:00Z',
    );
    fullText.putDocument(rec('ev_good'), 's:/good', page('The interview, transcribed well.'), '2026-12-05T10:00:00Z');
    expect(
      fullText
        .pages('p1', ['interview'])
        .map((m) => m.evidenceId)
        .sort(),
    ).toEqual(['ev_bad', 'ev_good']);
    fullText.forgetDocument('p1', 'ev_bad');
    expect(fullText.pages('p1', ['interview']).map((m) => m.evidenceId)).toEqual(['ev_good']);
    expect(fullText.hasDocument('p1', 'ev_bad')).toBe(false);
  });
});
