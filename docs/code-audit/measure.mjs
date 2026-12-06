// Resolves TypeScript from the working directory, so the script can live in the repo
// while running against a scratch dir with typescript@5/6 installed (see docs/code-audit.md).
import { createRequire } from 'node:module';
const ts = createRequire(process.cwd() + '/')('typescript');
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.argv[2];
const OUT = process.argv[3] || '.';
const DIRS = ['src', 'server', 'site', 'scripts', 'tests', 'build'];
const EXT = /\.(ts|tsx|js|mjs|cjs)$/;

function walkFiles(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'out' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, acc);
    else if (EXT.test(e.name)) acc.push(p);
  }
  return acc;
}

const files = [];
for (const d of DIRS) {
  const p = path.join(ROOT, d);
  if (fs.existsSync(p)) walkFiles(p, files);
}
// root config files
for (const e of fs.readdirSync(ROOT)) {
  if (EXT.test(e) && fs.statSync(path.join(ROOT, e)).isFile()) files.push(path.join(ROOT, e));
}

function commentRangesFromAst(sf) {
  const text = sf.text;
  const seen = new Map();
  function add(ranges) {
    if (!ranges) return;
    for (const r of ranges) {
      if (!seen.has(r.pos)) seen.set(r.pos, [r.pos, r.end, r.kind === ts.SyntaxKind.SingleLineCommentTrivia ? 'line' : 'block']);
    }
  }
  function visit(node) {
    add(ts.getLeadingCommentRanges(text, node.pos));
    add(ts.getTrailingCommentRanges(text, node.end));
    ts.forEachChild(node, visit);
  }
  visit(sf);
  // also comments at very end of file
  add(ts.getLeadingCommentRanges(text, sf.end));
  return [...seen.values()].sort((a, b) => a[0] - b[0]);
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}
function lineOf(starts, pos) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
  return lo; // 0-based
}

const FUNC_KINDS = new Set([
  ts.SyntaxKind.FunctionDeclaration, ts.SyntaxKind.FunctionExpression, ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration, ts.SyntaxKind.Constructor, ts.SyntaxKind.GetAccessor, ts.SyntaxKind.SetAccessor,
]);

function funcName(node) {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  const p = node.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p)) return p.name.getText();
  if (p && ts.isPropertyDeclaration(p)) return p.name.getText();
  if (p && ts.isBinaryExpression(p)) return p.left.getText();
  if (p && ts.isCallExpression(p)) {
    const callee = p.expression.getText();
    const idx = p.arguments.indexOf(node);
    return `${callee}(arg${idx})`;
  }
  if (p && ts.isReturnStatement(p)) return '<returned fn>';
  if (p && ts.isJsxExpression(p)) return '<jsx inline fn>';
  return '<anonymous>';
}

function enclosingTypeName(node) {
  let p = node.parent;
  while (p) {
    if ((ts.isClassDeclaration(p) || ts.isClassExpression(p)) && p.name) return p.name.text;
    if (ts.isObjectLiteralExpression(p)) {
      const pp = p.parent;
      if (pp && ts.isVariableDeclaration(pp) && ts.isIdentifier(pp.name)) return pp.name.text + '.';
    }
    p = p.parent;
  }
  return '';
}

const NEST_KINDS = new Set([
  ts.SyntaxKind.IfStatement, ts.SyntaxKind.ForStatement, ts.SyntaxKind.ForInStatement, ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement, ts.SyntaxKind.DoStatement, ts.SyntaxKind.SwitchStatement, ts.SyntaxKind.TryStatement,
  ts.SyntaxKind.CatchClause, ts.SyntaxKind.Block, ts.SyntaxKind.WithStatement,
]);
const DECISION_KINDS = new Set([
  ts.SyntaxKind.IfStatement, ts.SyntaxKind.ConditionalExpression, ts.SyntaxKind.CaseClause, ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.ForStatement, ts.SyntaxKind.ForInStatement, ts.SyntaxKind.ForOfStatement, ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
]);

function analyzeBody(fn) {
  let maxNest = 0, complexity = 1, jsxCount = 0, awaits = 0, returns = 0, throws = 0;
  const body = fn.body;
  if (!body) return { maxNest, complexity, jsxCount, awaits, returns, throws };
  function visit(node, depth) {
    if (node !== body && FUNC_KINDS.has(node.kind)) {
      // nested function: count its existence as nesting, don't descend for complexity
      maxNest = Math.max(maxNest, depth + 1);
      return;
    }
    let d = depth;
    if (node !== body && NEST_KINDS.has(node.kind)) { d = depth + 1; maxNest = Math.max(maxNest, d); }
    if (DECISION_KINDS.has(node.kind)) complexity++;
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) complexity++;
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) jsxCount++;
    if (ts.isAwaitExpression(node)) awaits++;
    if (ts.isReturnStatement(node)) returns++;
    if (ts.isThrowStatement(node)) throws++;
    ts.forEachChild(node, (c) => visit(c, d));
  }
  visit(body, 0);
  return { maxNest, complexity, jsxCount, awaits, returns, throws };
}

