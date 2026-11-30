import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'astro/config';
import { MEDIA_PATH, mediaFiles, remarkManual } from './src/lib/remark-manual.mjs';

const MANUAL = path.resolve('../docs/manual');
const SCREENS = path.resolve('../docs/screens');
/** Every video the manual links to, with its poster, as a file name in docs/screens. */
const manualMedia = () => [...new Set(fs.readdirSync(MANUAL).filter((f) => f.endsWith('.md'))
  .flatMap((f) => mediaFiles(fs.readFileSync(path.join(MANUAL, f), 'utf8'))))];

/**
 * Publishes the manual's videos and their posters under /manual/media/, as they are. Astro handles the
 * screenshots itself; it has no use for a video, so these are copied across and served while editing.
 */
const manualMediaFiles = {
  name: 'manual-media',
  hooks: {
    'astro:server:setup': ({ server }) => {
      server.middlewares.use(MEDIA_PATH, (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\/+/, '');
        if (!manualMedia().includes(name)) return next();
        const file = path.join(SCREENS, name);
        const size = fs.statSync(file).size;
        const type = name.endsWith('.mp4') ? 'video/mp4' : name.endsWith('.webm') ? 'video/webm' : name.endsWith('.png') ? 'image/png' : 'image/jpeg';
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        res.setHeader('Content-Type', type);
        res.setHeader('Accept-Ranges', 'bytes');
        if (!range) {
          res.setHeader('Content-Length', size);
          return fs.createReadStream(file).pipe(res);
        }
        const start = range[1] ? Number(range[1]) : size - Number(range[2]);
        const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        res.setHeader('Content-Length', end - start + 1);
        fs.createReadStream(file, { start, end }).pipe(res);
      });
    },
    'astro:build:done': ({ dir }) => {
      const out = path.join(new URL(dir).pathname, MEDIA_PATH);
      fs.mkdirSync(out, { recursive: true });
      for (const name of manualMedia()) fs.copyFileSync(path.join(SCREENS, name), path.join(out, name));
    },
  },
};

export default defineConfig({
  site: 'https://citeseal.org',
  integrations: [manualMediaFiles],
  markdown: {
    remarkPlugins: [remarkManual],
    shikiConfig: { theme: 'github-light' },
  },
  // The manual and the screenshots live in ../docs and are read from there.
  vite: { server: { fs: { allow: ['..'] } } },
});
