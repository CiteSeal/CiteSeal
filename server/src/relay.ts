import { randomBytes } from 'node:crypto';

// The formats computers sign and the server chains are the protocol's (../protocol), shared with the desktop app.
export {
  chainHash,
  deviceIdOf,
  entrySigningInput,
  GENESIS_HASH,
  isKeyOfType,
  requestSigningInput,
  sha256Hex,
  verify,
  wrapSigningInput,
} from '../protocol/index.ts';

export const newId = (prefix: string) => `${prefix}_${randomBytes(8).toString('hex')}`;
