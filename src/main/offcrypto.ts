import { createDecipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { OfficeFile } from './cfb';

/**
 * Documents Office saved with a password to open, opened as Microsoft's specification for them sets out
 * ([MS-OFFCRYPTO]). Everything in such a file is encrypted, so nothing in it can be read without the password; but
 * the file keeps a verifier made from the password, so a password is checked before a byte is decrypted, and one
 * that does not fit is never taken for the one that does. The ways Office has encrypted Word and Excel are all here:
 *
 * - a Word 2007 or Excel 2007 package (.docx, .xlsx, .docm, .xlsm) held in a compound file as an EncryptedPackage
 *   stream: standard encryption (AES, Office 2007) and agile encryption (Office 2010 and later), each described by
 *   an EncryptionInfo stream;
 * - a Word 97–2003 (.doc) or Excel 97–2003 (.xls) document: XOR obfuscation and RC4 (Office 97 and 2000), and RC4
 *   through the CryptoAPI (Office 2002 and later), each named in the document's own header.
 *
 * RC4 is written out below, because the ciphers Node offers do not include it.
 */

/** The document is protected with a password, and none of those given opens it. */
export class PasswordProtected extends Error {
  constructor(what: 'Word document' | '.doc document' | 'workbook' | '.xls workbook' | 'presentation') {
    super(
      `This ${what} is protected with a password, so its ${what.endsWith('workbook') ? 'cells' : 'text'} cannot be ` +
        'read. Enter its password on the document screen to read it.',
    );
  }
}

/** The document is encrypted in a way no password opens here: a method this reader does not have. */
class Unsupported extends Error {
  constructor(what: string) {
    super(`This document is encrypted in a way the app does not read (${what}).`);
  }
}

interface Hash {
  /** What Node's `createHmac` calls it. */
  name: string;
  of(bytes: Buffer): Buffer;
}
const HASH: Record<string, Hash> = {
  MD5: { name: 'md5', of: (b) => createHash('md5').update(b).digest() },
  SHA1: { name: 'sha1', of: (b) => createHash('sha1').update(b).digest() },
  SHA256: { name: 'sha256', of: (b) => createHash('sha256').update(b).digest() },
  SHA384: { name: 'sha384', of: (b) => createHash('sha384').update(b).digest() },
  SHA512: { name: 'sha512', of: (b) => createHash('sha512').update(b).digest() },
};
const hmac = (hash: Hash, key: Buffer, bytes: Buffer) => createHmac(hash.name, key).update(bytes).digest();
const md5 = HASH.MD5.of;
const sha1 = HASH.SHA1.of;

/** A password as Office hashes and encrypts it: UTF-16, least significant byte first. */
const utf16 = (password: string) => Buffer.from(password, 'utf16le');
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
/** Whether two lengths of bytes are the same, in a check that takes the same time either way. */
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

/** RC4, its keystream running on from one call to the next as it does across one block of a document. */
class RC4 {
  private readonly s = Uint8Array.from({ length: 256 }, (_, i) => i);
  private i = 0;
  private j = 0;
  constructor(key: Uint8Array) {
    for (let i = 0, j = 0; i < 256; i++) {
      j = (j + this.s[i] + key[i % key.length]) & 255;
      [this.s[i], this.s[j]] = [this.s[j], this.s[i]];
    }
  }
  /** `data` with the keystream XORed in from here on. */
  xor(data: Uint8Array): Buffer {
    const s = this.s;
    const out = Buffer.alloc(data.length);
    for (let n = 0; n < data.length; n++) {
      this.i = (this.i + 1) & 255;
      this.j = (this.j + s[this.i]) & 255;
      [s[this.i], s[this.j]] = [s[this.j], s[this.i]];
      out[n] = data[n] ^ s[(s[this.i] + s[this.j]) & 255];
    }
    return out;
  }
}

/** AES decrypting whole blocks as they are, with no padding taken off: each on its own, or chained after `iv`. */
function aes(key: Buffer, data: Buffer, iv?: Buffer): Buffer {
  const decipher = createDecipheriv(`aes-${key.length * 8}-${iv ? 'cbc' : 'ecb'}`, key, iv ?? null);
  decipher.setAutoPadding(false);
  const whole = data.subarray(0, data.length - (data.length % 16));
  return Buffer.concat([decipher.update(whole), decipher.final()]);
}

/**
 * A cipher that opens a document block by block: the number of a block gives the cipher for it. Every cipher here
 * restarts every so many bytes with a key that has the block's number in it, so two blocks holding the same bytes
 * are not encrypted the same.
 */
type BlockCipher = (block: number) => (data: Buffer) => Buffer;

/** The blocks a Word 97–2003 document is encrypted in; a workbook's run of encrypted bytes is encrypted in blocks of 1024. */
const BLOCK = 512;

/** A stream decrypted a block at a time. */
function decryptBlocks(data: Buffer, cipher: BlockCipher, size: number): Buffer {
  const count = Math.ceil(data.length / size);
  const out = Buffer.alloc(count * size);
  for (let n = 0; n < count; n++) cipher(n)(data.subarray(n * size, (n + 1) * size)).copy(out, n * size);
  return out.subarray(0, data.length);
}

/**
 * A verifier and the hash of it, both encrypted with the first block's cipher: the password fits when the hash of
 * the verifier, once decrypted, is the decrypted hash ([MS-OFFCRYPTO] 2.3.5.3, 2.3.6.3).
 */
function verifies(cipher: BlockCipher, verifier: Buffer, hash: Buffer, hashOf: Hash): boolean {
  const decode = cipher(0);
  const digest = hashOf.of(decode(verifier));
  return same(digest, decode(hash).subarray(0, digest.length));
}

/** The password hashed with `salt`, then `spin` times more, each round with the number of the round before it. */
function spun(hash: Hash, salt: Buffer, password: string, spin: number): Buffer {
  let h = hash.of(Buffer.concat([salt, utf16(password)]));
  // One buffer for every round: the round's number, then the hash before it.
  const round = Buffer.alloc(4 + h.length);
  for (let i = 0; i < spin; i++) {
    round.writeUInt32LE(i, 0);
    h.copy(round, 4);
    h = hash.of(round);
  }
  return h;
}

/** A hash cut to `length` bytes, or made up to it with 0x36, as a key of so many bytes is taken from it. */
function sized(hash: Buffer, length: number): Buffer {
  return hash.length >= length
    ? hash.subarray(0, length)
    : Buffer.concat([hash, Buffer.alloc(length - hash.length, 0x36)]);
}

// ---------- Packages: standard and agile encryption ----------

/** The attributes of an XML element, each by its name without its namespace prefix. */
function attrs(tag: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of (tag ?? '').matchAll(/([\w.:-]+)\s*=\s*"([^"]*)"/g)) out[m[1].split(':').pop()!] = m[2];
  return out;
}
const b64 = (value: string | undefined) => (value ? Buffer.from(value, 'base64') : Buffer.alloc(0));

