import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { SEARCHABLE_ENGINE } from '../src/main/forensics/searchablePdf';
import { readDocx } from '../src/main/docx';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import type { ScanWord } from '../src/shared/types';
import { fixture, scanPdf, tempDir, textPdf } from './helpers';

/** A scan leaves the app as a PDF that can be searched: with its comments, or saved as a copy. */
describe('a scanned PDF as it leaves the app', () => {
  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    const state = { calls: 0 };
    const out = { file: path.join(dir, 'saved.pdf'), asked: '' };
    // Places as the recognizer gives them: to four decimal places.
    const cell = (text: string, i: number): ScanWord => ({
      text,
      x0: (i * 1000 + 500) / 10_000,
      y0: 0.2,
      x1: (i * 1000 + 1300) / 10_000,
      y1: 0.22,
    });
    evidence.ocr = async () => {
      const text = `Scanned words page ${++state.calls}`;
      return { text, confidence: 90, lines: [text.split(' ').map(cell)] };
    };
    fx.drive.put('/Case/scan.pdf', await scanPdf([{}, {}]));
    fx.drive.put('/Case/typed.pdf', await textPdf(['Typed words']));
    const review = await PDFDocument.create();
    review.addPage([600, 800]);
    const reviewPages = Buffer.from(await review.save());
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async (name) => {
        out.asked = name;
        return out.file;
      },
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
      freeze: async () => reviewPages,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    const acquire = (ref: string) =>
      evidence.acquire({
        projectId: project.id,
        source,
        connector: fx.drive,
        fileRef: ref,
        actor: store.db.projects[0].memberIds[0],
      });
    return { store, audit, evidence, api, project, acquire, state, out };
  };
  const names = { member: () => 'Rey', evidence: () => 'scan.pdf' };
  const pagesOf = async (file: string): Promise<string[]> => {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(fs.readFileSync(file))), {
      mergePages: false,
    });
    return text;
  };

  it('is exported with its comments as a PDF whose pages can be searched, and the log says so', async () => {
    const f = await setup();
    const scan = await f.acquire('/Case/scan.pdf');
    await f.evidence.text(scan);
    expect((await f.api.exportDocumentReview(f.project.id, scan.id))?.file).toBe(f.out.file);
    // The scan's two pages, each with the words read on it, then the page of the review.
    const pages = await pagesOf(f.out.file);
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain('Scanned words page 1');
    expect(pages[1]).toContain('Scanned words page 2');
    const logged = f.audit.readAll().filter((e) => e.action === 'document.export');
    expect(logged).toHaveLength(1);
    expect(logged[0].detail).toMatchObject({
      originalSha256: scan.sha256,
      originalIncluded: true,
      searchable: { engine: f.evidence.ocrEngine },
    });
    expect(describeAudit(logged[0], names)).toContain('went as a searchable PDF');
    // Nothing was read a second time, and no copy was put on record: the record is the original's alone.
    expect(f.state.calls).toBe(2);
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'ocr-pdf')).toHaveLength(0);
    expect(f.store.db.evidence.find((e) => e.id === scan.id)!.sha256).toBe(scan.sha256);
  }, 60_000);

  it('has its comments exported as a Word document without its pages, and without being opened', async () => {
    const f = await setup();
    const scan = await f.acquire('/Case/scan.pdf');
    await f.evidence.text(scan);
    const opened = () => f.audit.readAll().filter((e) => e.action === 'evidence.access').length;
    const before = opened();
    const result = await f.api.exportDocumentReview(f.project.id, scan.id, {}, 'docx');
    expect(f.out.asked).toBe('scan.pdf-comments.docx');
    const bytes = fs.readFileSync(f.out.file);
    expect(result).toMatchObject({ file: f.out.file, bytes: bytes.length });
    const text = await readDocx(bytes);
    expect(text).toContain('scan.pdf');
    expect(text).toContain(scan.sha256);
    expect(text).toContain('The document itself is not included; its fingerprint above identifies it.');
    expect(opened()).toBe(before);
    const [logged] = f.audit.readAll().filter((e) => e.action === 'document.export');
    expect(logged.detail).toMatchObject({ format: 'docx', originalIncluded: false, originalSha256: scan.sha256 });
    expect(describeAudit(logged, names)).toContain('as a Word document');
  }, 60_000);

  it('exports a PDF that was not read by text recognition as it is', async () => {
    const f = await setup();
    const typed = await f.acquire('/Case/typed.pdf');
    await f.evidence.text(typed);
    await f.api.exportDocumentReview(f.project.id, typed.id);
    expect((await pagesOf(f.out.file))[0]).toContain('Typed words');
    const [logged] = f.audit.readAll().filter((e) => e.action === 'document.export');
    expect(logged.detail.searchable).toBeUndefined();
    expect(f.state.calls).toBe(0);
  }, 60_000);

  it('is saved as a searchable PDF where the person chooses, the same bytes each time, and logged with both fingerprints', async () => {
    const f = await setup();
    const scan = await f.acquire('/Case/scan.pdf');
    await f.evidence.text(scan);
    expect(await f.api.saveSearchablePdf(f.project.id, scan.id)).toBe(f.out.file);
    expect(f.out.asked).toBe('scan-searchable.pdf');
    const first = fs.readFileSync(f.out.file);
    expect((await pagesOf(f.out.file))[1]).toContain('Scanned words page 2');
    expect((await PDFDocument.load(first, { updateMetadata: false })).getProducer()).toBe(SEARCHABLE_ENGINE);
    await f.api.saveSearchablePdf(f.project.id, scan.id);
    expect(f.state.calls).toBe(2);
    expect(fs.readFileSync(f.out.file).equals(first)).toBe(true);
    const logged = f.audit.readAll().filter((e) => e.action === 'evidence.save_copy');
    expect(logged).toHaveLength(2);
    expect(logged[0].detail).toMatchObject({
      evidenceId: scan.id,
      bytes: first.length,
      searchable: { engine: f.evidence.ocrEngine, originalSha256: scan.sha256 },
    });
    expect(logged[0].detail.sha256).not.toBe(scan.sha256);
    expect(describeAudit(logged[0], names)).toContain('as a searchable PDF');
    expect(f.store.db.evidence.filter((e) => e.derivedFrom?.method === 'ocr-pdf')).toHaveLength(0);
    // A PDF with its own text has nothing to lay over it.
    const typed = await f.acquire('/Case/typed.pdf');
    await f.evidence.text(typed);
    await expect(f.api.saveSearchablePdf(f.project.id, typed.id)).rejects.toThrow(/read by text recognition/);
  }, 60_000);
});
