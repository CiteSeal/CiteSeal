import path from 'node:path';

// What the readers of zipped XML packages (.xlsx, .ods, .docx) share: entities, attributes and relationship targets.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Text with its XML entities (&amp;, &#233;, &#xE9;) written out. */
export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9A-Fa-f]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) =>
    e.startsWith('#x')
      ? String.fromCodePoint(parseInt(e.slice(2), 16))
      : e.startsWith('#')
        ? String.fromCodePoint(Number(e.slice(1)))
        : ENTITIES[e],
  );

// One pattern per attribute name, kept: a large sheet asks for the same few names millions of times.
const ATTR = new Map<string, RegExp>();

/** An attribute's value as the tag writes it, entities and all; undefined when the tag has none of that name. */
export function rawAttr(tag: string, name: string): string | undefined {
  let re = ATTR.get(name);
  if (!re) ATTR.set(name, (re = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`)));
  const m = re.exec(tag);
  return m ? (m[2] ?? m[3]) : undefined;
}

/** A relationship's target as a path in the package, from the part that names it. */
export const resolveTarget = (from: string, target: string) =>
  target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(from), target));
