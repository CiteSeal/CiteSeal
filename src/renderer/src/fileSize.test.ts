import { describe, expect, it } from 'vitest';
import { fmtSize } from './ui';

describe('fmtSize', () => {
  it('says nothing of a size not known', () => {
    expect(fmtSize(undefined)).toBe('');
  });

  it('counts bytes below a thousand', () => {
    expect(fmtSize(0)).toBe('0 B');
    expect(fmtSize(999)).toBe('999 B');
  });

  it('rolls to the next unit before a figure reaches four digits', () => {
    expect(fmtSize(1000)).toBe('1.0 KB');
    expect(fmtSize(1024)).toBe('1.0 KB');
    expect(fmtSize(245_555)).toBe('239.8 KB');
    // Shown as "1001.2 KB" before.
    expect(fmtSize(1_025_229)).toBe('1.0 MB');
    expect(fmtSize(1024 * 999.9)).toBe('999.9 KB');
    expect(fmtSize(1024 * 999.96)).toBe('1.0 MB');
    expect(fmtSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(fmtSize(1024 ** 3 * 1.5)).toBe('1.5 GB');
  });
});
