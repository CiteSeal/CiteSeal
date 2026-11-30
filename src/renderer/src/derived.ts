import type { EvidenceRecord } from '../../shared/types';
import { clock } from '../../shared/time';

/** What a document the app made is, in the words used wherever one is listed. */
export function derivedKind(r: EvidenceRecord): string {
  const d = r.derivedFrom!;
  if (d.method === 'frozen-pdf') return 'Frozen copy for highlighting';
  if (d.method === 'video-frame') return `Frame captured from the video at ${clock(d.atSeconds ?? 0)}`;
  if (d.method === 'assistant-document') return `Written by ${d.engine} in a session`;
  if (d.method === 'model-transcript') return `Formatted transcript written by ${d.engine}`;
  return `Text version made by OCR (${d.engine})`;
}
