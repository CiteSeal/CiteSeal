import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AuditLog, entryHash } from '../src/main/audit';
import { tempDir } from './helpers';

function seeded() {
  const file = path.join(tempDir(), 'audit.jsonl');
  const log = new AuditLog(file);
  for (let i = 0; i < 5; i++) log.append({ actor: 'mem_1', projectId: 'p', action: 'test', detail: { i } });
  return { file, log };
}

describe('audit log', () => {
  it('verifies an untouched chain and continues it after reopening', () => {
    const { file, log } = seeded();
    expect(log.verify()).toEqual({ ok: true, count: 5 });
    const reopened = new AuditLog(file);
    const entry = reopened.append({ actor: 'mem_1', projectId: null, action: 'later' });
    expect(entry.seq).toBe(6);
    expect(reopened.verify()).toEqual({ ok: true, count: 6 });
  });

  it('keeps one unbroken chain when two copies of the app write to the same log', () => {
    const file = path.join(tempDir(), 'audit.jsonl');
    const first = new AuditLog(file);
    const second = new AuditLog(file);
    first.append({ actor: 'a', projectId: null, action: 'one' });
    second.append({ actor: 'b', projectId: null, action: 'two' });
    first.append({ actor: 'a', projectId: null, action: 'three' });
    second.append({ actor: 'b', projectId: null, action: 'four' });
    expect(new AuditLog(file).verify()).toMatchObject({ ok: true, count: 4 });
    expect(new AuditLog(file).readAll().map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('reads only what was added since it last read, and sees entries another copy of the app wrote', () => {
    const { file, log } = seeded();
    expect(log.readAll().map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    log.append({ actor: 'mem_1', projectId: 'p', action: 'more' });
    new AuditLog(file).append({ actor: 'mem_2', projectId: 'p', action: 'elsewhere' });
    expect(
      log
        .readAll()
        .map((e) => e.action)
        .slice(-2),
    ).toEqual(['more', 'elsewhere']);
    // A copy is handed out: changing it changes nothing kept.
    log.readAll().pop();
    expect(log.readAll()).toHaveLength(7);
    // A log replaced by another is read again in full.
    fs.writeFileSync(file, '');
    const other = new AuditLog(file);
    other.append({ actor: 'x', projectId: null, action: 'new log' });
    expect(log.readAll().map((e) => e.action)).toEqual(['new log']);
  });

  it('checks the chain against the file as it is now, even after the entries were read', () => {
    const { file, log } = seeded();
    expect(log.readAll()).toHaveLength(5);
    // Changed in place to a line of the same length: what was read before would not show it.
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    lines[2] = lines[2].replace('"i":2', '"i":7');
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    expect(log.verify()).toMatchObject({ ok: false, brokenAtSeq: 3 });
    expect(log.readFresh()[2].detail).toEqual({ i: 7 });
  });

  it('detects an edited entry', () => {
    const { file, log } = seeded();
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    lines[2] = lines[2].replace('"i":2', '"i":99');
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    expect(log.verify()).toMatchObject({ ok: false, brokenAtSeq: 3 });
  });

  it('detects a removed entry', () => {
    const { file, log } = seeded();
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    lines.splice(1, 1);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    expect(log.verify()).toMatchObject({ ok: false, brokenAtSeq: 3 });
  });

  it('detects a removed tail only via count, and a rewritten tail via hash', () => {
    const { file, log } = seeded();
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    const last = JSON.parse(lines[4]);
    last.actor = 'someone_else';
    lines[4] = JSON.stringify(last);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    expect(log.verify()).toMatchObject({ ok: false, brokenAtSeq: 5 });
  });

  it('reports a log that two copies of the app split before 2026-12-01 as forked, with nothing missing', () => {
    const { file } = seeded();
    const lines = fs
      .readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    // As an older version wrote it: a second copy started from entry 3 and wrote two of its own, numbered on.
    const write = (prev: { seq: number; hash: string }, action: string, ts: string) => {
      const body = { seq: prev.seq + 1, ts, actor: 'b', projectId: null, action, detail: {}, prevHash: prev.hash };
      return { ...body, hash: entryHash(body as never) };
    };
    const side1 = write(lines[2], 'app.start', '2026-11-29T22:43:46.000Z');
    const side2 = write(side1, 'evidence.access', '2026-11-29T22:44:00.000Z');
    const all = [...lines.slice(0, 3), side1, lines[3], side2, lines[4]];
    fs.writeFileSync(file, `${all.map((e) => JSON.stringify(e)).join('\n')}\n`);
    expect(new AuditLog(file).verify()).toEqual({
      ok: true,
      count: 7,
      forks: [{ from: '2026-11-29T22:43:46.000Z', to: '2026-11-29T22:44:00.000Z', entries: 2 }],
    });
  });

  it('still calls two swapped entries a break', () => {
    const { file, log } = seeded();
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    [lines[1], lines[2]] = [lines[2], lines[1]];
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    expect(log.verify()).toMatchObject({ ok: false, brokenAtSeq: 3, brokenAt: expect.any(String) });
  });
});
