import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

// The dev server needs inline scripts and a websocket for hot reload; the packaged page does not get them.
const devCsp: Plugin = {
  name: 'dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) =>
    html.replace(
      "script-src 'self' 'wasm-unsafe-eval'",
      "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'; connect-src 'self' ws:",
    ),
};

// The PDF viewer fetches these at run time, by name, from a folder: the decoders for scanned pages
// (CCITT fax, JBIG2, JPEG 2000), and the character maps, fonts and colour profiles a PDF may leave
// out. Without them such pages draw blank. They are served as they are, under pdfjs/.
const pdfRoot = path.resolve('node_modules/pdfjs-dist');
const PDF_FOLDERS = ['wasm', 'cmaps', 'standard_fonts', 'iccs'];
const pdfAssets: Plugin = {
  name: 'pdf-assets',
  configureServer(server) {
    server.middlewares.use('/pdfjs', (req, res, next) => {
      const rel = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\/+/, '');
      const file = path.join(pdfRoot, rel);
      if (
        !PDF_FOLDERS.includes(rel.split('/')[0]) ||
        !file.startsWith(pdfRoot + path.sep) ||
        !fs.existsSync(file) ||
        !fs.statSync(file).isFile()
      )
        return next();
      res.setHeader(
        'Content-Type',
        file.endsWith('.wasm')
          ? 'application/wasm'
          : file.endsWith('.js')
            ? 'text/javascript'
            : 'application/octet-stream',
      );
      fs.createReadStream(file).pipe(res);
    });
  },
  generateBundle() {
    for (const folder of PDF_FOLDERS) {
      for (const name of fs.readdirSync(path.join(pdfRoot, folder))) {
        this.emitFile({
          type: 'asset',
          fileName: `pdfjs/${folder}/${name}`,
          source: fs.readFileSync(path.join(pdfRoot, folder, name)),
        });
      }
    }
  },
};

export default defineConfig({
  // unpdf is ESM-only, so it is bundled into the CommonJS main build instead of required at runtime.
  // The engine (src/main/engine) is the app's backend and runs as a process of its own, so it is built beside index.js.
  main: {
    build: {
      externalizeDeps: { exclude: ['unpdf'] },
      rollupOptions: { input: { index: 'src/main/index.ts', engine: 'src/main/engine/index.ts' } },
    },
  },
  preload: {},
  // electron-vite leaves the screens' code unminified by default: minified, the renderer's JavaScript is about half the
  // size and its CSS a third smaller, which the window parses at every start. Nothing reads a function's name at run time.
  renderer: { build: { minify: true }, plugins: [react(), devCsp, pdfAssets] },
});
