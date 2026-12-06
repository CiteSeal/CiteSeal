import { plural } from '../../shared/text';

/**
 * One of six quiet colors for a person's initials, always the same for the same person, so two
 * people with the same initial can be told apart wherever they appear.
 */
export function avatarTone(id: string | null | undefined): string {
  let sum = 0;
  for (const ch of id ?? '') sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return `tone-${sum % 6}`;
}

/** Made once: building a formatter is most of the cost of formatting a date, and long lists format thousands. */
const DATE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const at = new Date(iso);
  // As toLocaleString says it; the formatter itself refuses a date that is not one.
  return Number.isNaN(at.getTime()) ? 'Invalid Date' : DATE_TIME.format(at);
};

/** "1 file", "3 files": both forms are written out in full so each can be translated. */
export const count: (n: number, one: string, many: string) => string = plural;

/**
 * A file's size in the largest unit that keeps it under four figures: 1,025,229 bytes is "1.0 MB", not "1001.2 KB".
 * Units are of 1024, as the operating system's own file lists count them.
 */
export function fmtSize(bytes: number | undefined): string {
  if (bytes === undefined) return '';
  if (bytes < 1000) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  // Rolled on once the figure shown would be 1000 or more.
  while (Number(value.toFixed(1)) >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}
