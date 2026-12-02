import { atomicWrite, readJson } from './util';

export interface SecretStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
  has(key: string): boolean;
}

export interface Cipher {
  encrypt(plain: string): Promise<Buffer>;
  /** `stale` is true when the system has a newer key and the value should be encrypted again. */
  decrypt(data: Buffer): Promise<{ plain: string; stale: boolean }>;
}

/**
 * Secrets (API keys, OAuth tokens) encrypted at rest with a key from the OS keychain (keychain.ts).
 * Everything is decrypted once by `open`; reads are then answered from memory, and each change is
 * encrypted and written in the background, one after another, in the order it was made.
 */
export class FileSecretStore implements SecretStore {
  private writes: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: string,
    private readonly cipher: Cipher,
    /** What is on disk: base64 ciphertext, including entries that could not be read. */
    private readonly stored: Record<string, string>,
    private readonly plain: Map<string, string>,
  ) {}

  static async open(file: string, cipher: Cipher): Promise<FileSecretStore> {
    const stored = readJson<Record<string, string>>(file, {});
    const plain = new Map<string, string>();
    const stale: string[] = [];
    for (const [key, value] of Object.entries(stored)) {
      if (!value) continue;
      try {
        const out = await cipher.decrypt(Buffer.from(value, 'base64'));
        plain.set(key, out.plain);
        if (out.stale) stale.push(key);
      } catch {
        // Written under a different system keychain entry (another computer, or the app under an
        // earlier name). It cannot be recovered, so it is treated as not there and can be entered again.
      }
    }
    const store = new FileSecretStore(file, cipher, stored, plain);
    for (const key of stale) store.set(key, plain.get(key)!);
    return store;
  }

  get(key: string): string | null {
    return this.plain.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.plain.set(key, value);
    this.queue(async () => {
      const data = await this.cipher.encrypt(value);
      // A later change to the same key may have been made while this one was being encrypted.
      if (this.plain.get(key) === value) this.stored[key] = data.toString('base64');
    });
  }

  delete(key: string): void {
    this.plain.delete(key);
    this.queue(async () => {
      if (!this.plain.has(key)) delete this.stored[key];
    });
  }

  has(key: string): boolean {
    return this.plain.has(key);
  }

  /** Resolves once every change made so far is on disk. */
  settled(): Promise<void> {
    return this.writes;
  }

  private queue(change: () => Promise<void>): void {
    this.writes = this.writes
      .then(change)
      .then(() => atomicWrite(this.file, JSON.stringify(this.stored), 0o600))
      .catch((err) => console.error('Could not save a secret:', err));
  }
}

export class MemorySecretStore implements SecretStore {
  private data = new Map<string, string>();
  get(key: string) {
    return this.data.get(key) ?? null;
  }
  set(key: string, value: string) {
    this.data.set(key, value);
  }
  delete(key: string) {
    this.data.delete(key);
  }
  has(key: string) {
    return this.data.has(key);
  }
}
