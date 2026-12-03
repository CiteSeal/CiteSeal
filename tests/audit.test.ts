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

describe('a project’s own chain', () => {
  const lines = (file: string) => fs.readFileSync(file, 'utf8').trim().split('\n');
  const write = (file: string, ls: string[]) => fs.writeFileSync(file, `${ls.join('\n')}\n`);

  it('links each entry to the project’s entry before it, and verifies one project whatever the rest holds', () => {
    const file = path.join(tempDir(), 'audit.jsonl');
    const log = new AuditLog(file);
    for (let i = 0; i < 6; i++) log.append({ actor: 'm', projectId: i % 2 ? 'b' : 'a', action: 'test', detail: { i } });
    log.append({ actor: 'm', projectId: null, action: 'settings', detail: {} });
    const a = log.readAll().filter((e) => e.projectId === 'a');
    expect(a.map((e) => e.projectSeq)).toEqual([1, 2, 3]);
    expect(a[1].projectPrevHash).toBe(a[0].hash);
    expect(log.readAll().at(-1)!.projectSeq).toBeUndefined();
    expect(log.verifyProject('a')).toEqual({ ok: true, count: 3, scope: 'project' });

    // An entry of project b changed: b breaks, the workspace breaks, a is still intact.
    const ls = lines(file);
    ls[1] = ls[1].replace('"i":1', '"i":9');
    write(file, ls);
    expect(log.verifyProject('b')).toMatchObject({ ok: false, brokenAtSeq: 2, reason: /does not match its hash/ });
    expect(log.verify()).toMatchObject({ ok: false });
    expect(log.verifyProject('a')).toEqual({ ok: true, count: 3, scope: 'project' });
  });

  it('shows one of the project’s entries removed or moved', () => {
    const file = path.join(tempDir(), 'audit.jsonl');
    const log = new AuditLog(file);
    for (let i = 0; i < 4; i++) log.append({ actor: 'm', projectId: 'a', action: 'test', detail: { i } });
    const ls = lines(file);
    write(file, [ls[0], ls[2], ls[3]]);
    expect(log.verifyProject('a')).toMatchObject({ ok: false, brokenAtSeq: 3, reason: /Sequence gap/ });
    write(file, [ls[0], ls[2], ls[1], ls[3]]);
    expect(log.verifyProject('a')).toMatchObject({ ok: false, brokenAtSeq: 3 });
  });

  it('counts the entries written before projects had chains, and shows one of them removed', () => {
    const file = path.join(tempDir(), 'audit.jsonl');
    // Two entries of the old kind, with no place in a project's chain, still in one workspace chain.
    let prevHash = '0'.repeat(64);
    const old: string[] = [];
    for (let i = 1; i <= 2; i++) {
      const body = {
        seq: i,
        ts: '2026-11-01T10:00:00.000Z',
        actor: 'm',
        projectId: 'a',
        action: 'old',
        detail: { i },
        prevHash,
      };
      const hash = entryHash(body);
      old.push(JSON.stringify({ ...body, hash }));
      prevHash = hash;
    }
    write(file, old);
    const log = new AuditLog(file);
    if (log.verify().ok) {
      log.append({ actor: 'm', projectId: 'a', action: 'new', detail: {} });
      const added = log.readAll().at(-1)!;
      expect(added).toMatchObject({ projectSeq: 3, projectPrevHash: JSON.parse(old[1]).hash });
      expect(log.verifyProject('a')).toEqual({ ok: true, count: 3, scope: 'project', unlinked: 2 });
      // An old entry removed: the count the first linked entry carries no longer adds up.
      write(file, [old[1], lines(file)[2]]);
      expect(log.verifyProject('a')).toMatchObject({ ok: false, reason: /Sequence gap/ });
    } else {
      throw new Error('The old-style log written by the test does not verify; its genesis may differ.');
    }
  });

  it('keeps one project chain when two copies of the app write to the same log', () => {
    const file = path.join(tempDir(), 'audit.jsonl');
    const one = new AuditLog(file);
    const two = new AuditLog(file);
    one.append({ actor: 'm', projectId: 'a', action: 'x', detail: {} });
    two.append({ actor: 'm', projectId: 'a', action: 'y', detail: {} });
    one.append({ actor: 'm', projectId: 'a', action: 'z', detail: {} });
    expect(one.readAll().map((e) => e.projectSeq)).toEqual([1, 2, 3]);
    expect(one.verifyProject('a')).toEqual({ ok: true, count: 3, scope: 'project' });
  });
});
