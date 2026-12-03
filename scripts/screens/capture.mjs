// Retakes the manual's screenshots from a copy of this computer's workspace. See "Manual screenshots" in README.md.
// The copy is renamed to a neutral demo identity, so no real name, company or email appears in a picture.
import { _electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAppDb, unpackSessions, writeAppDbForImport } from '../lib/appdb.mjs';

const R = path.resolve(import.meta.dirname, '../..');
const SRC = process.env.SCREENS_SOURCE_DATA ?? path.join(os.homedir(), 'Library/Application Support/citeseal/data');
const WORK = path.resolve(process.env.SCREENS_WORK ?? path.join(R, '.screens'));
const OUT = path.resolve(process.env.SCREENS_OUT ?? path.join(R, 'docs/screens'));
const ONLY = process.env.SCREENS_ONLY?.split(',');
const DATA = path.join(WORK, 'data');
const MARKS = path.join(WORK, 'offline-marks');

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(MARKS, { recursive: true });
fs.cpSync(SRC, DATA, { recursive: true });
// The copy is not the running app's folder: its lock, naming that app's process, would keep the copy from opening.
fs.rmSync(path.join(DATA, 'app.lock'), { force: true });
// Every copy of the name, company and email, wherever the workspace keeps them (records, the shared project log).
const db0 = readAppDb(DATA);
// Sessions live in the database, which is replaced below: they go out as files first, to be swapped and brought back in.
unpackSessions(DATA);
const me = db0.workspace?.members?.find((m) => m.id === db0.workspace.currentMemberId) ?? db0.workspace?.members?.[0];
// Also the identity kept from before joining a server, cloud account labels (an email or a folder path),
// and the workspace's own web address, which carries the organization's name.
const local = db0.localBackup?.workspace;
const localMe = local?.members?.find((m) => m.id === local.currentMemberId) ?? local?.members?.[0];
const serverPaths = [...new Set(JSON.stringify(db0).match(/https:\/\/[\w.-]+\/[\w-]+(?=["/])/g) ?? [])].filter((u) =>
  /citeseal|workspace/.test(u),
);
// SCREENS_KEEP_NAMES=1 is for data that is already anonymized, such as a demo-video run: nothing is renamed. Renaming
// rewrites the audit log, so every renamed entry no longer matches its hash and Verify reports the chain broken there,
// and it renames a local folder's path, so the folder can no longer be read.
const swaps = process.env.SCREENS_KEEP_NAMES
  ? []
  : [
      [me?.name, 'John Q. Public'],
      [me?.email, 'john@example.com'],
      [db0.workspace?.name, 'My workspace'],
      [localMe?.name, 'John Q. Public'],
      [localMe?.email, 'john@example.com'],
      [local?.name, 'My workspace'],
      [db0.settings?.reviewer?.company, 'My workspace'],
      ...(db0.connections ?? []).map((c) => [
        c.label,
        c.label?.includes('@') ? 'john@example.com' : '/Users/demo/Documents',
      ]),
      ...serverPaths.map((u) => [u, u.replace(/\/[\w-]+$/, '/my-workspace')]),
      [os.userInfo().username, 'demo'],
    ].filter(([from]) => from && from.length > 2);
const walk = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
for (const file of walk(DATA).filter((f) => /\.(json|jsonl)$/.test(f))) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of swaps) text = text.split(from).join(to);
  fs.writeFileSync(file, text);
}
// The database itself, with the same names swapped, goes back as a db.json for the app to import.
let dbText = JSON.stringify(db0);
for (const [from, to] of swaps) dbText = dbText.split(from).join(to);
const db = JSON.parse(dbText);
db.workspace.name = 'My workspace';
for (const m of db.workspace.members ?? []) Object.assign(m, { name: 'John Q. Public', email: 'john@example.com' });
if (db.settings.reviewer) db.settings.reviewer.company = '';
writeAppDbForImport(DATA, db);

const app = await _electron.launch({
  executablePath: R + '/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
  args: ['.'],
  cwd: R,
  env: {
    ...process.env,
    CITESEAL_DEV_PRELOAD: path.join(import.meta.dirname, 'offline.cjs'),
    CITESEAL_OFFLINE_MARKS: MARKS,
    CITESEAL_DATA_DIR: DATA,
    CITESEAL_PUBLIC_IP_URL: 'off',
    CITESEAL_NO_SPLASH: '1',
  },
});
const w = await app.firstWindow();
// Both processes must have loaded the offline script (the engine makes the requests); if not, stop before either
// can reach anything.
for (
  let i = 0;
  i < 50 && !['engine-', 'browser-'].every((k) => fs.readdirSync(MARKS).some((f) => f.startsWith(k)));
  i++
)
  await new Promise((r) => setTimeout(r, 100));
if (!['engine-', 'browser-'].every((k) => fs.readdirSync(MARKS).some((f) => f.startsWith(k)))) {
  await app.close().catch(() => {});
  console.error(
    'The app did not load offline.cjs in both processes, so the copy could reach the network. Nothing was taken.',
  );
  process.exit(1);
}
await app.evaluate(() => {
  const os = process.getBuiltinModule('os');
  os.hostname = () => 'demo-laptop';
});
// SCREENS_SIZE=640x480 takes the pictures at another window size, e.g. the smallest the app allows.
const [W, H] = (process.env.SCREENS_SIZE ?? '1320x860').split('x').map(Number);
await w.setViewportSize({ width: W, height: H });
// Retina-sized pictures (2640 × 1720), like the rest of docs/screens.
const cdp = await w.context().newCDPSession(w);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: false });
await w.emulateMedia({ colorScheme: process.env.SCREENS_SCHEME ?? 'dark' });
await w.waitForTimeout(1500);
// The copy is cut off on purpose; its "server cannot be reached" banner is not part of any screen.
await w.addStyleTag({ content: '.sync-banner { display: none !important; }' });
// Names that only exist inside the encrypted shared log are swapped where they are shown, never in the data.
await w.evaluate((pairs) => {
  const fix = (node) => {
    const it = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let t = it.nextNode(); t; t = it.nextNode()) {
      let v = t.nodeValue;
      for (const [from, to] of pairs) v = v.split(from).join(to);
      if (v !== t.nodeValue) t.nodeValue = v;
    }
    for (const el of node.querySelectorAll ? node.querySelectorAll('input, textarea') : []) {
      let v = el.value;
      for (const [from, to] of pairs) v = v.split(from).join(to);
      if (v !== el.value) el.value = v;
    }
    // Avatars show the first letter of the name.
    for (const a of document.querySelectorAll('.avatar'))
      if (a.firstChild?.nodeType === 3 && a.firstChild.nodeValue !== 'J') a.firstChild.nodeValue = 'J';
  };
  fix(document.body);
  new MutationObserver((ms) =>
    ms.forEach((m) => m.addedNodes.forEach((n) => fix(n.nodeType === 3 ? n.parentNode : n))),
  ).observe(document.body, { childList: true, subtree: true, characterData: true });
  setInterval(() => fix(document.body), 200);
}, swaps);

