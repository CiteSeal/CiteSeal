/**
 * How many messages of a mailbox the document screen shows at once, and is sent at once. An Outlook data file can
 * hold tens of thousands, more than a screen can lay out together or should be handed in one piece, so a long mailbox
 * is shown this many at a time, with a bar to move on.
 */
export const MAILBOX_WINDOW = 200;

/** The first message (from 0) of the stretch of `MAILBOX_WINDOW` messages that holds message `page` (from 1). */
export const windowAt = (page: number) => Math.floor((Math.max(1, page) - 1) / MAILBOX_WINDOW) * MAILBOX_WINDOW;

/** The sender of a message as the bar over a thread names them: the name without the address or its quotes. */
export const senderName = (from: string | undefined) =>
  (from ?? '')
    .replace(/\s*<[^>]*>/, '')
    .replace(/"/g, '')
    .trim();
