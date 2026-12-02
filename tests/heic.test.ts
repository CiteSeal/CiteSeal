import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { encodePng, heicToPng, isHeic } from '../src/main/forensics/heic';
import { evidenceImage } from '../src/main/forensics/images';
import { localOcr, stopOcr } from '../src/main/forensics/ocr';
import { fixture } from './helpers';

const file = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures', name));

describe('HEIC photographs', () => {
  it('are recognised by their content, and told apart from other pictures', () => {
    expect(isHeic(file('scan.heic'))).toBe(true);
    expect(isHeic(file('scan.png'))).toBe(false);
    expect(isHeic(file('photo.jpg'))).toBe(false);
  });

  it('decode to a PNG of the same size, byte for byte the same each time', async () => {
    const a = await heicToPng(file('scan.heic'));
    const b = await heicToPng(file('scan.heic'));
    expect([a.width, a.height, a.pictures]).toEqual([1100, 520, 1]);
    expect(a.png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(a.png.equals(b.png)).toBe(true);
  }, 60_000);

  it('refuse a file that is not a picture with a plain message', async () => {
    await expect(heicToPng(Buffer.from('not a picture at all'))).rejects.toThrow(/could not be decoded/);
  });

  it('writes a PNG another reader accepts', () => {
    const png = encodePng(2, 1, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]));
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.readUInt32BE(16)).toBe(2);
  });
});

describe('a HEIC photograph in a review', () => {
  afterAll(() => stopOcr());
  const setup = () => {
    const fx = fixture();
    fx.evidence.ocr = localOcr;
    fx.drive.put('/Case/notice.heic', file('scan.heic'));
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      loadImage: (ref) => evidenceImage(fx.evidence, fx.evidence.get(ref.evidenceId, fx.project.id), ref),
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    return { ...fx, tool };
  };

  it('is read through a PNG copy on record, and quoted as the original', async () => {
    const { tool, store, evidence, audit } = setup();
    const out = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/notice.heic' });
    expect(out).toContain('ocr_note');
    expect(out).toContain('Invoice 1042');
    const id = (JSON.parse(out.split('\n')[0]) as { evidence_id: string }).evidence_id;

    // The original stays the evidence; the copy is a document of its own, linked to it and fingerprinted.
    const original = evidence.get(id, store.db.projects[0].id);
    const copy = evidence.pictureCopyOf(original)!;
    expect(copy).toMatchObject({
      name: 'notice.heic.png',
      derivedFrom: { evidenceId: id, sha256: original.sha256, method: 'picture-copy' },
    });
    expect(copy.derivedFrom!.engine).toMatch(/^libheif-js \d/);
    expect(audit.readAll().find((e) => e.action === 'evidence.derive')?.detail).toMatchObject({
      method: 'picture-copy',
      parentEvidenceId: id,
      width: 1100,
      height: 520,
      picturesInFile: 1,
    });

    // A finding quotes the HEIC itself, flagged as read by OCR.
    await tool('record_finding').execute({
      title: 'Invoice due date',
      summary: 'x',
      severity: 'low',
      citations: [{ evidence_id: id, page: 1, quote: 'Invoice 1042 is due on 14 March 2024' }],
    });
    expect(store.db.findings[0].citations[0]).toMatchObject({ evidenceId: id, ocr: true });
  }, 60_000);

  it('is shown to the model as a PNG, and its copy is made again exactly if it goes missing', async () => {
    const { tool, evidence, store } = setup();
    const out = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/notice.heic' });
    const id = (JSON.parse(out.split('\n')[0]) as { evidence_id: string }).evidence_id;
    const original = evidence.get(id, store.db.projects[0].id);
    const picture = await evidenceImage(evidence, original, {});
    expect(picture.mediaType).toBe('image/png');

    const copy = evidence.pictureCopyOf(original)!;
    fs.rmSync(evidence.fileOf(copy));
    expect(evidence.hasCopy(copy)).toBe(false);
    await evidence.ensure(copy);
    expect(evidence.readVerified(copy).length).toBe(copy.size);
    // Asking again reuses the record: there is one copy per photograph.
    expect((await evidence.pictureCopy(original)).id).toBe(copy.id);
    expect(store.db.evidence.filter((e) => e.derivedFrom?.method === 'picture-copy')).toHaveLength(1);
  }, 60_000);
});
