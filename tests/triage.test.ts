import { describe, expect, it } from 'vitest';
import { docFeatures, identifiersIn, statedDates, triage, type TriageDoc } from '../src/main/forensics/triage';

const CONTRACT =
  'This services agreement is made between Acme Holdings Limited and Borealis Trading Company for the supply of ' +
  'consulting services over a period of twelve months starting on the effective date. The supplier shall invoice monthly and ' +
  'the customer shall pay each invoice within thirty days of receipt. Either party may end this agreement with ninety days notice ' +
  'in writing to the other party at its registered address. ';

const doc = (
  id: string,
  sha: string,
  pages: string[] | null,
  meta: Parameters<typeof docFeatures>[1] = null,
): TriageDoc => ({
  evidenceId: id,
  name: `${id}.pdf`,
  path: `/case/${id}.pdf`,
  sha256: sha,
  features: docFeatures(pages, meta),
});

describe('cross-file checks', () => {
  it('reads dates that have only one reading', () => {
    expect(statedDates('Signed on March 3rd, 2024 and 4 April 2024; filed 2024-05-06. Not 03/04/2024.')).toEqual([
      '2024-05-06',
      '2024-03-03',
      '2024-04-04',
    ]);
  });

  it('finds labelled numbers, IBANs, larger sums and emails', () => {
    const ids = identifiersIn([
      'Invoice No. INV-4471 for USD 12,500.00 to pay@acme.com. IBAN GB29 NWBK 6016 1331 9268 19. Order of the court. Fee $45.',
    ]);
    expect(ids.map((i) => `${i.kind}:${i.value}`)).toEqual([
      'reference:INV-4471',
      'iban:GB29NWBK60161331926819',
      'email:pay@acme.com',
      'amount:12500.00',
    ]);
  });

  it('groups copies, same text and versions, and lists values found in several files', () => {
    const edited = CONTRACT.replace('thirty days', 'sixty days').replace('ninety', 'thirty');
    const r = triage([
      doc('a', 'h1', [CONTRACT + 'Invoice No. 4471 total €12.500,00']),
      { ...doc('a-copy', 'h1', [CONTRACT]), path: '/elsewhere/a.pdf' },
      doc('b', 'h2', [CONTRACT.toUpperCase().replace(/ /g, '  ') + 'invoice no. 4471 total €12.500,00']),
      doc('c', 'h3', [edited + 'Invoice #4471'], {
        detectedType: 'pdf',
        fields: { Created: '2023-01-02T00:00:00Z', Producer: 'Word' },
        observations: [],
      }),
      doc('d', 'h4', [
        'Something else entirely, about the weather in spring and the garden, which has nothing to do with any contract at all here.',
      ]),
    ]);
    expect(r.exactCopies).toEqual([
      {
        sha256: 'h1',
        files: [expect.objectContaining({ evidenceId: 'a' }), expect.objectContaining({ evidenceId: 'a-copy' })],
      },
    ]);
    expect(r.sameText.map((g) => g.files.map((f) => f.evidenceId))).toEqual([['a', 'b']]);
    expect(r.versions).toHaveLength(1);
    expect(r.versions[0].files.map((f) => f.evidenceId).sort()).toEqual(['a', 'c']);
    expect(r.shared[0]).toMatchObject({ kind: 'reference', value: '4471' });
    expect(r.shared[0].files.map((f) => f.evidenceId).sort()).toEqual(['a', 'b', 'c']);
    expect(r.shared.find((s) => s.kind === 'amount')).toMatchObject({ value: '12500.00' });
  });

  it('leaves a plain-text copy of a file out of the versions list: a reading of it, not a draft', () => {
    const original = doc('complaint', 'h1', [CONTRACT]);
    const reading = {
      ...doc('complaint-text', 'h2', [CONTRACT.replace('thirty days', 'sixty days')]),
      name: 'complaint.txt',
      path: '/case/complaint.txt',
    };
    // Without the mark the two are listed as versions of one another.
    expect(triage([original, reading]).versions).toHaveLength(1);
    expect(triage([original, { ...reading, textCopyOf: 'complaint' }]).versions).toEqual([]);
  });

  it('lists files holding the same words', () => {
    const r = triage([
      doc('pdf', 'h1', [CONTRACT]),
      doc('docx', 'h2', [CONTRACT.replace(/'/g, '’').replace(/ /g, '\n')]),
    ]);
    expect(r.sameText).toHaveLength(1);
    expect(r.versions).toEqual([]);
  });

  it('flags a date in the text later than the file was created', () => {
    const r = triage([
      doc('x', 'h', [`${CONTRACT} Dated 15 June 2024.`], {
        detectedType: 'pdf',
        fields: { Created: '2023-03-01T10:00:00Z' },
        observations: ['Producer is an editor.'],
      }),
    ]);
    expect(r.flags[0].notes[0]).toBe('Producer is an editor.');
    expect(r.flags[0].notes[1]).toMatch(/states 2024-06-15 .* created \(2023-03-01\)/);
  });
});