/**
 * What a CryptoAPI header says, in an EncryptionInfo stream or a Word 97–2003 or Excel 97–2003 document: the version
 * (4 bytes), flags (4), the size of the encryption header (4) and the header itself (flags, sizeExtra, algId,
 * algIdHash, keySize, providerType, two reserved words and the provider's name); then the verifier: saltSize (4),
 * the salt, the encrypted verifier, verifierHashSize (4) and the encrypted hash of the verifier.
 */
function cryptoApiHeader(info: Buffer) {
  const size = info.readUInt32LE(8);
  const verifier = info.subarray(12 + size);
  return {
    size,
    algId: info.readUInt32LE(20),
    keyBits: info.readUInt32LE(28),
    salt: verifier.subarray(4, 20),
    verifier: verifier.subarray(20, 36),
    /** The encrypted hash of the verifier, which takes so many bytes. */
    hash(bytes: number): Buffer {
      const hash = verifier.subarray(40, 40 + bytes);
      if (hash.length !== bytes) throw new Error('The encryption information is cut short.');
      return hash;
    },
  };
}

/**
 * Standard encryption ([MS-OFFCRYPTO] 2.3.4.5 to 2.3.4.8), which Office 2007 used and later versions still read: AES
 * with SHA-1, the password hashed 50,000 times over. Gives the package for a password, or null when it does not fit.
 */
