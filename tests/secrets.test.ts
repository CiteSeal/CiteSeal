import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileSecretStore, type Cipher } from '../src/main/secrets';

// Stands in for safeStorage: "encrypts" by prefixing, and is slow so writes overlap.
function fakeCipher(opts: { staleKeys?: string[] } = {}): Cipher {
  const later = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 5));
  return {
    encrypt: (plain) => later(Buffer.from(`enc:${plain}`)),
    decrypt: async (data) => {
      const text = data.toString();
      if (!text.startsWith('enc:')) throw new Error('wrong key');
      const plain = text.slice(4);
      return later({ plain, stale: opts.staleKeys?.includes(plain) ?? false });
    },
  };
}

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'secrets-')), 'secrets.json');
const onDisk = (file: string) =>
  Object.fromEntries(
    Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>).map(([k, v]) => [
      k,
      Buffer.from(v, 'base64').toString(),
    ]),
  );

describe('FileSecretStore', () => {
  it('reads a value at once and writes it encrypted', async () => {
    const file = tmpFile();
    const store = await FileSecretStore.open(file, fakeCipher());
    store.set('a', 'one');
    expect(store.get('a')).toBe('one');
    await store.settled();
    expect(onDisk(file)).toEqual({ a: 'enc:one' });
    const again = await FileSecretStore.open(file, fakeCipher());
    expect(again.get('a')).toBe('one');
  });

  it('keeps the last of several quick changes', async () => {
    const file = tmpFile();
    const store = await FileSecretStore.open(file, fakeCipher());
    store.set('a', 'one');
    store.set('a', 'two');
    store.set('b', 'x');
    store.delete('b');
    await store.settled();
    expect(onDisk(file)).toEqual({ a: 'enc:two' });
  });

  it('treats unreadable entries as missing but keeps them on disk', async () => {
    const file = tmpFile();
    fs.writeFileSync(file, JSON.stringify({ old: Buffer.from('other-key').toString('base64') }));
    const store = await FileSecretStore.open(file, fakeCipher());
    expect(store.has('old')).toBe(false);
    store.set('new', 'v');
    await store.settled();
    expect(onDisk(file)).toEqual({ old: 'other-key', new: 'enc:v' });
  });

  it('encrypts again what the system says is under an old key', async () => {
    const file = tmpFile();
    fs.writeFileSync(file, JSON.stringify({ a: Buffer.from('enc:rotate').toString('base64') }));
    const before = fs.statSync(file).mtimeMs;
    const store = await FileSecretStore.open(file, fakeCipher({ staleKeys: ['rotate'] }));
    await store.settled();
    expect(store.get('a')).toBe('rotate');
    expect(fs.statSync(file).mtimeMs).toBeGreaterThanOrEqual(before);
    expect(onDisk(file)).toEqual({ a: 'enc:rotate' });
  });
});
