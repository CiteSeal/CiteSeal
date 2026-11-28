import { getCollection } from 'astro:content';
import { chapterSlug } from './remark-manual.mjs';

export async function chapters() {
  const all = await getCollection('manual');
  return all
    .filter((e) => /^\d/.test(e.id))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) => {
      const heading = (entry.body ?? '').match(/^#\s+(.+)$/m)?.[1] ?? entry.id;
      const m = heading.match(/^(\d+)\.\s+(.*)$/);
      return { entry, slug: chapterSlug(entry.id), number: m?.[1] ?? '', title: m?.[2] ?? heading };
    });
}

export async function manualIndex() {
  const all = await getCollection('manual');
  return all.find((e) => !/^\d/.test(e.id))!;
}