function standard(info: Buffer, data: Buffer): (password: string) => Buffer | null {
  const { algId, salt, verifier: encryptedVerifier, hash } = cryptoApiHeader(info);
  // Office only ever wrote AES here; RC4 in this header is not a method this reader knows.
  if (algId !== 0x660e && algId !== 0x660f && algId !== 0x6610) throw new Unsupported('RC4 with standard encryption');
  const keyBytes = algId === 0x660e ? 16 : algId === 0x660f ? 24 : 32;
  const encryptedHash = hash(32);
  const key = (password: string) => {
    const h = sha1(Buffer.concat([spun(HASH.SHA1, salt, password, 50_000), u32(0)]));

    // The hash is XORed into a buffer of 0x36 and hashed again for the key; one of 0x5C is hashed and left out.
    return sha1(Buffer.concat([Buffer.from(h.map((b) => b ^ 0x36)), Buffer.alloc(44, 0x36)])).subarray(0, keyBytes);
  };
  return (password) => {
    const k = key(password);
    if (!same(sha1(aes(k, encryptedVerifier)), aes(k, encryptedHash).subarray(0, 20))) return null;
    // The package follows its own length (4 bytes) and four bytes that are nothing.
    return aes(k, data.subarray(8)).subarray(0, data.readUInt32LE(0));
  };
}

/** What each key of agile encryption is for: the bytes hashed after the password's hash, which tell them apart. */
const AGILE_BLOCKS = {
  verifierInput: [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79],
  verifierValue: [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e],
  keyValue: [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6],
  integrityKey: [0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6],
  integrityValue: [0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33],
};
/** Agile encryption decrypts a package a segment of this many bytes at a time, each with a cipher of its own. */
const AGILE_SEGMENT = 4096;
/** The most rounds of hashing the specification lets a file ask for. */
const MAX_SPIN = 10_000_000;

/**
 * Agile encryption ([MS-OFFCRYPTO] 2.3.4.9 to 2.3.4.14), which Office 2010 and later use by default: AES with
 * SHA-512, the password hashed 100,000 times over, and a check that nothing in the encrypted package has changed.
 * Gives the package for a password, or null when it does not fit.
 */
function agile(info: Buffer, data: Buffer): (password: string) => Buffer | null {
  const xml = info.subarray(8).toString('utf8');
  const keyData = attrs(/<keyData\b[^>]*>/.exec(xml)?.[0]);
  const integrity = attrs(/<dataIntegrity\b[^>]*>/.exec(xml)?.[0]);
  const encrypted = attrs(/<(?:[\w.-]+:)?encryptedKey\b[^>]*>/.exec(xml)?.[0]);
  if (!encrypted.spinCount)
    throw new Unsupported(
      /encryptedCertificateKey\b/.test(xml) ? 'only a certificate opens it' : 'no password opens it',
    );
  const hashNamed = (a: Record<string, string>): Hash => {
    const hash = HASH[a.hashAlgorithm];
    if (!hash) throw new Unsupported(`the ${a.hashAlgorithm || 'unnamed'} hash`);
    if (a.cipherAlgorithm !== 'AES' || a.cipherChaining !== 'ChainingModeCBC')
      throw new Unsupported(`${a.cipherAlgorithm || 'unnamed'} encryption`);
    return hash;
  };
  const passwordHash = hashNamed(encrypted);
  const dataHash = hashNamed(keyData);
  const spin = Number(encrypted.spinCount);
  const keyBytes = Number(encrypted.keyBits) / 8;
  const salt = b64(encrypted.saltValue);
  const dataSalt = b64(keyData.saltValue);
  if (
    !Number.isInteger(spin) ||
    spin < 0 ||
    spin > MAX_SPIN ||
    ![16, 24, 32].includes(keyBytes) ||
    salt.length !== Number(encrypted.saltSize) ||
    dataSalt.length !== Number(keyData.saltSize)
  )
    throw new Error('The encryption information is not as the specification sets out.');
  /** A key from a hash: what it is for hashed after it, then cut or padded to the key's length. */
  const key = (h: Buffer, block: number[], length: number, hash: Hash) =>
    sized(hash.of(Buffer.concat([h, Buffer.from(block)])), length);

  return (password) => {
    const h = spun(passwordHash, salt, password, spin);
    /** One of the values the password's hash encrypts, under the key that is for it. */
    const unwrap = (block: number[], value: string | undefined) =>
      aes(key(h, block, keyBytes, passwordHash), b64(value), salt);
    const digest = passwordHash.of(unwrap(AGILE_BLOCKS.verifierInput, encrypted.encryptedVerifierHashInput));
    const recorded = unwrap(AGILE_BLOCKS.verifierValue, encrypted.encryptedVerifierHashValue);
    if (!same(digest, recorded.subarray(0, digest.length))) return null;
    const secret = unwrap(AGILE_BLOCKS.keyValue, encrypted.encryptedKeyValue).subarray(0, keyBytes);
    // A segment's cipher, and each key of the integrity check, starts from the data salt hashed with what it is for.
    const ivFor = (block: number[]) => key(dataSalt, block, 16, dataHash);
    // That nothing in the encrypted package has changed: a hash of all of it, under a key of its own.
    const encryptedMacKey = b64(integrity.encryptedHmacKey);
    const encryptedMac = b64(integrity.encryptedHmacValue);
    if (encryptedMacKey.length && encryptedMac.length) {
      const length = dataHash.of(Buffer.alloc(0)).length;
      const macKey = aes(secret, encryptedMacKey, ivFor(AGILE_BLOCKS.integrityKey)).subarray(0, length);
      const mac = aes(secret, encryptedMac, ivFor(AGILE_BLOCKS.integrityValue)).subarray(0, length);
      if (!same(hmac(dataHash, macKey, data), mac))
        throw new Error('This document has changed since it was encrypted, so nothing in it can be trusted as it is.');
    }
    const out = Buffer.alloc(data.length - 8);
    for (let n = 0; 8 + n * AGILE_SEGMENT < data.length; n++) {
      const from = 8 + n * AGILE_SEGMENT;
      const segment = data.subarray(from, Math.min(from + AGILE_SEGMENT, data.length));
      aes(secret, segment, ivFor([...u32(n)])).copy(out, from - 8);
    }
    // The package follows its own length (8 bytes).
    return out.subarray(0, Number(data.readBigUInt64LE(0)));
  };
}

