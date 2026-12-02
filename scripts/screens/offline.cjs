// Loaded into the screenshot copy of the app, in the main process and in the engine (through
// CITESEAL_DEV_PRELOAD): every network request fails, so the copy shows the last data it fetched and can never
// change anything on a workspace server, a cloud drive or a model provider. Each process that loads it leaves a
// mark in CITESEAL_OFFLINE_MARKS, and capture.mjs takes no picture until the engine's mark is there.
const fs = require('node:fs');
const path = require('node:path');
const refuse = async (input) => {
  throw new TypeError(`offline for screenshots: ${String(input?.url ?? input)}`);
};
globalThis.fetch = refuse;
for (const name of ['node:http', 'node:https', 'http', 'https']) {
  const mod = require(name);
  const no = () => {
    throw new Error(`offline for screenshots: ${name}`);
  };
  mod.request = no;
  mod.get = no;
}
const marks = process.env.CITESEAL_OFFLINE_MARKS;
if (marks) {
  fs.mkdirSync(marks, { recursive: true });
  const kind = process.type === 'utility' ? 'engine' : (process.type ?? 'node');
  fs.writeFileSync(path.join(marks, `${kind}-${process.pid}`), '');
}
