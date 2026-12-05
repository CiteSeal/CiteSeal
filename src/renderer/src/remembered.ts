/** Choices remembered on this computer, which a private window or blocked storage may not keep. */

/** Whether the details panel beside a document is shown: one setting for a document screen and side by side. */
export const REVIEW_PANEL_KEY = 'citeseal:review-panel';

/** What was remembered under `key`, or null when nothing was or it cannot be read. */
export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Remembers `value` under `key`, if this computer lets it. */
export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not remembered */
  }
}

/** Forgets what was remembered under `key`. */
export function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing to forget */
  }
}

/** Whether a key was pressed while typing in a field, where Escape and the like belong to the field. */
export const typingIn = (e: KeyboardEvent): boolean =>
  e.target instanceof HTMLElement && e.target.matches('input, textarea, select');
