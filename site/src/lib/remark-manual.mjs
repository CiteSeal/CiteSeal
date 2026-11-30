// Rewrites links in docs/manual so they work on the website:
// "02-ai-models.md#x" becomes "/manual/ai-models/#x", and links that point
// outside the manual (the repository README) become plain text.
//
// Videos live in docs/screens beside the screenshots. In the manual a video is written as its poster
// picture linking to the file, which GitHub can show. Here that becomes a player, and any other link to
// a video points at the copy the site publishes under /manual/media/ (see manualMedia in astro.config.mjs).
export const MEDIA_PATH = '/manual/media/';
const VIDEO = /^\.\.\/screens\/([\w.-]+\.(?:mp4|webm))$/i;
const POSTER = /^\.\.\/screens\/([\w.-]+\.(?:jpe?g|png))$/i;

export function chapterSlug(id) {
  return id.replace(/\.md$/i, '').replace(/^\d+-/, '');
}

const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The file names of the videos the manual links to, and of their posters, so the site can publish them. */
export function mediaFiles(markdown) {
  const names = new Set();
  for (const m of markdown.matchAll(/\]\(\.\.\/screens\/([\w.-]+\.(?:mp4|webm))\)/gi)) names.add(m[1]);
  for (const m of markdown.matchAll(/\[!\[[^\]]*\]\(\.\.\/screens\/([\w.-]+\.(?:jpe?g|png))\)\]\(\.\.\/screens\/[\w.-]+\.(?:mp4|webm)\)/gi)) names.add(m[1]);
  return [...names];
}

export function remarkManual() {
  return (tree, file) => {
    if (!/docs[\\/]manual[\\/]/.test(file.path ?? '')) return;
    const walk = (node) => {
      if (!node.children) return;
      node.children = node.children.flatMap((child) => {
        const video = child.type === 'link' ? VIDEO.exec(child.url) : null;
        if (video) {
          const only = child.children.length === 1 ? child.children[0] : null;
          const poster = only?.type === 'image' ? POSTER.exec(only.url) : null;
          if (poster) {
            const type = video[1].toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';
            return [{
              type: 'html',
              value: `<figure class="video"><video controls preload="none" playsinline poster="${MEDIA_PATH}${poster[1]}" aria-label="${attr(only.alt ?? '')}">` +
                `<source src="${MEDIA_PATH}${video[1]}" type="${type}"><a href="${MEDIA_PATH}${video[1]}">${attr(only.alt || 'Watch the video')}</a></video></figure>`,
            }];
          }
          child.url = MEDIA_PATH + video[1];
          walk(child);
          return [child];
        }
        walk(child);
        if (child.type !== 'link' || /^(https?:|mailto:|#|\/)/.test(child.url)) return [child];
        const m = child.url.match(/^(\d+-[\w-]+)\.md(#.*)?$/);
        if (m) {
          child.url = `/manual/${chapterSlug(m[1])}/${m[2] ?? ''}`;
          return [child];
        }
        const index = child.url.match(/^README\.md(#.*)?$/i);
        if (index) {
          child.url = `/manual/${index[1] ?? ''}`;
          return [child];
        }
        return child.children;
      });
    };
    walk(tree);
    // A player written on a line of its own is a paragraph holding only that player: it stands alone instead.
    const unwrap = (node) => {
      if (!node.children) return;
      node.children = node.children.map((c) => (c.type === 'paragraph' && c.children.length === 1 && c.children[0].type === 'html' && c.children[0].value.startsWith('<figure class="video">') ? c.children[0] : c));
      node.children.forEach(unwrap);
    };
    unwrap(tree);
  };
}