const shots = [];
const shot = (name, fn) => shots.push({ name, fn });
const snap = async (name) => {
  await w.waitForTimeout(500);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  console.log('saved', name);
  if (process.env.SCREENS_MEASURE) measures[name] = await w.evaluate(measureControls);
};
// With SCREENS_MEASURE=file.json: the size, corner and type of every button and field on each screen, for checking
// that controls of one kind are drawn one way.
const measures = {};
const measureControls = () =>
  [...document.querySelectorAll('button, a.button, input, select, textarea')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        el: el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? `[${el.type}]` : ''),
        cls: el.className,
        text: (el.innerText || el.getAttribute('aria-label') || el.placeholder || '').slice(0, 30),
        h: Math.round(r.height * 10) / 10,
        w: Math.round(r.width),
        radius: cs.borderRadius,
        font: cs.fontSize,
        border: cs.borderTopWidth,
      };
    });
const openProject = async () => {
  await w
    .locator('.sidebar button.nav-item', { hasText: /SFFA v/ })
    .first()
    .click();
  await w.waitForTimeout(600);
};
const tab = async (name) => {
  await w.getByRole('tab', { name }).click();
  await w.waitForTimeout(800);
};
// The named session if this workspace has it, else the most recent one, so a different copy of the data still works.
const session = async (title) => {
  await tab('Sessions');
  const named = w.getByText(title).first();
  if (await named.count()) await named.click();
  else await w.locator('.chat-list button.nav-item').first().click();
  await w.waitForTimeout(1200);
};

