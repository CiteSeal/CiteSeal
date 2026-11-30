import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { type HeardChunk, type Piece, placeSegments, planPieces, type SpeechRecogniser, type SpeechSegment } from './forensics/speech';
import { SPEECH_MODEL, verifySpeechModel } from './speechModel';

/**
 * Speech recognition on this computer. The recording is opened in a hidden, sandboxed page that has
 * no network access: it can load the recognizer's own code, the model files already on disk and the
 * one recording handed to it, and nothing else. The page decodes the sound with the decoder that
 * ships inside the app and runs the model on the processor. No sound and no text leaves the computer.
 */

export const SPEECH_SCHEME = 'evidence-speech';
const ORIGIN = `${SPEECH_SCHEME}://engine`;
/** Long recordings take a while to unpack; one piece of half a minute should never take this long. */
const OPEN_TIMEOUT_MS = 15 * 60_000;
const PIECE_TIMEOUT_MS = 10 * 60_000;
const LOUDNESS_STEP = 0.1;

// Runs inside the hidden page.
const PAGE_SCRIPT = `
import { pipeline, env } from '${ORIGIN}/lib/transformers.js';
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '${ORIGIN}/models/';
env.useBrowserCache = false;
env.useWasmCache = false;
env.backends.onnx.wasm.wasmPaths = { mjs: '${ORIGIN}/ort/ort-wasm-simd-threaded.asyncify.mjs', wasm: '${ORIGIN}/ort/ort-wasm-simd-threaded.asyncify.wasm' };
let samples = null;
let recognizer = null;
window.openAudio = async (url, step) => {
  const bytes = await (await fetch(url)).arrayBuffer();
  // Decoding into a 16 kHz context gives the sound at the rate the model hears, however it was recorded.
  let audio;
  try {
    audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes);
  } catch (err) {
    throw new Error('no sound that can be decoded');
  }
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < data.length; i++) mono[i] += data[i] / audio.numberOfChannels;
  }
  samples = mono;
  const size = Math.round(step * 16000);
  const loudness = [];
  for (let from = 0; from < mono.length; from += size) {
    let sum = 0;
    const to = Math.min(mono.length, from + size);
    for (let i = from; i < to; i++) sum += mono[i] * mono[i];
    loudness.push(Math.sqrt(sum / (to - from)));
  }
  return { duration: mono.length / 16000, loudness };
};
window.loadModel = async (id) => {
  recognizer = await pipeline('automatic-speech-recognition', id, { device: 'wasm', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' } });
};
window.hear = async (start, end, language) => {
  const piece = samples.subarray(Math.round(start * 16000), Math.round(end * 16000));
  const out = await recognizer(piece, { return_timestamps: true, language, task: 'transcribe' });
  return out.chunks ?? [{ timestamp: [0, null], text: out.text ?? '' }];
};
// One piece as a 16-bit, 16 kHz WAV file, base64, for a model server to hear.
window.pieceWav = (start, end) => {
  const piece = samples.subarray(Math.round(start * 16000), Math.round(end * 16000));
  const buf = new DataView(new ArrayBuffer(44 + piece.length * 2));
  const text = (at, s) => { for (let i = 0; i < s.length; i++) buf.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); buf.setUint32(4, 36 + piece.length * 2, true); text(8, 'WAVEfmt ');
  buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true);
  buf.setUint32(24, 16000, true); buf.setUint32(28, 32000, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true);
  text(36, 'data'); buf.setUint32(40, piece.length * 2, true);
  for (let i = 0; i < piece.length; i++) buf.setInt16(44 + i * 2, Math.max(-1, Math.min(1, piece[i])) * 0x7fff, true);
  const bytes = new Uint8Array(buf.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
window.ready = true;
`;

