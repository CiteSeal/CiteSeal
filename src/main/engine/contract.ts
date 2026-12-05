import type { StateChange } from '../../shared/api';
import type { AgentEvent, Theme } from '../../shared/types';
import type { HeardChunk, Piece, SpeechResult, SpeechSegment } from '../forensics/speech';
import type { VideoFrame, VideoInfo } from '../forensics/video';

/*
 * What the app's two processes say to each other (rpc.ts carries it).
 *
 * The engine (engine/index.ts) is the app's backend: it alone opens the data folder (the database, evidence,
 * audit log and saved keys), runs the assistant with its tools and model clients, and answers every call the
 * screens make. The shell (index.ts) is the Electron process with the windows. It forwards the screens' calls
 * to the engine and does for it only what needs Electron: the system keychain, dialogs, notifications,
 * printing, playing and decoding media, and hearing speech.
 *
 * Everything here is plain data, so the engine does not care which process, or which machine, the shell is in.
 */

/** Sent once, before anything else, for the engine to open the workspace. */
export interface EngineInit {
  dataDir: string;
  appVersion: string;
  /** Where the speech model is kept; absent where speech cannot be written out. */
  speechModelDir?: string;
  /** Development: a folder served in place of Dropbox, OneDrive and Box. */
  demoFolder?: string;
}

/** What the shell may ask of the engine. */
export interface EngineCalls {
  init(init: EngineInit): Promise<void>;
  /** One call from a screen. The method and its arguments have already been checked (apiArgs.ts). */
  api(method: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  /** Write whatever is pending to disk: the app is about to quit. */
  shutdown(): Promise<void>;
  // A speech job the engine started with ShellCalls.hearSpeech reports back by its job id.
  speechProgress(job: string, done: number, total: number, step: string): void;
  speechPlan(job: string, plan: { duration: number; loudness: number[]; step: number; pieces: Piece[] }): void;
  speechSegments(job: string, segments: SpeechSegment[]): void;
  /** A piece of the recording to be written out by a model server instead of on this computer. */
  speechHear(job: string, sound: Uint8Array, piece: Piece, language: string): Promise<HeardChunk[]>;
}

/** What the engine may ask of the shell. */
export interface ShellCalls {
  // The system keychain, which only the shell can reach. Keys are decrypted into the engine and used there.
  encrypt(plain: string): Promise<Uint8Array>;
  decrypt(data: Uint8Array): Promise<{ plain: string; stale: boolean }>;

  emit(event: AgentEvent): void;
  changed(change: StateChange): void;
  notify(news: { title: string; body: string }): void;

  openUrl(url: string): Promise<void>;
  showInFolder(file: string): void;
  openFolder(folder: string): void;
  setTheme(theme: Theme): void;
  openWindow(query: Record<string, string>): void;
  chooseFolder(): Promise<string | null>;
  chooseFiles(): Promise<string[]>;
  chooseSavePath(defaultName: string): Promise<string | null>;

  /** A picture shrunk and re-encoded for a model; null when it could not be read. */
  prepareImage(bytes: Uint8Array, longSide?: number): Promise<{ mediaType: string; bytes: Uint8Array } | null>;
  /** A page printed to PDF. */
  freeze(html: string, footer: string): Promise<Uint8Array>;
  /** Let the screens play this file under the address made for it (mediaAddress.ts). */
  offerMedia(token: string, file: string, name: string): void;

  // Videos are decoded in the shell. An opened video is referred to by the id it is given.
  openVideo(bytes: Uint8Array, fileName: string): Promise<{ id: string; info: VideoInfo }>;
  videoFrames(id: string, times: number[], maxSide: number): Promise<VideoFrame[]>;
  videoSheet(id: string, times: number[]): Promise<Uint8Array>;
  closeVideo(id: string): void;

  /** Write out the speech in a recording; progress comes back as EngineCalls.speech* under `job`. */
  hearSpeech(
    job: string,
    bytes: Uint8Array,
    fileName: string,
    options: { language: string; remote: boolean },
  ): Promise<SpeechResult>;
  stopSpeech(job: string): void;
  /** Passages turned into vectors by the search model, MEANING_DIMS numbers each, one after another. */
  embed(texts: string[]): Promise<number[]>;
}