/**
 * The package in an encrypted Word 2007 or Excel 2007 file: the EncryptedPackage stream of a compound file, opened
 * with the first of `passwords` that fits, or null when none does.
 */
function openEncryptedPackage(streams: ReadonlyMap<string, Buffer>, passwords: readonly string[]): Buffer | null {
  const info = streams.get('EncryptionInfo');
  const data = streams.get('EncryptedPackage');
  if (!info || !data) return null;
  const major = info.readUInt16LE(0);
  const minor = info.readUInt16LE(2);
  const open =
    major === 4 && minor === 4
      ? agile(info, data)
      : minor === 2 && major >= 2 && major <= 4
        ? standard(info, data)
        : () => {
            throw new Unsupported(`encryption information version ${major}.${minor}`);
          };
  for (const password of passwords) {
    const out = open(password);
    if (out) return out;
  }
  return null;
}

// ---------- Word 97–2003 and Excel 97–2003 documents ----------

/**
 * RC4 as Office 97 and 2000 encrypted whole documents with ([MS-OFFCRYPTO] 2.3.6.2): the password hashed, the first
 * five bytes of that hashed with the salt sixteen times over, and the first five bytes of that hashed with the
 * number of the block.
 */
function binaryRc4(password: string, salt: Buffer): BlockCipher {
  const h0 = md5(utf16(password)).subarray(0, 5);
  const h1 = md5(Buffer.concat(Array.from({ length: 16 }, () => Buffer.concat([h0, salt])))).subarray(0, 5);
  return (block) => {
    const rc4 = new RC4(md5(Buffer.concat([h1, u32(block)])));
    return (data) => rc4.xor(data);
  };
}

/** The cipher a document names in a CryptoAPI header: RC4 of so many bits, or AES-128. */
function cryptoApiCipher(algId: number, keyBits: number): ((password: string, salt: Buffer) => BlockCipher) | null {
  const rc4 = algId === 0x6801 || algId === 0;
  if (!rc4 && algId !== 0x660e) return null;
  // Either way the key is the password hashed with the salt, and that hashed with the number of the block.
  return (password, salt) => {
    const h0 = sha1(Buffer.concat([salt, utf16(password)]));
    return (block) => {
      const hashed = sha1(Buffer.concat([h0, u32(block)]));
      if (!rc4) return (data) => aes(hashed.subarray(0, 16), data);
      // A 40-bit key is padded with zeros to the 128 bits RC4 takes, as the CryptoAPI asks.
      const key = Buffer.alloc(16);
      hashed.copy(key, 0, 0, keyBits / 8);
      const cipher = new RC4(key);
      return (data) => cipher.xor(data);
    };
  };
}

