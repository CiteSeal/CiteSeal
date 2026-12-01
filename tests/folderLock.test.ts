import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lockDataFolder } from '../src/main/folderLock';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lock-'));

describe('lockDataFolder', () => {
  it('refuses a folder another running copy holds', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'app.lock'), String(process.ppid));
    expect(lockDataFolder(dir)).toEqual({ heldBy: process.ppid });
  });

  it('takes over a lock left by a copy that is no longer running', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'app.lock'), '999999');
    const lock = lockDataFolder(dir);
    expect('release' in lock).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'app.lock'), 'utf8')).toBe(String(process.pid));
  });

  it('frees the folder on release', () => {
    const dir = tmp();
    const lock = lockDataFolder(dir);
    if (!('release' in lock)) throw new Error('not locked');
    lock.release();
    expect(fs.existsSync(path.join(dir, 'app.lock'))).toBe(false);
    expect('release' in lockDataFolder(dir)).toBe(true);
  });
});
