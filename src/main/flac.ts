/**
 * A small FLAC encoder for one channel of 16-bit sound. FLAC is lossless: decoding gives back every
 * sample exactly. Each block of samples is stored as the best of FLAC's fixed predictors (orders 0
 * to 4) with Rice-coded residuals, or as-is when that is smaller. Good enough to halve speech; it
 * does not try LPC, which would save a little more.
 */

const BLOCK = 4096;

class Bits {
  private bytes: number[] = [];
  private acc = 0;
  private n = 0;
  /** Writes the low `count` bits of `value` (count at most 24 per call; use put32 for more). */
  put(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >>> i) & 1);
      if (++this.n === 8) {
        this.bytes.push(this.acc & 0xff);
        this.acc = 0;
        this.n = 0;
      }
    }
  }
  putBig(value: number, count: number): void {
    // Up to 53 bits, high part first.
    if (count > 24) {
      this.put(Math.floor(value / 2 ** 24), count - 24);
      this.put(value % 2 ** 24, 24);
    } else this.put(value, count);
  }
  zeros(count: number): void {
    for (let i = 0; i < count; i++) this.put(0, 1);
  }
  align(): void {
    if (this.n) this.put(0, 8 - this.n);
  }
  get length(): number {
    return this.bytes.length;
  }
  out(): number[] {
    return this.bytes;
  }
}

const CRC8 = new Uint8Array(256).map((_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  return c;
});
const CRC16 = new Uint16Array(256).map((_, i) => {
  let c = i << 8;
  for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
  return c;
});
const crc8 = (b: number[], from = 0) => {
  let c = 0;
  for (let i = from; i < b.length; i++) c = CRC8[c ^ b[i]];
  return c;
};
const crc16 = (b: number[], from = 0) => {
  let c = 0;
  for (let i = from; i < b.length; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ b[i]];
  return c;
};

/** The frame number in FLAC's UTF-8-like coding. */
function utf8(n: number): number[] {
  if (n < 0x80) return [n];
  if (n < 0x800) return [0xc0 | (n >> 6), 0x80 | (n & 0x3f)];
  if (n < 0x10000) return [0xe0 | (n >> 12), 0x80 | ((n >> 6) & 0x3f), 0x80 | (n & 0x3f)];
  return [0xf0 | (n >> 18), 0x80 | ((n >> 12) & 0x3f), 0x80 | ((n >> 6) & 0x3f), 0x80 | (n & 0x3f)];
}

/** Residuals of the fixed predictor of this order. */
function residuals(x: Int16Array, order: number): Int32Array {
  const r = new Int32Array(x.length - order);
  for (let i = order; i < x.length; i++) {
    const p =
      order === 0
        ? 0
        : order === 1
          ? x[i - 1]
          : order === 2
            ? 2 * x[i - 1] - x[i - 2]
            : order === 3
              ? 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3]
              : 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4];
    r[i - order] = x[i] - p;
  }
  return r;
}

const zig = (v: number) => (v >= 0 ? 2 * v : -2 * v - 1);

/** The Rice parameter that codes these residuals in the fewest bits, and that many bits. */
function bestRice(r: Int32Array): { k: number; bits: number } {
  let best = { k: 0, bits: Infinity };
  for (let k = 0; k <= 14; k++) {
    let bits = 0;
    for (let i = 0; i < r.length; i++) bits += Math.floor(zig(r[i]) / 2 ** k) + 1 + k;
    if (bits < best.bits) best = { k, bits };
  }
  return best;
}

function subframe(w: Bits, x: Int16Array): void {
  if (x.every((v) => v === x[0])) {
    w.put(0, 1);
    w.put(0b000000, 6);
    w.put(0, 1);
    w.put(x[0] & 0xffff, 16);
    return;
  }
  let choice = { order: -1, k: 0, bits: x.length * 16, r: new Int32Array(0) as Int32Array };
  for (let order = 0; order <= Math.min(4, x.length - 1); order++) {
    const r = residuals(x, order);
    const { k, bits } = bestRice(r);
    const total = order * 16 + 2 + 4 + 4 + bits;
    if (total < choice.bits) choice = { order, k, bits: total, r };
  }
  w.put(0, 1);
  if (choice.order < 0) {
    w.put(0b000001, 6);
    w.put(0, 1);
    for (const v of x) w.put(v & 0xffff, 16);
    return;
  }
  w.put(0b001000 | choice.order, 6);
  w.put(0, 1);
  for (let i = 0; i < choice.order; i++) w.put(x[i] & 0xffff, 16);
  w.put(0, 2);
  w.put(0, 4);
  w.put(choice.k, 4);
  const k = choice.k;
  for (let i = 0; i < choice.r.length; i++) {
    const u = zig(choice.r[i]);
    w.zeros(Math.floor(u / 2 ** k));
    w.put(1, 1);
    if (k) w.put(u % 2 ** k, k);
  }
}

const RATE_CODE: Record<number, number> = {
  8000: 0b0100,
  16000: 0b0101,
  22050: 0b0110,
  24000: 0b0111,
  32000: 0b1000,
  44100: 0b1001,
  48000: 0b1010,
};

/** One channel of 16-bit samples as a FLAC file. */
export function encodeFlac(samples: Int16Array, sampleRate: number): Buffer {
  const rateCode = RATE_CODE[sampleRate];
  if (rateCode === undefined) throw new Error(`FLAC encoding is not set up for ${sampleRate} Hz.`);
  const w = new Bits();
  for (const c of 'fLaC') w.put(c.charCodeAt(0), 8);
  // STREAMINFO, the only metadata block.
  w.put(1, 1);
  w.put(0, 7);
  w.put(34, 24);
  const blocks = Math.max(1, Math.ceil(samples.length / BLOCK));
  const minBlock = blocks === 1 ? Math.max(16, Math.min(BLOCK, samples.length)) : BLOCK;
  w.put(minBlock, 16);
  w.put(BLOCK, 16);
  w.put(0, 24);
  w.put(0, 24);
  w.put(sampleRate, 20);
  w.put(0, 3);
  w.put(15, 5);
  w.putBig(samples.length, 36);
  for (let i = 0; i < 16; i++) w.put(0, 8); // MD5 left unset, as the format allows.
  for (let f = 0; f * BLOCK < samples.length; f++) {
    const x = samples.subarray(f * BLOCK, Math.min(samples.length, (f + 1) * BLOCK));
    const start = w.length;
    w.put(0b11111111111110, 14);
    w.put(0, 1);
    w.put(0, 1);
    w.put(0b0111, 4);
    w.put(rateCode, 4);
    w.put(0, 4);
    w.put(0b100, 3);
    w.put(0, 1);
    for (const b of utf8(f)) w.put(b, 8);
    w.put(x.length - 1, 16);
    w.put(crc8(w.out(), start), 8);
    subframe(w, x);
    w.align();
    w.put(crc16(w.out(), start), 16);
  }
  return Buffer.from(w.out());
}