/** How a Word 97–2003 or Excel 97–2003 document is encrypted, from the header that says so. */
interface BinaryEncryption {
  /** The cipher, once a password is known to fit. */
  cipher(password: string): BlockCipher;
  /** The verifier and the encrypted hash of it. */
  verifier: Buffer;
  hash: Buffer;
  hashOf: Hash;
  /** How many bytes of the stream the header takes, in the clear. */
  header: number;
}

/** The header of RC4 (Office 97 and 2000), or of a cipher through the CryptoAPI (Office 2002 and later). */
function rc4Header(header: Buffer): BinaryEncryption {
  const major = header.readUInt16LE(0);
  const minor = header.readUInt16LE(2);
  // The version, then the salt, the verifier and the hash of it.
  if (header.length >= 52 && major === 1 && minor === 1) {
    const salt = header.subarray(4, 20);
    return {
      cipher: (password) => binaryRc4(password, salt),
      verifier: header.subarray(20, 36),
      hash: header.subarray(36, 52),
      hashOf: HASH.MD5,
      header: 52,
    };
  }
  if (minor === 2 && major >= 2 && major <= 4) {
    const { size, algId, keyBits, salt, verifier, hash } = cryptoApiHeader(header);
    const cipher = cryptoApiCipher(algId, keyBits || 40);
    if (!cipher) throw new Unsupported(`cipher 0x${algId.toString(16)} through the CryptoAPI`);
    // The encrypted hash is 32 bytes under AES, which works in blocks of 16, and 20 under RC4.
    const hashBytes = algId === 0x660e ? 32 : 20;
    return {
      cipher: (password) => cipher(password, salt),
      verifier,
      hash: hash(hashBytes),
      hashOf: HASH.SHA1,
      header: 12 + size + 40 + hashBytes,
    };
  }
  throw new Unsupported(`encryption information version ${major}.${minor}`);
}

/**
 * XOR obfuscation ([MS-OFFCRYPTO] 2.3.7), Office 97's "weak encryption": not a cipher but a 16-byte array made from
 * the password, XORed into the bytes one at a time as they go round it, each byte turned five places.
 */
const XOR_PAD = [0xbb, 0xff, 0xff, 0xba, 0xff, 0xff, 0xb9, 0x80, 0x00, 0xbe, 0x0f, 0x00, 0xbf, 0x0f, 0x00];
const XOR_INITIAL = [
  0xe1f0, 0x1d0f, 0xcc9c, 0x84c0, 0x110c, 0x0e10, 0xf1ce, 0x313e, 0x1872, 0xe139, 0xd40f, 0x84f9, 0x280c, 0xa96a,
  0x4ec3,
];
/** Only the first 105 are ever read: a password has at most 15 characters, each turned seven times over. */
const XOR_MATRIX = [
  0xaefc, 0x4dd9, 0x9bb2, 0x2745, 0x4e8a, 0x9d14, 0x2a09, 0x7b61, 0xf6c2, 0xfda5, 0xeb6b, 0xc6f7, 0x9dcf, 0x2bbf,
  0x4563, 0x8ac6, 0x05ad, 0x0b5a, 0x16b4, 0x2d68, 0x5ad0, 0x0375, 0x06ea, 0x0dd4, 0x1ba8, 0x3750, 0x6ea0, 0xdd40,
  0xd849, 0xa0b3, 0x5147, 0xa28e, 0x553d, 0xaa7a, 0x44d5, 0x6f45, 0xde8a, 0xad35, 0x4a4b, 0x9496, 0x390d, 0x721a,
  0xeb23, 0xc667, 0x9cef, 0x29ff, 0x53fe, 0xa7fc, 0x5fd9, 0x47d3, 0x8fa6, 0x0f6d, 0x1eda, 0x3db4, 0x7b68, 0xf6d0,
  0xb861, 0x60e3, 0xc1c6, 0x93ad, 0x377b, 0x6ef6, 0xddec, 0x45a0, 0x8b40, 0x06a1, 0x0d42, 0x1a84, 0x3508, 0x6a10,
  0xaa51, 0x4483, 0x8906, 0x022d, 0x045a, 0x08b4, 0x1168, 0x76b4, 0xed68, 0xcaf1, 0x85c3, 0x1ba7, 0x374e, 0x6e9c,
  0x3730, 0x6e60, 0xdcc0, 0xa9a1, 0x4363, 0x86c6, 0x1dad, 0x3331, 0x6662, 0xccc4, 0x89a9, 0x0373, 0x06e6, 0x0dcc,
  0x1021, 0x2042, 0x4084, 0x8108, 0x1231, 0x2462, 0x48c4,
];

