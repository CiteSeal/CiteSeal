import fs from 'node:fs';
import path from 'node:path';
import type { EvidenceRecord, Source } from '../shared/types';
import type { AuditLog } from './audit';
import type { Connector } from './connectors/types';
import { MAX_DOWNLOAD_BYTES } from './connectors/types';
import { type ExtractedText, type ExtractOptions, extractPages } from './extract';
import type { VideoOpener } from './forensics/video';
import type { Store } from './store';
import { atomicWrite, newId, now, readJson, sha256Hex } from './util';

export class IntegrityError extends Error {}
export class OutOfScopeError extends Error {}

/**
 * Content-addressed evidence store. Every document the agent reads is first
 * acquired here: stat'ed, downloaded, hashed, checked against the provider's
 * own hash, written read-only under its SHA-256, and logged.
 */
export class EvidenceStore {
  private readonly dir: string;
  /** Called once for each newly created record (not for reuse of a stored copy). */
  onAcquire: ((rec: EvidenceRecord) => void) | null = null;
  /** Reads text in images and scanned pages. Set by the app; absent in most tests. */
  ocr: ExtractOptions['ocr'];
  /** Decodes videos into still pictures. Set by the app; absent in most tests. */
  video: VideoOpener | undefined;

  constructor(dataDir: string, private readonly store: Store, private readonly audit: AuditLog) {
    this.dir = path.join(dataDir, 'evidence');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  private blobPath(sha256: string): string {
    return path.join(this.dir, sha256);
  }

  get(evidenceId: string, projectId: string): EvidenceRecord {
    const rec = this.store.db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
    if (!rec) throw new Error(`No evidence record ${evidenceId} in this project.`);
    return rec;
  }

  /** Read the stored bytes, re-hashing them so silent corruption or tampering is caught on every use. */
  readVerified(rec: EvidenceRecord): Buffer {
    const bytes = fs.readFileSync(this.blobPath(rec.sha256));
    if (sha256Hex(bytes) !== rec.sha256) {
      throw new IntegrityError(`Stored copy of "${rec.name}" no longer matches its recorded SHA-256 ${rec.sha256}.`);
    }
    return bytes;
  }

  async acquire(args: {
    projectId: string;
    source: Source;
    connector: Connector;
    fileRef: string;
    actor: string;
  }): Promise<EvidenceRecord> {
    const { projectId, source, connector, fileRef, actor } = args;
    let entry = await connector.stat(fileRef);
    if (entry.kind !== 'file') throw new Error('That reference is a folder, not a file.');
    if (!connector.within(entry, source.root)) {
      throw new OutOfScopeError(`"${entry.path}" is outside the folder this source is limited to.`);
    }
    if ((entry.size ?? 0) > MAX_DOWNLOAD_BYTES) {
      throw new Error(`"${entry.name}" is larger than the ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB acquisition limit.`);
    }

    // Same file at the same provider version: reuse the stored copy after re-verifying it.
    const existing = this.store.db.evidence.find(
      (e) => e.projectId === projectId && e.sourceId === source.id && e.fileRef === fileRef &&
        e.version !== null && e.version === (entry.version ?? null),
    );
    if (existing && fs.existsSync(this.blobPath(existing.sha256))) {
      this.readVerified(existing);
      return existing;
    }

    let bytes = await connector.download(entry);
    let verified = this.checkProviderHash(connector, entry.providerHash, bytes);
    if (verified === false) {
      // The file may have changed between stat and download; take one fresh look before failing.
      entry = await connector.stat(fileRef);
      bytes = await connector.download(entry);
      verified = this.checkProviderHash(connector, entry.providerHash, bytes);
      if (verified === false) {
        this.audit.append({
          actor, projectId, action: 'evidence.integrity_failure',
          detail: { provider: source.provider, path: entry.path, providerHash: entry.providerHash },
        });
        throw new IntegrityError(`Downloaded bytes for "${entry.name}" do not match the hash ${source.provider} reports.`);
      }
    }

    const sha256 = sha256Hex(bytes);
    const blob = this.blobPath(sha256);
    if (!fs.existsSync(blob)) atomicWrite(blob, bytes, 0o444);

    const rec: EvidenceRecord = {
      id: newId('ev'),
      projectId,
      sourceId: source.id,
      provider: source.provider,
      fileRef,
      name: entry.name,
      path: entry.path,
      version: entry.version ?? null,
      size: bytes.length,
      sha256,
      providerHash: entry.providerHash ?? null,
      providerHashVerified: verified,
      modifiedAt: entry.modifiedAt ?? null,
      acquiredAt: now(),
      acquiredBy: actor,
    };
    this.store.db.evidence.push(rec);
    this.store.save();
    this.audit.append({
      actor, projectId, action: 'evidence.acquire',
      detail: {
        evidenceId: rec.id, provider: rec.provider, path: rec.path, version: rec.version, size: rec.size,
        sha256, providerHash: rec.providerHash, providerHashVerified: verified,
      },
    });
    this.onAcquire?.(rec);
    return rec;
  }

  private checkProviderHash(
    connector: Connector,
    providerHash: { algo: string; value: string } | undefined,
    bytes: Buffer,
  ): boolean | null {
    if (!providerHash) return null;
    const ours = connector.recomputeHash(providerHash.algo, bytes);
    return ours === null ? null : ours === providerHash.value;
  }

  /** Extracted text is derived from the verified bytes and cached beside them. */
  async text(rec: EvidenceRecord): Promise<ExtractedText> {
    const cacheFile = `${this.blobPath(rec.sha256)}.text.json`;
    const cached = readJson<(ExtractedText & { name: string; v?: number }) | null>(cacheFile, null);
    const ext = path.extname(rec.name).toLowerCase();
    // v2 added OCR; older cache entries may hold empty pages for scans.
    if (cached?.v === 2 && path.extname(cached.name).toLowerCase() === ext) {
      return {
        unit: cached.unit, pages: cached.pages,
        ...(cached.ocr ? { ocr: cached.ocr } : {}), ...(cached.times ? { times: cached.times } : {}),
      };
    }
    const extracted = await extractPages(this.readVerified(rec), rec.name, { ocr: this.ocr, video: this.video });
    atomicWrite(cacheFile, JSON.stringify({ ...extracted, name: rec.name, v: 2 }));
    return extracted;
  }

  /**
   * Something worked out from the verified bytes that is costly to make again, such as a still
   * from a video. Kept beside the stored copy so the same picture is shown every time it is cited.
   */
  async derived(rec: EvidenceRecord, key: string, make: (bytes: Buffer) => Promise<Buffer>): Promise<Buffer> {
    const file = `${this.blobPath(rec.sha256)}.${key}`;
    const bytes = this.readVerified(rec);
    if (fs.existsSync(file)) return fs.readFileSync(file);
    const made = await make(bytes);
    atomicWrite(file, made);
    return made;
  }

  verifyAll(projectId: string): { checked: number; failed: string[] } {
    const failed: string[] = [];
    const records = this.store.db.evidence.filter((e) => e.projectId === projectId);
    for (const rec of records) {
      try {
        this.readVerified(rec);
      } catch {
        failed.push(rec.id);
      }
    }
    return { checked: records.length, failed };
  }
}
