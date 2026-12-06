import { errorText } from '../shared/text';
import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  Notification,
  safeStorage,
  shell as shell_,
  utilityProcess,
} from 'electron';
import { API_METHODS, apiArgsProblem } from './apiArgs';
// The same picture the installers use, so the window, taskbar and dock match them.
import appIcon from '../../build/icon.png?asset';
import { mayOpenExternally } from './externalUrl';
import type { EngineCalls, ShellCalls } from './engine/contract';
import type { SpeechRecogniser } from './forensics/speech';
import type { VideoSession } from './forensics/video';
import { createVideoOpener, registerFrameScheme } from './frames';
import { createMediaServer } from './media';
import { type RpcPeer, rpcPeer } from './rpc';
import { createSpeechRecogniser } from './speech';
import { printToPdf } from './print';
import { createMeaningEmbedder, type Embedder } from './meaningEmbed';
import { showSplash, type Splash } from './splash';
import { createTray } from './tray';
import { APP_SCHEME, inviteFromArguments, inviteFromDeepLink } from '../shared/inviteLink';
import { createRequire } from 'node:module';

/**
 * A development run can load a script into this process and the engine before anything else runs: the screenshot
 * copy loads one that cuts both off from the network. Passed by name, not through NODE_OPTIONS, which tools that
 * drive the app (Playwright) remove. Never in a packaged build.
 */
const devPreload = !app.isPackaged ? process.env.CITESEAL_DEV_PRELOAD : undefined;
if (devPreload) createRequire(__filename)(devPreload);

registerFrameScheme();

let win: BrowserWindow | null = null;

/** What every window of the app gets: links open in the system browser, and the page never navigates away. */
function guard(w: BrowserWindow): void {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (mayOpenExternally(url)) void shell_.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (event) => event.preventDefault());
}

