import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CloudEntry, Source } from '../src/shared/types';
import { FolderDrive } from '../src/main/connectors/demo';
import { dropboxContentHash, dropboxContentHasher } from '../src/main/connectors/dropbox';
import {
  type AcquisitionLimits,
  acquisitionRoute,
  type Connector,
  DEFAULT_LIMITS,
  IN_MEMORY_LIMIT,
  LARGE_FILE_LIMIT,
  refusalText,
  sizeText,
} from '../src/main/connectors/types';
import { IntegrityError, TooLargeForMemory } from '../src/main/evidence';
import { sha256Hex } from '../src/main/util';
import { fakeDropbox, fixture, tempDir } from './helpers';

/** Limits small enough that a few bytes take the large-file path: over 16 bytes is too large for memory. */
const TINY: AcquisitionLimits = { inMemory: 16, large: 1000, largeKinds: new Set(['.big']) };

/** A fixture whose store uses TINY, with a folder on this computer holding `files`, read through FolderDrive. */
function localFixture(files: Record<string, string | Buffer>) {
  const f = fixture();
  f.evidence.limits = TINY;
  const root = tempDir();
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(root, name), content);
  const drive = new FolderDrive('local', root);
  const source: Source = { ...f.source, id: 'src_local', provider: 'local', root: null };
  const acquire = (ref: string, connector: Connector = drive) =>
    f.evidence.acquire({ projectId: f.project.id, source, connector, fileRef: ref, actor: 'mem_1' });
  /** What is left in the folder for files coming in; it is there only while one is. */
  const incoming = () => {
    const dir = path.join(f.dir, 'evidence-incoming');
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  };
  return { ...f, root, drive, source, acquire, incoming };
}

/** A connector that is `drive` except where `over` says otherwise. */
function around(drive: Connector, over: Partial<Connector>): Connector {
  return {
    provider: drive.provider,
    account: () => drive.account(),
    list: (folder) => drive.list(folder),
    stat: (ref) => drive.stat(ref),
    search: (q, root) => drive.search(q, root),
    download: (entry) => drive.download(entry),
    ...(drive.downloadStream ? { downloadStream: (entry: CloudEntry) => drive.downloadStream!(entry) } : {}),
    within: (entry, root) => drive.within(entry, root),
    recomputeHash: (algo, bytes) => drive.recomputeHash(algo, bytes),
    ...(drive.hasher ? { hasher: (algo: string) => drive.hasher!(algo) } : {}),
    ...over,
  };
}

const LARGE = 'A mailbox far larger than sixteen bytes, read a piece at a time.\n'.repeat(4);

describe('which files may be acquired, and how', () => {
  it('reads every file up to the in-memory limit into memory, whatever its kind', () => {
    expect(acquisitionRoute('a.pdf', IN_MEMORY_LIMIT)).toBe('memory');
    expect(acquisitionRoute('a.pst', 10)).toBe('memory');
    expect(acquisitionRoute('no size', undefined)).toBe('memory');
  });

  it('streams a large file only of a kind read from disk, up to the large limit', () => {
    expect(acquisitionRoute('a.big', 17, TINY)).toBe('stream');
    expect(acquisitionRoute('A.BIG', 1000, TINY)).toBe('stream');
    expect(acquisitionRoute('a.big', 1001, TINY)).toBe('refuse');
    expect(acquisitionRoute('a.pdf', 17, TINY)).toBe('refuse');
    expect(acquisitionRoute('big', 17, TINY)).toBe('refuse');
  });

  it('streams only Outlook data files: everything else over 200 MB is refused as before', () => {
    expect([...DEFAULT_LIMITS.largeKinds].sort()).toEqual(['.ost', '.pst']);
    for (const name of ['a.pst', 'B.OST']) expect(acquisitionRoute(name, IN_MEMORY_LIMIT + 1)).toBe('stream');
    expect(acquisitionRoute('a.pst', LARGE_FILE_LIMIT)).toBe('stream');
    expect(acquisitionRoute('a.pst', LARGE_FILE_LIMIT + 1)).toBe('refuse');
    for (const name of ['a.mp4', 'a.wav', 'a.zip']) expect(acquisitionRoute(name, IN_MEMORY_LIMIT + 1)).toBe('refuse');
    expect(LARGE_FILE_LIMIT).toBe(50 * 1024 ** 3);
    expect(refusalText('mail.pst', 60 * 1024 ** 3)).toBe(
      '"mail.pst" is 60 GB, larger than the 50 GB the app can acquire for this kind of file.',
    );
  });

  it('says why a file is refused, with its size and the limit for its kind', () => {
    expect(refusalText('film.mp4', 300 * 1024 * 1024)).toBe(
      '"film.mp4" is 300 MB, larger than the 200 MB the app can acquire for this kind of file.',
    );
    expect(refusalText('x.big', 1500, TINY)).toBe(
      '"x.big" is 1.5 KB, larger than the 1000 bytes the app can acquire for this kind of file.',
    );
    expect(sizeText(50 * 1024 ** 3)).toBe('50 GB');
  });
});

