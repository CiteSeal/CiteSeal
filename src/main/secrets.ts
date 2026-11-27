import { atomicWrite, readJson } from './util';

export interface SecretStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
  has(key: string): boolean;
}

export interface Cipher {
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

/** Secrets (API keys, OAuth tokens) encrypted at rest with the OS keychain via Electron safeStorage. */
export class FileSecretStore implements SecretStore {
  private data: Record<string, string>;

  constructor(private readonly file: string, private readonly cipher: Cipher) {
    this.data = readJson<Record<string, string>>(file, {});
  }

  get(key: string): string | null {
    const v = this.data[key];
    return v ? this.cipher.decrypt(Buffer.from(v, 'base64')) : null;
  }

  set(key: string, value: string): void {
    this.data[key] = this.cipher.encrypt(value).toString('base64');
    this.flush();
  }

  delete(key: string): void {
    delete this.data[key];
    this.flush();
  }

  has(key: string): boolean {
    return key in this.data;
  }

  private flush(): void {
    atomicWrite(this.file, JSON.stringify(this.data), 0o600);
  }
}

export class MemorySecretStore implements SecretStore {
  private data = new Map<string, string>();
  get(key: string) { return this.data.get(key) ?? null; }
  set(key: string, value: string) { this.data.set(key, value); }
  delete(key: string) { this.data.delete(key); }
  has(key: string) { return this.data.has(key); }
}