/**
 * The characters of a password as the Windows-1252 bytes XOR obfuscation is worked out on, for the bytes 0x80–0x9F
 * where Windows-1252 is not Latin-1; the rest are as Latin-1.
 */
const CP1252 = new Map(
  Array.from({ length: 32 }, (_, i): [number, number] => [
    new TextDecoder('windows-1252').decode(Uint8Array.of(0x80 + i)).codePointAt(0)!,
    0x80 + i,
  ]),
);
const xorBytes = (password: string) =>
  [...password].map((c) => {
    const code = c.codePointAt(0)!;
    return CP1252.get(code) ?? code & 0xff;
  });
const ror = (byte: number, places: number) => ((byte >> places) | (byte << (8 - places))) & 0xff;

/** The 16 bits a password is checked against ([MS-OFFCRYPTO] 2.3.7.1). */
export function xorVerifier(password: string): number {
  let verifier = 0;
  for (const byte of [password.length, ...xorBytes(password)].reverse())
    verifier = ((verifier & 0x4000 ? 1 : 0) | ((verifier << 1) & 0x7fff)) ^ byte;
  return verifier ^ 0xce4b;
}

/** The 16 bytes a password's characters are worked into, which are XORed into the document ([MS-OFFCRYPTO] 2.3.7.2). */
export function xorArray(password: string): number[] {
  const bytes = xorBytes(password);
  const pair = (a: number, b: number) => ror(a ^ b, 1);
  let key = XOR_INITIAL[bytes.length - 1] ?? 0;
  // Each character, last first, is turned seven places to the left, and each 1 that falls out picks a number.
  let element = 0x68;
  for (const byte of [...bytes].reverse())
    for (let c = byte, turn = 0; turn < 7; turn++, c = (c << 1) & 0xff, element--)
      if (element >= 0 && c & 0x40) key ^= XOR_MATRIX[element];
  const out = new Array<number>(16).fill(0);
  let index = bytes.length;
  if (index % 2 === 1) {
    out[index] = pair(XOR_PAD[0], key >> 8);
    out[index - 1] = pair(bytes[index - 1], key & 0xff);
    index -= 1;
  }
  while (index > 0) {
    out[--index] = pair(bytes[index], key >> 8);
    out[--index] = pair(bytes[index], key & 0xff);
  }
  // What is left over is filled from the pad.
  for (let pad = 15 - bytes.length, at = 15; pad > 0; at--) {
    out[at--] = pair(XOR_PAD[pad], key >> 8);
    pad--;
    out[at] = pair(XOR_PAD[pad], key & 0xff);
    pad--;
  }
  return out;
}

/** A byte under XOR obfuscation, at its place in the array ([MS-OFFCRYPTO] 2.3.7.3). */
const xorByte = (byte: number, array: number[], index: number) => ror(byte ^ array[index % 16], 5);

/** A stream with each byte from `from` on unobfuscated, each at its own place in the array. */
const unxor = (bytes: Buffer, array: number[], from = 0) => {
  const out = Buffer.from(bytes);
  for (let at = from; at < out.length; at++) out[at] = xorByte(out[at], array, at);
  return out;
};

/** A stream with its bytes after the first `plain` decrypted, a block at a time, each keeping its place in the stream. */
const openWith =
  (cipher: BlockCipher) =>
  (stream: Buffer, plain: number): Buffer =>
    Buffer.concat([stream.subarray(0, plain), decryptBlocks(stream, cipher, BLOCK).subarray(plain)]);

