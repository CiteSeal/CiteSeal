import crypto from 'node:crypto';

/**
 * End-to-end encryption for shared projects. The workspace server stores only
 * what these functions produce, and holds none of the keys:
 *
 * - Each computer has a signing key pair (Ed25519) and a key-agreement pair
 *   (X25519). The private halves never leave the computer.
 * - Each project has one random 256-bit key. Everything about the project
 *   that goes to the server is encrypted with it (AES-256-GCM).
 * - The project key reaches a teammate's computer "wrapped": encrypted to that
 *   computer's public key by a computer that already has it.
 */

export interface DeviceKeys {
  /** Base64 DER (PKCS#8 / SPKI). */
  signPrivate: string;
  signPublic: string;
  dhPrivate: string;
  dhPublic: string;
}

const b64 = (b: Buffer) => b.toString('base64');
const sha256 = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest();
export const sha256Hex = (data: Buffer | string) => sha256(data).toString('hex');

const privateKey = (der: string) => crypto.createPrivateKey({ key: Buffer.from(der, 'base64'), format: 'der', type: 'pkcs8' });
const publicKey = (der: string) => crypto.createPublicKey({ key: Buffer.from(der, 'base64'), format: 'der', type: 'spki' });

export function generateDeviceKeys(): DeviceKeys {
  const sign = crypto.generateKeyPairSync('ed25519');
  const dh = crypto.generateKeyPairSync('x25519');
  const der = (k: crypto.KeyObject, type: 'pkcs8' | 'spki') => b64(k.export({ format: 'der', type }) as Buffer);
  return {
    signPrivate: der(sign.privateKey, 'pkcs8'), signPublic: der(sign.publicKey, 'spki'),
    dhPrivate: der(dh.privateKey, 'pkcs8'), dhPublic: der(dh.publicKey, 'spki'),
  };
}

/** Derived from the public keys, so a server cannot hand out an id that belongs to different keys. */
export function deviceIdOf(signPublic: string, dhPublic: string): string {
  return `dev_${sha256Hex(`${signPublic}\n${dhPublic}`).slice(0, 24)}`;
}

/**
 * Twelve digits two people can read to each other to confirm that the keys the
 * server handed out for a computer are the ones that computer really holds.
 */
export function verificationCode(signPublic: string, dhPublic: string): string {
  const digest = sha256(`forensic-harness verification\n${signPublic}\n${dhPublic}`);
  const groups = [0, 4, 8].map((at) => String(digest.readUInt32BE(at) % 10000).padStart(4, '0'));
  return groups.join(' ');
}

export function sign(keys: Pick<DeviceKeys, 'signPrivate'>, data: string): string {
  return b64(crypto.sign(null, Buffer.from(data), privateKey(keys.signPrivate)));
}

export function verify(signPublic: string, data: string, signature: string): boolean {
  try {
    return crypto.verify(null, Buffer.from(data), publicKey(signPublic), Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

export const newProjectKey = () => crypto.randomBytes(32);

/** AES-256-GCM. `context` is bound into the result, so a ciphertext cannot be replayed as something else. */
export function encrypt(key: Buffer, plaintext: string | Buffer, context: string): string {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return b64(Buffer.concat([nonce, body, cipher.getAuthTag()]));
}

export function decrypt(key: Buffer, ciphertext: string, context: string): Buffer {
  const raw = Buffer.from(ciphertext, 'base64');
  if (raw.length < 28) throw new Error('The encrypted data is too short to be valid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  try {
    return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
  } catch {
    throw new Error('The data could not be decrypted: it was changed, or it was encrypted with a different key.');
  }
}

const wrapKeyFor = (shared: Buffer, ephemeralPublic: Buffer, recipientPublic: string, context: string) =>
  Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([ephemeralPublic, Buffer.from(recipientPublic, 'base64')]), `forensic-harness key wrap\n${context}`, 32));

/** Encrypt a project key so that only the computer holding the matching private key can recover it. */
export function wrapKey(projectKey: Buffer, recipientDhPublic: string, context: string): string {
  const ephemeral = crypto.generateKeyPairSync('x25519');
  const ephemeralPublic = ephemeral.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const shared = crypto.diffieHellman({ privateKey: ephemeral.privateKey, publicKey: publicKey(recipientDhPublic) });
  const sealed = encrypt(wrapKeyFor(shared, ephemeralPublic, recipientDhPublic, context), projectKey, context);
  return `${b64(ephemeralPublic)}.${sealed}`;
}

export function unwrapKey(wrapped: string, keys: Pick<DeviceKeys, 'dhPrivate' | 'dhPublic'>, context: string): Buffer {
  const [ephemeralPublic, sealed] = wrapped.split('.');
  if (!ephemeralPublic || !sealed) throw new Error('The wrapped key is malformed.');
  const shared = crypto.diffieHellman({ privateKey: privateKey(keys.dhPrivate), publicKey: publicKey(ephemeralPublic) });
  const key = decrypt(wrapKeyFor(shared, Buffer.from(ephemeralPublic, 'base64'), keys.dhPublic, context), sealed, context);
  if (key.length !== 32) throw new Error('The wrapped key has the wrong length.');
  return key;
}

// ---------- formats shared with the server (server/src/relay.ts keeps the same definitions) ----------

/** What a computer signs to prove a request is its own. */
export const requestSigningInput = (method: string, pathAndQuery: string, timestamp: string, body: string) =>
  `request\n${method.toUpperCase()}\n${pathAndQuery}\n${timestamp}\n${sha256Hex(body)}`;

/** What a computer signs when it adds an entry to a project's log. */
export const entrySigningInput = (projectId: string, entryId: string, ciphertext: string) =>
  `entry\n${projectId}\n${entryId}\n${sha256Hex(ciphertext)}`;

/** What a computer signs when it hands a project key to another computer. */
export const wrapSigningInput = (projectId: string, deviceId: string, wrapped: string) =>
  `wrap\n${projectId}\n${deviceId}\n${sha256Hex(wrapped)}`;

export const GENESIS_HASH = '0'.repeat(64);

/** The server's chain over a project's log: each hash covers the entry and everything before it. */
export function chainHash(prevHash: string, e: { projectId: string; seq: number; id: string; deviceId: string; ciphertext?: string; cipherSha?: string; sig: string }): string {
  const cipherSha = e.cipherSha ?? sha256Hex(e.ciphertext ?? '');
  return sha256Hex(`${prevHash}\n${e.projectId}\n${e.seq}\n${e.id}\n${e.deviceId}\n${cipherSha}\n${e.sig}`);
}
