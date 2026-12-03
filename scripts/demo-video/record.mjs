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
const REDACT_MARKS = path.join(WORK, 'redact-marks');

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
  env: {
    ...process.env,
    CITESEAL_DATA_DIR: DATA,
    CITESEAL_PUBLIC_IP_URL: 'off',
    CITESEAL_NO_SPLASH: '1',
    // Shows a stand-in computer name and address in both the main process and the engine (redact.cjs).
    CITESEAL_DEV_PRELOAD: path.join(import.meta.dirname, 'redact.cjs'),
    DEMO_REDACT_MARKS: REDACT_MARKS,
  },
});
const w = await app.firstWindow();
await app.evaluate(
  ({ dialog }, { docs, out }) => {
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
// Both processes must show the stand-in name: the engine writes the audit log, the main process starts it.
const loaded = fs.existsSync(REDACT_MARKS) ? fs.readdirSync(REDACT_MARKS) : [];
if (!loaded.some((f) => f.startsWith('browser-')) || !loaded.some((f) => f.startsWith('utility-')))
  throw new Error(
    `redact.cjs was not loaded in both processes (${loaded.join(', ') || 'none'}). Nothing was recorded.`,
  );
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

// Each scene runs on its own: if one fails (a label changed, the model answered differently), the failure is
// written to WORK/failures.json with a screenshot, and the recording goes on to the next scene.
const failures = [];
async function scene(name, fn) {
  try {
    await fn();
  } catch (e) {
    const shot = path.join(WORK, `fail-${failures.length}.png`);
    await w.screenshot({ path: shot }).catch(() => {});
    failures.push({ scene: name, error: String(e.message ?? e).split('\n')[0], shot });
    console.log('FAILED', name, failures.at(-1).error);
    await w.keyboard.press('Escape').catch(() => {});
  }
}
const tab = (name) => tap(w.getByRole('tab', { name, exact: true }));
const transcriptToEnd = () =>
  main
    .evaluate((m) => {
      const s = m.querySelector('.transcript') || m;
      s.scrollTop = s.scrollHeight;
    })
    .catch(() => {});
async function waitIdle(maxMs) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    await pause(5000);
    if (!(await w.getByRole('button', { name: /^Stop/ }).count())) return true;
    await transcriptToEnd();
  }
  return false;
}
// Answer every open question card with its first choice, for up to three rounds.
async function answerQuestions(firstCaption) {
  for (let round = 0; round < 3; round++) {
    const send = w.getByRole('button', { name: 'Send answers' });
    if (!(await send.count())) return;
    mark('cap', round === 0 ? firstCaption : 'More questions: answer each, or leave it to the assistant');
    const qs = w.locator('.ask-q:not([disabled])');
    const n = await qs.count();
    for (let i = 0; i < n; i++) await tap(qs.nth(i).locator('.ask-option').first(), 350);
    await pause(1000);
    await tap(send);
    mark('fast', 'The assistant reads, hands tasks to helpers and records what it finds (sped up)');
    await waitIdle(30 * 60e3);
  }
}
async function ask(text) {
  await w.getByLabel('Message to the assistant').pressSequentially(text, { delay: 10 });
  await pause(1000);
  await w.keyboard.press('Enter');
}

await pause(2500);
mark('cap', 'CiteSeal: an AI reads your evidence, and every quote and every model call is on record');
await pause(4000);
mark('cap', 'An AI model is connected (here DeepSeek). Each call to it is logged: what was sent, where, and when.');
await pause(4500);

await scene('project', async () => {
  mark('cap', 'Create a project for the matter. Only its name is required.');
  await tap(w.getByRole('button', { name: 'New project' }));
  const d = w.getByRole('dialog');
  await d.getByLabel('Project name').pressSequentially('SFFA v. Harvard', { delay: 40 });
  await d
    .getByLabel(/What is this review about/)
    .pressSequentially(
      "Students for Fair Admissions v. Harvard. Compare the competing statistical analyses of Harvard's admissions (Arcidiacono for SFFA, Card for Harvard) with the court's 2019 findings: where the experts disagree, and which side the court credited and why.",
      { delay: 6 },
    );
  mark('cap', 'The description is given to the assistant in every session');
  await pause(2000);
  await tap(d.getByRole('button', { name: 'Create project' }));
  await pause(1500);
});

await scene('folder', async () => {
  mark('cap', 'Point it at a folder: the 2019 opinion and both expert reports, 496 pages');
  await pause(2000);
  await tap(w.getByRole('button', { name: /A folder on this computer/ }).first());
  await pause(1500);
  mark('cap', 'Files are read where they are. Nothing is uploaded, moved or changed.');
  await pause(3500);
});

await scene('cross-checks', async () => {
  mark('cap', 'Cross-checks run at once, without a model: copies, versions, shared numbers and sums');
  await tab('Automated checks');
  const start = Date.now();
  while (Date.now() - start < 120e3 && (await main.getByText(/Reading|of \d+ read/).count())) await pause(2000);
  await pause(4500);
});

await scene('ask', async () => {
  mark('cap', 'Start a session and ask a question');
  await tab('Sessions');
  await pause(800);
  const nb = w.getByRole('button', { name: /New session/ });
  if (await nb.count()) await tap(nb.first());
  await pause(800);
  await ask(
    'Where do the two experts disagree about whether Harvard penalizes Asian-American applicants, and which side did the court credit? Hand each expert report to a helper, then record a finding for each point of disagreement, quoting the experts and the court.',
  );
  mark('fast', 'The assistant opens the documents and plans its questions');
  await waitIdle(10 * 60e3);
  await answerQuestions('Before it reads, it asks what you want: scope, depth, what counts as a finding');
});

