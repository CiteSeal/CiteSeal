/** The address a file on this computer is played from, made up for one viewing (media.ts serves it). */
export const MEDIA_SCHEME = 'evidence-media';

let counter = 0;

/** A new address, and the token media.ts must be told the file under before it is asked for. */
export function newMediaAddress(): { token: string; url: string } {
  const token = `m${++counter}-${Date.now().toString(36)}`;
  return { token, url: `${MEDIA_SCHEME}://play/${token}` };
}
