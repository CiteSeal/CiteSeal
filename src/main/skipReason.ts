/**
 * Why a file has no text in the search index, as a code the app branches on. The words shown to a person are the
 * file's stored reason; the code is what decides whether the file is read again, so rewording a message changes
 * nothing about what is read.
 */
export type SkipKind = 'unsupported-type' | 'too-large';

/** What is stored as the reason for a file passed over as too large to acquire. */
export const TOO_LARGE_REASON = 'larger than the acquisition limit';

/**
 * The code for a reason written before codes were stored beside it. This reads the old wording, and is for data
 * written before the change only: a reason stored now carries its code, and its words are free to change.
 */
export function legacySkipKind(reason: string | null | undefined): SkipKind | undefined {
  if (!reason) return undefined;
  if (reason.startsWith('Text extraction is not supported')) return 'unsupported-type';
  if (reason === TOO_LARGE_REASON) return 'too-large';
  return undefined;
}
