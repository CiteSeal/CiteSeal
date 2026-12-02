import { sha256Hex } from './util';
import { presetOf } from '../shared/providers';
import type { ModelProfile } from '../shared/types';
import type { HeardChunk, Piece, RemoteHearing } from './forensics/speech';

/**
 * Model servers that can write out speech, reached with the access key of a model connection the
 * person already has. Each takes the OpenAI form of the request: a sound file posted to
 * /audio/transcriptions, answered with the text and the times of each stretch of speech.
 */
export const SPEECH_HOSTS: Record<string, { model: string; label: string }> = {
  groq: { model: 'whisper-large-v3-turbo', label: 'Whisper large v3 turbo' },
  deepinfra: { model: 'openai/whisper-large-v3-turbo', label: 'Whisper large v3 turbo' },
  openrouter: { model: 'openai/whisper-large-v3-turbo', label: 'Whisper large v3 turbo' },
};

export interface SpeechHost {
  profileId: string;
  /** The connection's own name, and the company that runs the server. */
  name: string;
  host: string;
  model: string;
  label: string;
  url: string;
}

/** The server a model connection can write speech out on, or null when it cannot. */
export function speechHostOf(profile: ModelProfile): SpeechHost | null {
  if (profile.kind !== 'openai-compatible' || !profile.baseUrl) return null;
  const preset = presetOf(profile);
  const host = SPEECH_HOSTS[preset.id];
  if (!host) return null;
  return {
    profileId: profile.id,
    name: profile.name,
    host: preset.label,
    ...host,
    url: `${profile.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`,
  };
}

/** Told about every piece sent, for the audit log. */
export type SentPiece = { start: number; end: number; bytes: number; sha256: string; ms: number };

/** Sends each piece to the server and reads back what it heard, with its times inside the piece. */
export function remoteHearing(
  host: SpeechHost,
  apiKey: string,
  onSent: (p: SentPiece) => void,
  fetchImpl: typeof fetch = fetch,
): RemoteHearing {
  return {
    async hear(sound: Buffer, piece: Piece, language: string, signal?: AbortSignal): Promise<HeardChunk[]> {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(sound)], { type: 'audio/flac' }), 'piece.flac');
      form.append('model', host.model);
      form.append('language', language);
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'segment');
      form.append('temperature', '0');
      const started = Date.now();
      let res: Response | undefined;
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await fetchImpl(host.url, {
          method: 'POST',
          body: form,
          headers: { authorization: `Bearer ${apiKey}` },
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
        });
        // Busy: wait as long as the server asks, or a little longer each time.
        if (res.status !== 429 && res.status < 500) break;
        const wait = Number(res.headers.get('retry-after')) * 1000 || 2000 * (attempt + 1);
        await new Promise((r) => setTimeout(r, Math.min(wait, 30_000)));
      }
      if (!res!.ok) {
        const body = (await res!.text().catch(() => '')).slice(0, 300);
        throw new Error(`${host.host} did not write out the speech (${res!.status}${body ? `: ${body}` : ''}).`);
      }
      onSent({
        start: piece.start,
        end: piece.end,
        bytes: sound.length,
        sha256: sha256Hex(sound),
        ms: Date.now() - started,
      });
      return heardChunks(await res!.json());
    },
  };
}

/** The lines a server's answer holds: its segments with their times, or else its text as one line. */
export function heardChunks(body: unknown): HeardChunk[] {
  const b = (body ?? {}) as { text?: unknown; segments?: unknown };
  if (Array.isArray(b.segments) && b.segments.length) {
    return b.segments
      .map((s: { start?: unknown; end?: unknown; text?: unknown }) => ({
        timestamp: [typeof s.start === 'number' ? s.start : null, typeof s.end === 'number' ? s.end : null] as [
          number | null,
          number | null,
        ],
        text: typeof s.text === 'string' ? s.text : '',
      }))
      .filter((c) => c.text.trim());
  }
  return typeof b.text === 'string' && b.text.trim() ? [{ timestamp: [0, null], text: b.text }] : [];
}