describe('the Dropbox content hash a piece at a time', () => {
  it('comes out as the whole-file hash, whatever size the pieces are', () => {
    const bytes = Buffer.alloc(9 * 1024 * 1024 + 123);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 0xff;
    for (const piece of [1000, 4 * 1024 * 1024, 3 * 1024 * 1024 + 7]) {
      const h = dropboxContentHasher();
      for (let off = 0; off < bytes.length; off += piece) h.update(bytes.subarray(off, off + piece));
      expect(h.digest()).toBe(dropboxContentHash(bytes));
    }
    const empty = dropboxContentHasher();
    expect(empty.digest()).toBe(dropboxContentHash(Buffer.alloc(0)));
  });
});

describe('acquiring a file too large for memory', () => {
  it('streams it to a sealed copy with the right SHA-256, never asking for it whole', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const whole = vi.fn(() => Promise.reject(new Error('asked for the whole file')));
    const rec = await f.acquire('/mail.big', around(f.drive, { download: whole }));
    expect(whole).not.toHaveBeenCalled();
    expect(rec.sha256).toBe(sha256Hex(Buffer.from(LARGE)));
    expect(rec.size).toBe(Buffer.byteLength(LARGE));
    // The folder's own SHA-256 was worked out as the pieces went by.
    expect(rec.providerHashVerified).toBe(true);
    const sealed = path.join(f.dir, 'evidence', rec.sha256);
    expect(fs.readFileSync(sealed, 'utf8')).toBe(LARGE);
    expect(fs.statSync(sealed).mode & 0o222).toBe(0);
    expect(f.incoming()).toEqual([]);
    const logged = f.audit.readAll().find((e) => e.action === 'evidence.acquire')!;
    expect(logged.detail).toMatchObject({ sha256: rec.sha256, size: rec.size, providerHashVerified: true });
  });

  it("checks Dropbox's content hash while streaming", async () => {
    const f = fixture();
    f.evidence.limits = TINY;
    const { connector } = fakeDropbox({ mount: '/Case', ids: 'a', files: { '/mail.big': LARGE } });
    const source: Source = {
      ...f.source,
      provider: 'dropbox',
      root: { ref: 'id:a/', kind: 'folder', name: 'Case', path: '/Case' },
    };
    const whole = vi.fn(() => Promise.reject(new Error('asked for the whole file')));
    const rec = await f.evidence.acquire({
      projectId: f.project.id,
      source,
      connector: around(connector, { download: whole }),
      fileRef: 'id:a/mail.big',
      actor: 'mem_1',
    });
    expect(whole).not.toHaveBeenCalled();
    expect(rec.sha256).toBe(sha256Hex(Buffer.from(LARGE)));
    expect(rec.providerHash?.algo).toBe('dropbox-content-hash');
    expect(rec.providerHashVerified).toBe(true);
  });

  it("refuses a stream that does not match the source's hash twice, keeping nothing", async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const lying = around(f.drive, {
      stat: async (ref) => ({ ...(await f.drive.stat(ref)), providerHash: { algo: 'sha256', value: '0'.repeat(64) } }),
    });
    await expect(f.acquire('/mail.big', lying)).rejects.toThrow(IntegrityError);
    expect(fs.readdirSync(path.join(f.dir, 'evidence'))).toEqual([]);
    expect(f.incoming()).toEqual([]);
    expect(f.audit.readAll().some((e) => e.action === 'evidence.integrity_failure')).toBe(true);
  });

  it('refuses a file over the limit for its kind, with the size and the limit', async () => {
    const f = localFixture({ 'huge.big': 'x'.repeat(1001), 'scan.pdf': 'y'.repeat(17) });
    await expect(f.acquire('/huge.big')).rejects.toThrow(
      '"huge.big" is 1001 bytes, larger than the 1000 bytes the app can acquire for this kind of file.',
    );
    await expect(f.acquire('/scan.pdf')).rejects.toThrow(
      '"scan.pdf" is 17 bytes, larger than the 16 bytes the app can acquire for this kind of file.',
    );
  });

  it('says so when the place it is kept cannot be read a piece at a time', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const noStream = around(f.drive, {});
    delete noStream.downloadStream;
    await expect(f.acquire('/mail.big', noStream)).rejects.toThrow(
      'can be acquired only from a place the app reads a piece at a time',
    );
  });

  it('refuses, keeping nothing, when there is no room for it', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    f.evidence.freeBytes = () => 100;
    await expect(f.acquire('/mail.big')).rejects.toThrow(
      'There is not enough free space on this computer to acquire "mail.big" (260 bytes): the app needs 512 MB where it keeps its copies, and 100 bytes is free there.',
    );
    expect(f.incoming()).toEqual([]);
  });

  it('leaves no partial file when the download breaks off, and can be tried again', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const breaking = around(f.drive, {
      async *downloadStream() {
        yield Buffer.from(LARGE.slice(0, 40));
        throw new Error('The network connection was lost.');
      },
    });
    await expect(f.acquire('/mail.big', breaking)).rejects.toThrow('The network connection was lost.');
    expect(f.incoming()).toEqual([]);
    expect(fs.readdirSync(path.join(f.dir, 'evidence'))).toEqual([]);
    expect(f.store.db.evidence.filter((e) => e.name === 'mail.big')).toEqual([]);
    const rec = await f.acquire('/mail.big');
    expect(rec.sha256).toBe(sha256Hex(Buffer.from(LARGE)));
  });

  it('cleans up files half streamed in by an earlier run', async () => {
    const f = localFixture({});
    fs.mkdirSync(path.join(f.dir, 'evidence-incoming'));
    fs.writeFileSync(path.join(f.dir, 'evidence-incoming', 'in_left.partial'), 'half');
    expect(f.incoming()).toEqual(['in_left.partial']);
    const { EvidenceStore } = await import('../src/main/evidence');
    new EvidenceStore(f.dir, f.store, f.audit);
    expect(f.incoming()).toEqual([]);
  });

  it('fails a file on this computer that changed while it was being read', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const entry = await f.drive.stat('/mail.big');
    fs.appendFileSync(path.join(f.root, 'mail.big'), 'more');
    const read = async () => {
      for await (const piece of f.drive.downloadStream(entry)) void piece;
    };
    await expect(read()).rejects.toThrow('"mail.big" changed while it was being read');
  });
});