function load(w: BrowserWindow, query?: Record<string, string>): void {
  const search = query ? new URLSearchParams(query).toString() : '';
  if (process.env.ELECTRON_RENDERER_URL)
    void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}${search ? `?${search}` : ''}`);
  else void w.loadFile(path.join(__dirname, '../renderer/index.html'), search ? { search } : undefined);
}

/** A document on its own, so it can sit beside the project or on another screen. */
function createDocumentWindow(query: Record<string, string>): void {
  const doc = new BrowserWindow({
    show: false,
    width: 980,
    height: 900,
    minWidth: 640,
    minHeight: 480,
    title: 'CiteSeal',
    icon: appIcon,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  guard(doc);
  doc.once('ready-to-show', () => doc.show());
  load(doc, query);
}

/** Sends to every open window: the main one and any document windows. */
const broadcast = (channel: string, ...args: unknown[]) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, ...args);
};

/** The longest the splash waits for the main window's first screen before showing the window as it is. */
const WINDOW_WAIT_MS = 8000;

function createWindow(splash?: Splash): void {
  win = new BrowserWindow({
    // Shown when it has something to show, so the app never opens onto an empty window.
    show: false,
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    title: 'CiteSeal',
    // Windows and Linux take the window and taskbar icon from here; macOS takes it from the app bundle.
    icon: appIcon,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // The renderer only ever shows the app itself; anything else opens in the system browser.
  guard(win);
  const main = win;
  const reveal = () => {
    if (!main.isDestroyed() && !main.isVisible()) main.show();
  };
  // The window takes the splash's place once it has been drawn and its first screen has loaded what it shows
  // (the workspace, and the first fetch from a workspace server), so it never opens onto loading screens.
  let painted = false;
  let loaded = false;
  const open = () => (splash ? splash.finish(reveal) : reveal());
  const whenBoth = () => painted && loaded && open();
  main.once('ready-to-show', () => {
    painted = true;
    whenBoth();
  });
  main.webContents.ipc.on('app:ready', () => {
    loaded = true;
    whenBoth();
  });
  // A page that never reports still opens, a little later.
  setTimeout(open, WINDOW_WAIT_MS);

  load(win);
  // Closing the window hides it: the app stays in the menu bar or notification area, and the assistant
  // goes on with any review it is answering. It ends only when quit from there.
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    toBackground();
  });
  // Windows ends the app itself when the person signs out or the computer shuts down: let it go.
  win.on('session-end', () => {
    quitting = true;
    app.quit();
  });
  win.on('closed', () => {
    win = null;
  });
}

/** Set once the app is really quitting, so closing the window no longer just hides it. */
let quitting = false;

/**
 * What closing the window and quitting the app (the app menu, Cmd+Q) do: the windows go and, on a Mac, the
 * Dock icon too. The engine keeps running behind the menu bar or notification area icon, so the assistant
 * finishes what it is answering; "Quit CiteSeal" there ends it.
 */
function toBackground(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed()) continue;
    if (w === win) w.hide();
    else w.close();
  }
  if (process.platform === 'darwin') app.dock?.hide();
}

/** Brings the main window back, or makes it again. */
function openMain(): void {
  if (process.platform === 'darwin') void app.dock?.show();
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Reviews the assistant is answering now, by session; kept from the engine's events for the tray. */
const running = new Set<string>();
let tray: { refresh(): void } | undefined;
function track(event: { chatId: string; type: string }): void {
  const before = running.size;
  if (event.type === 'started') running.add(event.chatId);
  else if (event.type === 'done' || event.type === 'error') running.delete(event.chatId);
  if (running.size !== before) tray?.refresh();
}

/** Quit, after asking when the assistant is still answering, since quitting stops it. */
async function confirmQuit(): Promise<void> {
  if (running.size > 0) {
    const n = running.size;
    const { response } = await dialog.showMessageBox({
      type: 'question',
      buttons: ['Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: n === 1 ? 'A review is still running.' : `${n} reviews are still running.`,
      detail: 'Quitting stops the assistant. What it has done so far is kept.',
    });
    if (response !== 0) return;
  }
  quitting = true;
  app.quit();
}

/** Starts the engine and answers what it asks of this process (engine/contract.ts). */
function startEngineProcess(): RpcPeer<EngineCalls & Record<string, never>> {
  const child = utilityProcess.fork(path.join(__dirname, 'engine.js'), [], {
    serviceName: 'CiteSeal engine',
    stdio: 'inherit',
    // Only a development run hands the engine its preload; a packaged one never passes it on.
    env: Object.fromEntries(
      Object.entries(process.env).filter(([k]) => k !== 'CITESEAL_DEV_PRELOAD' || devPreload),
    ) as Record<string, string>,
  });
  const media = createMediaServer();
  const videoOpener = createVideoOpener();
  const videos = new Map<string, VideoSession>();
  let videoCount = 0;
  let recognise: SpeechRecogniser | undefined;
  let embedder: Embedder | undefined;
  const speechStops = new Map<string, AbortController>();
  const buf = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  const video = (id: string) => {
    const v = videos.get(id);
    if (!v) throw new Error('That video is no longer open.');
    return v;
  };

  const shell: ShellCalls = {
    encrypt: (plain) => safeStorage.encryptStringAsync(plain),
    decrypt: async (data) => {
      const out = await safeStorage.decryptStringAsync(buf(data));
      return { plain: out.result, stale: out.shouldReEncrypt };
    },
    emit: (event) => {
      track(event);
      broadcast('agent-event', event);
    },
    changed: (change) => broadcast('state-changed', change),
    notify: (news) => {
      // Someone looking at the app sees the change itself.
      if (!Notification.isSupported() || !win || win.isFocused()) return;
      const note = new Notification({ title: news.title, body: news.body });
      note.on('click', () => {
        if (win?.isMinimized()) win.restore();
        win?.show();
        win?.focus();
      });
      note.show();
    },
    // Some of these addresses are given by a server or a provider, so only web pages are opened.
    openUrl: async (url) => {
      if (!mayOpenExternally(url)) throw new Error('That address is not a web page, so it was not opened.');
      await shell_.openExternal(url);
    },
    showInFolder: (file) => shell_.showItemInFolder(file),
    openFolder: (folder) => void shell_.openPath(folder),
    setTheme: (theme) => {
      nativeTheme.themeSource = theme;
    },
    openWindow: createDocumentWindow,
    chooseFolder: async () => {
      // Development only: lets an automated run pick a folder without the system dialog.
      if (!app.isPackaged && process.env.CITESEAL_PICK_FOLDER) return process.env.CITESEAL_PICK_FOLDER;
      const r = await dialog.showOpenDialog({ title: 'Choose the folder to review', properties: ['openDirectory'] });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    chooseFiles: async () => {
      // Development only: lets an automated run add files without the system dialog.
      if (!app.isPackaged && process.env.CITESEAL_PICK_FILES)
        return process.env.CITESEAL_PICK_FILES.split(path.delimiter);
      const r = await dialog.showOpenDialog({
        title: 'Add files to this project',
        properties: ['openFile', 'multiSelections'],
      });
      return r.canceled ? [] : r.filePaths;
    },
    chooseSavePath: async (defaultName) => {
      // Development only: lets an automated run save without the system dialog, into this folder.
      if (!app.isPackaged && process.env.CITESEAL_SAVE_DIR)
        return path.join(process.env.CITESEAL_SAVE_DIR, defaultName);
      const ext = path.extname(defaultName).slice(1) || 'json';
      const r = await dialog.showSaveDialog({
        defaultPath: defaultName,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      return r.canceled ? null : (r.filePath ?? null);
    },
    // Models accept pictures up to a limited size; 1568 px on the long side keeps text legible.
    prepareImage: async (bytes, longSide = 1568) => {
      const image = nativeImage.createFromBuffer(buf(bytes));
      if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      const scale = Math.min(1, longSide / Math.max(width, height));
      const sized =
        scale < 1
          ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' })
          : image;
      return { mediaType: 'image/jpeg', bytes: sized.toJPEG(88) };
    },
    freeze: (html, footer) => printToPdf(html, footer),
    offerMedia: (token, file, name) => media.offer(token, file, name),
    openVideo: async (bytes, fileName) => {
      const session = await videoOpener(buf(bytes), fileName);
      const id = `v${++videoCount}`;
      videos.set(id, session);
      return { id, info: session.info };
    },
    videoFrames: (id, times, maxSide) => video(id).frames(times, maxSide),
    videoSheet: (id, times) => video(id).sheet(times),
    closeVideo: (id) => {
      videos.get(id)?.close();
      videos.delete(id);
    },
    hearSpeech: async (job, bytes, fileName, options) => {
      recognise ??= createSpeechRecogniser(path.join(app.getPath('userData'), 'speech-models'));
      const stop = new AbortController();
      speechStops.set(job, stop);
      try {
        return await recognise(buf(bytes), fileName, {
          language: options.language,
          signal: stop.signal,
          onProgress: (done, total, step) => engine.note('speechProgress', job, done, total, step),
          onPlan: (plan) => engine.note('speechPlan', job, plan),
          onSegments: (segments) => engine.note('speechSegments', job, segments),
          ...(options.remote
            ? { remote: { hear: (sound, piece, language) => engine.call('speechHear', job, sound, piece, language) } }
            : {}),
        });
      } finally {
        speechStops.delete(job);
      }
    },
    stopSpeech: (job) => speechStops.get(job)?.abort(),
    embed: (texts) => {
      // The search model sits beside the speech model, each in a folder of its own.
      embedder ??= createMeaningEmbedder(path.join(app.getPath('userData'), 'speech-models'));
      return embedder(texts);
    },
  };

  const engine = rpcPeer<EngineCalls & Record<string, never>>(
    (msg) => child.postMessage(msg),
    shell as unknown as Record<string, (...args: never[]) => unknown>,
  );
  child.on('message', (msg) => engine.receive(msg));
  child.on('exit', (code) => {
    engine.fail("The app's engine stopped.");
    if (code !== 0) {
      dialog.showErrorBox(
        'CiteSeal stopped',
        `The part of the app that holds your work stopped (code ${code}). The app will quit.`,
      );
      app.exit(1);
    }
  });
  return engine;
}

// One copy of the app at a time: opening it again while it runs in the menu bar or notification area brings
// its window back, instead of starting a second engine on the same data. A run with its own data folder
// (development, tests, screenshots) is left alone.
if (!process.env.CITESEAL_DATA_DIR && !app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', (_event, argv) => {
  // Windows and Linux start the app again to hand it an address; the copy already running is told what it was.
  const link = inviteFromArguments(argv);
  if (link) takeInvite(link);
  else if (app.isReady()) openMain();
});

// An invite link's page offers to open the app, with an address of the app's own kind (see src/shared/inviteLink.ts).
// The link is filled in where it would be pasted; nothing is joined until the person presses the button.
let pendingInvite: string | null = inviteFromArguments(process.argv);
function takeInvite(link: string): void {
  pendingInvite = link;
  if (!app.isReady()) return;
  openMain();
  broadcast('invite-link', link);
}
// A Mac hands the address to the running app, or to the app as it starts, with this event.
app.on('open-url', (event, address) => {
  const link = inviteFromDeepLink(address);
  if (!link) return;
  event.preventDefault();
  takeInvite(link);
});
// Only the installed app asks the computer for its kind of address: a copy run from source, or with a data folder of
// its own for tests and screenshots, would take the address away from it. Such a copy can still be started with one.
if (app.isPackaged && !process.env.CITESEAL_DATA_DIR) app.setAsDefaultProtocolClient(APP_SCHEME);

// Cmd+Option+Q on a Mac, Ctrl+Shift+Q elsewhere, in any of the app's windows: quit for real, as "Quit CiteSeal"
// in the menu bar or notification area does, engine and all. Plain Cmd+Q still only sends the app to the
// background. Not Cmd+Shift+Q on a Mac: that is the system's Log Out. The key is matched by where it is, since
// Option changes the letter it types (Option+Q is "œ"). Read from each window's keys, not the menu: Windows and
// Linux have no menu bar to hold it.
app.on('web-contents-created', (_event, contents) => {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.code !== 'KeyQ') return;
    const mac = process.platform === 'darwin';
    const quit = mac
      ? input.meta && input.alt && !input.shift && !input.control
      : input.control && input.shift && !input.alt && !input.meta;
    if (!quit) return;
    event.preventDefault();
    if (!input.isAutoRepeat) void confirmQuit();
  });
});

void app.whenReady().then(async () => {
  // No File / Edit / View / Window bar on Windows and Linux: everything is in the app itself. On macOS the menu
  // lives in the system's own bar, and copy, paste and quit go through it, so Electron's default stays.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  // Run from source on a Mac, the Dock would otherwise show Electron's own icon. A packaged app has its own.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(nativeImage.createFromPath(appIcon));
  // Up at once, before the workspace is opened and the main window is built.
  const splash = process.env.CITESEAL_NO_SPLASH ? undefined : showSplash();
  const dataDir = process.env.CITESEAL_DATA_DIR ?? path.join(app.getPath('userData'), 'data');
  // The app was called "Forensic AI Harness" before it was CiteSeal. Bring its projects, evidence and
  // audit log across once. Saved keys cannot come: the system keychain ties them to the old name.
  const before = path.join(app.getPath('appData'), 'forensic-ai-harness', 'data');
  if (!process.env.CITESEAL_DATA_DIR && !fs.existsSync(dataDir) && fs.existsSync(before)) {
    fs.cpSync(before, dataDir, { recursive: true, filter: (src) => path.basename(src) !== 'secrets.json' });
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    dialog.showErrorBox(
      'Secure storage unavailable',
      'The operating system keychain is not available, so API keys and cloud sign-ins cannot be stored safely. The app will quit.',
    );
    app.quit();
    return;
  }

  // The backend runs in a process of its own (engine/): the data folder, saved keys, the assistant, its tools
  // and its model calls are all there. This process keeps the windows and does what only Electron can.
  const engine = startEngineProcess();

  // Development only: `CITESEAL_DEMO_DRIVE=<folder> npm run dev` serves that folder in place of
  // Dropbox, OneDrive and Box, so the app can be tried without registering an app with a provider.
  const demoFolder = app.isPackaged ? undefined : process.env.CITESEAL_DEMO_DRIVE;
  // The speech model is kept beside the data, not in it: it is the same for every workspace on this computer.
  const speechModelDir = path.join(app.getPath('userData'), 'speech-models');
  try {
    await engine.call('init', { dataDir, appVersion: app.getVersion(), speechModelDir, demoFolder });
  } catch (err) {
    dialog.showErrorBox('CiteSeal could not open its data', `${errorText(err)}\n\nThe app will quit.`);
    app.exit(1);
    return;
  }

  // A window asks once, as it opens, for a link that arrived before it could be told.
  ipcMain.handle('app:take-invite-link', () => {
    const link = pendingInvite;
    pendingInvite = null;
    return link;
  });

  for (const method of API_METHODS) {
    ipcMain.handle(`api:${method}`, async (_event, ...args: unknown[]) => {
      const problem = apiArgsProblem(method, args);
      if (problem) {
        console.error(`[api:${method}] refused: ${problem}`);
        return { ok: false, error: 'The app asked for something in a form it does not accept. Nothing was done.' };
      }
      try {
        return await engine.call('api', method, args);
      } catch (err) {
        return { ok: false, error: errorText(err) };
      }
    });
  }

  // Whatever the engine has not yet written reaches the disk before the app exits.
  let engineStopped = false;
  app.on('will-quit', (event) => {
    if (engineStopped) return;
    event.preventDefault();
    void engine
      .call('shutdown')
      .catch((err) => console.error('[engine] shutdown', err))
      .finally(() => {
        engineStopped = true;
        app.quit();
      });
  });

  createWindow(splash);
  tray = createTray({ open: openMain, quit: () => void confirmQuit(), running: () => running.size });
  // The Dock icon, while it shows, opens the window too.
  app.on('activate', openMain);
  // Signing out, restarting or shutting down a Mac quits the app for real (Windows: 'session-end' above).
  powerMonitor.on('shutdown', () => {
    quitting = true;
    app.quit();
  });
});

app.on('before-quit', (event) => {
  // A run with its own data folder (development, tests, screenshots) quits as asked, so tools that drive the
  // app can close it.
  if (quitting || process.env.CITESEAL_DATA_DIR) {
    quitting = true;
    return;
  }
  event.preventDefault();
  toBackground();
});

// The app keeps running in the menu bar or notification area with no window open.
app.on('window-all-closed', () => {});
