import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IntegrityError, OutOfScopeError } from '../src/main/evidence';
import { sha256Hex } from '../src/main/util';
import { parseTextVersion } from '../src/main/forensics/textversion';
import type { ScanWord } from '../src/shared/types';
import { fixture, scanPdf } from './helpers';

describe('evidence store', () => {
  it('acquires, hashes, stores read-only and logs custody', async () => {
    const f = fixture();
    const rec = await f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/contract.txt',
      actor: 'agent:mem_1',
    });
    const original = f.drive.files.get('/Case/contract.txt')!.bytes;
    expect(rec.sha256).toBe(sha256Hex(original));
    expect(rec.providerHashVerified).toBe(true);
    expect(rec.version).toBe('v1');
    const blob = path.join(f.dir, 'evidence', rec.sha256);
    expect(fs.statSync(blob).mode & 0o222).toBe(0); // no write bits
    const logged = f.audit.readAll().find((e) => e.action === 'evidence.acquire')!;
    expect(logged.detail).toMatchObject({ sha256: rec.sha256, path: '/Case/contract.txt', providerHashVerified: true });
  });

  it('reuses the stored copy for the same version and re-acquires when the file changes', async () => {
    const f = fixture();
    const args = {
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/contract.txt',
      actor: 'a',
    };
    const first = await f.evidence.acquire(args);
    const again = await f.evidence.acquire(args);
    expect(again.id).toBe(first.id);
    expect(f.drive.downloads).toBe(1);
    f.drive.put('/Case/contract.txt', 'amended text');
    const changed = await f.evidence.acquire(args);
    expect(changed.id).not.toBe(first.id);
    expect(changed.version).toBe('v2');
    expect(f.store.db.evidence).toHaveLength(2); // both versions are retained
  });

  it('refuses files outside the source folder', async () => {
    const f = fixture();
    await expect(
      f.evidence.acquire({
        projectId: f.project.id,
        source: f.source,
        connector: f.drive,
        fileRef: '/Private/secret.txt',
        actor: 'a',
      }),
    ).rejects.toBeInstanceOf(OutOfScopeError);
    expect(f.drive.downloads).toBe(0);
  });

  it('fails acquisition when bytes do not match the provider hash', async () => {
    const f = fixture();
    f.drive.corrupt = Buffer.from('tampered in transit');
    await expect(
      f.evidence.acquire({
        projectId: f.project.id,
        source: f.source,
        connector: f.drive,
        fileRef: '/Case/contract.txt',
        actor: 'a',
      }),
    ).rejects.toBeInstanceOf(IntegrityError);
    expect(f.store.db.evidence).toHaveLength(0);
    expect(f.audit.readAll().some((e) => e.action === 'evidence.integrity_failure')).toBe(true);
  });

  it('detects a stored copy that was altered on disk', async () => {
    const f = fixture();
    const rec = await f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/contract.txt',
      actor: 'a',
    });
    const blob = path.join(f.dir, 'evidence', rec.sha256);
    fs.chmodSync(blob, 0o644);
    fs.writeFileSync(blob, 'altered');
    expect(() => f.evidence.readVerified(rec)).toThrow(IntegrityError);
    expect(await f.evidence.verifyAll(f.project.id)).toEqual({ checked: 1, failed: [rec.id], unreachable: 0 });
  });

  it("deletes a forgotten project's copies together with the text read from them, and leaves what another project uses", async () => {
    const f = fixture();
    const args = { source: f.source, connector: f.drive, fileRef: '/Case/contract.txt', actor: 'a' };
    const rec = await f.evidence.acquire({ ...args, projectId: f.project.id });
    await f.evidence.text(rec);
    const kept = () =>
      fs
        .readdirSync(path.join(f.dir, 'evidence'))
        .filter((n) => n.startsWith(rec.sha256))
        .sort();
    expect(kept()).toEqual([rec.sha256, `${rec.sha256}.text.json`]);
    // The same file is on record in a second project: forgetting the first leaves it readable there.
    await f.evidence.acquire({ ...args, projectId: 'proj_other' });
    f.evidence.forgetProject(f.project.id);
    expect(kept()).toHaveLength(2);
    f.evidence.forgetProject('proj_other');
    expect(kept()).toEqual([]);
    expect(f.store.db.evidence).toEqual([]);
  });

  it('writes a text version byte for byte as the versions already on record were written', async () => {
    const f = fixture();
    f.evidence.ocrEngine = 'test recognizer';
    f.drive.put('/Case/scan.png', 'not really a picture');
    const rec = await f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/scan.png',
      actor: 'a',
    });
    const bytes = (f.evidence as unknown as { textVersionBytes(r: typeof rec, t: unknown): Buffer }).textVersionBytes(
      rec,
      {
        unit: 'page',
        pages: ['Amount payable\nUSD 51,200.00', 'A stamp from the file', ''],
        ocr: { 1: 91 },
      },
    );
    expect(bytes.toString()).toBe(
      `Plain-text version of "scan.png"\nMade from the file with SHA-256 ${rec.sha256}\nRecogniser: test recognizer\n` +
        'OCR can misread characters. Check anything that matters against the original.\n\n' +
        '--- page 1 (read by OCR, confidence 91%) ---\nAmount payable\nUSD 51,200.00\n\n' +
        '--- page 2 (text taken from the file) ---\nA stamp from the file\n\n' +
        '--- page 3 (text taken from the file) ---\n\n',
    );
  });
});

