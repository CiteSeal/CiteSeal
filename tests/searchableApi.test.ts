import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EvidenceStore } from '../src/main/evidence';
import type { ScanWord } from '../src/shared/types';
import { fixture, scanPdf, textPdf } from './helpers';

/** A recognizer that says "Body words page N" on each page it is asked to read, with each word's box. */
const fakeOcr = (evidence: EvidenceStore) => {
  const state = { calls: 0 };
  const cell = (text: string, i: number): ScanWord => ({
    text,
    x0: i * 0.1,
    y0: 0.2,
    x1: i * 0.1 + 0.08,
    y1: 0.22,
  });
  evidence.ocr = async () => {
    const n = ++state.calls;
    const text = `Body words page ${n}`;
    return { text, confidence: 90, lines: [text.split(' ').map(cell)] };
  };
  return state;
};

describe('a searchable PDF copy of a scan', () => {
  const open = async (f: ReturnType<typeof fixture>, bytes: Buffer, name = 'scan.pdf') => {
    f.drive.put(`/Case/${name}`, bytes);
    return f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: `/Case/${name}`,
      actor: 'mem_1',
    });
  };
  const readBack = async (bytes: Buffer): Promise<string[]> => {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(pdf, { mergePages: false });
    return text;
  };

  it('lays the words kept beside the scan over its pages, as a document of its own, and logs who made it', async () => {
    const f = fixture();
    fakeOcr(f.evidence);
    const scan = await open(f, await scanPdf([{}, {}]));
    const made = await f.evidence.makeSearchablePdf(scan, 'mem_1');
    expect(made.derivedFrom).toMatchObject({
      method: 'ocr-pdf',
      evidenceId: scan.id,
      sha256: scan.sha256,
      engine: f.evidence.ocrEngine,
    });
    expect(made.name).toBe('scan.pdf.ocr.pdf');
    expect(made.fileRef.startsWith(`derived:${scan.id}:ocr-pdf:`)).toBe(true);
    // The copy reads as the words the recognizer said, on each page; the original is untouched.
    const text = await readBack(f.evidence.readVerified(made));
    expect(text[0]).toContain('Body words page 1');
    expect(text[1]).toContain('Body words page 2');
    expect(f.evidence.readVerified(scan).length).toBe(scan.size);
    const logged = f.audit.readAll().filter((e) => e.action === 'evidence.derive' && e.detail.method === 'ocr-pdf');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ actor: 'mem_1', detail: { parentEvidenceId: scan.id } });
    // Asking again returns the same copy, and logs nothing new.
    const again = await f.evidence.makeSearchablePdf(scan, 'mem_1');
    expect(again.id).toBe(made.id);
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'ocr-pdf')).toHaveLength(1);
  });

  it('is made again from the words kept when its copy is gone, and must hash the same', async () => {
    const f = fixture();
    fakeOcr(f.evidence);
    const scan = await open(f, await scanPdf([{}]));
    const made = await f.evidence.makeSearchablePdf(scan, 'mem_1');
    const file = path.join(f.dir, 'evidence', made.sha256);
    fs.chmodSync(file, 0o644);
    fs.rmSync(file);
    expect(f.evidence.hasCopy(made)).toBe(false);
    await f.evidence.ensure(made);
    expect(f.evidence.readVerified(made)).toHaveLength(made.size);
  });

  it('refuses a PDF with no pages read by text recognition, and a copy that is not a PDF part', async () => {
    const f = fixture();
    fakeOcr(f.evidence);
    const plain = await open(f, await textPdf(['One', 'Two']), 'plain.pdf');
    await expect(f.evidence.makeSearchablePdf(plain, 'mem_1')).rejects.toThrow(/no pages read by text recognition/);
    const scan = await open(f, await scanPdf([{}]));
    await f.evidence.text(scan);
    const version = f.evidence.textVersionOf(scan)!;
    await expect(f.evidence.makeSearchablePdf(version, 'mem_1')).rejects.toThrow(/not of/);
  });

  it('makes a searchable copy of a part of a scanned volume, from the file’s own reading', async () => {
    const f = fixture();
    const state = fakeOcr(f.evidence);
    const volume = await open(f, await scanPdf([{}, {}, {}]), 'volume.pdf');
    const part = await f.evidence.addPart(volume, 2, 3, 'Exhibit', 'mem_1');
    const callsBefore = state.calls;
    const made = await f.evidence.makeSearchablePdf(part, 'mem_1');
    // Nothing is read a second time: the part's pages are the file's, as the file was read.
    expect(state.calls).toBe(callsBefore);
    const text = await readBack(f.evidence.readVerified(made));
    expect(text[0]).toContain('Body words page 2');
    expect(text[1]).toContain('Body words page 3');
    expect(made.derivedFrom).toMatchObject({ method: 'ocr-pdf', evidenceId: part.id });
  });

  it('cannot be made again when the reading it carries is not the one in use', async () => {
    const f = fixture();
    fakeOcr(f.evidence);
    const scan = await open(f, await scanPdf([{}]));
    const made = await f.evidence.makeSearchablePdf(scan, 'mem_1');
    const file = path.join(f.dir, 'evidence', made.sha256);
    fs.chmodSync(file, 0o644);
    fs.rmSync(file);
    const stranger = { ...made, derivedFrom: { ...made.derivedFrom!, engine: 'an earlier recognizer' } };
    f.store.db.evidence.push(stranger);
    await expect(f.evidence.ensure(stranger)).rejects.toThrow(/earlier way of reading/);
  });
});
