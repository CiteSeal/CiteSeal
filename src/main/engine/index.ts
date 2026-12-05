import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { errorText } from '../../shared/text';
import { createApi } from '../api';
import { AuditLog } from '../audit';
import { FolderDrive } from '../connectors/demo';
import { EvidenceStore } from '../evidence';
import { localOcr, OCR_ENGINE, OCR_WORKERS, stopOcr, warmOcr } from '../forensics/ocr';
import type { SpeechOptions, SpeechRecogniser } from '../forensics/speech';
import type { VideoOpener } from '../forensics/video';
import { newMediaAddress } from '../mediaAddress';
import { type RpcMessage, type RpcPeer, rpcPeer } from '../rpc';
import { Entry } from '@napi-rs/keyring';
import { KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE, type KeyEntry, keychainCipher } from '../keychain';
import { type Cipher, FileSecretStore } from '../secrets';
import { Store } from '../store';
import type { Api } from '../../shared/types';
import type { EngineCalls, EngineInit, ShellCalls } from './contract';

// A development run's preload (see CITESEAL_DEV_PRELOAD in ../index.ts), loaded before the engine does any work.
// The shell passes it only when the app is not packaged.
if (process.env.CITESEAL_DEV_PRELOAD) createRequire(__filename)(process.env.CITESEAL_DEV_PRELOAD);

/**
 * The app's backend, in a process of its own (see contract.ts). It is the only process that opens the data
 * folder, holds decrypted keys, runs the assistant and its tools, and talks to models and cloud storage.
 * `send` and the returned `receive` are the transport to the shell; the engine has no other tie to it.
 */
