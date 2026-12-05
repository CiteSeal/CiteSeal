// HEIC (and HEIF) photographs, the format iPhones save in by default. Chromium cannot show them and the
// model APIs do not take them, so the app makes a PNG copy of the main picture, recorded as a document of
// its own. The original stays the evidence.

import { errorText } from '../../shared/text';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

interface Decoded {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
interface HeifImage {
  decode(): Promise<Decoded>;
}
type DecodeAll = (opts: { buffer: Buffer }) => Promise<HeifImage[] & { dispose(): void }>;

/** The decoder and its version, named in the copy's record so the conversion can be repeated. */
export const HEIC_ENGINE = (() => {
  try {
    return `libheif-js ${(require('libheif-js/package.json') as { version: string }).version} via heic-decode`;
  } catch {
    return 'libheif-js via heic-decode';
  }
})();

export const HEIF_EXT = new Set(['.heic', '.heif']);

/** Whether the bytes are a HEIC or HEIF still picture (not AVIF, which this decoder does not handle). */
export function isHeic(bytes: Buffer): boolean {
  if (bytes.length < 12 || bytes.toString('latin1', 4, 8) !== 'ftyp') return false;
  return /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)/.test(bytes.toString('latin1', 8, 12));
}

export interface ConvertedPicture {
  png: Buffer;
  width: number;
  height: number;
  /** How many pictures the file holds; only the first, the main one, is converted. */
  pictures: number;
}

/** Decode the main picture of a HEIC file into a PNG. Throws with a plain message when it cannot. */
export async function heicToPng(bytes: Buffer): Promise<ConvertedPicture> {
  const decodeAll = (require('heic-decode') as { all: DecodeAll }).all;
  let images: Awaited<ReturnType<DecodeAll>>;
  try {
    images = await decodeAll({ buffer: bytes });
  } catch (err) {
    throw new Error(`The HEIC picture could not be decoded (${errorText(err) || 'unknown reason'}).`, {
      cause: err,
    });
  }
  try {
    if (images.length === 0) throw new Error('The HEIC file holds no picture.');
    const { width, height, data } = await images[0].decode();
    return { png: encodePng(width, height, data), width, height, pictures: images.length };
  } finally {
    images.dispose();
  }
}

/**
 * A plain RGBA PNG. Written here rather than by a library so the same pixels always give the same bytes,
 * on any computer: the copy's fingerprint can then be checked by making it again.
 */
export function encodePng(
  width: number,
  height: number,
  rgba: Uint8ClampedArray | Uint8Array,
  /** How hard to compress: the most by default; less for a picture made only to be read now, such as a page's scan. */
  level = 9,
): Buffer {
  const stride = width * 4;
  // Each row is preceded by its filter type; 0 (none) keeps the encoding simple and deterministic.
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