describe('a large copy read by path', () => {
  it('is refused as a Buffer, saying why in words a person can act on', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const rec = await f.acquire('/mail.big');
    expect(() => f.evidence.readVerified(rec)).toThrow(TooLargeForMemory);
    expect(() => f.evidence.readVerified(rec)).toThrow(
      '"mail.big" is 260 bytes. A file over 16 bytes is read only from the copy on disk, by the reader for its kind (an Outlook data file as a mailbox, on its own screen, by search and by the assistant\'s reading tools), and cannot be read whole for this.',
    );
  });

  it('is handed over once its SHA-256 is checked, and hashed again only once it changes', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const rec = await f.acquire('/mail.big');
    const reads = vi.spyOn(fs, 'createReadStream');
    try {
      const file = await f.evidence.verifiedPath(rec);
      expect(sha256Hex(fs.readFileSync(file))).toBe(rec.sha256);
      // Random access by path, as a reader does it.
      const handle = await fs.promises.open(file, 'r');
      const piece = Buffer.alloc(7);
      await handle.read(piece, 0, 7, 2);
      await handle.close();
      expect(piece.toString()).toBe(LARGE.slice(2, 9));
      const hashed = reads.mock.calls.length;
      expect(hashed).toBe(1);
      await Promise.all([f.evidence.verifiedPath(rec), f.evidence.verifiedPath(rec)]);
      expect(reads.mock.calls.length).toBe(hashed);
      // Tampered with: the change is seen, and the copy refused.
      fs.chmodSync(file, 0o644);
      fs.writeFileSync(file, LARGE.replace('mailbox', 'MAILBOX'));
      await expect(f.evidence.verifiedPath(rec)).rejects.toThrow(IntegrityError);
      await expect(f.evidence.verifiedPath(rec)).rejects.toThrow('no longer matches its recorded SHA-256');
    } finally {
      reads.mockRestore();
    }
  });

  it('works for a record of any size', async () => {
    const f = fixture();
    const rec = await f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/contract.txt',
      actor: 'mem_1',
    });
    const file = await f.evidence.verifiedPath(rec);
    expect(fs.readFileSync(file)).toEqual(f.evidence.readVerified(rec));
  });

  it('is fetched again by streaming when no sealed copy is kept, and only if it is the same file', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    f.evidence.keepCopies = () => false;
    f.evidence.resolve = () => ({ connector: f.drive, source: f.source });
    const rec = await f.acquire('/mail.big');
    expect(f.evidence.isKept(rec)).toBe(false);
    f.evidence.releaseWorkingCopies();
    expect(f.evidence.hasCopy(rec)).toBe(false);
    await f.evidence.ensure(rec);
    expect(sha256Hex(fs.readFileSync(await f.evidence.verifiedPath(rec)))).toBe(rec.sha256);
    // Changed at its source since: refused, and nothing of the new version is left in the store.
    f.evidence.releaseWorkingCopies();
    fs.writeFileSync(path.join(f.root, 'mail.big'), LARGE.toUpperCase());
    await expect(f.evidence.ensure(rec)).rejects.toThrow('has changed at its source since it was acquired');
    expect(fs.readdirSync(path.join(f.dir, 'evidence-working'))).toEqual([]);
    expect(f.incoming()).toEqual([]);
  });

  it('reuses the copy of the same version after checking it by path', async () => {
    const f = localFixture({ 'mail.big': LARGE });
    const first = await f.acquire('/mail.big');
    const again = await f.acquire('/mail.big');
    expect(again.id).toBe(first.id);
  });
});