const results = [];
const dupMap = new Map(); // hash -> [{file, line, snippet}]

for (const file of files) {
  const rel = path.relative(ROOT, file);
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const starts = lineStarts(text);
  const langVariant = /\.tsx$/.test(file) ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard;
  let sf;
  try {
    sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  } catch (e) {
    results.push({ file: rel, error: String(e) });
    continue;
  }
  const parseDiags = (sf.parseDiagnostics || []).length;
  const crs = commentRangesFromAst(sf);
  // comment lines & words
  const commentLineSet = new Set();
  const pureCommentLineSet = new Set();
  let commentWords = 0, jsdocCount = 0, blockCount = 0, lineCount = 0;
  const codeMask = Buffer.from(text); // we'll blank out comments to find pure-comment lines
  const blanked = text.split('');
  for (const [s, e, kind] of crs) {
    if (kind === 'line') lineCount++; else { blockCount++; if (text[s + 2] === '*' && text[s + 3] !== '/') jsdocCount++; }
    const l1 = lineOf(starts, s), l2 = lineOf(starts, Math.max(s, e - 1));
    for (let l = l1; l <= l2; l++) commentLineSet.add(l);
    const words = text.slice(s, e).replace(/[/*]/g, ' ').split(/\s+/).filter(Boolean).length;
    commentWords += words;
    for (let i = s; i < e; i++) if (blanked[i] !== '\n') blanked[i] = ' ';
  }
  const blankedLines = blanked.join('').split('\n');
  for (const l of commentLineSet) if (!blankedLines[l] || !blankedLines[l].trim()) pureCommentLineSet.add(l);

  // functions
  const funcs = [];
  function visit(node) {
    if (FUNC_KINDS.has(node.kind)) {
      const startLine = lineOf(starts, node.getStart(sf)) + 1;
      const endLine = lineOf(starts, node.end) + 1;
      const bodyStats = analyzeBody(node);
      const exported = !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) ||
        (node.parent && ts.isVariableStatement(node.parent) && !!(ts.getCombinedModifierFlags(node.parent) & ts.ModifierFlags.Export));
      funcs.push({
        name: (enclosingTypeName(node) ? enclosingTypeName(node) + '#' : '') + funcName(node),
        start: startLine, end: endLine, lines: endLine - startLine + 1,
        exported, kind: ts.SyntaxKind[node.kind], ...bodyStats,
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  // top-level stats
  let topLevelStatements = 0, exportsCount = 0, importsCount = 0;
  for (const st of sf.statements) {
    topLevelStatements++;
    if (ts.isImportDeclaration(st)) importsCount++;
    if (ts.getCombinedModifierFlags(st) & ts.ModifierFlags.Export) exportsCount++;
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) { /* count names */ }
    }
  }
  // long lines
  let longLines = 0, maxLineLen = 0;
  for (const l of lines) { if (l.length > 120) longLines++; if (l.length > maxLineLen) maxLineLen = l.length; }

  const nonBlank = lines.filter((l) => l.trim()).length;
  const commentLines = commentLineSet.size;
  const codeLines = nonBlank - pureCommentLineSet.size;

  results.push({
    file: rel, totalLines: lines.length, nonBlank, codeLines, parseDiags,
    commentLines, pureCommentLines: pureCommentLineSet.size,
    commentPct: nonBlank ? Math.round((commentLines / nonBlank) * 100) : 0,
    commentWords, jsdocCount, blockComments: blockCount, lineComments: lineCount,
    funcs, funcCount: funcs.length,
    topLevelStatements, exportsCount, importsCount,
    longLines, maxLineLen,
  });

  // duplication windows: strip comments, normalize, keep meaningful lines
  const kept = [];
  for (let i = 0; i < blankedLines.length; i++) {
    const norm = blankedLines[i].replace(/\s+/g, ' ').trim();
    if (norm.length >= 20 && !/^[}\]);,>]+$/.test(norm) && !/^import /.test(norm) && !/^export \{/.test(norm)) {
      kept.push({ line: i + 1, norm });
    }
  }
  const W = 5;
  for (let i = 0; i + W <= kept.length; i++) {
    const win = kept.slice(i, i + W);
    // require original lines roughly contiguous (gap <= 3 lines each) to avoid false positives
    let ok = true;
    for (let j = 1; j < W; j++) if (win[j].line - win[j - 1].line > 4) { ok = false; break; }
    if (!ok) continue;
    const key = crypto.createHash('sha1').update(win.map((w) => w.norm).join('\n')).digest('hex').slice(0, 16);
    if (!dupMap.has(key)) dupMap.set(key, { snippet: win.map((w) => w.norm).join(' ⏎ ').slice(0, 200), hits: [] });
    dupMap.get(key).hits.push({ file: rel, line: win[0].line });
  }
}

