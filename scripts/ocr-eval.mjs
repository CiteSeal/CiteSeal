// Developer measurement: reads the picture of scanned PDF pages with tesseract.js under many recognizer settings and
// scores each run, so the settings in src/main/forensics/ocr.ts can be tuned from numbers. Not part of the app.
//
//   node scripts/ocr-eval.mjs <pdf> --pages 1,3,169 --out <folder> [--reference <folder of page-N.txt>]
//        [--expect <json>] [--quick] [--models 4.0.0,4.0.0_best_int] [--psm 3,4,6,11,12] [--pisp 0,1]
//        [--dpi unset,eff,300] [--scale native,up] [--no-baseline] [--serial]
//
// Writes <out>/<pdf-stem>/page-N/<combo>.txt and <combo>.words.json for every run, page-N/image.png (the picture read),
// <out>/<pdf-stem>/summary.csv and prints the same as a table.
//
// The picture is the largest embedded image on the page at its native pixels, as pdfPageScan in src/main/extract.ts
// takes it (unpdf's extractImages), except that the document is opened once and shared by every page.
// Upscaling uses sharp: it is not a direct dependency of the repo (it arrives through @huggingface/transformers), and
// Electron's nativeImage is not available in a plain Node script.
//
// --expect <json>: { "<page>": ["cell", ...] } strings that must appear as whole cells/words (a string with spaces
// must appear as that run of words; "a|b" accepts either spelling). Without it, the built-in checks for the sample files named in the brief apply.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const R = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

// ---------- arguments ----------
const argv = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    if (['quick', 'no-baseline', 'serial'].includes(k)) flags[k] = true;
    else flags[k] = argv[++i];
  } else positional.push(a);
}
const pdfPath = positional[0];
if (!pdfPath || !flags.pages || !flags.out) {
  console.error(
    'usage: node scripts/ocr-eval.mjs <pdf> --pages 1,3,169 --out <folder> [--reference <folder>] [--expect <json>] [--quick]\n' +
      '       [--models 4.0.0,4.0.0_best_int] [--psm 3,4,6,11,12] [--pisp 0,1] [--dpi unset,eff,300] [--scale native,up] [--no-baseline] [--serial]',
  );
  process.exit(2);
}
const list = (v, dflt) =>
  v
    ? String(v)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : dflt;
const quick = !!flags.quick;
const pages = list(flags.pages, []).map(Number);
const models = list(flags.models, ['4.0.0', '4.0.0_best_int']);
const psms = list(flags.psm, quick ? ['3', '4', '6', '11'] : ['3', '4', '6', '11', '12']);
const pisps = list(flags.pisp, quick ? ['0'] : ['0', '1']);
const dpiModes = list(flags.dpi, quick ? ['unset'] : ['unset', 'eff', '300']);
const scales = list(flags.scale, ['native', 'up']);
const UPSCALE_BELOW = 220;
const TARGET_DPI = 300;
const stem = path
  .basename(pdfPath)
  .replace(/\.pdf$/i, '')
  .replace(/[^\w.-]+/g, '_')
  .slice(0, 60);
const outDir = path.resolve(flags.out, stem);
fs.mkdirSync(outDir, { recursive: true });

// ---------- libraries ----------
const { getDocumentProxy, extractImages } = await import('unpdf');
const { createWorker } = require('tesseract.js');
const sharp = require('sharp');
const engPkg = path.dirname(require.resolve('@tesseract.js-data/eng/package.json'));

let suspectTextLayer = null;
try {
  const f = path.join(R, 'src/main/forensics/textlayer.ts');
  if (fs.existsSync(f)) suspectTextLayer = (await import(pathToFileURL(f).href)).suspectTextLayer ?? null;
} catch {
  suspectTextLayer = null; // needs TypeScript stripping and extensionless imports resolved: n/a until it loads plainly
}

// ---------- scoring helpers ----------
const GARBLE = ['ancl', 'ttie', 'oflnsanity', 'Conections', '￾', '￿', '�'];
const GOOD = ['and', 'the', 'Insanity', 'Connections'];
const countGarble = (t) => GARBLE.reduce((n, g) => n + t.split(g).length - 1, 0);
const countGood = (t) => {
  const words = t.split(/[^A-Za-z]+/);
  return GOOD.reduce((n, g) => n + words.filter((w) => w === g).length, 0);
};

