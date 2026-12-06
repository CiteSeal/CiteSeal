import fs from 'node:fs';
const file = process.argv[2];
const text = fs.readFileSync(file, 'utf8');
const lines = text.split('\n');
// strip comments
const commentRe = /\/\*[\s\S]*?\*\//g;
let commentWords = 0, commentLines = 0;
let m;
while ((m = commentRe.exec(text))) {
  commentWords += m[0].replace(/[/*]/g, ' ').split(/\s+/).filter(Boolean).length;
  commentLines += m[0].split('\n').length;
}
const css = text.replace(commentRe, '');
// crude block parse
const rules = [];
const re = /([^{}]+)\{([^{}]*)\}/g;
while ((m = re.exec(css))) {
  const sel = m[1].trim().replace(/\s+/g, ' ');
  const body = m[2];
  const decls = body.split(';').filter((d) => d.trim()).length;
  const startLine = css.slice(0, m.index).split('\n').length;
  rules.push({ sel, decls, startLine, bodyLen: body.length });
}
const media = (css.match(/@media[^{]*/g) || []).map((s) => s.trim());
const keyframes = (css.match(/@keyframes[^{]*/g) || []).length;
const important = (css.match(/!important/g) || []).length;
const selCount = {};
for (const r of rules) selCount[r.sel] = (selCount[r.sel] || 0) + 1;
const dups = Object.entries(selCount).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
const vars = (css.match(/--[a-z0-9-]+\s*:/gi) || []).length;
const varUses = (css.match(/var\(--/g) || []).length;
const zIndexes = [...css.matchAll(/z-index\s*:\s*([^;]+);/g)].map((x) => x[1].trim());
const colors = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((x) => x[0].toLowerCase());
const colorCount = {};
for (const c of colors) colorCount[c] = (colorCount[c] || 0) + 1;
const hexColors = Object.entries(colorCount).sort((a, b) => b[1] - a[1]);
console.log(JSON.stringify({
  file, totalLines: lines.length, commentLines, commentWords,
  rules: rules.length, mediaQueries: media.length, mediaUnique: [...new Set(media)].length,
  keyframes, important, cssVarsDefined: vars, cssVarUses: varUses,
  duplicateSelectors: dups.slice(0, 25),
  biggestRules: rules.sort((a, b) => b.decls - a.decls).slice(0, 15).map((r) => ({ sel: r.sel.slice(0, 90), decls: r.decls, line: r.startLine })),
  zIndexes: zIndexes.sort((a, b) => parseFloat(a) - parseFloat(b)),
  distinctHexColors: hexColors.length, topHex: hexColors.slice(0, 15),
  mediaList: [...new Set(media)].slice(0, 40),
}, null, 1));