describe('a folder on this computer holding a file too large for memory', () => {
  it('lists it without reading it whole', async () => {
    const root = tempDir();
    const file = path.join(root, 'archive.pst');
    // Sparse: as large as it says, without writing 200 MB.
    fs.closeSync(fs.openSync(file, 'w'));
    fs.truncateSync(file, IN_MEMORY_LIMIT + 1);
    const drive = new FolderDrive('local', root);
    const whole = vi.spyOn(fs, 'readFileSync');
    try {
      const [entry] = (await drive.list(null)).entries;
      expect(entry).toMatchObject({ name: 'archive.pst', size: IN_MEMORY_LIMIT + 1 });
      expect(entry.providerHash).toBeUndefined();
      expect(whole.mock.calls.filter(([p]) => String(p).endsWith('archive.pst'))).toEqual([]);
    } finally {
      whole.mockRestore();
    }
  });
});

describe('a file within the in-memory limit', () => {
  it('is downloaded whole as before, never streamed, from a folder on this computer', async () => {
    const f = localFixture({ 'note.big': 'sixteen bytes ok' });
    const streamed = vi.fn(() => {
      throw new Error('streamed');
    });
    const rec = await f.acquire('/note.big', around(f.drive, { downloadStream: streamed }));
    expect(streamed).not.toHaveBeenCalled();
    expect(f.evidence.readVerified(rec).toString()).toBe('sixteen bytes ok');
  });
});

