import { createHash, createPublicKey, verify as edVerify } from 'node:crypto';

/**
 * What computers sign and what the server chains, byte for byte. The desktop app, the self-hosted
 * server and the hosted service all import these definitions; none keeps a copy of its own.
 */

export const sha256Hex = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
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

/** Derived from the public keys, so a server cannot hand out an id that belongs to different keys. */
export const deviceIdOf = (signPublic: string, dhPublic: string) =>
  `dev_${sha256Hex(`${signPublic}\n${dhPublic}`).slice(0, 24)}`;

/** What a computer signs to prove a request is its own. */
export const requestSigningInput = (method: string, pathAndQuery: string, timestamp: string, body: string) =>
  `request\n${method.toUpperCase()}\n${pathAndQuery}\n${timestamp}\n${sha256Hex(body)}`;

/** What a computer signs when it adds an entry to a project's log. */
export const entrySigningInput = (projectId: string, entryId: string, ciphertext: string) =>
  `entry\n${projectId}\n${entryId}\n${sha256Hex(ciphertext)}`;

/**
 * What a computer signs when it hands a key to another computer. `scope` is the project's id for a
 * project key, `chatKeyScope(chatId)` for a shared session's key, and `providerKeyScope(teamId)` for
 * the key of a workspace's AI provider setup.
 */
export const wrapSigningInput = (scope: string, deviceId: string, wrapped: string) =>
  `wrap\n${scope}\n${deviceId}\n${sha256Hex(wrapped)}`;

export const chatKeyScope = (chatId: string) => `chat:${chatId}`;
export const providerKeyScope = (teamId: string) => `provider:${teamId}`;
/**
 * The context an offer's key is wrapped under (for each owner's computer, with `wrapKey`) and its
 * setup encrypted under (with `encrypt`). An offer's wraps are not signed.
 */
export const providerOfferContext = (offerId: string) => `provider-offer:${offerId}`;

/**
 * The server's chain over a project's log: each hash covers the entry and everything before it.
 * A computer that kept only the ciphertext's SHA-256 passes that as `cipherSha` instead.
 */
export function chainHash(
  prevHash: string,
  e: {
    projectId: string;
    seq: number;
    id: string;
    deviceId: string;
    ciphertext?: string;
    cipherSha?: string;
    sig: string;
  },
): string {
  const cipherSha = e.cipherSha ?? sha256Hex(e.ciphertext ?? '');
  return sha256Hex(`${prevHash}\n${e.projectId}\n${e.seq}\n${e.id}\n${e.deviceId}\n${cipherSha}\n${e.sig}`);
}

/** The Authorization header of a signed request. */
export const deviceAuthorization = (deviceId: string, timestamp: string, signature: string) =>
  `Device ${deviceId}:${timestamp}:${signature}`;
