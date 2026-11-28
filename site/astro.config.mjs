import { defineConfig } from 'astro/config';
import { remarkManual } from './src/lib/remark-manual.mjs';

export default defineConfig({
  site: 'https://citeseal.org',
  markdown: {
    remarkPlugins: [remarkManual],
    shikiConfig: { theme: 'github-light' },
  },
  // The manual and the screenshots live in ../docs and are read from there.
  vite: { server: { fs: { allow: ['..'] } } },
});
