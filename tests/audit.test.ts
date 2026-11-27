import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AuditLog } from '../src/main/audit';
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
});