const BUILTIN_EXPECT = (isDna) =>
  isDna
    ? { '*': ['16,18', '28,34,2|28,34.2', '**15,16,18', '16,(17),18', '28,(29),30', 'INC'] }
    : {
        169: ['Last Name', 'First Name', 'Reason', 'Card Number', 'Source', 'Date Time', 'Emp. ID'],
        171: [
          'YEAR',
          'APPROVED',
          'DENIED',
          'PENDING',
          '2020',
          '2021',
          '2022',
          '2023',
          '2024',
          '30',
          '5',
          '31',
          '4',
          '36',
          '8',
          '25',
          '10',
          '4',
          '9',
          '3',
        ],
      };
const expectFile = flags.expect ? JSON.parse(fs.readFileSync(flags.expect, 'utf8')) : null;
const isDna = /DNA/i.test(pdfPath);
const expectations = expectFile ?? BUILTIN_EXPECT(isDna);
const expectedFor = (page) => expectations[page] ?? expectations['*'] ?? null;
// the file written beside the output so the checks are on record
fs.writeFileSync(path.join(outDir, 'expected-cells.json'), JSON.stringify(expectations, null, 1));

const normCell = (s) => s.replace(/^[|:;.]+|[|:;]+$/g, '');
/** How many of `expected` (a multiset) are present as whole words / runs of words in `text`. */
function cellsFound(text, expected) {
  const flat = text.replace(/[\r\n]+/g, ' ').replace(/\s*,\s*/g, ',');
  const tokens = flat.split(/\s+/).map(normCell).filter(Boolean);
  const pool = new Map();
  for (const t of tokens) pool.set(t, (pool.get(t) ?? 0) + 1);
  const lowerFlat = ` ${tokens.join(' ').toLowerCase()} `;
  let found = 0;
  for (const e of expected) {
    // "a|b": either spelling counts (the brief's `28,34,2` is `28,34.2` in the picture)
    for (const alt of e.split('|')) {
      const key = alt.replace(/\s*,\s*/g, ',');
      if (/\s/.test(key)) {
        if (lowerFlat.includes(` ${key.toLowerCase()} `)) {
          found++;
          break;
        }
      } else if ((pool.get(key) ?? 0) > 0) {
        pool.set(key, pool.get(key) - 1);
        found++;
        break;
      }
    }
  }
  return found;
}

