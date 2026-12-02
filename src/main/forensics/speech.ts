import path from 'node:path';
import { languageLabel, SPEECH_LANGUAGES } from '../../shared/speech';
import { clock } from '../../shared/time';
import type { EvidenceRecord } from '../../shared/types';
import type { EvidenceStore } from '../evidence';
import { AUDIO_EXT } from '../extract';
import { now } from '../util';

/**
 * Speech in a recording or a video, written out by a recognizer that runs on this computer.
 * Nothing here knows how the recognizer works: the app supplies one (see ../speech.ts).
 */

const VIDEO_WITH_SOUND = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm']);

/** Whether a file of this name may hold speech the app can write out. */
export function hasSoundtrack(name: string): boolean {
  const ext = path.extname(name).toLowerCase();
  return AUDIO_EXT.has(ext) || VIDEO_WITH_SOUND.has(ext);
}

export { languageLabel, SPEECH_LANGUAGES };

export interface SpeechSegment {
  /** Seconds from the start of the recording. */ start: number;
  end: number;
  text: string;
}
export interface SpeechResult {
  /** Length of the recording in seconds. */
  duration: number;
  segments: SpeechSegment[];
  /** Seconds that were too quiet to hold speech and were not given to the recognizer. */
  quietSeconds: number;
}
export interface SpeechOptions {
  language: string;
  signal?: AbortSignal;
  /** Told as the work moves on: seconds of the recording done, of how many. */
  onProgress?(doneSeconds: number, totalSeconds: number, step: string): void;
  /** Told once the sound is unpacked: how loud each tenth of a second is, and the pieces it will be heard in. */
  onPlan?(plan: { duration: number; loudness: number[]; step: number; pieces: Piece[] }): void;
  /** Told as each piece has been written out, with its lines. */
  onSegments?(segments: SpeechSegment[]): void;
  /**
   * Set when the speech is written out by a model server instead of on this computer. The recording is still
   * unpacked here and its quiet stretches skipped; each piece with sound is sent as a short, lossless FLAC file.
   */
  remote?: RemoteHearing;
}
export type HeardChunk = { timestamp: [number | null, number | null]; text: string };
export interface RemoteHearing {
  hear(sound: Buffer, piece: Piece, language: string, signal?: AbortSignal): Promise<HeardChunk[]>;
}
/** Writes out the speech in a sound file or a video's soundtrack, on this computer. */
export type SpeechRecogniser = (bytes: Buffer, fileName: string, options: SpeechOptions) => Promise<SpeechResult>;

/** The recognizer hears at most this much at once. */
const MAX_PIECE = 28;
const MIN_PIECE = 18;
/** Loudness (root mean square, 0 to 1) below which a stretch holds no speech: about -50 dB. */
export const QUIET_RMS = 0.003;

/** A pause at least this long is not given to the recognizer; this much of it is left on each side of the speech. */
const QUIET_GAP = 2;
const QUIET_PAD = 0.3;

export interface Piece {
  start: number;
  end: number;
  quiet: boolean;
}

/**
 * Cuts a recording into pieces the recognizer can take, each under half a minute. A cut is made at
 * the quietest moment in the last third of a piece, so it falls in a pause and not through a word.
 * A pause of two seconds or more with no sound above a whisper is marked quiet: the recognizer
 * invents words when it is given silence, so those are never sent to it.
 *
 * `loudness[i]` is the loudness of the i-th stretch of `step` seconds.
 */
export function planPieces(loudness: number[], step: number, duration: number): Piece[] {
  const pieces: Piece[] = [];
  const at = (seconds: number) => Math.min(loudness.length, Math.max(0, Math.round(seconds / step)));
  const round = (n: number) => Number(n.toFixed(2));
  /** A stretch with sound in it, cut wherever it runs past what the recognizer takes at once. */
  const sound = (from: number, to: number) => {
    let start = from;
    while (to - start > 0.05) {
      let end = to;
      if (to - start > MAX_PIECE) {
        let best = at(start + MAX_PIECE) - 1;
        for (let i = best; i >= at(start + MIN_PIECE); i--) if (loudness[i] < loudness[best]) best = i;
        end = (best + 0.5) * step;
      }
      pieces.push({ start: round(start), end: round(end), quiet: false });
      start = end;
    }
  };
  // Pauses of a couple of seconds or more are set aside first, keeping a little of each beside the speech.
  const minQuiet = Math.round(QUIET_GAP / step);
  let from = 0;
  for (let i = 0; i <= loudness.length; i++) {
    if (i < loudness.length && loudness[i] < QUIET_RMS) continue;
    // loudness[i] has sound (or the recording ended): the quiet run before it ends here.
    let run = i;
    while (run > 0 && loudness[run - 1] < QUIET_RMS) run--;
    if (i - run >= minQuiet) {
      const quietFrom = run === 0 ? 0 : run * step + QUIET_PAD;
      const quietTo = i === loudness.length ? duration : i * step - QUIET_PAD;
      if (quietFrom > from) sound(from, quietFrom);
      pieces.push({ start: round(quietFrom), end: round(quietTo), quiet: true });
      from = quietTo;
    }
  }
  if (duration - from > 0.05) sound(from, duration);
  return pieces;
}

