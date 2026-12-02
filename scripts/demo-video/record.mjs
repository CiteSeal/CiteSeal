// Records the SFFA v. Harvard walkthrough. See "Demo video" in README.md.
import { _electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAppDb, writeAppDbForImport } from '../lib/appdb.mjs';

const R = path.resolve(import.meta.dirname, '../..');
const WORK = path.resolve(process.env.DEMO_WORK ?? path.join(R, '.demo-video'));
const DOCS = process.env.DEMO_DOCS ?? '/Users/Shared/CiteSeal Demo/SFFA v. Harvard';
const MODEL = process.env.DEMO_MODEL ?? 'DeepSeek';
const DATA = path.join(WORK, 'data');
const FRAMES = path.join(WORK, 'frames');
const EXPORT = path.join(WORK, 'export');

if (!fs.existsSync(DOCS)) throw new Error(`No documents folder at ${DOCS}. Set DEMO_DOCS.`);
for (const d of [DATA, FRAMES, EXPORT]) {
  if (fs.existsSync(d) && fs.readdirSync(d).length) throw new Error(`${d} is not empty. Use a new DEMO_WORK folder.`);
  fs.mkdirSync(d, { recursive: true });
}
// Start from an empty workspace that keeps only one model profile (and its stored key) from this computer's app.
const SRC = process.env.DEMO_SOURCE_DATA ?? path.join(os.homedir(), 'Library/Application Support/citeseal/data');
const db = readAppDb(SRC);
for (const [k, v] of Object.entries(db)) {
  if (['settings', 'deviceId', 'keyFrom', 'workspace'].includes(k)) continue;
  db[k] = Array.isArray(v) ? [] : v && typeof v === 'object' ? {} : v;
}
db.settings.modelProfiles = db.settings.modelProfiles.filter((m) => m.name === MODEL);
if (!db.settings.modelProfiles.length) throw new Error(`No model profile named ${MODEL}. Set DEMO_MODEL.`);
db.settings.defaultModelProfileId = db.settings.modelProfiles[0].id;
db.settings.sync = {};
// A workspace of one, on this computer only: never the team or the server this computer is signed in to.
const me = db.workspace?.members?.find((m) => m.id === db.workspace.currentMemberId);
db.workspace = {
  name: 'My workspace',
  members: [
    {
      ...(me ?? { id: 'mem_demo', role: 'owner', status: 'active' }),
      name: 'John Q. Public',
      email: 'john@example.com',
    },
  ],
  currentMemberId: me?.id ?? 'mem_demo',
};
for (const k of ['deviceId', 'keyFrom']) delete db[k];
// No team workspace set aside to come back to: the app would "restore" it at start.
db.localBackup = null;
writeAppDbForImport(DATA, db);
// Only that profile's stored key. A server sign-in, project keys or cloud tokens copied here would put the
// recording on the team's server, as a shared project in the real workspace.
const keyName = `model:${db.settings.modelProfiles[0].id}:apiKey`;
const secrets = JSON.parse(fs.readFileSync(path.join(SRC, 'secrets.json'), 'utf8'));
if (!secrets[keyName]) throw new Error(`No stored key for the ${MODEL} profile on this computer.`);
fs.writeFileSync(path.join(DATA, 'secrets.json'), JSON.stringify({ [keyName]: secrets[keyName] }));

const app = await _electron.launch({
  executablePath: R + '/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
  args: ['.'],
  cwd: R,
  env: { ...process.env, CITESEAL_DATA_DIR: DATA, CITESEAL_PUBLIC_IP_URL: 'off', CITESEAL_NO_SPLASH: '1' },
});
const w = await app.firstWindow();
await app.evaluate(
  ({ dialog }, { docs, out }) => {
    const os = process.getBuiltinModule('os');
    os.hostname = () => 'demo-laptop';
    os.networkInterfaces = () => ({
      en0: [
        {
          address: '192.168.1.20',
          family: 'IPv4',
          internal: false,
          netmask: '255.255.255.0',
          mac: '00:00:00:00:00:00',
          cidr: '192.168.1.20/24',
        },
      ],
    });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [docs] });
    dialog.showSaveDialog = async (o) => ({ canceled: false, filePath: out + '/' + (o.defaultPath || 'export.pdf') });
  },
  { docs: DOCS, out: EXPORT },
);
// The page is laid out at exactly the size that is recorded. Setting only the viewport leaves the real window
// smaller than the layout, and the screencast then cuts off the right edge and the bottom.
const W = 1440,
  H = 900;
