import { createHash, createPublicKey, randomBytes, verify as edVerify } from 'node:crypto';

// The formats here are shared with the desktop app (src/main/e2e.ts). Keep the two in step.

export const sha256Hex = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const newId = (prefix: string) => `${prefix}_${randomBytes(8).toString('hex')}`;
export const GENESIS_HASH = '0'.repeat(64);

export function verify(signPublic: string, data: string, signature: string): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(signPublic, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519') return false;
    return edVerify(null, Buffer.from(data), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

export function isKeyOfType(der: string, type: 'ed25519' | 'x25519'): boolean {
  try {
    return createPublicKey({ key: Buffer.from(der, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType === type;
  } catch {
    return false;
  }
}

export const deviceIdOf = (signPublic: string, dhPublic: string) => `dev_${sha256Hex(`${signPublic}\n${dhPublic}`).slice(0, 24)}`;

export const requestSigningInput = (method: string, pathAndQuery: string, timestamp: string, body: string) =>
  `request\n${method.toUpperCase()}\n${pathAndQuery}\n${timestamp}\n${sha256Hex(body)}`;
export const entrySigningInput = (projectId: string, entryId: string, ciphertext: string) =>
  `entry\n${projectId}\n${entryId}\n${sha256Hex(ciphertext)}`;
export const wrapSigningInput = (projectId: string, deviceId: string, wrapped: string) =>
  `wrap\n${projectId}\n${deviceId}\n${sha256Hex(wrapped)}`;

export function chainHash(prevHash: string, e: { projectId: string; seq: number; id: string; deviceId: string; ciphertext: string; sig: string }): string {
  return sha256Hex(`${prevHash}\n${e.projectId}\n${e.seq}\n${e.id}\n${e.deviceId}\n${sha256Hex(e.ciphertext)}\n${e.sig}`);
}