const editDistance = (a, b) => {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const cer = (hyp, ref) => editDistance(squash(hyp), squash(ref)) / Math.max(1, squash(ref).length);
const wer = (hyp, ref) => {
  const h = squash(hyp).split(' ').filter(Boolean),
    r = squash(ref).split(' ').filter(Boolean);
  // word-level edit distance over interned tokens
  const ids = new Map();
  const id = (w) => (ids.has(w) ? ids.get(w) : (ids.set(w, String.fromCharCode(0xe000 + ids.size)), ids.get(w)));
  return editDistance(h.map(id).join(''), r.map(id).join('')) / Math.max(1, r.length);
};

// ---------- the document, loaded once ----------
const bytes = new Uint8Array(fs.readFileSync(pdfPath));
const pdf = await getDocumentProxy(bytes);
const facts = {};
const picture = {};
for (const n of pages) {
  const dir = path.join(outDir, `page-${n}`);
  fs.mkdirSync(dir, { recursive: true });
  const page = await pdf.getPage(n);
  const [x0, y0, x1, y1] = page.view;
  const wPt = x1 - x0,
    hPt = y1 - y0;
  const tc = await page.getTextContent();
  const layer = tc.items.map((i) => i.str ?? '').join(' ');
  const images = await extractImages(pdf, n, { format: 'png' });
  const sized = images
    .map((im) => ({
      w: im.width,
      h: im.height,
      cover: (im.bounds.width * im.bounds.height) / (wPt * hPt),
      bounds: im.bounds,
      data: im.data,
    }))
    .sort((a, b) => b.w * b.h - a.w * a.h);
  const best = sized[0];
  const readable = best && best.w * best.h >= 200 * 200 ? best : null; // the app's own rule
  const effDpi = best ? Math.round((best.w / (best.bounds.width / 72)) * 10) / 10 : null;
  let score = 'n/a';
  if (suspectTextLayer) {
    try {
      const s = suspectTextLayer(layer);
      score = `${s.score} suspect=${s.suspect} (${(s.reasons ?? []).join('; ')})`;
    } catch (e) {
      score = `error ${e.message}`;
    }
  }
  fs.writeFileSync(path.join(dir, 'textlayer.txt'), layer);
  if (readable) fs.writeFileSync(path.join(dir, 'image.png'), readable.data);
  facts[n] = {
    page: n,
    pageSizePt: `${wPt.toFixed(0)}x${hPt.toFixed(0)}`,
    textLayerChars: layer.trim().length,
    images: sized.map((i) => `${i.w}x${i.h}`),
    imageCount: sized.length,
    largestCoverage: best ? Number(best.cover.toFixed(3)) : null,
    effectiveDpi: effDpi,
    readByApp: !!readable && layer.trim().length < 200,
    hasPicture: !!readable,
    textLayerScore: score,
    garbleInTextLayer: countGarble(layer),
    goodInTextLayer: countGood(layer),
  };
  picture[n] = readable ? { data: Buffer.from(readable.data), w: readable.w, h: readable.h, dpi: effDpi } : null;
  console.log(
    'page',
    n,
    JSON.stringify({
      ...facts[n],
      images: facts[n].images.slice(0, 6).join(' ') + (sized.length > 6 ? ` (+${sized.length - 6})` : ''),
    }),
  );
}
fs.writeFileSync(path.join(outDir, 'facts.json'), JSON.stringify(Object.values(facts), null, 1));

// ---------- recognizing ----------
const langPath = (m) => path.join(engPkg, m);
const newWorker = (m) => createWorker('eng', 1, { langPath: langPath(m), gzip: true, cacheMethod: 'none' });

function summarize(result) {
  const words = [];
  const lines = [];
  for (const b of result.data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines) {
        const ws = l.words
          .filter((w) => w.text.trim())
          .map((w) => ({ text: w.text.trim(), conf: w.confidence, bbox: w.bbox }));
        if (ws.length) lines.push(ws);
        words.push(...ws);
      }
  return { lines, words };
}

const rows = [];
const csvCols = [
  'page',
  'combo',
  'model',
  'psm',
  'pisp',
  'dpi_param',
  'scale',
  'mean_conf',
  'words',
  'pct_under_60',
  'seconds',
  'garble',
  'good',
  'cells_found',
  'cells_expected',
  'cer',
  'wer',
];

async function measure(worker, n, combo, meta, img, setup) {
  const dir = path.join(outDir, `page-${n}`);
  if (setup) await worker.setParameters(setup);
  const t0 = performance.now();
  let result;
  try {
    result = await worker.recognize(img, {}, { text: true, blocks: true });
  } catch (e) {
    console.error(`  ${n} ${combo}: ${e.message}`);
    rows.push({ page: n, combo, ...meta, error: e.message });
    return;
  }
  const seconds = (performance.now() - t0) / 1000;
  const { lines, words } = summarize(result);
  const text = result.data.text ?? '';
  fs.writeFileSync(path.join(dir, `${combo}.txt`), text);
  fs.writeFileSync(path.join(dir, `${combo}.words.json`), JSON.stringify(lines));
  const exp = expectedFor(n);
  const ref =
    flags.reference && fs.existsSync(path.join(flags.reference, `page-${n}.txt`))
      ? fs.readFileSync(path.join(flags.reference, `page-${n}.txt`), 'utf8')
      : null;
  const row = {
    page: n,
    combo,
    ...meta,
    mean_conf: words.length ? words.reduce((s, w) => s + w.conf, 0) / words.length : 0,
    words: words.length,
    pct_under_60: words.length ? words.filter((w) => w.conf < 60).length / words.length : 0,
    seconds,
    garble: countGarble(text),
    good: countGood(text),
    cells_found: exp ? cellsFound(text, exp) : '',
    cells_expected: exp ? exp.length : '',
    cer: ref ? cer(text, ref) : '',
    wer: ref ? wer(text, ref) : '',
  };
  rows.push(row);
  console.log(
    `  p${n} ${combo.padEnd(46)} conf ${row.mean_conf.toFixed(1).padStart(5)} words ${String(row.words).padStart(4)} <60 ${(row.pct_under_60 * 100).toFixed(0).padStart(3)}% ${row.seconds.toFixed(1).padStart(5)}s` +
      (exp ? ` cells ${row.cells_found}/${row.cells_expected}` : '') +
      ` garble ${row.garble}/good ${row.good}` +
      (ref ? ` cer ${row.cer.toFixed(3)} wer ${row.wer.toFixed(3)}` : ''),
  );
  writeSummary();
}

function writeSummary() {
  const esc = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(4)) : String(v ?? ''));
  const csv = [csvCols.join(',')]
    .concat(rows.filter((r) => !r.error).map((r) => csvCols.map((c) => esc(r[c])).join(',')))
    .join('\n');
  fs.writeFileSync(path.join(outDir, 'summary.csv'), csv + '\n');
}

