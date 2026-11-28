// Rewrites links in docs/manual so they work on the website:
// "02-ai-models.md#x" becomes "/manual/ai-models/#x", and links that point
// outside the manual (the repository README) become plain text.
export function chapterSlug(id) {
  return id.replace(/\.md$/i, '').replace(/^\d+-/, '');
}

export function remarkManual() {
  return (tree, file) => {
    if (!/docs[\\/]manual[\\/]/.test(file.path ?? '')) return;
    const walk = (node) => {
      if (!node.children) return;
      node.children = node.children.flatMap((child) => {
        walk(child);
        if (child.type !== 'link' || /^(https?:|mailto:|#|\/)/.test(child.url)) return [child];
        const m = child.url.match(/^(\d+-[\w-]+)\.md(#.*)?$/);
        if (m) {
          child.url = `/manual/${chapterSlug(m[1])}/${m[2] ?? ''}`;
          return [child];
        }
        if (/^README\.md/i.test(child.url)) {
          child.url = '/manual/';
          return [child];
        }
        return child.children;
      });
    };
    walk(tree);
  };
}
