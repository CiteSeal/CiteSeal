import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveChosenFile } from '../src/main/util';

describe('saving a file a person chose the place of', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-chosen-'));
  });
  afterEach(() => {
    fs.chmodSync(dir, 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes the file and leaves nothing beside it', () => {
    saveChosenFile(path.join(dir, 'a.xlsx'), Buffer.from('x'));
    expect(fs.readdirSync(dir)).toEqual(['a.xlsx']);
  });

  it('tells a folder that cannot be written to in a sentence, with no code or path', () => {
    if (process.getuid?.() === 0) return; // root writes anywhere
    fs.chmodSync(dir, 0o555);
    const attempt = () => saveChosenFile(path.join(dir, 'a.xlsx'), Buffer.from('x'));
    expect(attempt).toThrow('"a.xlsx" was not saved. This app is not allowed to write in that folder.');
    expect(attempt).not.toThrow(/EACCES|\//);
    fs.chmodSync(dir, 0o755);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('says when the folder is gone and keeps no partial file', () => {
    expect(() => saveChosenFile(path.join(dir, 'gone', 'a.xlsx'), 'x')).toThrow('That folder no longer exists.');
  });

  it('leaves an earlier file as it was when the new one cannot be written', () => {
    const file = path.join(dir, 'a.txt');
    fs.writeFileSync(file, 'old');
    // A folder where the temporary file would go makes the write fail after the earlier file was checked.
    fs.mkdirSync(`${file}.${process.pid}.saving`);
    expect(() => saveChosenFile(file, 'new')).toThrow('There is a folder with that name.');
    expect(fs.readFileSync(file, 'utf8')).toBe('old');
  });
});