describe('text read by the recognizer', () => {
  const LONG = 'The words of an earlier recognizer, hidden under the picture of the page. '.repeat(4);
  const words = (text: string): ScanWord[][] => [
    text.split(' ').map((t, i) => ({ text: t, x0: i * 0.1, y0: 0.2, x1: i * 0.1 + 0.08, y1: 0.22, confidence: 90 })),
  ];
  /** A recognizer that says what it is told to and counts how often it was asked. */
  const reader = (say: () => string) => {
    const state = { calls: 0 };
    const ocr = async () => {
      state.calls += 1;
      const text = say();
      return { text, confidence: 88, lines: words(text) };
    };
    return { state, ocr };
  };
  const open = async (f: ReturnType<typeof fixture>, pdf: Buffer) => {
    f.drive.put('/Case/exhibits.pdf', pdf);
    return f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/exhibits.pdf',
      actor: 'a',
    });
  };

  it('keeps each page’s words beside the copy, and gives them back without reading the page again', async () => {
    const f = fixture();
    const r = reader(() => `Page words ${r.state.calls}`);
    f.evidence.ocr = r.ocr;
    const rec = await open(f, await scanPdf([{}, {}]));
    const text = await f.evidence.text(rec);
    expect(r.state.calls).toBe(2);
    expect(Object.keys(text.ocr!)).toEqual(['1', '2']);
    for (const page of [1, 2]) {
      const kept = f.evidence.keptWords(rec, page)!;
      expect(
        kept
          .flat()
          .map((w) => w.text)
          .join(' '),
      ).toBe(text.pages[page - 1]);
      expect(kept[0][0]).toMatchObject({ x0: 0, y0: 0.2, confidence: 90 });
    }
    expect(f.evidence.keptWords(rec, 3)).toBeNull();
    // Read from the kept text, not by the recognizer; the words are not part of the text kept for search.
    await f.evidence.text(rec);
    expect(r.state.calls).toBe(2);
    const cache = JSON.parse(fs.readFileSync(path.join(f.dir, 'evidence', `${rec.sha256}.text.json`), 'utf8'));
    expect(cache).not.toHaveProperty('words');
    expect(cache).toMatchObject({ v: 6 });
  });

  it('keeps the tables found on a page beside the copy, counts them in the text, and discards them on read again', async () => {
    const f = fixture();
    // Page 2 has a table of three rows and three columns, the rest is a line of text.
    const cell = (t: string, x: number, y: number): ScanWord => ({
      text: t,
      x0: x,
      y0: y,
      x1: x + t.length * 0.01,
      y1: y + 0.02,
    });
    let calls = 0;
    let withTable = true;
    f.evidence.ocr = async () => {
      const n = ++calls;
      const lines: ScanWord[][] =
        n === 2 && withTable
          ? [
              [cell('Item', 0.1, 0.2), cell('Count', 0.4, 0.2), cell('Total', 0.7, 0.2)],
              [cell('Pens', 0.1, 0.24), cell('12', 0.4, 0.24), cell('60', 0.7, 0.24)],
              [cell('Ink', 0.1, 0.28), cell('3', 0.4, 0.28), cell('45', 0.7, 0.28)],
            ]
          : [[cell(`Page${n}`, 0.1, 0.2), cell('only', 0.2, 0.2)]];
      return { text: lines.map((l) => l.map((w) => w.text).join(' ')).join('\n'), confidence: 90, lines };
    };
    const rec = await open(f, await scanPdf([{}, {}]));
    const text = await f.evidence.text(rec);
    expect(text.tables).toEqual({ 2: 1 });
    expect(text.pages[1]).toBe('| Item | Count | Total |\n| --- | --- | --- |\n| Pens | 12 | 60 |\n| Ink | 3 | 45 |');
    expect(text.pages[0]).toBe('Page1 only');
    const [table] = f.evidence.keptTables(rec, 2);
    expect(table.rows).toEqual([
      ['Item', 'Count', 'Total'],
      ['Pens', '12', '60'],
      ['Ink', '3', '45'],
    ]);
    expect(table.x0).toBeCloseTo(0.1, 3);
    expect(f.evidence.keptTables(rec, 1)).toEqual([]);
    expect(fs.existsSync(path.join(f.dir, 'evidence', `${rec.sha256}.scan-tables-2-r6.json`))).toBe(true);
    // The count survives the kept text, and the grids are not part of it.
    expect((await f.evidence.text(rec)).tables).toEqual({ 2: 1 });
    expect(f.evidence.textIfRead(rec)?.tables).toEqual({ 2: 1 });
    const cache = JSON.parse(fs.readFileSync(path.join(f.dir, 'evidence', `${rec.sha256}.text.json`), 'utf8'));
    expect(cache).not.toHaveProperty('grids');

    // Read again, with no table found this time: the kept grids and the count are gone.
    withTable = false;
    const again = await f.evidence.readAgain(rec);
    expect(again.tables).toBeUndefined();
    expect(f.evidence.keptTables(rec, 2)).toEqual([]);
    expect(fs.existsSync(path.join(f.dir, 'evidence', `${rec.sha256}.scan-tables-2-r6.json`))).toBe(false);
  });

  it('keeps the file’s own text of a page it set aside, in the cache and in the text version', async () => {
    const f = fixture();
    f.evidence.ocrEngine = 'engine A';
    f.evidence.ocr = reader(() => 'What the page really says').ocr;
    const rec = await open(f, await scanPdf([{ text: LONG, how: 'invisible' }, { text: 'ABC00123' }]));
    const first = await f.evidence.text(rec);
    expect(first.pages).toEqual(['What the page really says', 'What the page really says\n[stamp: "ABC00123"]']);
    expect(Object.keys(first.own!)).toEqual(['1']);
    expect(first.own![1].text.replace(/\s+/g, ' ')).toBe(LONG.trim());
    expect(first.own![1].reasons).toEqual(['the page is a scan with a hidden text layer']);
    // Found again in the kept text, with the version made once.
    const again = await f.evidence.text(rec);
    expect(again.own).toEqual(first.own);
    const [version] = f.evidence.textVersionsOf(rec);
    const bytes = f.evidence.readVerified(version).toString();
    expect(bytes).toContain(
      "\n\n--- page 1: the file's own text, set aside (the page is a scan with a hidden text layer) ---\nThe words of an earlier",
    );
    // A page with nothing set aside is written as ever, and the file reads back into the pages it was made of.
    expect(bytes).toContain(
      '--- page 2 (read by OCR, confidence 88%) ---\nWhat the page really says\n[stamp: "ABC00123"]\n',
    );
    expect(parseTextVersion(bytes)).toEqual({ unit: 'page', pages: first.pages, ocr: first.ocr, own: first.own });
  });

  it('makes a new text version when read again by another recognizer, and the earlier one keeps its own words', async () => {
    const f = fixture();
    let said = 'Invoice 1042 is due on 14 March';
    f.evidence.ocr = reader(() => said).ocr;
    f.evidence.ocrEngine = 'engine A';
    const rec = await open(f, await scanPdf([{}]));
    const first = await f.evidence.text(rec);
    const [versionA] = f.evidence.textVersionsOf(rec);
    expect(f.evidence.textVersionOf(rec)).toBe(versionA);

    said = 'Invoice 1O42 is due on I4 March';
    f.evidence.ocrEngine = 'engine B';
    expect(f.evidence.textIfRead(rec)).toBeNull(); // read by another recognizer: not taken as read
    const second = await f.evidence.text(rec);
    expect(second.pages[0]).toBe(said);
    expect(first.pages[0]).not.toBe(second.pages[0]);

    const versions = f.evidence.textVersionsOf(rec);
    expect(versions).toHaveLength(2);
    const versionB = f.evidence.textVersionOf(rec)!;
    expect(versionB.id).not.toBe(versionA.id);
    expect(versionB.derivedFrom?.engine).toBe('engine B');
    expect(versionB.fileRef).not.toBe(versionA.fileRef);
    expect(versionA.fileRef).toMatch(/^derived:.+:ocr-text:[0-9a-f]{8}$/);
    // Each reads as the words it holds: the earlier is not given the later reading.
    expect((await f.evidence.text(versionA)).pages).toEqual(first.pages);
    expect((await f.evidence.text(versionA)).ocr).toEqual(first.ocr);
    expect((await f.evidence.text(versionB)).pages).toEqual(second.pages);
    expect(f.evidence.readVerified(versionA).toString()).toContain('Recogniser: engine A');
    expect(await f.evidence.verifyAll(f.project.id)).toEqual({ checked: 3, failed: [], unreachable: 0 });
    // Reading again with the same recognizer makes nothing new.
    await f.evidence.text(rec);
    expect(f.evidence.textVersionsOf(rec)).toHaveLength(2);
  });

  it('reads a document again on request: fresh text and words, the reading shared, no new version for the same words', async () => {
    const f = fixture();
    let said = 'Invoice 1042 is due on 14 March';
    const r = reader(() => said);
    f.evidence.ocr = r.ocr;
    const rec = await open(f, await scanPdf([{}]));
    const jobs: string[] = [];
    f.evidence.onOcrJob = (job) => jobs.push(job.stage);
    await f.evidence.text(rec);
    expect(r.state.calls).toBe(1);
    expect(f.evidence.canReadAgain(rec)).toBe(true);
    const [version] = f.evidence.textVersionsOf(rec);
    expect(f.evidence.canReadAgain(version)).toBe(false);
    expect(() => f.evidence.readAgain(version)).toThrow(/cannot be read again|can be read again/);

    // Two asking at once share one reading, which the sidebar's list sees.
    jobs.length = 0;
    said = 'Invoice 1O42 is due on I4 March';
    const [a, b] = [f.evidence.readAgain(rec), f.evidence.readAgain(rec)];
    expect(a).toBe(b);
    expect((await a).pages[0]).toBe(said);
    expect(r.state.calls).toBe(2);
    expect(jobs).toContain('done');
    expect(f.evidence.keptWords(rec, 1)!.flat()[0].text).toBe('Invoice');
    expect((await f.evidence.text(rec)).pages[0]).toBe(said);
    expect(r.state.calls).toBe(2);
    // The same recognizer's version is already on record, so no second one is made.
    expect(f.evidence.textVersionsOf(rec)).toHaveLength(1);
  });

  it('makes no text version when the recognizer found nothing to keep', async () => {
    const f = fixture();
    f.evidence.ocr = async () => ({ text: '', confidence: 0, lines: [] });
    const rec = await open(f, await scanPdf([{}, { text: LONG, how: 'invisible' }]));
    const text = await f.evidence.text(rec);
    expect(text.ocr).toBeUndefined();
    expect(text.pages[1]).toContain('The words of an earlier recognizer');
    expect(f.evidence.textVersionsOf(rec)).toEqual([]);
  });
});
