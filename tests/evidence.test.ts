import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IntegrityError, OutOfScopeError } from '../src/main/evidence';
import { sha256Hex } from '../src/main/util';
import { fixture } from './helpers';

describe('evidence store', () => {
  it('acquires, hashes, stores read-only and logs custody', async () => {
    const f = fixture();
    const rec = await f.evidence.acquire({ projectId: f.project.id, source: f.source, connector: f.drive, fileRef: '/Case/contract.txt', actor: 'agent:mem_1' });
    const original = f.drive.files.get('/Case/contract.txt')!.bytes;
    expect(rec.sha256).toBe(sha256Hex(original));
    expect(rec.providerHashVerified).toBe(true);
    expect(rec.version).toBe('v1');
    const blob = path.join(f.dir, 'evidence', rec.sha256);
    expect(fs.statSync(blob).mode & 0o222).toBe(0); // no write bits
    const logged = f.audit.readAll().find((e) => e.action === 'evidence.acquire')!;
    expect(logged.detail).toMatchObject({ sha256: rec.sha256, path: '/Case/contract.txt', providerHashVerified: true });
  });

  it('reuses the stored copy for the same version and re-acquires when the file changes', async () => {
    const f = fixture();
    const args = { projectId: f.project.id, source: f.source, connector: f.drive, fileRef: '/Case/contract.txt', actor: 'a' };
    const first = await f.evidence.acquire(args);
    const again = await f.evidence.acquire(args);
    expect(again.id).toBe(first.id);
    expect(f.drive.downloads).toBe(1);
    f.drive.put('/Case/contract.txt', 'amended text');
    const changed = await f.evidence.acquire(args);
    expect(changed.id).not.toBe(first.id);
    expect(changed.version).toBe('v2');
    expect(f.store.db.evidence).toHaveLength(2); // both versions are retained
  });

  it('refuses files outside the source folder', async () => {
    const f = fixture();
    await expect(
      f.evidence.acquire({ projectId: f.project.id, source: f.source, connector: f.drive, fileRef: '/Private/secret.txt', actor: 'a' }),
    ).rejects.toBeInstanceOf(OutOfScopeError);
    expect(f.drive.downloads).toBe(0);
  });

  it('fails acquisition when bytes do not match the provider hash', async () => {
    const f = fixture();
    f.drive.corrupt = Buffer.from('tampered in transit');
    await expect(
      f.evidence.acquire({ projectId: f.project.id, source: f.source, connector: f.drive, fileRef: '/Case/contract.txt', actor: 'a' }),
    ).rejects.toBeInstanceOf(IntegrityError);
    expect(f.store.db.evidence).toHaveLength(0);
    expect(f.audit.readAll().some((e) => e.action === 'evidence.integrity_failure')).toBe(true);
  });

  it('detects a stored copy that was altered on disk', async () => {
    const f = fixture();
    const rec = await f.evidence.acquire({ projectId: f.project.id, source: f.source, connector: f.drive, fileRef: '/Case/contract.txt', actor: 'a' });
    const blob = path.join(f.dir, 'evidence', rec.sha256);
    fs.chmodSync(blob, 0o644);
    fs.writeFileSync(blob, 'altered');
    expect(() => f.evidence.readVerified(rec)).toThrow(IntegrityError);
    expect(await f.evidence.verifyAll(f.project.id)).toEqual({ checked: 1, failed: [rec.id], unreachable: 0 });
  });
});
