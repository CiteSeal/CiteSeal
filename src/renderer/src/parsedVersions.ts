import type { EvidenceRecord } from '../../shared/types';
import { derivedKind } from './derived';

/** One way a document was written out, to show beside it: its id, and what it is called wherever copies are listed. */
export interface ParsedVersion {
  id: string;
  label: string;
}

/** What a document can be shown beside: the original, and the versions made from it, the one to show first leading. */
export interface ParsedVersions {
  /** The document the versions were made from. */
  original: string;
  /** Whether the document asked about is one of the versions, not the original. */
  isVersion: boolean;
  versions: ParsedVersion[];
}

const METHODS = new Set(['ocr-text', 'model-transcript']);

/**
 * The versions of a document that can be read beside it: the plain text OCR made of it and a model's formatted
 * transcript. Asked of the original, or of one of its versions (which is then what is shown beside the original).
 * A model's transcript leads, since it is the fuller reading; then the text version the recognizer in use now made
 * (`currentText`), then any made by another way of reading. Null when it has none, and for a recording's speech
 * transcript, which has the recording beside it already.
 */
export function parsedVersions(
  list: EvidenceRecord[],
  record: EvidenceRecord,
  currentText?: string,
): ParsedVersions | null {
  const from = record.derivedFrom;
  const isVersion = Boolean(from && METHODS.has(from.method));
  const original = isVersion ? from!.evidenceId : record.id;
  const made = list.filter((e) => e.derivedFrom?.evidenceId === original && METHODS.has(e.derivedFrom.method));
  const rank = (e: EvidenceRecord) => (e.derivedFrom!.method === 'model-transcript' ? 0 : e.id === currentText ? 1 : 2);
  // A stable sort: versions of a kind stay in the order they were made.
  const ordered = [...made].sort((a, b) => rank(a) - rank(b));
  if (ordered.length === 0) return null;
  const words = ordered.map(derivedKind);
  return {
    original,
    isVersion,
    // Two named the same way are told apart by their file's name.
    versions: ordered.map((e, i) => ({
      id: e.id,
      label: words.filter((w) => w === words[i]).length > 1 ? `${words[i]} (${e.name})` : words[i],
    })),
  };
}
