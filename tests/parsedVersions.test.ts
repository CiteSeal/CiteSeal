import { describe, expect, it } from 'vitest';
import { parsedVersions } from '../src/renderer/src/parsedVersions';
import type { EvidenceRecord } from '../src/shared/types';

const rec = (id: string, name: string, derivedFrom?: Record<string, unknown>) =>
  ({ id, name, derivedFrom }) as unknown as EvidenceRecord;
const original = rec('ev_1', 'scan.pdf');
const text = rec('ev_t1', 'scan.pdf.ocr.txt', { evidenceId: 'ev_1', method: 'ocr-text', engine: 'tesseract 5' });
const older = rec('ev_t0', 'scan.pdf.ocr.txt', { evidenceId: 'ev_1', method: 'ocr-text', engine: 'tesseract 4' });
const model = rec('ev_m', 'scan.pdf.transcribed.pdf', {
  evidenceId: 'ev_1',
  method: 'model-transcript',
  engine: 'Claude',
});
const frozen = rec('ev_f', 'scan.frozen.pdf', { evidenceId: 'ev_1', method: 'frozen-pdf' });
const speech = rec('ev_s', 'talk.speech.txt', { evidenceId: 'ev_2', method: 'speech-transcript', engine: 'whisper' });

describe('what can be shown beside a document', () => {
  it('is nothing for an original with no text version or transcript, whatever else was made from it', () => {
    expect(parsedVersions([original, frozen], original)).toBeNull();
  });

  it('is the text version, for an original that has only that', () => {
    const p = parsedVersions([original, text], original, 'ev_t1')!;
    expect(p.original).toBe('ev_1');
    expect(p.isVersion).toBe(false);
    expect(p.versions).toEqual([{ id: 'ev_t1', label: 'Text version made by OCR (tesseract 5)' }]);
  });

  it("leads with a model's transcript, then the text version of the recognizer in use, then the others", () => {
    const p = parsedVersions([original, older, text, model], original, 'ev_t1')!;
    expect(p.versions.map((v) => v.id)).toEqual(['ev_m', 'ev_t1', 'ev_t0']);
    expect(p.versions[0].label).toBe('Formatted transcript written by Claude');
  });

  it('is the same list, with the original, when asked of one of the versions', () => {
    const p = parsedVersions([original, text, model], model)!;
    expect(p.original).toBe('ev_1');
    expect(p.isVersion).toBe(true);
    expect(p.versions.map((v) => v.id)).toEqual(['ev_m', 'ev_t1']);
  });

  it('tells two versions named the same way apart by their files', () => {
    const again = rec('ev_m2', 'scan.pdf.transcript.md', {
      evidenceId: 'ev_1',
      method: 'model-transcript',
      engine: 'Claude',
    });
    const p = parsedVersions([original, model, again], original)!;
    expect(p.versions.map((v) => v.label)).toEqual([
      'Formatted transcript written by Claude (scan.pdf.transcribed.pdf)',
      'Formatted transcript written by Claude (scan.pdf.transcript.md)',
    ]);
  });

  it("is nothing for a recording's speech transcript, which has the recording beside it already", () => {
    expect(parsedVersions([rec('ev_2', 'talk.mp3'), speech], speech)).toBeNull();
  });
});