await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size.W, size.H), {
  W,
  H,
});
await w.setViewportSize({ width: W, height: H });
const state = await w.evaluate(() => window.bridge.invoke('getState'));
if (!state.ok) throw new Error(`The app did not start cleanly: ${state.error}`);
if (state.value.sync.signedIn) throw new Error('The recording must not be signed in to a workspace server.');
const frames = [];
const cdp = await w.context().newCDPSession(w);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
cdp.on('Page.screencastFrame', async (f) => {
  const file = `${FRAMES}/f${String(frames.length).padStart(6, '0')}.jpg`;
  fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
  frames.push({ file, ts: f.metadata.timestamp });
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: W, maxHeight: H });
await w.waitForTimeout(800);
// Every frame must be the whole page. A narrower one means the window is cutting it off.
const size = await w.evaluate(() => [
  document.documentElement.clientWidth,
  document.documentElement.clientHeight,
  document.documentElement.scrollWidth,
]);
if (size[0] !== W || size[1] !== H || size[2] > W)
  throw new Error(`The page is ${size.join('x')}, not ${W}x${H}: the recording would cut part of it off.`);
// DEMO_CHECK=1 stops here, after a second of frames, to check the picture without making any model call.
if (process.env.DEMO_CHECK) {
  await w.waitForTimeout(1500);
  await cdp.send('Page.stopScreencast').catch(() => {});
  console.log('CHECK', size.join('x'), frames.length, 'frames', frames.at(-1)?.file);
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  process.exit(0);
}
const t0 = Date.now();

const marks = [];
const mark = (kind, text) => {
  marks.push({ t: (Date.now() - t0) / 1000, kind, text });
  console.log(marks.at(-1));
};
const pause = (ms) => w.waitForTimeout(ms);
// Show where the "click" lands, since the recording has no cursor.
async function tap(loc, hold = 700) {
  await loc.scrollIntoViewIfNeeded();
  await loc.evaluate((el) => {
    el.dataset.prevOutline = el.style.outline;
    el.style.outline = '3px solid #e8590c';
    el.style.outlineOffset = '2px';
  });
  await pause(hold);
  await loc.evaluate((el) => {
    el.style.outline = el.dataset.prevOutline || '';
  });
  await loc.click();
}
const main = w.locator('main');

await pause(2500);
mark('cap', 'CiteSeal: an AI reads your documents and records findings with verbatim, checked citations');
await pause(4000);
mark('cap', 'Step 1 · An AI model is connected (here DeepSeek). Every call to it is logged.');
await pause(4000);

mark('cap', 'Step 2 · Create a project for the matter');
await tap(w.getByRole('button', { name: 'New project' }));
const d = w.getByRole('dialog');
await d.getByLabel('Project name').pressSequentially('SFFA v. Harvard', { delay: 40 });
await d
  .getByLabel('What is this review about?')
  .pressSequentially(
    "Students for Fair Admissions v. Harvard. Compare the competing statistical analyses of Harvard's admissions (Arcidiacono for SFFA, Card for Harvard) with the court's 2019 findings: where the experts disagree, and which side the court credited and why.",
    { delay: 6 },
  );
mark('cap', 'The description is given to the assistant as background for every session');
await pause(2500);
await tap(d.getByRole('button', { name: 'Create project' }));
await pause(1500);

mark('cap', 'Step 3 · Point it at a folder: the 2019 opinion and both expert reports (496 pages)');
await pause(2500);
await tap(w.getByRole('button', { name: /A folder on this computer/ }));
await pause(1500);
mark('cap', 'Files are read where they are. Nothing is uploaded, moved or changed.');
await pause(4000);

