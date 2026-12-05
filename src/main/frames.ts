import { errorText } from '../shared/text';
import { BrowserWindow, protocol, session } from 'electron';
import { clock } from '../shared/time';
import type { VideoInfo, VideoOpener } from './forensics/video';
import { MEDIA_SCHEME, mimeOf } from './media';
import { SPEECH_SCHEME } from './speech';
import { MEANING_SCHEME } from './meaningEmbed';

/**
 * Still pictures from videos, decoded by the video decoder that ships inside
 * the app. Each video is opened in a hidden, sandboxed page that has no network
 * access and can load nothing except the one file handed to it.
 */

const SCHEME = 'evidence-video';
const ORIGIN = `${SCHEME}://frames`;
const TIMEOUT_MS = 120_000;

/** Must run before the app is ready. */
export function registerFrameScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
    // The review screen's player (see media.ts). Schemes can only be declared once, so it is declared here too.
    // The hidden page that writes out speech (see speech.ts).
    { scheme: SPEECH_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
    // The hidden page that turns passages into vectors for search by meaning (see meaningEmbed.ts).
    { scheme: MEANING_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true },
    },
  ]);
}

// Runs inside the hidden page.
const PAGE_SCRIPT = `
const seek = (v, t) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('The video did not respond when moved to ' + t + ' seconds.')), 15000);
  v.onseeked = () => { clearTimeout(timer); resolve(); };
  v.onerror = () => { clearTimeout(timer); reject(new Error('The video could not be decoded at ' + t + ' seconds.')); };
  v.currentTime = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.04));
});
window.openVideo = async (url) => {
  const blob = await (await fetch(url)).blob();
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  await new Promise((resolve, reject) => {
    v.onloadeddata = resolve;
    v.onerror = () => reject(new Error((v.error && v.error.message) || 'unsupported format'));
    v.src = URL.createObjectURL(blob);
  });
  if (!v.videoWidth) throw new Error('no video track');
  window.video = v;
  return { duration: Number.isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight };
};
window.grabFrames = async (times, maxSide) => {
  const v = window.video;
  const scale = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(v.videoWidth * scale);
  canvas.height = Math.round(v.videoHeight * scale);
  const g = canvas.getContext('2d');
  const out = [];
  for (const t of times) {
    await seek(v, t);
    g.drawImage(v, 0, 0, canvas.width, canvas.height);
    out.push(canvas.toDataURL('image/jpeg', 0.9));
  }
  return out;
};
window.grabSheet = async (times, labels) => {
  const v = window.video;
  const cols = Math.min(4, Math.ceil(Math.sqrt(times.length)));
  const rows = Math.ceil(times.length / cols);
  const tileW = Math.floor(1560 / cols);
  const tileH = Math.round(tileW * v.videoHeight / v.videoWidth);
  const bar = 26;
  const canvas = document.createElement('canvas');
  canvas.width = cols * tileW;
  canvas.height = rows * (tileH + bar);
  const g = canvas.getContext('2d');
  g.fillStyle = '#111';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = '600 17px system-ui, sans-serif';
  g.textBaseline = 'middle';
  for (let i = 0; i < times.length; i++) {
    await seek(v, times[i]);
    const x = (i % cols) * tileW, y = Math.floor(i / cols) * (tileH + bar);
    g.drawImage(v, x, y + bar, tileW, tileH);
    g.fillStyle = '#fff';
    g.fillText(labels[i], x + 8, y + bar / 2);
  }
  return canvas.toDataURL('image/jpeg', 0.88);
};
`;

const PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; connect-src ${ORIGIN}; media-src blob:"><script>${PAGE_SCRIPT}</script>`;

const fromDataUrl = (url: string) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');

export function createVideoOpener(): VideoOpener {
  const pending = new Map<string, { bytes: Buffer; type: string }>();
  let ready = false;
  let counter = 0;

  const prepare = () => {
    const ses = session.fromPartition('video-frames');
    if (ready) return ses;
    ready = true;
    ses.protocol.handle(SCHEME, (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
      const item = pending.get(url.pathname.slice(1));
      if (!item) return new Response('not found', { status: 404 });
      return new Response(new Uint8Array(item.bytes), { headers: { 'content-type': item.type } });
    });
    // The page gets the one file it was opened for and nothing from the network.
    ses.webRequest.onBeforeRequest((details, done) => {
      done({ cancel: !/^(evidence-video|blob|data|devtools):/.test(details.url) });
    });
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    return ses;
  };

  return async (bytes, fileName) => {
    const token = `v${++counter}`;
    pending.set(token, { bytes, type: mimeOf(fileName) });
    const win = new BrowserWindow({
      show: false,
      width: 640,
      height: 480,
      webPreferences: {
        session: prepare(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      pending.delete(token);
      if (!win.isDestroyed()) win.destroy();
    };
    const run = <T>(code: string): Promise<T> => {
      let timer: NodeJS.Timeout;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Decoding the video took too long.')), TIMEOUT_MS);
      });
      return Promise.race([win.webContents.executeJavaScript(code, true) as Promise<T>, timeout]).finally(() =>
        clearTimeout(timer),
      );
    };
    try {
      await win.loadURL(`${ORIGIN}/`);
      const info = await run<VideoInfo>(`openVideo(${JSON.stringify(`${ORIGIN}/${token}`)})`);
      // The page now holds its own copy of the bytes.
      pending.delete(token);
      return {
        info,
        frames: async (times, maxSide) => {
          const urls = await run<string[]>(`grabFrames(${JSON.stringify(times)}, ${Number(maxSide)})`);
          return urls.map((url, i) => ({ time: times[i], jpeg: fromDataUrl(url) }));
        },
        sheet: async (times) =>
          fromDataUrl(await run<string>(`grabSheet(${JSON.stringify(times)}, ${JSON.stringify(times.map(clock))})`)),
        close,
      };
    } catch (err) {
      close();
      const reason = errorText(err)
        .replace(/^Error invoking remote method.*?: /, '')
        .replace(/^Script failed to execute.*?: /, '');
      throw new Error(
        `This video could not be decoded on this computer (${reason}). MP4, MOV and WebM files using H.264, VP8, VP9 or AV1 are supported; ` +
          'other encodings (for example some HEVC or AVI files) are not. inspect_metadata still works on it.',
        { cause: err },
      );
    }
  };
}