/** How many bytes of a WordDocument stream are in the clear even in an encrypted document: its FibBase, and the lengths and counts that follow it. */
const WORD_PLAIN = 0x44;

/** What opens a Word 97–2003 or Excel 97–2003 document once a password is known to fit: a cipher, or XOR obfuscation's array. */
type Opening = { cipher: BlockCipher } | { array: number[] };

/**
 * How such a document is protected, from the header that says so: by XOR obfuscation, or by RC4 or AES. `open` gives
 * what a password opens the document with, or null when it does not fit; `header` is how many bytes the header of a
 * cipher takes, in the clear.
 */
function binaryEncryption(xor: boolean, header: Buffer): { header: number; open(password: string): Opening | null } {
  if (xor) {
    // A key that is not used (2 bytes), then the 16 bits the password is checked against.
    const verifier = header.readUInt16LE(2);
    return {
      header: 4,
      open: (password) => (xorVerifier(password) === verifier ? { array: xorArray(password) } : null),
    };
  }
  const rc4 = rc4Header(header);
  return {
    header: rc4.header,
    open: (password) => {
      const cipher = rc4.cipher(password);
      return verifies(cipher, rc4.verifier, rc4.hash, rc4.hashOf) ? { cipher } : null;
    },
  };
}

/**
 * A Word 97–2003 document's streams with its encrypted ones opened ([MS-OFFCRYPTO] 2.3.5 to 2.3.7): the
 * WordDocument stream after its first 68 bytes, which are in the clear, and the table stream after the encryption
 * header at its start. The WordDocument stream then says the document is not encrypted. Null when none of
 * `passwords` opens it.
 */
export function openEncryptedWord(
  streams: ReadonlyMap<string, Buffer>,
  passwords: readonly string[],
): Map<string, Buffer> | null {
  const word = streams.get('WordDocument') ?? Buffer.alloc(0);
  if (passwords.length === 0) return null;
  // FibBase: its flags say how it is encrypted (fObfuscated is their top bit), and lKey is how many bytes at the
  // start of the table stream are in the clear, which is where the header that says with what is kept.
  const flags = word.readUInt16LE(0x0a);
  const tableName = flags & 0x0200 ? '1Table' : '0Table';
  const table = streams.get(tableName) ?? Buffer.alloc(0);
  const xor = (flags & 0x8000) !== 0;
  const encryption = binaryEncryption(xor, table);
  const tablePlain = xor ? word.readUInt32LE(0x0e) : encryption.header;
  for (const password of passwords) {
    const opening = encryption.open(password);
    if (!opening) continue;
    // Under obfuscation each stream goes round the array from its start, the bytes in the clear taking their places.
    const opened = (stream: Buffer, plain: number) =>
      'array' in opening ? unxor(stream, opening.array, plain) : openWith(opening.cipher)(stream, plain);
    const document = opened(word, WORD_PLAIN);
    // As far as its own header says, the document is not encrypted.
    document.writeUInt16LE(flags & ~(0x0100 | 0x8000), 0x0a);
    document.writeUInt32LE(0, 0x0e);
    const out = new Map(streams);
    out.set('WordDocument', document);
    out.set(tableName, opened(table, tablePlain));
    return out;
  }
  return null;
}

const FILE_PASS = 0x002f;
/** What a FILEPASSWORD record's type becomes once its workbook is opened: a type no record has. */
const OPENED = 0xffff;
const BOUND_SHEET = 0x0085;
/**
 * Records whose data is in the clear even in an encrypted workbook, as every record's type and length are: BOF,
 * FILEPASSWORD, USREXCL, FILELOCK, INTERFACEHDR, RRDINFO and RRDHEAD.
 */
const CLEAR_RECORDS = new Set([0x0809, FILE_PASS, 0x0194, 0x0195, 0x00e1, 0x0196, 0x0138]);

/**
 * Where a workbook's FILEPASSWORD record is, or null when it has none: the records up to it are in the clear, and
 * the globals end at their EOF.
 */
