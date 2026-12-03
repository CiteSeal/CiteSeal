// Renders the Product Hunt gallery and thumbnail: node docs/launch/product-hunt/source/render.mjs
// Needs Google Chrome installed (playwright-core drives it).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const brand = path.resolve(here, '../../../brand');
const out = path.resolve(here, '..', 'gallery');
fs.mkdirSync(out, { recursive: true });
const light = fs.readFileSync(path.join(brand, 'citeseal-mark.svg'), 'utf8');
const dark = fs.readFileSync(path.join(brand, 'citeseal-mark-dark.svg'), 'utf8');
const names = [
  '01-every-quote-checked',
  '02-a-person-decides',
  '03-chronology',
  '04-whos-who',
  '05-read-it-yourself',
  '06-on-record',
  '07-whole-case',
  '08-your-model',
];

const browser = await chromium.launch({ channel: 'chrome' });
async function open(scale) {
  const page = await browser.newPage({ deviceScaleFactor: scale, viewport: { width: 1400, height: 900 } });
  await page.goto('file://' + path.join(here, 'gallery.html'));
  await page.evaluate(({ light, dark }) => {
    document.querySelectorAll('.slide').forEach((s) => {
      s.querySelector('[data-logo]').innerHTML = (s.classList.contains('night') ? dark : light) + '<span>Cite<b>Seal</b></span>';
    });
  }, { light, dark });
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  return page;
}
const page = await open(2);
for (let i = 0; i < names.length; i++) {
  await page.locator(`#s${i + 1}`).screenshot({ path: path.join(out, names[i] + '.png') });
}
// The thumbnail is the app icon, scaled: sips -z 240 240 docs/brand/citeseal-icon.png --out docs/launch/product-hunt/thumbnail.png
await browser.close();
console.log('done');