const upImage = async (p, factor) =>
  sharp(p.data)
    .resize({ width: Math.round(p.w * factor), kernel: 'lanczos3' })
    .png()
    .toBuffer();

/** The combinations for one page and model. */
function grid(n) {
  const p = picture[n];
  const combos = [];
  const canUp = p && p.dpi && p.dpi < UPSCALE_BELOW;
  for (const scale of scales) {
    if (scale === 'up' && !canUp) continue;
    const factor = scale === 'up' ? TARGET_DPI / p.dpi : 1;
    const dpiNow = scale === 'up' ? TARGET_DPI : p.dpi;
    for (const psm of psms)
      for (const pisp of pisps)
        for (const dm of dpiModes) {
          // '0' is the engine's own "not set"; an empty string leaves the previous run's value in place
          const dpiParam = dm === 'unset' ? '0' : dm === '300' ? '300' : String(Math.round(dpiNow));
          combos.push({ scale, factor, psm, pisp, dm, dpiParam });
        }
  }
  return combos;
}

async function runModel(m, work) {
  const worker = await newWorker(m);
  try {
    await work(worker);
  } finally {
    await worker.terminate();
  }
}

// baseline first, alone, on a fresh default worker: exactly as ocr.ts does it
if (!flags['no-baseline']) {
  console.log('baseline (default model, library defaults, native pixels)');
  await runModel('4.0.0', async (worker) => {
    for (const n of pages)
      if (picture[n])
        await measure(
          worker,
          n,
          'baseline',
          { model: '4.0.0', psm: 'default', pisp: 'default', dpi_param: 'unset', scale: 'native' },
          picture[n].data,
          null,
        );
  });
}

const ups = new Map(); // page -> factor -> buffer
async function imageFor(n, factor) {
  if (factor === 1) return picture[n].data;
  const key = `${n}@${factor}`;
  if (!ups.has(key)) ups.set(key, await upImage(picture[n], factor));
  return ups.get(key);
}

const runOne = (m) =>
  runModel(m, async (worker) => {
    for (const n of pages) {
      if (!picture[n]) continue;
      for (const c of grid(n)) {
        const combo = `m-${m}_psm${c.psm}_pisp${c.pisp}_dpi-${c.dm === 'unset' ? 'unset' : c.dm}_${c.scale}`;
        await measure(
          worker,
          n,
          combo,
          { model: m, psm: c.psm, pisp: c.pisp, dpi_param: c.dm === 'unset' ? 'unset' : c.dpiParam, scale: c.scale },
          await imageFor(n, c.factor),
          { tessedit_pageseg_mode: c.psm, preserve_interword_spaces: c.pisp, user_defined_dpi: c.dpiParam },
        );
      }
    }
  });
console.log(
  `grid: models ${models.join('/')} psm ${psms.join('/')} pisp ${pisps.join('/')} dpi ${dpiModes.join('/')} scale ${scales.join('/')}`,
);
if (flags.serial) for (const m of models) await runOne(m);
else await Promise.all(models.map(runOne));

// ---------- the table ----------
writeSummary();
for (const n of pages) {
  const rs = rows.filter((r) => r.page === n && !r.error).sort((a, b) => b.mean_conf - a.mean_conf);
  console.log(
    `\n== ${stem} page ${n} (text layer ${facts[n].textLayerChars} chars; ${facts[n].imageCount} images; eff. dpi ${facts[n].effectiveDpi}) ==`,
  );
  console.log('combo'.padEnd(48) + 'conf  words  <60%  secs  cells  garble/good');
  for (const r of rs)
    console.log(
      r.combo.padEnd(48) +
        `${r.mean_conf.toFixed(1).padStart(5)} ${String(r.words).padStart(5)} ${(r.pct_under_60 * 100).toFixed(0).padStart(4)}% ${r.seconds.toFixed(1).padStart(5)} ${String(r.cells_found === '' ? '-' : `${r.cells_found}/${r.cells_expected}`).padStart(6)}  ${r.garble}/${r.good}`,
    );
}
console.log(`\nsummary: ${path.join(outDir, 'summary.csv')}`);
