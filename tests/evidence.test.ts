import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IntegrityError, OutOfScopeError } from '../src/main/evidence';
import { extractPages } from '../src/main/extract';
import { sha256Hex } from '../src/main/util';
import { parseTextVersion } from '../src/main/forensics/textversion';
import type { ScanWord } from '../src/shared/types';
import { saveAnnotation, annotationsFor } from '../src/main/annotations';
import { encryptedPdf, fixture, scanPdf, textPdf } from './helpers';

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

  it('reads a workbook again whose text an earlier reader of workbooks kept, and takes the text it keeps now', async () => {
    const f = fixture();
    // An .xls of one sheet whose B1 holds =A1*2: a workbook stream saved on its own, which the reader takes as one.
    const rec = (type: number, ...parts: number[][]) => {
      const data = Buffer.from(parts.flat());
      const head = Buffer.alloc(4);
      head.writeUInt16LE(type, 0);
      head.writeUInt16LE(data.length, 2);
      return Buffer.concat([head, data]);
    };
    const u16 = (n: number) => [n & 0xff, n >> 8];
    const bof = (dt: number) => rec(0x0809, u16(0x0600), u16(dt), Array(12).fill(0));
    const eof = rec(0x000a);
    // After the BOF (20 bytes), the BOUNDSHEET (13) and the EOF (4).
    const sheetAt = 20 + 13 + 4;
    const book = Buffer.concat([
      bof(5),
      rec(0x0085, [sheetAt, 0, 0, 0, 0, 0, 1, 0], [...Buffer.from('S')]),
      eof,
      bof(0x10),
      rec(
        0x0006,
        u16(0),
        u16(1),
        u16(0),
        Array(8).fill(0),
        u16(0),
        Array(4).fill(0),
        u16(9),
        [0x44, 0, 0, 0, 0xc0, 0x1e, 2, 0, 0x05],
      ),
      eof,
    ]);
    f.drive.put('/Case/ledger.xls', book);
    const ledger = await f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/ledger.xls',
      actor: 'a',
    });
    const now = await f.evidence.text(ledger);
    expect(now.pages[0]).toContain('B1\t=A1*2');
    // Kept as the app kept it before it read the text of .xls formulas: no reader named.
    const file = path.join(f.dir, 'evidence', `${ledger.sha256}.text.json`);
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(kept.reader).toBe('sheets-2');
    fs.writeFileSync(
      file,
      JSON.stringify({ ...kept, reader: undefined, pages: ['B1\t(a formula: its text is not read from .xls files)'] }),
    );
    expect((await f.evidence.text(ledger)).pages).toEqual(now.pages);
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
    // Pinned for a fixed input: these bytes are hashed and checked on every read, so no wording of them may drift.
    expect(sha256Hex(Buffer.from(bytes.toString().replace(rec.sha256, '<sha>')))).toBe(
      '21c3ffdab406b28e2c38d256c31782aae6112508626a9b7d616bce4f0fa1e410',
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

  it('goes on from the last page read when a reading stopped, and drops the pages kept on the way once it is whole', async () => {
    const f = fixture();
    let fail = true;
    const r = reader(() => {
      if (fail && r.state.calls === 3) throw new Error('the app was closed');
      return `Page words ${r.state.calls}`;
    });
    f.evidence.ocr = r.ocr;
    const rec = await open(f, await scanPdf([{}, {}, {}, {}]));
    const keptPages = () =>
      fs.readdirSync(path.join(f.dir, 'evidence')).filter((n) => n.startsWith(`${rec.sha256}.ocr-page-`));
    await expect(f.evidence.text(rec)).rejects.toThrow('the app was closed');
    expect(keptPages()).toHaveLength(2);
    fail = false;
    const text = await f.evidence.text(rec);
    // Pages 1 and 2 came from what was kept; only pages 3 and 4 were read this time.
    expect(r.state.calls).toBe(5);
    expect(Object.keys(text.ocr!)).toEqual(['1', '2', '3', '4']);
    expect(keptPages()).toEqual([]);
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

  it('takes its reading from the text version kept in the folder when its own is gone, and reads it only when asked', async () => {
    const f = fixture();
    f.evidence.ocrEngine = 'engine A';
    let words = 'Invoice 1042 is due on 14 March';
    const said = reader(() => words);
    f.evidence.ocr = said.ocr;
    const rec = await open(f, await scanPdf([{}, {}]));
    const first = await f.evidence.text(rec);
    expect(said.state.calls).toBe(2);
    expect(f.evidence.textVersionOf(rec)).toBeTruthy();

    // The reading kept beside the copy is gone, as it is once the working copy is let go with sealed copies off.
    for (const file of fs.readdirSync(path.join(f.dir, 'evidence')))
      if (file.startsWith(rec.sha256) && file.endsWith('.text.json')) fs.rmSync(path.join(f.dir, 'evidence', file));
    for (const file of fs.readdirSync(path.join(f.dir, 'evidence-working')).filter((n) => n.startsWith(rec.sha256)))
      if (file.endsWith('.text.json')) fs.rmSync(path.join(f.dir, 'evidence-working', file));
    expect(f.evidence.textIfRead(rec)).toBeNull();

    const again = await f.evidence.text(rec);
    expect(said.state.calls).toBe(2);
    expect(again.pages).toEqual(first.pages);
    expect(again.ocr).toEqual(first.ocr);
    // Kept again beside the copy: the next asking finds it there.
    expect(f.evidence.textIfRead(rec)?.pages).toEqual(first.pages);
    const forget = () => {
      for (const dir of ['evidence', 'evidence-working'])
        for (const file of fs.readdirSync(path.join(f.dir, dir)))
          if (file.startsWith(rec.sha256) && file.endsWith('.text.json')) fs.rmSync(path.join(f.dir, dir, file));
    };

    // Opened again and again, with its own reading gone each time: the recognizer is never asked.
    for (let i = 0; i < 3; i++) {
      forget();
      expect((await f.evidence.text(rec)).pages).toEqual(first.pages);
    }
    expect(said.state.calls).toBe(2);

    // Read again with text recognition reads the pages, as asked; read otherwise, it is the reading from then on.
    words = 'Invoice 1O42 is due on I4 March';
    await f.evidence.readAgain(rec);
    expect(said.state.calls).toBe(4);
    forget();
    expect((await f.evidence.text(rec)).pages[0]).toBe(words);
    expect(said.state.calls).toBe(4);

    // Nor do new recognizer settings have it read again on its own.
    f.evidence.ocrEngine = 'engine B';
    forget();
    expect((await f.evidence.text(rec)).pages[0]).toBe(words);
    expect((await f.evidence.text(rec)).pages[0]).toBe(words);
    expect(said.state.calls).toBe(4);
  });

  it('keeps where its words sit with its text version, so it opens from it with its words, from the folder if need be', async () => {
    const f = fixture();
    const said = reader(() => 'Invoice 1042 is due on 14 March');
    f.evidence.ocr = said.ocr;
    const rec = await open(f, await scanPdf([{}, {}]));
    await f.evidence.text(rec);
    const words = f.evidence.keptWords(rec, 2);
    expect(words?.flat()[0].text).toBe('Invoice');
    const version = f.evidence.textVersionOf(rec)!;
    expect(version.positions).toMatchObject({ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const file = f.evidence.positionsBytes(version)!;
    expect(file.length).toBe(version.positions!.size);

    // As on a teammate's computer: no reading of it here and no positions file, only the one saved beside the version.
    const saved: Record<string, Buffer> = { [version.positions!.sha256]: file };
    fs.rmSync(path.join(f.dir, 'evidence', version.positions!.sha256), { force: true });
    expect(f.evidence.positionsBytes(version)).toBeNull();
    f.evidence.fetchPositions = async (v) => saved[v.positions!.sha256] ?? null;
    for (const dir of ['evidence', 'evidence-working'])
      for (const name of fs.readdirSync(path.join(f.dir, dir)))
        if (name.startsWith(rec.sha256) && name !== rec.sha256) fs.rmSync(path.join(f.dir, dir, name));
    expect(f.evidence.keptWords(rec, 2)).toBeNull();

    await f.evidence.text(rec);
    expect(said.state.calls).toBe(2);
    // The same words in the same places, to four decimal places of the page.
    const near = (lines: typeof words) =>
      lines!.flat().map((w) => [w.text, ...[w.x0, w.y0, w.x1, w.y1].map((n) => n.toFixed(3))]);
    expect(near(f.evidence.keptWords(rec, 2))).toEqual(near(words));
    // Taken from the folder, it is kept here for next time.
    expect(f.evidence.positionsBytes(version)?.equals(file)).toBe(true);

    // One that is not what the version records is not taken.
    fs.rmSync(path.join(f.dir, 'evidence', version.positions!.sha256), { force: true });
    saved[version.positions!.sha256] = Buffer.from('changed');
    for (const name of fs.readdirSync(path.join(f.dir, 'evidence-working')))
      if (name.startsWith(rec.sha256) && name !== rec.sha256) fs.rmSync(path.join(f.dir, 'evidence-working', name));
    for (const name of fs.readdirSync(path.join(f.dir, 'evidence')))
      if (name.startsWith(rec.sha256) && name !== rec.sha256) fs.rmSync(path.join(f.dir, 'evidence', name));
    await f.evidence.text(rec);
    expect(said.state.calls).toBe(2);
    expect(f.evidence.keptWords(rec, 2)).toBeNull();
  });

  it('makes a new text version when read again by another recognizer, and the earlier one keeps its own words', async () => {
    const f = fixture();
    let said = 'Invoice 1042 is due on 14 March';
    const r = reader(() => said);
    f.evidence.ocr = r.ocr;
    f.evidence.ocrEngine = 'engine A';
    const rec = await open(f, await scanPdf([{}]));
    const first = await f.evidence.text(rec);
    const [versionA] = f.evidence.textVersionsOf(rec);
    expect(f.evidence.textVersionOf(rec)).toBe(versionA);

    said = 'Invoice 1O42 is due on I4 March';
    f.evidence.ocrEngine = 'engine B';
    expect(f.evidence.textIfRead(rec)).toBeNull(); // read by another recognizer: not taken as read
    // Its text version is its reading still: a new recognizer does not read it again on its own.
    expect((await f.evidence.text(rec)).pages).toEqual(first.pages);
    expect(r.state.calls).toBe(1);
    expect(f.evidence.textVersionsOf(rec)).toHaveLength(1);
    // Asked to, it does.
    const second = await f.evidence.readAgain(rec);
    expect(r.state.calls).toBe(2);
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

  it('reads a document again on request: fresh text and words, the reading shared, a new version only for new words', async () => {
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
    // It read otherwise, so that reading has a version of its own, and it is the document's version now.
    const versions = f.evidence.textVersionsOf(rec);
    expect(versions).toHaveLength(2);
    expect(f.evidence.textVersionOf(rec)).toBe(versions[1]);
    expect(f.evidence.readVerified(versions[1]).toString()).toContain(said);
    expect(versions[1].fileRef).not.toBe(versions[0].fileRef);
    // Read again and read the same: nothing new.
    await f.evidence.readAgain(rec);
    expect(r.state.calls).toBe(3);
    expect(f.evidence.textVersionsOf(rec)).toHaveLength(2);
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

describe('parts of a file', () => {
  const PAGES = [
    'Alpha cover',
    'Bravo notice',
    'Charlie first',
    'Delta second',
    'Echo third',
    'Foxtrot after',
    'Golf last',
  ];
  const open = async (f: ReturnType<typeof fixture>, pdf: Buffer, name = 'volume.pdf') => {
    f.drive.put(`/Case/${name}`, pdf);
    return f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: `/Case/${name}`,
      actor: 'mem_1',
    });
  };

  it('cuts the same pages to the same bytes, on any computer and any time, whatever the title', async () => {
    const pdf = await textPdf(PAGES);
    const one = fixture();
    const two = fixture();
    const a = await one.evidence.addPart(await open(one, pdf), 3, 5, "State's Exhibit 302", 'mem_1', 'detector');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const b = await two.evidence.addPart(await open(two, pdf), 3, 5, 'Something else entirely', 'mem_1', 'person');
    expect(a.sha256).toBe(b.sha256);
    expect(a.name).toBe("State's Exhibit 302.pdf");
    expect(b.name).toBe('Something else entirely.pdf');
    expect(a.derivedFrom).toMatchObject({ method: 'split-pdf', part: '3-5', pages: [3, 5], proposedBy: 'detector' });
    expect(a.fileRef).toBe(`derived:${a.derivedFrom!.evidenceId}:split-pdf:3-5`);
    // The title is on the record, not in the file: nothing of it, and no clock, is in the bytes.
    const bytes = one.evidence.readVerified(a).toString('latin1');
    expect(bytes).not.toContain('Exhibit 302');
    const made = await PDFDocument.load(one.evidence.readVerified(a), { updateMetadata: false });
    expect(made.getPageCount()).toBe(3);
    expect(made.getTitle()).toBeUndefined();
    expect(made.getProducer()).toBe('CiteSeal PDF splitter 1');
    expect(made.getCreator()).toBe('CiteSeal PDF splitter 1');
    expect(made.getCreationDate()?.getTime()).toBe(0);
    expect(made.getModificationDate()?.getTime()).toBe(0);
    // The part has the three pages' text.
    expect((await one.evidence.text(a)).pages).toEqual(['Charlie first', 'Delta second', 'Echo third']);
    expect((await extractPages(one.evidence.readVerified(a), a.name)).pages).toEqual([
      'Charlie first',
      'Delta second',
      'Echo third',
    ]);
  });

  it('returns the part already made for the same pages, unchanged, and logs who drew the boundaries', async () => {
    const f = fixture();
    const volume = await open(f, await textPdf(PAGES));
    const made = await f.evidence.addPart(volume, 2, 3, 'Notice', 'mem_1', 'assistant');
    const again = await f.evidence.addPart(volume, 2, 3, 'A different title', 'mem_2', 'person');
    expect(again.id).toBe(made.id);
    expect(again.name).toBe('Notice.pdf');
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toHaveLength(1);
    const logged = f.audit.readAll().filter((e) => e.action === 'evidence.derive' && e.detail.method === 'split-pdf');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      actor: 'mem_1',
      detail: {
        pages: [2, 3],
        title: 'Notice',
        proposedBy: 'assistant',
        parentEvidenceId: volume.id,
        engine: expect.any(String),
      },
    });
    expect(f.evidence.partsOf(volume).map((p) => p.id)).toEqual([made.id]);
    expect(f.evidence.partOf(made)).toMatchObject({ from: 2, to: 3, parent: { id: volume.id } });
  });

  it('is made again from the original when its copy is gone, and must hash the same', async () => {
    const f = fixture();
    const volume = await open(f, await textPdf(PAGES));
    const part = await f.evidence.addPart(volume, 3, 5, 'Exhibit', 'mem_1');
    const file = path.join(f.dir, 'evidence', part.sha256);
    fs.chmodSync(file, 0o644);
    fs.rmSync(file);
    expect(f.evidence.hasCopy(part)).toBe(false);
    await f.evidence.ensure(part);
    expect(f.evidence.readVerified(part)).toHaveLength(part.size);
    expect(await f.evidence.verifyAll(f.project.id)).toEqual({ checked: 2, failed: [], unreachable: 0 });
    // A volume that is not what it was cannot make the same part again.
    const other = fixture();
    const stranger = await open(other, await textPdf([...PAGES].reverse()));
    const lost = { ...part, derivedFrom: { ...part.derivedFrom!, evidenceId: stranger.id } };
    other.store.db.evidence.push(lost);
    await expect(other.evidence.ensure(lost)).rejects.toBeInstanceOf(IntegrityError);
  });

  it('reads a part as the file read it, renumbered, and reads the file once', async () => {
    const f = fixture();
    let calls = 0;
    const cell = (t: string, x: number, y: number): ScanWord => ({ text: t, x0: x, y0: y, x1: x + 0.05, y1: y + 0.02 });
    f.evidence.ocr = async () => {
      const n = ++calls;
      // Page 4 (of 6) holds a table; every page's words are placed.
      const lines: ScanWord[][] =
        n === 4
          ? [
              [cell('Item', 0.1, 0.2), cell('Count', 0.4, 0.2), cell('Total', 0.7, 0.2)],
              [cell('Pens', 0.1, 0.24), cell('12', 0.4, 0.24), cell('60', 0.7, 0.24)],
              [cell('Ink', 0.1, 0.28), cell('3', 0.4, 0.28), cell('45', 0.7, 0.28)],
            ]
          : [[cell(`Page${n}`, 0.1, 0.2), cell('only', 0.2, 0.2)]];
      return { text: lines.map((l) => l.map((w) => w.text).join(' ')).join('\n'), confidence: 90, lines };
    };
    const volume = await open(f, await scanPdf([{}, {}, {}, {}, {}, {}]));
    // The file has not been read: making a part reads it, once.
    const part = await f.evidence.addPart(volume, 3, 5, 'Middle');
    expect(calls).toBe(6);
    const text = await f.evidence.text(part);
    const whole = await f.evidence.text(volume);
    expect(calls).toBe(6);
    expect(text.pages).toEqual(whole.pages.slice(2, 5));
    expect(Object.keys(text.ocr!)).toEqual(['1', '2', '3']);
    expect(text.tables).toEqual({ 2: 1 });
    expect(whole.tables).toEqual({ 4: 1 });
    expect(f.evidence.keptTables(part, 2)).toEqual(f.evidence.keptTables(volume, 4));
    expect(f.evidence.keptTables(part, 1)).toEqual([]);
    expect(f.evidence.keptWords(part, 1)).toEqual(f.evidence.keptWords(volume, 3));
    expect(f.evidence.keptWords(part, 3)).toEqual(f.evidence.keptWords(volume, 5));
    expect(f.evidence.keptWords(part, 3)![0][0].text).toBe('Page5');
    expect(f.evidence.textIfRead(part)).toEqual(text);
    expect(f.evidence.keptText(part)?.pages).toEqual(text.pages);
    expect(f.evidence.canReadAgain(part)).toBe(false);
    // The parts of a file that is read again follow what the file now says.
    expect(calls).toBe(6);
  });

  it('follows its file when the file is read again, and keeps its own copy of the reading for when the file is not here', async () => {
    const f = fixture();
    let calls = 0;
    let said = 'First';
    const cell = (t: string, x: number, y: number): ScanWord => ({ text: t, x0: x, y0: y, x1: x + 0.05, y1: y + 0.02 });
    f.evidence.ocr = async () => {
      const n = ++calls;
      // Only the first reading finds a table, on page 4 (of 6).
      const lines: ScanWord[][] =
        said === 'First' && n === 4
          ? [
              [cell('Item', 0.1, 0.2), cell('Count', 0.4, 0.2), cell('Total', 0.7, 0.2)],
              [cell('Pens', 0.1, 0.24), cell('12', 0.4, 0.24), cell('60', 0.7, 0.24)],
              [cell('Ink', 0.1, 0.28), cell('3', 0.4, 0.28), cell('45', 0.7, 0.28)],
            ]
          : [[cell(`${said}${n}`, 0.1, 0.2), cell('only', 0.2, 0.2)]];
      return { text: lines.map((l) => l.map((w) => w.text).join(' ')).join('\n'), confidence: 90, lines };
    };
    const volume = await open(f, await scanPdf([{}, {}, {}, {}, {}, {}]));
    const part = await f.evidence.addPart(volume, 3, 5, 'Middle');
    expect((await f.evidence.text(part)).pages[0]).toBe('First3 only');
    expect(f.evidence.keptTables(part, 2)).toHaveLength(1);

    // The file is read again: its parts show the new words, and no table where the new reading found none.
    said = 'Second';
    calls = 0;
    await f.evidence.readAgain(volume);
    const again = await f.evidence.text(part);
    expect(again.pages).toEqual((await f.evidence.text(volume)).pages.slice(2, 5));
    expect(again.pages[0]).toBe('Second3 only');
    expect(again.tables).toBeUndefined();
    expect(f.evidence.keptWords(part, 1)![0][0].text).toBe('Second3');
    expect(f.evidence.keptWords(part, 3)![0][0].text).toBe('Second5');
    expect(f.evidence.keptTables(part, 2)).toEqual([]);
    expect(f.evidence.textIfRead(part)?.pages[0]).toBe('Second3 only');
    expect(f.evidence.keptText(part)?.pages[0]).toBe('Second3 only');
    // A part is not read itself, and a mark on it is as any mark when its words changed: it keeps its quote.
    expect(calls).toBe(6);

    // What is kept beside the part is that reading too, and is what a part shows where the file is not on this computer.
    const blob = (rec: { sha256: string }) => path.join(f.dir, 'evidence', rec.sha256);
    for (const name of fs.readdirSync(path.join(f.dir, 'evidence')).filter((n) => n.startsWith(volume.sha256))) {
      fs.chmodSync(path.join(f.dir, 'evidence', name), 0o644);
      fs.rmSync(path.join(f.dir, 'evidence', name));
    }
    expect(fs.existsSync(blob(volume))).toBe(false);
    expect((await f.evidence.text(part)).pages[0]).toBe('Second3 only');
    expect(f.evidence.keptWords(part, 1)![0][0].text).toBe('Second3');
    expect(calls).toBe(6);
  });

  it('refuses what cannot be split, and says why', async () => {
    const f = fixture();
    const volume = await open(f, await textPdf([...PAGES, 'Comments and findings exported by Someone from CiteSeal']));
    await expect(f.evidence.addPart(volume, 0, 2, 'x')).rejects.toThrow(/not within the 8 pages/);
    await expect(f.evidence.addPart(volume, 3, 2, 'x')).rejects.toThrow(/not within/);
    await expect(f.evidence.addPart(volume, 7, 9, 'x')).rejects.toThrow(/not within/);
    await expect(f.evidence.addPart(volume, 1.5, 2, 'x')).rejects.toThrow(/not within/);
    // The page the app added to an export belongs to no document.
    await expect(f.evidence.addPart(volume, 7, 8, 'x')).rejects.toThrow(/Page 8 is the page CiteSeal added/);
    const part = await f.evidence.addPart(volume, 2, 4, 'Middle');
    // Not a part of a part, and not a copy the app made.
    await expect(f.evidence.addPart(part, 1, 2, 'Inner')).rejects.toThrow(/itself a copy/);
    // Not over a part already made from other pages.
    await expect(f.evidence.addPart(volume, 4, 6, 'Overlap')).rejects.toThrow(/overlap "Middle\.pdf".*pages 2 to 4/);
    await expect(f.evidence.addPart(volume, 1, 2, 'Overlap')).rejects.toThrow(/overlap/);
    const text = await open(f, Buffer.from('Just some words.'), 'note.txt');
    await expect(f.evidence.addPart(text, 1, 1, 'x')).rejects.toThrow(/not a PDF/);
    const locked = await open(f, await encryptedPdf(), 'locked.pdf');
    await expect(f.evidence.addPart(locked, 1, 1, 'x')).rejects.toThrow(/encrypted/);
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'split-pdf')).toHaveLength(1);
  });

  it('checks every range before it makes any', async () => {
    const f = fixture();
    const volume = await open(f, await textPdf(PAGES));
    await expect(
      f.evidence.addParts(volume, [
        { from: 1, to: 2, title: 'A' },
        { from: 2, to: 4, title: 'B' },
      ]),
    ).rejects.toThrow(/share a page/);
    await expect(
      f.evidence.addParts(volume, [
        { from: 1, to: 2, title: 'A' },
        { from: 5, to: 99, title: 'B' },
      ]),
    ).rejects.toThrow(/not within/);
    expect(f.store.db.evidence.filter((e) => e.derivedFrom)).toHaveLength(0);
    const made = await f.evidence.addParts(volume, [
      { from: 5, to: 7, title: 'C' },
      { from: 1, to: 2, title: 'A', proposedBy: 'detector' },
    ]);
    // In the order asked for, and the ones already made are given back as they are.
    expect(made.map((m) => m.derivedFrom!.part)).toEqual(['5-7', '1-2']);
    const more = await f.evidence.addParts(volume, [
      { from: 1, to: 2, title: 'Not used' },
      { from: 3, to: 4, title: 'D' },
    ]);
    expect(more[0].id).toBe(made[1].id);
    expect(more[1].name).toBe('D.pdf');
    expect(f.evidence.partsOf(volume).map((p) => p.derivedFrom!.part)).toEqual(['1-2', '3-4', '5-7']);
  });

  it('accepts a selection that follows the order the words are laid over a scanned page in', async () => {
    const f = fixture();
    const volume = await open(f, await textPdf(PAGES));
    const word = (text: string, x0: number, y0: number) => ({ text, x0, y0, x1: x0 + 0.08, y1: y0 + 0.02 });
    // The page's text reads "Alpha cover"; laid over the page its words sit on two rows, a date beside a description.
    const scanLines = async () => [[word('Zulu', 0.1, 0.1), word('Alpha', 0.3, 0.1)], [word('cover', 0.3, 0.14)]];
    const access = { actor: 'mem_1', via: 'annotate' };
    const input = { evidenceId: volume.id, page: 1, quote: 'Zulu Alpha cover' };
    await expect(
      saveAnnotation({ store: f.store, audit: f.audit, evidence: f.evidence }, f.project, input, access),
    ).rejects.toThrow(/do not appear on page 1/);
    const saved = await saveAnnotation(
      { store: f.store, audit: f.audit, evidence: f.evidence, scanLines },
      f.project,
      input,
      access,
    );
    expect(saved.quote).toBe('Zulu Alpha cover');
    await expect(
      saveAnnotation(
        { store: f.store, audit: f.audit, evidence: f.evidence, scanLines },
        f.project,
        { ...input, quote: 'Zulu Bravo' },
        access,
      ),
    ).rejects.toThrow(/do not appear on page 1/);
  });

  it('marks a part on its file by arithmetic, for words, areas and points alike', async () => {
    const f = fixture();
    const volume = await open(f, await textPdf(PAGES));
    const part = await f.evidence.addPart(volume, 3, 5, 'Exhibit');
    const deps = { store: f.store, audit: f.audit, evidence: f.evidence };
    const access = { actor: 'mem_1', via: 'annotate' };
    const word = await saveAnnotation(deps, f.project, { evidenceId: part.id, page: 2, quote: 'Delta second' }, access);
    expect(word).toMatchObject({
      evidenceId: part.id,
      page: 2,
      origin: { evidenceId: volume.id, page: 4, unit: 'page' },
    });
    const area = await saveAnnotation(
      deps,
      f.project,
      { evidenceId: part.id, page: 1, quote: '', region: { x0: 0.1, y0: 0.1, x1: 0.4, y1: 0.2 } },
      access,
    );
    expect(area.origin).toMatchObject({ evidenceId: volume.id, page: 3 });
    const point = await saveAnnotation(
      deps,
      f.project,
      { evidenceId: part.id, page: 3, quote: '', point: { x: 0.5, y: 0.5 } },
      access,
    );
    expect(point.origin?.page).toBe(5);
    await expect(
      saveAnnotation(deps, f.project, { evidenceId: part.id, page: 4, quote: '', point: { x: 0.5, y: 0.5 } }, access),
    ).rejects.toThrow(/has no page 4: it holds 3/);
    await expect(
      saveAnnotation(deps, f.project, { evidenceId: part.id, page: 1, quote: 'Delta second' }, access),
    ).rejects.toThrow(/do not appear/);

    // On the file they are listed on the file's pages, with where they were made; on the part, as made.
    const onVolume = annotationsFor(f.store, f.project.id, volume.id);
    expect(onVolume.map((a) => [a.page, a.markedOn?.page, a.markedOn?.name])).toEqual([
      [3, 1, 'Exhibit.pdf'],
      [4, 2, 'Exhibit.pdf'],
      [5, 3, 'Exhibit.pdf'],
    ]);
    expect(annotationsFor(f.store, f.project.id, part.id).map((a) => [a.page, a.markedOn])).toEqual([
      [1, undefined],
      [2, undefined],
      [3, undefined],
    ]);
    // Marked on the file's own page 6 (in no part), it is the file's.
    const own = await saveAnnotation(
      deps,
      f.project,
      { evidenceId: volume.id, page: 6, quote: 'Foxtrot after' },
      access,
    );
    expect(own.origin).toBeUndefined();

    // Edited from the file's screen, a mark made on a part stays on the part.
    const edited = await saveAnnotation(
      deps,
      f.project,
      { id: word.id, evidenceId: volume.id, page: 4, quote: 'Delta second', comment: 'Said so' },
      access,
    );
    expect(edited).toMatchObject({ evidenceId: part.id, page: 2, comment: 'Said so', origin: { page: 4 } });
  });
});
