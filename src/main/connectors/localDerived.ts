import fs from 'node:fs';
import path from 'node:path';
import { DERIVED_FOLDER } from './derived';
import { ReadOnlyViolation } from './types';

/**
 * The one thing the app adds to a folder on this computer: a document the assistant wrote and was
 * asked to save, as a new file in a `_CiteSeal` folder directly inside the project's folder.
 *
 * It can make that folder and create a new file in it, and nothing else. A file is opened with the
 * "wx" flag, which fails rather than touch a file that is already there, so nothing is ever replaced:
 * a name already taken gets " (2)", " (3)" and so on. A `_CiteSeal` that is not a plain folder (a
 * link to somewhere else, say) is refused.
 */
const SAFE_NAME = /^[^\\/:*?"<>|\u0000-\u001f]{1,200}$/;

/** Saves `bytes` as a new file and returns where it went. `folder` is the project's folder on this computer. */
export function saveLocalNew(folder: string, name: string, bytes: Buffer): string {
  if (!SAFE_NAME.test(name) || name === '.' || name === '..')
    throw new ReadOnlyViolation(`"${name}" is not a file name the app can save under.`);
  const root = fs.realpathSync(folder);
  const dir = path.join(root, DERIVED_FOLDER);
  try {
    fs.mkdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  const st = fs.lstatSync(dir);
  if (!st.isDirectory() || st.isSymbolicLink())
    throw new ReadOnlyViolation(`"${dir}" is not a plain folder, so nothing was saved in it.`);
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; n < 1000; n++) {
    const file = path.join(dir, n === 1 ? name : `${stem} (${n})${ext}`);
    let fd: number;
    try {
      fd = fs.openSync(file, 'wx', 0o444);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw err;
    }
    try {
      fs.writeSync(fd, bytes);
    } finally {
      fs.closeSync(fd);
    }
    return file;
  }
  throw new Error(`Too many files named "${name}" in ${dir}.`);
}