mark('cap', 'Step 4 · Start a session and ask a question');
await tap(w.getByRole('tab', { name: 'Sessions' }));
await pause(800);
const nb = w.getByRole('button', { name: /New session/ });
if (await nb.count()) await tap(nb.first());
await pause(800);
await w
  .getByLabel('Message to the assistant')
  .pressSequentially(
    'Where do the two experts disagree about whether Harvard penalizes Asian-American applicants, and which side did the court credit? Record a finding for each point of disagreement, quoting the experts and the court.',
    { delay: 12 },
  );
await pause(1200);
await w.keyboard.press('Enter');
mark('fast', 'The assistant opens the documents and plans its questions');

async function waitIdle(maxMs) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    await pause(5000);
    const busy = await w.getByRole('button', { name: 'Stop' }).count();
    if (!busy) return true;
    // keep the newest step in view
    await main
      .evaluate((m) => {
        const s = m.querySelector('.transcript') || m;
        s.scrollTop = s.scrollHeight;
      })
      .catch(() => {});
  }
  return false;
}
await waitIdle(10 * 60e3);

for (let round = 0; round < 3; round++) {
  const send = w.getByRole('button', { name: 'Send answers' });
  if (!(await send.count())) break;
  mark(
    'cap',
    round === 0
      ? 'Before reading, it asks what you want: scope, depth, what counts as a finding'
      : 'More questions: answer each, or leave it to the assistant',
  );
  const qs = w.locator('.ask-q:not([disabled])');
  const n = await qs.count();
  for (let i = 0; i < n; i++) await tap(qs.nth(i).locator('.ask-option').first(), 350);
  await pause(1000);
  await tap(send);
  mark('fast', 'The assistant reads, searches and records findings (sped up)');
  await waitIdle(25 * 60e3);
}
mark('cap', 'Each step it took is listed; then its answer, with what it did not read');
await main
  .evaluate((m) => {
    const s = m.querySelector('.transcript') || m;
    s.scrollTop = s.scrollHeight;
  })
  .catch(() => {});
await pause(5000);

mark('cap', 'Step 5 · Findings are "proposed" until a person confirms or rejects them');
await tap(w.getByRole('tab', { name: 'Findings' }));
await pause(4000);
mark('cap', 'Every quote was checked word for word against the stored page, with its SHA-256 fingerprint');
await w.locator('.citation').first().scrollIntoViewIfNeeded();
await pause(4500);

mark('cap', 'Click a citation to open the document at that passage');
await tap(w.locator('.citation .doc-link').first());
await pause(5500);
mark('cap', "The assistant's highlights and the findings sit beside the page");
await pause(4000);
await w.keyboard.press('Escape');
await pause(1200);

mark('cap', 'Confirm a finding once you have checked it');
await tap(w.getByRole('button', { name: 'Confirm', exact: true }).first());
await pause(3000);

mark('cap', 'Step 6 · Evidence: each document is fingerprinted and every read is recorded');
await tap(w.getByRole('tab', { name: 'Evidence' }));
await pause(5000);

mark('cap', 'Audit log: every action and model call, hash-chained so later changes are detectable');
await tap(w.getByRole('tab', { name: 'Audit log' }));
await pause(2500);
await tap(w.getByRole('button', { name: 'Verify the audit log' }));
await pause(4500);

mark('cap', 'Step 7 · Export a sealed PDF report to hand over');
await tap(w.getByRole('button', { name: 'Export review' }));
await pause(2500);
await tap(w.getByRole('dialog').getByText('PDF report', { exact: true }));
await pause(15000);
mark('cap', 'Findings, documents and fingerprints, models used, sessions and the audit trail');
await pause(5000);
mark('end', '');

await cdp.send('Page.stopScreencast').catch(() => {});
fs.writeFileSync(
  path.join(WORK, 'marks.json'),
  JSON.stringify(
    marks.map((m) => ({ ...m, t: m.t + t0 / 1000 })),
    null,
    1,
  ),
);
fs.writeFileSync(path.join(WORK, 'frames.json'), JSON.stringify(frames));
await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
console.log('FRAMES', frames.length);
