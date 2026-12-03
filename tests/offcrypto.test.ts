import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openEncryptedWord, xorArray, xorVerifier } from '../src/main/offcrypto';
import { compoundStreams } from '../src/main/cfb';
import { extractPages, UnsupportedDocument } from '../src/main/extract';
import { compoundFile } from './helpers';

const file = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures', 'locked', name));

/**
 * Real documents that Word, Excel and LibreOffice saved with a password to open (see fixtures/locked/README.md):
 * the file, its password, and words that only the right password brings out.
 */
const LOCKED: [name: string, password: string, reads: RegExp][] = [
  ['standard.docx', 'Password1234_', /lorem\s+ipsum/i],
  ['agile.xlsx', 'Password1234_', /lorem\s+ipsum/i],
  ['agile-sha1.xlsx', 'Password1234_', /lorem\s+ipsum/i],
  ['rc4-cryptoapi.doc', 'password', /This is a test/],
  ['rc4-cryptoapi.xls', 'Password1234_', /lorem\s+ipsum/i],
  ['rc4-binary.doc', 'tika', /This is an encrypted Word 2007 File/],
  ['xor.xls', 'abc', /Sheet "Sheet1"[^]*\n1\t1\n2\t2\n3\t3/],
];

describe('documents saved with a password to open', () => {
  for (const [name, password, reads] of LOCKED) {
    it(`reads ${name} with its password`, async () => {
      const text = await extractPages(file(name), name, { passwords: [password] });
      // A Word document is read in sections; a workbook sheet by sheet.
      expect(text.unit).toBe(/\.docx?$/.test(name) ? 'section' : 'sheet');
      expect(text.pages.join('\n')).toMatch(reads);
    });

    it(`says ${name} is protected with a password without one, and with a wrong one`, async () => {
      for (const options of [{}, { passwords: ['not-the-password'] }]) {
        const err = await extractPages(file(name), name, options).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(UnsupportedDocument);
        expect(err).toMatchObject({ password: true });
        expect((err as Error).message).toMatch(/protected with a password/);
      }
    });
  }

  it('tries the passwords it is given in turn, and takes none of them for the right one by case', async () => {
    const [name, password, reads] = LOCKED[0];
    const text = await extractPages(file(name), name, {
      passwords: ['first', 'second', password.toUpperCase(), password],
    });
    expect(text.pages.join('\n')).toMatch(reads);
    const err = await extractPages(file(name), name, { passwords: ['first', password.toUpperCase()] }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(UnsupportedDocument);
    expect(err).toMatchObject({ password: true });
  });

  it('does not trust an encrypted package that has changed since it was encrypted', async () => {
    const streams = compoundStreams(file('agile.xlsx'), (what) => new Error(what));
    const changed = Buffer.from(streams.get('EncryptedPackage')!);
    changed[changed.length - 100] ^= 0xff;
    const tampered = compoundFile({ EncryptionInfo: streams.get('EncryptionInfo')!, EncryptedPackage: changed });
    const err = await extractPages(tampered, 'agile.xlsx', { passwords: ['Password1234_'] }).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/has changed since it was encrypted/);
    expect(err).not.toMatchObject({ password: true });
  });

  it('says when a document is encrypted in a way it does not read, which no password changes', async () => {
    const unknown = compoundFile({ EncryptionInfo: Buffer.alloc(16), EncryptedPackage: Buffer.alloc(64) });
    const err = await extractPages(unknown, 'locked.docx', { passwords: ['anything'] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnsupportedDocument);
    expect(err).not.toMatchObject({ password: true });
    expect((err as Error).message).toMatch(/encrypted in a way the app does not read/);
  });
});

describe('XOR obfuscation', () => {
  // No Word document saved with XOR obfuscation was to hand, so one's streams are obfuscated here by the same rules
  // the reader undoes them by (fixtures/locked/README.md).
  const rol = (byte: number, places: number) => ((byte << places) | (byte >> (8 - places))) & 0xff;
  const obfuscate = (bytes: Buffer, array: number[], from = 0) =>
    Buffer.from(Uint8Array.from(bytes, (byte, at) => (at < from ? byte : rol(byte, 5) ^ array[at % 16])));

  it("checks a password against the 16 bits the file keeps, as the specification's own example does", () => {
    expect(xorVerifier('VelvetSweatshop')).toBe(0x9a0a);
    expect(xorVerifier('velvetsweatshop')).not.toBe(0x9a0a);
  });

  it('opens a Word 97–2003 document saved with XOR obfuscation', () => {
    const password = 'XOR-pass';
    const array = xorArray(password);
    // FibBase says the document is encrypted and obfuscated, and that 4 bytes at the start of the table stream are
    // in the clear.
    const word = Buffer.alloc(700, 0x5a);
    word.writeUInt16LE(0xa5ec, 0);
    word.writeUInt16LE(0x00c1, 2);
    word.writeUInt16LE(0x0100 | 0x0200 | 0x8000, 0x0a);
    word.writeUInt32LE(4, 0x0e);
    for (let at = 0x44; at < word.length; at += 7) word[at] = (at * 31) & 0xff;
    const table = Buffer.from(Uint8Array.from({ length: 300 }, (_, at) => (at * 17 + 3) & 0xff));
    const header = Buffer.alloc(4);
    header.writeUInt16LE(0x1234, 0);
    header.writeUInt16LE(xorVerifier(password), 2);
    // In the table stream the obfuscated bytes follow the header, each at its own place in the stream.
    const lockedTable = Buffer.concat([
      header,
      Buffer.from(Uint8Array.from(table, (byte, i) => rol(byte, 5) ^ array[(4 + i) % 16])),
    ]);
    const streams = new Map([
      ['WordDocument', obfuscate(word, array, 0x44)],
      ['1Table', lockedTable],
    ]);
    const opened = openEncryptedWord(streams, ['not-it', password], 'locked');
    // The header of the WordDocument stream then says the document is not encrypted.
    const expected = Buffer.from(word);
    expected.writeUInt16LE(0x0200, 0x0a);
    expected.writeUInt32LE(0, 0x0e);
    expect([...opened.get('WordDocument')!]).toEqual([...expected]);
    expect([...opened.get('1Table')!]).toEqual([...header, ...table]);
    for (const passwords of [['not-it'], []])
      expect(() => openEncryptedWord(streams, passwords, 'locked')).toThrow('locked');
  });
});
