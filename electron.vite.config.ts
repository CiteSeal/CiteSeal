import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

// The dev server needs inline scripts and a websocket for hot reload; the packaged page does not get them.
const devCsp: Plugin = {
  name: 'dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) =>
    html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'; connect-src 'self' ws:"),
};

export default defineConfig({
  // unpdf is ESM-only, so it is bundled into the CommonJS main build instead of required at runtime.
  main: { build: { externalizeDeps: { exclude: ['unpdf'] } } },
  preload: {},
  renderer: { plugins: [react(), devCsp] },
});
