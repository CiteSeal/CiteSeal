import { createHash, randomUUID } from 'node:crypto';

// Identical to the desktop app's hashing (src/main/util.ts, src/main/audit.ts) so a chain
// exported from a desktop can be verified, and later imported, by the server.

export const GENESIS = '0'.repeat(64);

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

export interface ChainBody {
  seq: number;
  ts: string;
  actor: string;
  projectId: string | null;
  action: string;
  detail: Record<string, unknown>;
  prevHash: string;
}

export function entryHash(body: ChainBody): string {
  return sha256Hex(canonicalJson(body));
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}
