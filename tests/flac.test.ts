import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeFlac } from '../src/main/flac';

const hasFlac = (() => {
  try {
    execFileSync('flac', ['--version']);
    return true;
  } catch {
    return false;
  }
})();

describe('FLAC encoder', () => {
  const samples = (n: number) => {
    const x = new Int16Array(n);
    let seed = 7;
    for (let i = 0; i < n; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      x[i] = Math.round(9000 * Math.sin(i / 9) * Math.sin(i / 2500) + (seed % 400) - 200);
    }
    x.fill(0, 5000, 9000);
    x[3] = 32767;
    x[4] = -32768;
    return x;
  };

  it('writes a FLAC stream that is smaller than the samples', () => {
    const f = encodeFlac(samples(16000 * 3 + 17), 16000);
    expect(f.subarray(0, 4).toString()).toBe('fLaC');
    expect(f.length).toBeLessThan((16000 * 3 + 17) * 2);
  });

  it.skipIf(!hasFlac)('decodes with the reference decoder to exactly the same samples', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flac-'));
    for (const n of [1, 15, 4096, 16000 * 30 + 123]) {
      const x = samples(n);
      fs.writeFileSync(path.join(dir, 'a.flac'), encodeFlac(x, 16000));
      execFileSync('flac', [
        '-s',
        '-d',
        '-f',
        '--force-raw-format',
        '--endian=little',
        '--sign=signed',
        '-o',
        path.join(dir, 'a.raw'),
        path.join(dir, 'a.flac'),
      ]);
      expect(Buffer.compare(fs.readFileSync(path.join(dir, 'a.raw')), Buffer.from(x.buffer))).toBe(0);
    }
  });
});