// collapse overlapping dup windows: group hits by identical file set proximity
const dupClusters = [];
const usedHits = new Set();
const entries = [...dupMap.values()].filter((d) => d.hits.length >= 2);
// merge windows that start within 4 lines of each other in same files
entries.sort((a, b) => b.hits.length - a.hits.length);
for (const e of entries) {
  const sig = e.hits.map((h) => `${h.file}`).sort().join('|');
  const existing = dupClusters.find((c) => c.sig === sig && Math.abs(c.firstLine - e.hits[0].line) <= 4 && c.files[0] === e.hits[0].file);
  if (existing) { existing.windows++; continue; }
  dupClusters.push({ sig, files: [...new Set(e.hits.map((h) => h.file))], firstLine: e.hits[0].line, hits: e.hits, snippet: e.snippet, windows: 1 });
}
dupClusters.sort((a, b) => b.hits.length - a.hits.length || b.windows - a.windows);

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify({ results, dupClusters: dupClusters.slice(0, 200) }, null, 1));

// ---- summary ----
const byDir = {};
for (const r of results) {
  if (r.error) continue;
  const dir = r.file.includes('/') ? r.file.split('/').slice(0, r.file.startsWith('src/') || r.file.startsWith('server/') || r.file.startsWith('site/') ? 2 : 1).join('/') : '(root)';
  byDir[dir] ||= { files: 0, lines: 0, code: 0, comment: 0, commentWords: 0, funcs: 0, longFuncs: 0 };
  const d = byDir[dir];
  d.files++; d.lines += r.totalLines; d.code += r.codeLines; d.comment += r.commentLines; d.commentWords += r.commentWords; d.funcs += r.funcCount;
  d.longFuncs += r.funcs.filter((f) => f.lines >= 100).length;
}
const allFuncs = results.flatMap((r) => (r.funcs || []).map((f) => ({ ...f, file: r.file })));
const summary = {
  totals: {
    files: results.length,
    lines: results.reduce((a, r) => a + (r.totalLines || 0), 0),
    commentWords: results.reduce((a, r) => a + (r.commentWords || 0), 0),
    functions: allFuncs.length,
    funcsOver60: allFuncs.filter((f) => f.lines >= 60).length,
    funcsOver100: allFuncs.filter((f) => f.lines >= 100).length,
    funcsOver200: allFuncs.filter((f) => f.lines >= 200).length,
    funcsOver400: allFuncs.filter((f) => f.lines >= 400).length,
    filesOver500: results.filter((r) => r.totalLines >= 500).length,
    filesOver1000: results.filter((r) => r.totalLines >= 1000).length,
  },
  byDir,
  topFiles: results.filter((r) => !r.error).sort((a, b) => b.totalLines - a.totalLines).slice(0, 45)
    .map((r) => ({ file: r.file, lines: r.totalLines, commentPct: r.commentPct, commentWords: r.commentWords, funcs: r.funcCount, exports: r.exportsCount, longLines: r.longLines, maxLine: r.maxLineLen })),
  topFuncsByLength: allFuncs.sort((a, b) => b.lines - a.lines).slice(0, 70)
    .map((f) => ({ file: f.file, name: f.name, lines: f.lines, start: f.start, nest: f.maxNest, cx: f.complexity, jsx: f.jsxCount })),
  topFuncsByComplexity: [...allFuncs].sort((a, b) => b.complexity - a.complexity).slice(0, 50)
    .map((f) => ({ file: f.file, name: f.name, lines: f.lines, start: f.start, nest: f.maxNest, cx: f.complexity })),
  topFuncsByNesting: [...allFuncs].sort((a, b) => b.maxNest - a.maxNest).slice(0, 40)
    .map((f) => ({ file: f.file, name: f.name, lines: f.lines, start: f.start, nest: f.maxNest, cx: f.complexity })),
  topCommentFiles: results.filter((r) => !r.error).sort((a, b) => b.commentWords - a.commentWords).slice(0, 40)
    .map((r) => ({ file: r.file, lines: r.totalLines, commentPct: r.commentPct, commentWords: r.commentWords, jsdoc: r.jsdocCount, block: r.blockComments, line: r.lineComments })),
  topCommentPct: results.filter((r) => !r.error && r.nonBlank > 100).sort((a, b) => b.commentPct - a.commentPct).slice(0, 30)
    .map((r) => ({ file: r.file, lines: r.totalLines, commentPct: r.commentPct, commentWords: r.commentWords })),
  dupClusters: dupClusters.slice(0, 40).map((c) => ({ files: c.files, hits: c.hits.length, windows: c.windows, snippet: c.snippet, at: c.hits.slice(0, 6) })),
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary.totals, null, 1));
console.log('--- byDir ---');
for (const [k, v] of Object.entries(byDir).sort((a, b) => b[1].lines - a[1].lines)) {
  console.log(`${k.padEnd(28)} files=${String(v.files).padStart(3)} lines=${String(v.lines).padStart(6)} comment%=${String(Math.round((v.comment / (v.code + v.comment)) * 100)).padStart(2)} commentWords=${String(v.commentWords).padStart(6)} funcs>=100L=${v.longFuncs}`);
}