shot('setup', async () => {
  await w.getByRole('button', { name: 'Home' }).click();
  await w
    .getByText('Loading your workspace')
    .waitFor({ state: 'detached', timeout: 60_000 })
    .catch(() => {});
  await w.waitForTimeout(800);
});
shot('review', async () => {
  await openProject();
  await session('Dated Events Timeline With Page Citations');
  await w.locator('.transcript').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await w.waitForTimeout(600);
  await w.locator('.transcript').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
});
shot('ask', async () => {
  await openProject();
  await session('Dated Events Timeline With Page Citations');
  await w
    .locator('.ask-card, .questions')
    .first()
    .scrollIntoViewIfNeeded()
    .catch(() => {});
});
shot('model-menu', async () => {
  await openProject();
  await session('Dated Events Timeline With Page Citations');
  await w.locator('.model-pick').click();
});
shot('new-review', async () => {
  await openProject();
  await tab('Sessions');
  await w.getByRole('button', { name: 'New session' }).click();
});
shot('findings', async () => {
  await openProject();
  await tab('Findings');
});
shot('chronology', async () => {
  await openProject();
  await tab('Chronology');
  // The picture in the manual shows a chronology; a workspace without one keeps that picture.
  if ((await w.locator('.fact').count()) === 0) throw new Error('this workspace has no chronology yet');
  // Down to the first stretch with nothing on record, where there is one, with a fact either side of it.
  const gap = w.locator('.chron-gap').first();
  if (await gap.count()) await gap.evaluate((el) => el.scrollIntoView({ block: 'center' }));
});
shot('people', async () => {
  await openProject();
  await tab('People');
  // The picture in the manual shows people; a workspace without any keeps that picture.
  if ((await w.locator('.person-row').count()) === 0) throw new Error("this workspace has no one in who's who yet");
});
shot('review-table', async () => {
  await openProject();
  await tab('Review');
  // The picture in the manual shows a table with answers; a workspace without one keeps that picture.
  if ((await w.locator('.rt-cell:not(.is-empty)').count()) === 0)
    throw new Error('this workspace has no answered review table yet');
  // One proposed answer opened beside the table, with its quotation.
  await w.locator('.rt-cell.is-proposed .rt-answer').first().click();
});
shot('review-table-documents', async () => {
  await openProject();
  await tab('Review');
  if ((await w.locator('.rt-grid').count()) === 0) throw new Error('this workspace has no review table yet');
  await w.getByRole('button', { name: 'Edit…' }).click();
  await w.locator('.rt-folder').first().waitFor({ timeout: 30_000 });
  await w.locator('.rt-docs legend').evaluate((el) => el.scrollIntoView({ block: 'start' }));
});
shot('files-list', async () => {
  await openProject();
  await tab('Files');
  await w.locator('.files-table').waitFor({ timeout: 30_000 });
});
shot('linked-files', async () => {
  await openProject();
  await tab('Files');
  await w.locator('.files-table').waitFor({ timeout: 30_000 });
  await w.locator('.files-table .doc-link', { hasText: 'SFFAappellateAmicusBrief.pdf' }).first().click();
  await w.locator('.viewer-side .linked').first().waitFor({ timeout: 30_000 });
  await w.waitForTimeout(1500);
});
shot('highlights', async () => {
  await openProject();
  await tab('Highlights');
});
shot('cross-checks', async () => {
  await openProject();
  await tab('Automated checks');
  await w.waitForTimeout(800);
});
shot('form-cross-check-flags', async () => {
  await openProject();
  await tab('Automated checks');
  await w.waitForTimeout(800);
  await w.getByRole('button', { name: /Worth a second look/ }).click();
  await w.waitForTimeout(900);
});
shot('search', async () => {
  await openProject();
  await tab('Files');
  await w.getByRole('button', { name: 'Search', exact: true }).click();
  await w.getByLabel('Search all documents').fill('personal rating');
  await w.getByLabel('Search all documents').press('Enter');
  await w.waitForTimeout(2500);
});
shot('timeline', async () => {
  await openProject();
  await tab('Files');
  await w.getByRole('tab', { name: 'Timeline' }).click();
  await w.waitForTimeout(1200);
});
shot('graph', async () => {
  await openProject();
  await tab('Files');
  await w.getByRole('tab', { name: 'Graph' }).click();
  await w.waitForTimeout(1800);
});
shot('finding-form', async () => {
  await openProject();
  await tab('Findings');
  await w.getByRole('button', { name: /Add a finding/ }).click();
  await w.waitForTimeout(500);
  await w
    .getByRole('button', { name: /Add a quote/ })
    .first()
    .click()
    .catch(() => {});
  await w.waitForTimeout(400);
});
shot('audit', async () => {
  await openProject();
  await tab('Audit');
  await w.locator('.audit-table').waitFor({ timeout: 30_000 });
  await w.getByRole('button', { name: 'Verify the audit log' }).click();
  await w.waitForTimeout(1500);
});
// One entry in full: a document opened by the assistant, so the dialog lists the file it names.
shot('audit-entry', async () => {
  await openProject();
  await tab('Audit');
  await w.locator('.audit-table').waitFor({ timeout: 30_000 });
  const opened = w.locator('.audit-row', { hasText: 'evidence.access' }).first();
  await ((await opened.count()) ? opened : w.locator('.audit-row').first()).locator('.audit-open button').click();
  await w.getByRole('dialog').waitFor({ timeout: 10_000 });
});
// The file filter, typed into, with the documents it offers; then one chosen, with an entry open after Verify.
shot('audit-file', async () => {
  await openProject();
  await tab('Audit');
  await w.locator('.audit-table').waitFor({ timeout: 30_000 });
  await w.getByRole('combobox', { name: 'File' }).click();
  await w.keyboard.type('SFFA');
  await w.getByRole('listbox').waitFor({ timeout: 10_000 });
});
shot('audit-entry-verified', async () => {
  await openProject();
  await tab('Audit');
  await w.locator('.audit-table').waitFor({ timeout: 30_000 });
  await w.getByRole('button', { name: 'Verify the audit log' }).click();
  await w.waitForTimeout(1500);
  await w.getByRole('combobox', { name: 'File' }).click();
  await w.keyboard.press('Enter');
  await w.locator('.audit-row').first().locator('.audit-open button').click();
  await w.getByRole('dialog').waitFor({ timeout: 10_000 });
  await w.locator('.audit-chain').scrollIntoViewIfNeeded();
});
// The end of the loaded log, where older entries are offered.
shot('audit-end', async () => {
  await openProject();
  await tab('Audit');
  await w.locator('.audit-table').waitFor({ timeout: 30_000 });
  await w.locator('.audit-end').scrollIntoViewIfNeeded();
});
shot('providers', async () => {
  await w.keyboard.press('Meta+,');
  await w.waitForTimeout(800);
  await w
    .getByRole('button', { name: /Add|Connect/ })
    .first()
    .click()
    .catch(() => {});
});

