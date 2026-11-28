import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

// The manual is published straight from docs/manual, so it changes with the app.
const manual = defineCollection({
  loader: glob({ pattern: '*.md', base: '../docs/manual' }),
});

export const collections = { manual };