const IMPORT_MAP = JSON.stringify({ imports: { 'onnxruntime-web/webgpu': `${ORIGIN}/ort/ort.webgpu.bundle.min.mjs`, 'onnxruntime-common': `${ORIGIN}/lib/common.js` } });
const PAGE = `<!doctype html><meta charset="utf-8"><script type="importmap">${IMPORT_MAP}</script><script type="module">${PAGE_SCRIPT}</script>`;
const CSP = `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' ${ORIGIN} blob:; connect-src ${ORIGIN} blob:; worker-src blob: ${ORIGIN}`;
// These let the page use every processor core: threads need a page that is isolated from other origins.
const ISOLATED = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin' };

/** The recognizer's own code, as installed with the app. Only these files are served to the page. */
const LIBRARY: Record<string, { file: string; type: string }> = {
  '/lib/transformers.js': { file: '@huggingface/transformers/dist/transformers.web.min.js', type: 'text/javascript' },
  '/ort/ort.webgpu.bundle.min.mjs': { file: 'onnxruntime-web/dist/ort.webgpu.bundle.min.mjs', type: 'text/javascript' },
  '/ort/ort-wasm-simd-threaded.asyncify.mjs': { file: 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs', type: 'text/javascript' },
  '/ort/ort-wasm-simd-threaded.asyncify.wasm': { file: 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', type: 'application/wasm' },
};

/** `modelDir` is the folder the speech model was downloaded to (see speechModel.ts). */
export function createSpeechRecogniser(modelDir: string): SpeechRecogniser {
  const pending = new Map<string, Buffer>();
  let ready = false;
  let counter = 0;
  /** Checked once each time the app runs, before the model is first used. */
  let verified: Promise<void> | null = null;

  const respond = (body: string | Uint8Array<ArrayBuffer>, type: string, extra: Record<string, string> = {}) =>
    new Response(body, { headers: { ...ISOLATED, 'content-type': type, ...extra } });
  const notFound = () => new Response('not found', { status: 404, headers: ISOLATED });

  const prepare = () => {
    const ses = session.fromPartition('speech');
    if (ready) return ses;
    ready = true;
    const modules = path.join(app.getAppPath(), 'node_modules');
    const allowed = new Set(SPEECH_MODEL.files.map((f) => `/models/${SPEECH_MODEL.id}/${f.path}`));
    ses.protocol.handle(SPEECH_SCHEME, (request) => {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      if (pathname === '/') return respond(PAGE, 'text/html', { 'content-security-policy': CSP });
      if (pathname === '/lib/common.js') return respond("export * from 'onnxruntime-web/webgpu';", 'text/javascript');
      const lib = LIBRARY[pathname];
      if (lib) return respond(new Uint8Array(fs.readFileSync(path.join(modules, lib.file))), lib.type);
      if (allowed.has(pathname)) {
        return respond(new Uint8Array(fs.readFileSync(path.join(modelDir, pathname.slice('/models/'.length)))), pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream');
      }
      const audio = pathname.startsWith('/audio/') ? pending.get(pathname.slice('/audio/'.length)) : undefined;
      return audio ? respond(new Uint8Array(audio), 'application/octet-stream') : notFound();
    });
    // The page gets the recognizer, the model and the one recording, and nothing from the network.
    ses.webRequest.onBeforeRequest((details, done) => {
      done({ cancel: !/^(evidence-speech|blob|data|devtools):/.test(details.url) });
    });
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    return ses;
  };

  return async (bytes, fileName, options) => {
    // A model server needs nothing from this computer's speech model.
    if (!options.remote) {
      verified ??= verifySpeechModel(modelDir);
      await verified.catch((err) => { verified = null; throw err; });
    }
    const token = `a${++counter}`;
    pending.set(token, bytes);
    const win = new BrowserWindow({
      show: false, width: 320, height: 240,
      webPreferences: { session: prepare(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const close = () => {
      pending.delete(token);
      if (!win.isDestroyed()) win.destroy();
    };
    const cancelled = () => new Error('Cancelled before the transcript was finished.');
    const onAbort = () => close();
    options.signal?.addEventListener('abort', onAbort);
    const run = <T>(code: string, timeoutMs: number, slow: string): Promise<T> => {
      if (options.signal?.aborted) return Promise.reject(cancelled());
      let timer: NodeJS.Timeout;
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(slow)), timeoutMs); });
      const gone = new Promise<never>((_, reject) => {
        win.webContents.once('destroyed', () => reject(options.signal?.aborted ? cancelled() : new Error('The speech recognizer stopped unexpectedly, most likely because the recording is too long for this computer\'s memory.')));
        win.webContents.once('render-process-gone', () => reject(new Error('The speech recognizer ran out of memory or crashed. Long recordings need several gigabytes free; try a shorter one.')));
      });
      return Promise.race([win.webContents.executeJavaScript(code, true) as Promise<T>, timeout, gone]).finally(() => clearTimeout(timer));
    };
    const reason = (err: unknown) => (err as Error).message.replace(/^Error invoking remote method.*?: /, '').replace(/^Script failed to execute.*?: /, '').replace(/^Error: /, '');
    try {
      options.onProgress?.(0, 0, 'Reading the sound');
      await win.loadURL(`${ORIGIN}/`);
      for (let i = 0; i < 200 && !(await run<boolean>('window.ready === true', 10_000, 'The speech recognizer did not start.')); i++) await new Promise((r) => setTimeout(r, 50));
      let opened: { duration: number; loudness: number[] };
      try {
        opened = await run(`openAudio(${JSON.stringify(`${ORIGIN}/audio/${token}`)}, ${LOUDNESS_STEP})`, OPEN_TIMEOUT_MS, 'Unpacking the sound took too long.');
      } catch (err) {
        if (options.signal?.aborted) throw cancelled();
        throw new Error(
          `The sound in "${fileName}" could not be read on this computer (${reason(err)}). MP3, WAV, M4A, AAC, OGG, Opus and FLAC recordings ` +
            'and the soundtracks of MP4, MOV and WebM videos are supported. A video with no soundtrack has nothing to transcribe.',
        );
      }
      // The page now holds its own copy of the sound.
      pending.delete(token);
      const pieces: Piece[] = planPieces(opened.loudness, LOUDNESS_STEP, opened.duration);
      options.onPlan?.({ duration: opened.duration, loudness: opened.loudness, step: LOUDNESS_STEP, pieces });
      const segments: SpeechSegment[] = [];
      let quietSeconds = 0;
      if (!options.remote && pieces.some((p) => !p.quiet)) {
        options.onProgress?.(0, opened.duration, 'Starting the recognizer');
        await run(`loadModel(${JSON.stringify(SPEECH_MODEL.id)})`, 5 * 60_000, 'Starting the speech recognizer took too long.');
      }
      for (const piece of pieces) {
        if (options.signal?.aborted) throw cancelled();
        options.onProgress?.(piece.start, opened.duration, 'Writing out the speech');
        if (piece.quiet) {
          quietSeconds += piece.end - piece.start;
          continue;
        }
        const chunks = options.remote
          ? await options.remote.hear(
            Buffer.from(await run<string>(`pieceWav(${piece.start}, ${piece.end})`, 60_000, 'Preparing the sound took too long.'), 'base64'),
            piece, options.language, options.signal,
          )
          : await run<HeardChunk[]>(
            `hear(${piece.start}, ${piece.end}, ${JSON.stringify(options.language)})`, PIECE_TIMEOUT_MS, 'The speech recognizer stopped responding.',
          );
        const placed = placeSegments(piece, chunks);
        segments.push(...placed);
        options.onSegments?.(placed);
      }
      options.onProgress?.(opened.duration, opened.duration, 'Saving');
      return { duration: opened.duration, segments, quietSeconds };
    } catch (err) {
      if (options.signal?.aborted) throw cancelled();
      throw new Error(reason(err));
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
      close();
    }
  };
}
