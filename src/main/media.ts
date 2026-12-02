import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { protocol } from 'electron';

/**
 * Lets the review screen play a video straight from the copy held on this computer, a piece at a
 * time, so a large file is never loaded whole. A file can be played only after the app has offered
 * it, under an address made up for that one viewing; nothing else on disk is reachable this way.
 */

import { MEDIA_SCHEME } from './mediaAddress';

export { MEDIA_SCHEME };

/** The type a video or sound file is played as, by its extension. */
export const mimeOf = (name: string): string => MIME[path.extname(name).toLowerCase()] ?? 'video/mp4';

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.weba': 'audio/webm',
};

/** Serves files the engine has offered. `offer` is told each one under the token of the address made for it (mediaAddress.ts). */
export function createMediaServer(): { offer(token: string, file: string, name: string): void } {
  const offered = new Map<string, { file: string; type: string }>();
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const item = offered.get(new URL(request.url).pathname.slice(1));
    // One non-blocking stat per request: a video being played asks for many ranges.
    const size = item
      ? await fs.promises.stat(item.file).then(
          (st) => st.size,
          () => null,
        )
      : null;
    if (!item || size === null) return new Response('not found', { status: 404 });
    // The page may read the picture of a frame back out of the player, which is how a frame is captured.
    const headers: Record<string, string> = {
      'content-type': item.type,
      'accept-ranges': 'bytes',
      'access-control-allow-origin': '*',
    };
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
    if (!range) {
      return new Response(Readable.toWeb(fs.createReadStream(item.file)) as ReadableStream, {
        headers: { ...headers, 'content-length': String(size) },
      });
    }
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end)
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(item.file, { start, end })) as ReadableStream, {
      status: 206,
      headers: {
        ...headers,
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${size}`,
      },
    });
  });
  return {
    offer(token, file, name) {
      offered.set(token, { file, type: mimeOf(name) });
      // Only the last few viewings stay playable.
      for (const old of [...offered.keys()].slice(0, -6)) offered.delete(old);
    },
  };
}