/**
 * What the recognizer returned for one piece, placed in the whole recording. A time it left open
 * or put outside the piece is brought back inside it, and empty lines are dropped.
 */
export function placeSegments(
  piece: Piece,
  chunks: { timestamp: [number | null, number | null]; text: string }[],
): SpeechSegment[] {
  const length = piece.end - piece.start;
  const out: SpeechSegment[] = [];
  for (const c of chunks) {
    const text = c.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const from = Math.min(Math.max(0, c.timestamp[0] ?? 0), length);
    const to = Math.min(Math.max(from, c.timestamp[1] ?? length), length);
    out.push({ start: Number((piece.start + from).toFixed(2)), end: Number((piece.start + to).toFixed(2)), text });
  }
  return out;
}

/** "0:05" for a short recording, "0:00:05" once it runs past an hour, so every line has the same shape. */
export function stamp(seconds: number, long: boolean): string {
  const c = clock(seconds);
  return long && c.split(':').length === 2 ? `0:${c.padStart(5, '0')}` : c;
}

/**
 * The transcript as it is stored: a few lines saying what it is and how far to trust it, then one
 * line for each stretch of speech with the time it was said.
 */
export function speechTranscriptText(
  rec: EvidenceRecord,
  engine: string,
  language: string,
  result: SpeechResult,
  madeAt: string,
  madeOn = 'on this computer',
): string {
  const long = result.duration >= 3600;
  const lines = result.segments.map((s) => `[${stamp(s.start, long)} - ${stamp(s.end, long)}] ${s.text}`);
  const quiet =
    result.quietSeconds >= 1
      ? ` ${clock(result.quietSeconds)} of it was too quiet to hold speech and was skipped.`
      : '';
  return [
    `Speech transcript of "${rec.name}"`,
    `Made from the file with SHA-256 ${rec.sha256}`,
    `Recognizer: ${engine}, ${madeAt}. Language set to ${languageLabel(language)}.`,
    `The recording runs ${clock(result.duration)}.${quiet}`,
    `A speech recognizer wrote this ${madeOn}. It can mishear words, most often names, numbers and quiet or overlapping speech, and it can write words nobody said over noise or music. It does not say who is speaking.`,
    'Times are approximate. The recording is the evidence: listen to it before relying on anything here.',
    '',
    ...(lines.length ? lines : ['[No speech was recognised in this recording.]']),
    '',
  ].join('\n');
}

export interface SpeechRun extends SpeechOptions {
  /** Named on the transcript and in the log, for example "Whisper base, on this computer". */
  engine: string;
  /** Where it was done, as it reads on the transcript: "on this computer" (the default) or "on Groq's servers". */
  madeOn?: string;
}

/** Writes out the speech in a recording and keeps it as evidence under the original. */
export async function transcribeSpeech(
  deps: { evidence: EvidenceStore; recognise: SpeechRecogniser },
  rec: EvidenceRecord,
  actor: string,
  run: SpeechRun,
): Promise<{ record: EvidenceRecord; result: SpeechResult }> {
  if (rec.derivedFrom)
    throw new Error(`"${rec.name}" is itself a copy made by the app. Transcribe the original instead.`);
  if (!hasSoundtrack(rec.name))
    throw new Error(`Only sound recordings and videos have speech to write out; "${rec.name}" is neither.`);
  await deps.evidence.ensure(rec);
  const result = await deps.recognise(deps.evidence.readVerified(rec), rec.name, run);
  if (run.signal?.aborted) throw new Error('Cancelled before the transcript was finished.');
  const text = speechTranscriptText(rec, run.engine, run.language, result, now(), run.madeOn);
  return { record: deps.evidence.addSpeechTranscript(rec, Buffer.from(text), actor, run.engine), result };
}
