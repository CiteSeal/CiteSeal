import crypto from 'node:crypto';
import type { Cipher } from './secrets';

/**
 * Saved keys encrypted by the engine itself, with a key kept in the system keychain (macOS Keychain, Windows
 * Credential Manager). One random 256-bit key is made on first use and kept there under the app's name; each
 * secret is then encrypted with AES-256-GCM in this process. Only that one key is in the keychain, so it is
 * read once a start and Windows' limit on the size of an entry never applies.
 *
 * Entries written by earlier versions were encrypted by Electron's safeStorage in the window process. `legacy`
 * reads them; they come back marked stale, so the secret store writes them again in this form.
 */

/** One keychain entry. @napi-rs/keyring's Entry is one; tests use a stand-in. */
export interface KeyEntry {
  getPassword(): string | null | undefined;
  setPassword(value: string): void;
}

export const KEYCHAIN_SERVICE = 'CiteSeal';
export const KEYCHAIN_ACCOUNT = 'saved-keys';

/** Marks a value this cipher wrote, so it is never mistaken for one safeStorage wrote. */
const MAGIC = Buffer.from('CSK1');
const IV = 12;
const TAG = 16;

export function keychainCipher(entry: KeyEntry, legacy?: Cipher): Cipher {
  let key: Buffer | undefined;
  const masterKey = () => {
    if (key) return key;
    const saved = entry.getPassword();
    if (saved) {
      key = Buffer.from(saved, 'base64');
      if (key.length !== 32) throw new Error('The key kept in the system keychain for CiteSeal is not one it made.');
      return key;
    }
    const made = crypto.randomBytes(32);
    entry.setPassword(made.toString('base64'));
    // Read back, so a keychain that silently keeps nothing is found now and not after the keys are lost.
    if (entry.getPassword() !== made.toString('base64'))
      throw new Error('The system keychain did not keep the key it was given.');
    return (key = made);
  };
  return {
    async encrypt(plain) {
      const iv = crypto.randomBytes(IV);
      const c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
    },
    async decrypt(data) {
      if (data.length >= MAGIC.length + IV + TAG && data.subarray(0, MAGIC.length).equals(MAGIC)) {
        const iv = data.subarray(MAGIC.length, MAGIC.length + IV);
        const tag = data.subarray(MAGIC.length + IV, MAGIC.length + IV + TAG);
        const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), iv);
        d.setAuthTag(tag);
        return {
          plain: Buffer.concat([d.update(data.subarray(MAGIC.length + IV + TAG)), d.final()]).toString('utf8'),
          stale: false,
        };
      }
      if (!legacy) throw new Error('This key was saved by an earlier version and cannot be read here.');
      const out = await legacy.decrypt(data);
      return { plain: out.plain, stale: true };
    },
  };
}