await scene('session', async () => {
  mark('cap', 'Each step is listed with how long it took; each helper reports back what it did');
  await transcriptToEnd();
  await pause(3000);
  const helper = main
    .locator('.transcript')
    .getByText(/helper/i)
    .first();
  if (await helper.count()) {
    await helper.scrollIntoViewIfNeeded();
    await pause(3500);
  }
  await transcriptToEnd();
  mark('cap', 'Then its answer, with what it did not read');
  await pause(4000);
});

await scene('findings', async () => {
  mark('cap', 'Findings stay proposed until a person decides. The tab counts what is waiting.');
  await tab('Findings');
  await pause(4000);
  mark('cap', 'Every quote was checked word for word against the stored page, with its SHA-256 fingerprint');
  await w.locator('.citation').first().scrollIntoViewIfNeeded();
  await pause(4500);
});

await scene('viewer', async () => {
  mark('cap', 'A citation opens the document at that passage');
  await tap(w.locator('.citation .doc-link').first());
  await pause(5500);
  mark('cap', 'Beside the page: the file’s details and the files linked to it, with the grounds for each link');
  await w
    .locator('aside, .viewer-panel')
    .last()
    .evaluate((el) => el.scrollBy({ top: 250, behavior: 'smooth' }))
    .catch(() => {});
  await pause(5000);
  await w.keyboard.press('Escape');
  await pause(1200);
});

await scene('decide', async () => {
  mark('cap', 'Confirm each finding once you have checked it');
  await tab('Findings');
  await pause(800);
  for (let i = 0; i < 20; i++) {
    const c = w.getByRole('button', { name: 'Confirm', exact: true });
    if (!(await c.count())) break;
    await tap(c.first(), i < 2 ? 600 : 150);
    await pause(i < 2 ? 1200 : 350);
  }
  await main.evaluate((m) => m.scrollTo({ top: 0 })).catch(() => {});
  await pause(3500);
});

await scene('follow-up', async () => {
  mark('cap', 'Ask for more in the same session: a chronology, a who’s who, and the files labeled and linked');
  await tab('Sessions');
  await pause(1000);
  await ask(
    'Now build a chronology of the dated events in these documents and a who’s who of the people and organizations, each with quotes. Then give each file a title, category and date, and link the files that respond to one another.',
  );
  mark('fast', 'The assistant builds the chronology and who’s who (sped up)');
  await waitIdle(30 * 60e3);
  await answerQuestions('It checks what you want before it starts');
  await pause(2000);
});

await scene('chronology', async () => {
  mark('cap', 'The chronology: dated facts, each quoting its page, proposed until confirmed');
  await tab('Chronology');
  await pause(5000);
  await main.evaluate((m) => m.querySelector('.chrono, [class*=chrono]')?.scrollBy?.({ top: 500, behavior: 'smooth' }));
  await pause(3000);
});

await scene('people', async () => {
  mark('cap', 'Who’s who: the people and organizations, with what the documents say they are');
  await tab('People');
  await pause(5500);
});

await scene('highlights', async () => {
  mark('cap', 'Every highlight in the project, by document, each opening its page');
  await tab('Highlights');
  await pause(4500);
});

await scene('files', async () => {
  mark('cap', 'Files carry a title, category and date; the graph shows how they relate');
  await tab('Files');
  await pause(3000);
  await tap(main.getByRole('tab', { name: 'Graph' }));
  await pause(5000);
});

await scene('audit', async () => {
  mark('cap', 'The audit log: every action and model call, hash-chained so a later change would show');
  await tab('Audit');
  await pause(3000);
  await tap(w.getByRole('button', { name: 'Verify the audit log' }));
  await pause(3500);
  mark('cap', 'Narrow it to one file, and open an entry to see who acted and its place in the chain');
  const file = w.getByLabel('File', { exact: true });
  await tap(file);
  await file.pressSequentially('Card', { delay: 60 });
  await pause(1000);
  await tap(w.getByText('Expert Report (Harvard).pdf').first());
  await pause(2500);
  await tap(main.locator('table tbody tr').first().locator('td').nth(4));
  await pause(5500);
  await w.keyboard.press('Escape');
  await pause(800);
});

await scene('export', async () => {
  mark('cap', 'Export a sealed PDF report to hand over');
  await tap(w.getByRole('button', { name: 'Actions for SFFA v. Harvard' }).first());
  await pause(800);
  await tap(
    w
      .getByRole('menuitem', { name: /Export review/ })
      .or(w.getByText('Export review'))
      .first(),
  );
  await pause(2000);
  await tap(w.getByRole('dialog').getByText('PDF report', { exact: true }));
  const start = Date.now();
  while (Date.now() - start < 120e3 && !(await w.getByText('Fingerprint (SHA-256)').count())) await pause(1000);
  mark('cap', 'Findings, chronology, documents and fingerprints, models used, sessions and the audit trail');
  await pause(5000);
});
mark('end', '');
fs.writeFileSync(path.join(WORK, 'failures.json'), JSON.stringify(failures, null, 1));
console.log('FAILURES', failures.length);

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