export function startEngine(
  send: (msg: RpcMessage) => void,
  /** Where the key for saved keys is kept. The system keychain; tests give a stand-in. */
  keyEntry: () => KeyEntry = () => new Entry(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT),
): { receive(msg: unknown): boolean } {
  let api: Api | undefined;
  let store: Store | undefined;
  let secrets: FileSecretStore | undefined;
  const speechJobs = new Map<string, SpeechOptions>();
  let jobs = 0;
  let warming: NodeJS.Timeout | undefined;

  const bytes = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);

  const video: VideoOpener = async (data, fileName) => {
    const { id, info } = await shell.call('openVideo', data, fileName);
    return {
      info,
      frames: async (times, maxSide) =>
        (await shell.call('videoFrames', id, times, maxSide)).map((f) => ({ time: f.time, jpeg: bytes(f.jpeg) })),
      sheet: async (times) => bytes(await shell.call('videoSheet', id, times)),
      close: () => shell.note('closeVideo', id),
    };
  };

  const recognise: SpeechRecogniser = async (data, fileName, options) => {
    const job = `s${++jobs}`;
    speechJobs.set(job, options);
    const stop = () => shell.note('stopSpeech', job);
    options.signal?.addEventListener('abort', stop);
    try {
      return await shell.call('hearSpeech', job, data, fileName, {
        language: options.language,
        remote: !!options.remote,
      });
    } finally {
      options.signal?.removeEventListener('abort', stop);
      speechJobs.delete(job);
    }
  };

  const init = async (init: EngineInit) => {
    const { dataDir } = init;
    fs.mkdirSync(dataDir, { recursive: true });
    store = new Store(dataDir);
    const audit = new AuditLog(path.join(dataDir, 'audit.jsonl'));
    // The shell's safeStorage: how keys were saved before the engine kept its own, and the fallback where
    // the system keychain cannot be reached from here.
    const viaShell: Cipher = {
      encrypt: async (plain) => bytes(await shell.call('encrypt', plain)),
      decrypt: (data) => shell.call('decrypt', data),
    };
    let cipher: Cipher;
    try {
      cipher = keychainCipher(keyEntry(), viaShell);
      // Made or read now, so a keychain that cannot be used falls back here instead of at the first save.
      await cipher.decrypt(await cipher.encrypt('check'));
    } catch (err) {
      console.warn('[engine] system keychain not usable from the engine; keys are encrypted by the app window', err);
      cipher = viaShell;
    }
    secrets = await FileSecretStore.open(path.join(dataDir, 'secrets.json'), cipher);
    const evidence = new EvidenceStore(dataDir, store, audit);
    evidence.ocr = localOcr;
    evidence.ocrParallel = OCR_WORKERS;
    evidence.ocrEngine = OCR_ENGINE;
    evidence.video = video;
    // Started a little after the window, so it does not slow the start, and is ready by the first scan.
    warming = setTimeout(warmOcr, 4000);
    const demoDrives = new Map<string, FolderDrive>();
    const { demoFolder } = init;

    api = createApi({
      store,
      secrets,
      audit,
      evidence,
      prepareImage: async (data, longSide) => {
        const out = await shell.call('prepareImage', data, longSide);
        return out && { mediaType: out.mediaType, bytes: bytes(out.bytes) };
      },
      ...(demoFolder
        ? {
            demoDrive: true,
            connectorFor: (conn) => {
              let drive = demoDrives.get(conn.provider);
              if (!drive) demoDrives.set(conn.provider, (drive = new FolderDrive(conn.provider, demoFolder)));
              return drive;
            },
          }
        : {}),
      openUrl: (url) => shell.call('openUrl', url),
      showInFolder: (file) => shell.note('showInFolder', file),
      openFolder: (folder) => shell.note('openFolder', folder),
      setTheme: (theme) => shell.note('setTheme', theme),
      openWindow: (query) => shell.note('openWindow', query),
      ...(init.speechModelDir ? { speech: { modelDir: init.speechModelDir, recognise, fetch } } : {}),
      // The search model sits beside the speech model; the shell runs it, in a hidden page of its own.
      ...(init.speechModelDir
        ? { meaning: { modelDir: init.speechModelDir, embed: (texts: string[]) => shell.call('embed', texts), fetch } }
        : {}),
      emit: (event) => shell.note('emit', event),
      changed: (change) => shell.note('changed', change ?? { scope: 'team' }),
      media: (file, name) => {
        const { token, url } = newMediaAddress();
        // Sent before the address reaches the screen, so the shell knows the file when it is asked for it.
        shell.note('offerMedia', token, file, name);
        return url;
      },
      refresh: 'background',
      notify: (news) => shell.note('notify', news),
      chooseFolder: () => shell.call('chooseFolder'),
      freeze: async (html, footer) => bytes(await shell.call('freeze', html, footer)),
      chooseFiles: () => shell.call('chooseFiles'),
      chooseSavePath: (name) => shell.call('chooseSavePath', name),
    });
    if (store.db.settings.theme) shell.note('setTheme', store.db.settings.theme);
    audit.append({ actor: 'system', projectId: null, action: 'app.start', detail: { version: init.appVersion } });
  };

  const local: EngineCalls = {
    init,
    api: async (method, args) => {
      if (!api) return { ok: false, error: 'The app is still starting.' };
      try {
        const fn = api[method as keyof Api] as (...a: unknown[]) => Promise<unknown>;
        return { ok: true, value: await fn(...args) };
      } catch (err) {
        // Log the full error (stack, cause) here; the screen only gets the message.
        console.error(`[api:${method}]`, err);
        return { ok: false, error: errorText(err) };
      }
    },
    shutdown: async () => {
      // Database changes are written in batches; whatever is pending reaches the disk before the app exits.
      clearTimeout(warming);
      Store.flushAll();
      // A key or sign-in saved just before quitting may still be being encrypted.
      await secrets?.settled();
      await stopOcr();
    },
    speechProgress: (job, done, total, step) => speechJobs.get(job)?.onProgress?.(done, total, step),
    speechPlan: (job, plan) => speechJobs.get(job)?.onPlan?.(plan),
    speechSegments: (job, segments) => speechJobs.get(job)?.onSegments?.(segments),
    speechHear: async (job, sound, piece, language) => {
      const remote = speechJobs.get(job)?.remote;
      if (!remote) throw new Error('That speech job is not being written out by a model server.');
      return remote.hear(bytes(sound), piece, language, speechJobs.get(job)?.signal);
    },
  };
  const shell: RpcPeer<ShellCalls & Record<string, never>> = rpcPeer(
    send,
    local as unknown as Record<string, (...args: never[]) => unknown>,
  );
  process.on('exit', () => Store.flushAll());
  return shell;
}

// Started by the shell as an Electron utility process: its transport is the parent port.
const parentPort = (process as NodeJS.Process & { parentPort?: Electron.ParentPort }).parentPort;
if (parentPort) {
  const engine = startEngine((msg) => parentPort.postMessage(msg));
  parentPort.on('message', (e) => engine.receive(e.data));
}