describe('a cloud file within the in-memory limit', () => {
  /** A Dropbox source and connector holding one small file, with `download` forbidden: only streaming may fetch it. */
  function cloudFixture(content: string) {
    const f = fixture();
    const { connector } = fakeDropbox({ mount: '/Case', ids: 'a', files: { '/note.txt': content } });
    const source: Source = {
      ...f.source,
      provider: 'dropbox',
      root: { ref: 'id:a/', kind: 'folder', name: 'Case', path: '/Case' },
    };
    const whole = vi.fn(() => Promise.reject(new Error('asked for the whole file')));
    const acquire = (over: Partial<Connector> = {}) =>
      f.evidence.acquire({
        projectId: f.project.id,
        source,
        connector: around(connector, { download: whole, ...over }),
        fileRef: 'id:a/note.txt',
        actor: 'mem_1',
      });
    return { ...f, connector, source, whole, acquire };
  }

  it('is streamed to disk as it is downloaded, never asked for whole', async () => {
    const f = cloudFixture('sixteen bytes ok');
    const rec = await f.acquire();
    expect(f.whole).not.toHaveBeenCalled();
    expect(rec.sha256).toBe(sha256Hex(Buffer.from('sixteen bytes ok')));
    expect(rec.providerHash?.algo).toBe('dropbox-content-hash');
    expect(rec.providerHashVerified).toBe(true);
    expect(f.evidence.readVerified(rec).toString()).toBe('sixteen bytes ok');
    const incoming = path.join(f.dir, 'evidence-incoming');
    expect(fs.existsSync(incoming) ? fs.readdirSync(incoming) : []).toEqual([]);
  });

  it('is fetched again by streaming when no sealed copy is kept, and only if it is the same file', async () => {
    const f = cloudFixture('sixteen bytes ok');
    f.evidence.keepCopies = () => false;
    f.evidence.resolve = () => ({ connector: f.connector, source: f.source });
    const rec = await f.acquire();
    f.evidence.releaseWorkingCopies();
    expect(f.evidence.hasCopy(rec)).toBe(false);
    await f.evidence.ensure(rec);
    expect(f.evidence.readVerified(rec).toString()).toBe('sixteen bytes ok');
    expect(f.whole).not.toHaveBeenCalled();
  });

  it('does not let a stream past the in-memory limit when the source said a smaller size', async () => {
    const f = cloudFixture('x'.repeat(17));
    f.evidence.limits = TINY;
    const small = vi.fn(async (ref: string) => ({ ...(await f.connector.stat(ref)), size: 10 }));
    await expect(f.acquire({ stat: small })).rejects.toThrow(
      '"note.txt" is 17 bytes, larger than the 16 bytes the app can acquire for this kind of file.',
    );
    expect(fs.readdirSync(path.join(f.dir, 'evidence'))).toEqual([]);
    const incoming = path.join(f.dir, 'evidence-incoming');
    expect(fs.existsSync(incoming) ? fs.readdirSync(incoming) : []).toEqual([]);
  });
});