export function filePassAt(stream: Buffer): number | null {
  for (let at = 0; at + 4 <= stream.length;) {
    const type = stream.readUInt16LE(at);
    const end = at + 4 + stream.readUInt16LE(at + 2);
    if (type === FILE_PASS) return at;
    // A record past the end of the stream, or the end of the globals: there is no password here.
    if (type === 0x000a || end > stream.length) return null;
    at = end;
  }
  return null;
}

/**
 * A workbook stream protected with a password, opened ([MS-XLS] 2.4.117, [MS-OFFCRYPTO] 2.3.5 to 2.3.7): every
 * record's type and length are in the clear, and so are a few whole records and the place each sheet starts at;
 * all the rest is decrypted as one run, a block of 1024 bytes at a time. The FILEPASSWORD record stays where it
 * is, because sheets are found by their place in the stream, but as a record of no type (`OPENED`), so that the
 * workbook no longer says it is protected. Null when none of `passwords` opens it.
 */
function openEncryptedWorkbook(stream: Buffer, passwords: readonly string[]): Buffer | null {
  const filePass = filePassAt(stream);
  if (filePass === null || passwords.length === 0) return null;
  // What follows the record's type: under XOR obfuscation two bytes that are not used, then the 16 bits the
  // password is checked against; under RC4, the same header a Word document keeps at the start of its table stream.
  const encryption = binaryEncryption(stream.readUInt16LE(filePass + 4) === 0, stream.subarray(filePass + 6));
  // Where the encrypted bytes are, each with where it starts in the stream and, under XOR obfuscation, where in the array: a record's bytes start where its end does, and a sheet's place after the four bytes that hold it.
  const runs: { at: number; length: number; xor: number }[] = [];
  for (let pos = 0; pos + 4 <= stream.length;) {
    const type = stream.readUInt16LE(pos);
    const length = stream.readUInt16LE(pos + 2);
    const end = pos + 4 + length;
    if (end > stream.length) break;
    const clear = type === BOUND_SHEET ? 4 : 0;
    if (!CLEAR_RECORDS.has(type) && pos + 4 + clear < end)
      runs.push({ at: pos + 4 + clear, length: length - clear, xor: (end + clear) % 16 });
    pos = end;
  }
  for (const password of passwords) {
    const opening = encryption.open(password);
    if (!opening) continue;
    const out = Buffer.from(stream);
    if ('cipher' in opening) {
      // A cipher's keystream runs over the whole stream, the bytes in the clear included, so where each encrypted
      // byte is decrypted is where it lies in the stream.
      const plain = decryptBlocks(stream, opening.cipher, 1024);
      for (const run of runs) plain.copy(out, run.at, run.at, run.at + run.length);
    } else {
      // Obfuscation goes round its array for each stretch of encrypted bytes on its own.
      for (const run of runs)
        for (let n = 0; n < run.length; n++) out[run.at + n] = xorByte(stream[run.at + n], opening.array, run.xor + n);
    }
    out.writeUInt16LE(OPENED, filePass);
    return out;
  }
  return null;
}

/**
 * A Word document or workbook's compound file with what was saved in it with a password to open opened, by the
 * first of `passwords` that fits: the package of a Word 2007 or Excel 2007 file, which is a zip, or the streams of a
 * Word 97–2003 or Excel 97–2003 one with the encrypted ones decrypted. This is the one place a password is tried:
 * streams that are not protected, or that none of the passwords opens, come back as they are, and their reader
 * says they are protected (`PasswordProtected`).
 */
export function openProtected(streams: ReadonlyMap<string, Buffer>, passwords: readonly string[]): OfficeFile {
  if (passwords.length === 0) return streams;
  if (streams.has('EncryptedPackage')) return openEncryptedPackage(streams, passwords) ?? streams;
  const word = streams.get('WordDocument');
  // A Word 97 or later document whose FibBase says fEncrypted.
  if (
    word &&
    word.length >= WORD_PLAIN &&
    word.readUInt16LE(0) === 0xa5ec &&
    word.readUInt16LE(2) >= 0x00c0 &&
    word.readUInt16LE(0x0a) & 0x0100
  )
    return openEncryptedWord(streams, passwords) ?? streams;
  const book = streams.get('Workbook');
  const opened = book && openEncryptedWorkbook(book, passwords);
  return opened ? new Map(streams).set('Workbook', opened) : streams;
}
