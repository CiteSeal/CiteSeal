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
  net,
  Notification,
  safeStorage,
  shell,
} from 'electron';
import type { AgentEvent } from '../shared/types';
import { API_METHODS, apiArgsProblem } from './apiArgs';
// The same picture the installers use, so the window, taskbar and dock match them.
import appIcon from '../../build/icon.png?asset';
import { createApi } from './api';
import { AuditLog } from './audit';
import { FolderDrive } from './connectors/demo';
import { EvidenceStore } from './evidence';
import { mayOpenExternally } from './externalUrl';
import { localOcr, localOcrWords, stopOcr, warmOcr } from './forensics/ocr';
import { createVideoOpener, registerFrameScheme } from './frames';
import { createMediaServer } from './media';
import { createSpeechRecogniser } from './speech';
import { FileSecretStore } from './secrets';
import { printToPdf } from './print';
import { showSplash, type Splash } from './splash';
import { Store } from './store';

registerFrameScheme();

let win: BrowserWindow | null = null;

/** What every window of the app gets: links open in the system browser, and the page never navigates away. */
function guard(w: BrowserWindow): void {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (mayOpenExternally(url)) void shell.openExternal(url);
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
  main.once('ready-to-show', () => (splash ? splash.finish(reveal) : reveal()));
  // If the page never reports ready, the window still opens.
  setTimeout(() => (splash ? splash.finish(reveal) : reveal()), 8000);

  load(win);
  win.on('closed', () => {
    win = null;
  });
}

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
  const store = new Store(dataDir);
  const audit = new AuditLog(path.join(dataDir, 'audit.jsonl'));
  const secrets = await FileSecretStore.open(path.join(dataDir, 'secrets.json'), {
    encrypt: (plain) => safeStorage.encryptStringAsync(plain),
    decrypt: async (data) => {
      const out = await safeStorage.decryptStringAsync(data);
      return { plain: out.result, stale: out.shouldReEncrypt };
    },
  });
  const evidence = new EvidenceStore(dataDir, store, audit);
  evidence.ocr = localOcr;
  evidence.ocrEngine = 'tesseract.js 7, English';
  evidence.video = createVideoOpener();
  app.on('will-quit', () => void stopOcr());
  // Database changes are written in batches; whatever is still pending reaches the disk before the app exits.
  app.on('will-quit', () => Store.flushAll());
  process.on('exit', () => Store.flushAll());
  // Started a little after the window, so it does not slow the start, and is ready by the first scan.
  setTimeout(warmOcr, 4000);
  // A key or sign-in saved just before quitting may still be being encrypted; let it reach the disk.
  let secretsSaved = false;
  app.on('will-quit', (event) => {
    if (secretsSaved) return;
    event.preventDefault();
    void secrets.settled().then(() => {
      secretsSaved = true;
      app.quit();
    });
  });

  // Development only: `CITESEAL_DEMO_DRIVE=<folder> npm run dev` serves that folder in place of
  // Dropbox, OneDrive and Box, so the app can be tried without registering an app with a provider.
  const demoFolder = app.isPackaged ? undefined : process.env.CITESEAL_DEMO_DRIVE;
  const demoDrives = new Map<string, FolderDrive>();

  const api = createApi({
    store,
    secrets,
    audit,
    evidence,
    // Models accept pictures up to a limited size; 1568 px on the long side keeps text legible.
    prepareImage: (bytes) => {
      const image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      const scale = Math.min(1, 1568 / Math.max(width, height));
      const sized =
        scale < 1
          ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' })
          : image;
      return { mediaType: 'image/jpeg', bytes: sized.toJPEG(88) };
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
    // Some of these addresses are given by a server or a provider, so only web pages are opened.
    openUrl: async (url) => {
      if (!mayOpenExternally(url)) throw new Error('That address is not a web page, so it was not opened.');
      await shell.openExternal(url);
    },
    showInFolder: (file) => shell.showItemInFolder(file),
    openWindow: createDocumentWindow,
    ocrWords: localOcrWords,
    // The speech model is kept beside the data, not in it: it is the same for every workspace on this computer.
    speech: ((modelDir) => ({
      modelDir,
      recognise: createSpeechRecogniser(modelDir),
      fetch: (url: string, init?: { signal?: AbortSignal }) => net.fetch(url, init),
    }))(path.join(app.getPath('userData'), 'speech-models')),
    emit: (event: AgentEvent) => broadcast('agent-event', event),
    changed: (change) => broadcast('state-changed', change ?? { scope: 'team' }),
    media: createMediaServer(),
    refresh: 'background',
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
    chooseFolder: async () => {
      // Development only: lets an automated run pick a folder without the system dialog.
      if (!app.isPackaged && process.env.CITESEAL_PICK_FOLDER) return process.env.CITESEAL_PICK_FOLDER;
      const r = await dialog.showOpenDialog({ title: 'Choose the folder to review', properties: ['openDirectory'] });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    freeze: printToPdf,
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
  });

  for (const method of API_METHODS) {
    ipcMain.handle(`api:${method}`, async (_event, ...args: unknown[]) => {
      const problem = apiArgsProblem(method, args);
      if (problem) {
        console.error(`[api:${method}] refused: ${problem}`);
        return { ok: false, error: 'The app asked for something in a form it does not accept. Nothing was done.' };
      }
      try {
        const fn = api[method] as (...a: unknown[]) => Promise<unknown>;
        return { ok: true, value: await fn(...args) };
      } catch (err) {
        // Log the full error (stack, cause) here; the renderer only gets the message.
        console.error(`[api:${method}]`, err);
        return { ok: false, error: errorText(err) };
      }
    });
  }

  audit.append({ actor: 'system', projectId: null, action: 'app.start', detail: { version: app.getVersion() } });
  createWindow(splash);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