// Forms, for checking the app's design; not pictures for the manual. Taken only when asked for by name,
// or with SCREENS_FORMS=1.
const settings = async (name) => {
  await w.keyboard.press('Meta+,');
  await w.waitForTimeout(800);
  if (name) {
    await w.getByRole('dialog').getByRole('tab', { name }).click();
    await w.waitForTimeout(600);
  }
};
const scrollDialog = async (text) => {
  await w.getByText(text).first().scrollIntoViewIfNeeded();
  await w.waitForTimeout(300);
};
shot('form-new-project', async () => {
  await w.getByRole('button', { name: 'New project' }).first().click();
  await w.waitForTimeout(600);
});
shot('form-profile', async () => {
  await settings('Your profile');
});
shot('form-model-edit', async () => {
  await settings('AI models');
  await w.getByRole('button', { name: 'Edit' }).first().click();
  await w.waitForTimeout(500);
});
shot('form-model-add', async () => {
  await settings('AI models');
  await scrollDialog('Add another');
});
shot('form-cloud', async () => {
  await settings('Cloud storage');
});
shot('form-server', async () => {
  await settings('Workspace server');
});
shot('form-team', async () => {
  await settings('Team');
});
shot('form-add-finding', async () => {
  await openProject();
  await tab('Findings');
  await w.getByRole('button', { name: /Add a finding/ }).click();
  await w.waitForTimeout(500);
});
shot('form-sources', async () => {
  await openProject();
  await tab('Sources');
});
shot('form-project-team', async () => {
  await openProject();
  await tab('Team');
});
shot('form-transcribe', async () => {
  await openProject();
  await tab('Files');
  await w.locator('.files-table .doc-link').first().click();
  await w.waitForTimeout(1500);
  await w.getByRole('button', { name: 'Transcribe…' }).first().click();
  await w.waitForTimeout(600);
});
shot('form-home', async () => {
  await w.getByRole('button', { name: 'Home' }).click();
  await w.locator('.home').waitFor({ timeout: 30_000 });
});
shot('form-audit', async () => {
  await openProject();
  await tab('Audit');
  await w.locator('.audit-table').waitFor({ timeout: 30_000 });
  await w.getByRole('button', { name: 'Verify the audit log' }).click();
  await w.waitForTimeout(1500);
});
shot('form-files-graph', async () => {
  await openProject();
  await tab('Files');
  await w.locator('.files-table').waitFor({ timeout: 30_000 });
  await w.getByRole('tab', { name: 'Graph' }).click();
  await w.waitForTimeout(1500);
});
shot('form-files-timeline', async () => {
  await openProject();
  await tab('Files');
  await w.getByRole('tab', { name: 'Timeline' }).click();
  await w.waitForTimeout(1000);
});
shot('form-viewer', async () => {
  await openProject();
  await tab('Files');
  await w.getByRole('tab', { name: 'List' }).click();
  await w.locator('.files-table .doc-link').first().click();
  await w.waitForTimeout(2500);
});
// A workbook on the document screen: the first project that has one, a cell chosen so the bar names it.
shot('viewer-sheet', async () => {
  const projects = w.locator('.sidebar button.nav-item', { hasText: /SFFA v/ });
  for (let i = (await projects.count()) - 1; i >= 0; i--) {
    await projects.nth(i).click();
    await w.waitForTimeout(600);
    await tab('Files');
    await w.getByRole('tab', { name: 'List' }).click();
    const workbook = w.locator('.files-table .doc-link', { hasText: /\.(xlsx|xlsm|xls|ods)$/ }).first();
    if (!(await workbook.count())) continue;
    await workbook.click();
    await w.locator('.sheet-grid td[data-cell]').first().waitFor({ timeout: 15_000 });
    await w.locator('.sheet-grid td[data-cell="C2"]').first().click();
    await w.waitForTimeout(800);
    return;
  }
  throw new Error('No project in this copy has a workbook to show.');
});
shot('form-palette', async () => {
  await w.keyboard.press('Meta+k');
  await w.waitForTimeout(500);
  await w.keyboard.type('day');
  await w.waitForTimeout(900);
});
shot('form-user-menu', async () => {
  await w.locator('.user-button').click();
  await w.waitForTimeout(400);
});
shot('form-sidebar-menu', async () => {
  await w.locator('.nav-row').first().hover();
  await w.locator('.nav-kebab').first().click();
  await w.waitForTimeout(500);
});
shot('form-project-menu', async () => {
  await openProject();
  await w
    .getByRole('button', { name: /^Actions for/ })
    .last()
    .click();
  await w.waitForTimeout(400);
});

for (const s of shots) {
  if (ONLY ? !ONLY.includes(s.name) : s.name.startsWith('form-') && !process.env.SCREENS_FORMS) continue;
  try {
    await s.fn();
    await snap(s.name);
  } catch (err) {
    console.error('failed', s.name, err.message.split('\n')[0]);
    await snap(`${s.name}-failed`).catch(() => {});
  }
  await w.keyboard.press('Escape').catch(() => {});
  await w.keyboard.press('Escape').catch(() => {});
}
if (process.env.SCREENS_MEASURE) fs.writeFileSync(process.env.SCREENS_MEASURE, JSON.stringify(measures, null, 1));
// Closing can wait on the app's own shutdown; the pictures are saved by now, so stop waiting after a few seconds.
setTimeout(() => process.exit(0), 5000).unref();
await app.close().catch(() => {});
process.exit(0);
