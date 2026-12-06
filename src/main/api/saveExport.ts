import type { AuditLog } from '../audit';
import { saveChosenFile, sha256Hex } from '../util';

/**
 * The end of every export: the bytes written to the file the person chose, the export entered in the audit log with
 * the file's SHA-256 and size beside what the caller says of it, and the file noted as one the app may show in the
 * file manager. `detail` is given the hash and size so each export keeps the rest of its entry as it was.
 */
export function saveExport(
  ctx: { audit: AuditLog; exported: Set<string> },
  file: string,
  bytes: Buffer | string,
  entry: { actor: string; projectId: string; action: string },
  detail: (saved: { sha256: string; bytes: number }) => Record<string, unknown>,
): { file: string; sha256: string; bytes: number } {
  saveChosenFile(file, bytes);
  const saved = {
    sha256: sha256Hex(bytes),
    bytes: typeof bytes === 'string' ? Buffer.byteLength(bytes) : bytes.length,
  };
  ctx.audit.append({ ...entry, detail: detail(saved) });
  ctx.exported.add(file);
  return { file, ...saved };
}
