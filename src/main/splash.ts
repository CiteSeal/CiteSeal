import { app, BrowserWindow } from 'electron';
import { QUOTE_TAIL, SEAL_PATH } from '../shared/brand';

/**
 * The window shown from the moment the app is launched until its main window
 * has something to show. One page, no scripts, nothing loaded from anywhere:
 * the mark is pressed onto the page once, the way a seal is, and then it waits.
 */

const quote = (x: number) =>
  `<g transform="translate(${x} 20.5) scale(1.5)"><circle cx="5" cy="11" r="5"/><path d="${QUOTE_TAIL}"/></g>`;

export const splashPage = (version: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>CiteSeal</title>
<style>
  :root {
    color-scheme: light dark;
    --paper: #f6f5f2; --ink: #1d1c1a; --quiet: #5f5c55; --brand: #1f3a5f; --rule: #dcdad3;
    --ease: cubic-bezier(.16, 1, .3, 1);
  }
  @media (prefers-color-scheme: dark) {
    :root { --paper: #1b1b1a; --ink: #ecebe6; --quiet: #a5a299; --brand: #86aee0; --rule: #383733; }
  }
  * { box-sizing: border-box; margin: 0; }
  html, body { height: 100%; }
  body {
    display: grid; grid-template-rows: 1fr auto; background: var(--paper); color: var(--ink);
    font: 13px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
    -webkit-user-select: none; user-select: none; cursor: default; overflow: hidden;
    -webkit-app-region: drag;
  }
  main { display: grid; justify-items: center; align-content: center; gap: 22px; padding: 30px 40px 0; }

  /* The seal comes down onto the page: a little large and soft, then sharp and still. */
  .seal { width: 104px; height: 104px; position: relative; }
  .seal svg { display: block; width: 100%; height: 100%; overflow: visible; }
  .seal .disc { fill: var(--brand); transform-origin: 32px 32px; animation: press .62s var(--ease) both; }
  .seal .ring { fill: none; stroke: var(--paper); stroke-width: 1.6; opacity: .55; }
  .seal .marks { fill: var(--paper); }
  .seal .cut { transform-origin: 32px 32px; animation: cut .5s var(--ease) .16s both; }
  /* What a press leaves behind: an impression that spreads out and is gone. */
  .seal::after {
    content: ''; position: absolute; inset: 2px; border-radius: 50%; border: 1.5px solid var(--brand);
    opacity: 0; animation: impression .9s var(--ease) .3s both;
  }
  @keyframes press {
    from { transform: scale(1.22) rotate(-9deg); opacity: 0; filter: blur(6px); }
    to { transform: none; opacity: 1; filter: none; }
  }
  @keyframes cut { from { opacity: 0; transform: scale(.86); } to { opacity: 1; transform: none; } }
  @keyframes impression { from { opacity: .5; transform: scale(.96); } to { opacity: 0; transform: scale(1.34); } }

  .name { text-align: center; animation: settle .6s var(--ease) .28s both; }
  h1 {
    font: 400 34px/1 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif;
    letter-spacing: -.012em;
  }
  h1 b { font-weight: 700; color: var(--brand); }
  .line { margin-top: 9px; color: var(--quiet); font-size: 13.5px; }
  @keyframes settle { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }

  footer {
    display: flex; justify-content: space-between; align-items: center; gap: 16px;
    padding: 13px 20px 15px; border-top: 1px solid var(--rule); color: var(--quiet); font-size: 12px;
    animation: settle .6s var(--ease) .4s both;
  }
  .status { display: flex; align-items: center; gap: 8px; }
  /* Three marks of the chain being checked, one after another, for as long as it takes. */
  .links { display: flex; gap: 4px; }
  .links i { width: 5px; height: 5px; border-radius: 50%; background: var(--brand); opacity: .25; animation: link 1.2s ease-in-out infinite; }
  .links i:nth-child(2) { animation-delay: .18s; }
  .links i:nth-child(3) { animation-delay: .36s; }
  @keyframes link { 0%, 60%, 100% { opacity: .25; } 30% { opacity: 1; } }
  .version { font-variant-numeric: tabular-nums; }

  @media (prefers-reduced-motion: reduce) {
    .seal .disc, .seal .cut, .seal::after, .name, footer, .links i { animation: none; }
    .seal::after { display: none; }
    .links i { opacity: .6; }
  }
</style>
<main>
  <div class="seal" role="img" aria-label="CiteSeal">
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <path class="disc" d="${SEAL_PATH}"/>
      <g class="cut"><circle class="ring" cx="32" cy="32" r="22.5"/><g class="marks">${quote(15.95)}${quote(33.95)}</g></g>
    </svg>
  </div>
  <div class="name">
    <h1>Cite<b>Seal</b></h1>
    <p class="line">Every finding quotes its source.</p>
  </div>
</main>
<footer>
  <span class="status"><span class="links" aria-hidden="true"><i></i><i></i><i></i></span>Opening your workspace</span>
  <span class="version">Version ${version}</span>
</footer>
</html>`;

/** Long enough for the mark to land; the app is not held up beyond that. */
const SHOWN_AT_LEAST_MS = 900;

export interface Splash {
  /** Close the splash once it has been up long enough, then run `then`. */
  finish(then: () => void): void;
}

export function showSplash(): Splash {
  const started = Date.now();
  const splash = new BrowserWindow({
    width: 440,
    height: 320,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    center: true,
    skipTaskbar: true,
    title: 'CiteSeal',
    backgroundColor: '#1b1b1a',
    roundedCorners: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  });
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  splash.webContents.on('will-navigate', (event) => event.preventDefault());
  // Shown only once it has painted, so the first thing seen is the page and not a blank window.
  splash.once('ready-to-show', () => {
    if (!splash.isDestroyed()) splash.show();
  });
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashPage(app.getVersion()))}`);
  return {
    finish(then) {
      const wait = Math.max(0, SHOWN_AT_LEAST_MS - (Date.now() - started));
      setTimeout(() => {
        then();
        if (!splash.isDestroyed()) splash.destroy();
      }, wait);
    },
  };
}
