import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { MEANING_DIMS, MEANING_DTYPE, MEANING_MODEL } from './meaningModel';
import { verifySpeechModel } from './speechModel';

/**
 * Search by meaning's model, run on this computer. As speech is, it runs in a hidden, sandboxed page with no network
 * access: the page can load the runtime that ships inside the app and the model files already on disk, and nothing
 * else. Passages go in as text and come back as vectors; no text leaves the computer. The page stays open while
 * passages are being turned into vectors, and closes after a while with nothing to do.
 */

export const MEANING_SCHEME = 'evidence-meaning';
const ORIGIN = `${MEANING_SCHEME}://engine`;
/** A batch of passages should never take this long; the page is made again if one does. */
const BATCH_TIMEOUT_MS = 5 * 60_000;
/** The page is closed after this long with nothing to turn into vectors, to give its memory back. */
const IDLE_CLOSE_MS = 2 * 60_000;

// Runs inside the hidden page. The vectors come back as one list of numbers, MEANING_DIMS to a passage.
const PAGE_SCRIPT = `
import { pipeline, env } from '${ORIGIN}/lib/transformers.js';
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '${ORIGIN}/models/';
env.useBrowserCache = false;
env.useWasmCache = false;
env.backends.onnx.wasm.wasmPaths = { mjs: '${ORIGIN}/ort/ort-wasm-simd-threaded.asyncify.mjs', wasm: '${ORIGIN}/ort/ort-wasm-simd-threaded.asyncify.wasm' };
let extractor = null;
// The graphics processor when there is one (several times faster), else the processor: the same file, the same vectors.
const load = async () => {
  if (navigator.gpu && (await navigator.gpu.requestAdapter().catch(() => null))) {
    try {
      return await pipeline('feature-extraction', '${MEANING_MODEL.id}', { device: 'webgpu', dtype: '${MEANING_DTYPE}' });
    } catch {}
  }
  return pipeline('feature-extraction', '${MEANING_MODEL.id}', { device: 'wasm', dtype: '${MEANING_DTYPE}' });
};
window.embed = async (texts) => {
  extractor ??= await load();
  const out = await extractor(texts, { pooling: 'cls', normalize: true });
  return Array.from(out.data);
};
window.embedReady = true;
`;

const IMPORT_MAP = JSON.stringify({
  imports: {
    'onnxruntime-web/webgpu': `${ORIGIN}/ort/ort.webgpu.bundle.min.mjs`,
    'onnxruntime-common': `${ORIGIN}/lib/common.js`,
  },
});
const PAGE = `<!doctype html><meta charset="utf-8"><script type="importmap">${IMPORT_MAP}</script><script type="module">${PAGE_SCRIPT}</script>`;
const CSP = `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' ${ORIGIN} blob:; connect-src ${ORIGIN} blob:; worker-src blob: ${ORIGIN}`;
// These let the page use every processor core: threads need a page that is isolated from other origins.
const ISOLATED = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
};

/** The runtime's own code, as installed with the app (the same files speech uses). Only these are served. */
const LIBRARY: Record<string, { file: string; type: string }> = {
  '/lib/transformers.js': { file: '@huggingface/transformers/dist/transformers.web.min.js', type: 'text/javascript' },
  '/ort/ort.webgpu.bundle.min.mjs': { file: 'onnxruntime-web/dist/ort.webgpu.bundle.min.mjs', type: 'text/javascript' },
  '/ort/ort-wasm-simd-threaded.asyncify.mjs': {
    file: 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs',
    type: 'text/javascript',
  },
  '/ort/ort-wasm-simd-threaded.asyncify.wasm': {
    file: 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
    type: 'application/wasm',
  },
};

/** Turns passages into vectors: MEANING_DIMS numbers each, one after another. */
export type Embedder = (texts: string[]) => Promise<number[]>;

/** `modelDir` is the folder models are downloaded to (the search model sits in its own folder there). */
export function createMeaningEmbedder(modelDir: string): Embedder {
  let prepared = false;
  let verified: Promise<void> | null = null;
  let win: BrowserWindow | null = null;
  let loading: Promise<BrowserWindow> | null = null;
  let idle: NodeJS.Timeout | null = null;
  // One batch at a time: the page runs one model.
  let queue: Promise<unknown> = Promise.resolve();

  const respond = (body: string | Uint8Array<ArrayBuffer>, type: string, extra: Record<string, string> = {}) =>
    new Response(body, { headers: { ...ISOLATED, 'content-type': type, ...extra } });

  const prepare = () => {
    const ses = session.fromPartition('meaning');
    if (prepared) return ses;
    prepared = true;
    const modules = path.join(app.getAppPath(), 'node_modules');
    const allowed = new Set(MEANING_MODEL.files.map((f) => `/models/${MEANING_MODEL.id}/${f.path}`));
    ses.protocol.handle(MEANING_SCHEME, (request) => {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      if (pathname === '/') return respond(PAGE, 'text/html', { 'content-security-policy': CSP });
      if (pathname === '/lib/common.js') return respond("export * from 'onnxruntime-web/webgpu';", 'text/javascript');
      const lib = LIBRARY[pathname];
      if (lib)
        return fs.promises.readFile(path.join(modules, lib.file)).then((b) => respond(new Uint8Array(b), lib.type));
      if (allowed.has(pathname))
        return fs.promises
          .readFile(path.join(modelDir, pathname.slice('/models/'.length)))
          .then((b) =>
            respond(new Uint8Array(b), pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream'),
          );
      return new Response('not found', { status: 404, headers: ISOLATED });
    });
    // The page gets the runtime and the model, and nothing from the network.
    ses.webRequest.onBeforeRequest((details, done) => {
      done({ cancel: !/^(evidence-meaning|blob|data|devtools):/.test(details.url) });
    });
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    return ses;
  };

  const close = () => {
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
    loading = null;
  };

  const page = (): Promise<BrowserWindow> => {
    if (win && !win.isDestroyed()) return Promise.resolve(win);
    loading ??= (async () => {
      const w = new BrowserWindow({
        show: false,
        width: 320,
        height: 240,
        webPreferences: {
          session: prepare(),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await w.loadURL(`${ORIGIN}/`);
      for (let i = 0; i < 200 && !(await w.webContents.executeJavaScript('window.embedReady === true')); i++)
        await new Promise((r) => setTimeout(r, 50));
      win = w;
      return w;
    })().catch((err) => {
      close();
      throw err;
    });
    return loading;
  };

  return (texts) => {
    const run = queue.then(async () => {
      if (texts.length === 0) return [];
      verified ??= verifySpeechModel(modelDir, MEANING_MODEL);
      await verified.catch((err) => {
        verified = null;
        throw err;
      });
      if (idle) clearTimeout(idle);
      const w = await page();
      let timer: NodeJS.Timeout | undefined;
      try {
        const out = (await Promise.race([
          w.webContents.executeJavaScript(`window.embed(${JSON.stringify(texts)})`),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('The search model took too long with a batch of passages.')),
              BATCH_TIMEOUT_MS,
            );
          }),
        ])) as number[];
        if (out.length !== texts.length * MEANING_DIMS)
          throw new Error('The search model gave back vectors of the wrong size.');
        return out;
      } catch (err) {
        close();
        throw err;
      } finally {
        clearTimeout(timer);
        idle = setTimeout(close, IDLE_CLOSE_MS);
      }
    });
    queue = run.catch(() => undefined);
    return run;
  };
}
