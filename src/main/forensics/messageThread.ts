import type { ScanWord } from '../../shared/types';
import { lineText, median } from './layout';

/**
 * A screenshot of a message thread (text messages, WhatsApp, iMessage and the like) told from where its words sit, and
 * written so that who sent each message is not lost. A phone draws the other person's messages against the left edge
 * and the phone's owner's against the right; read as plain lines, the two run together as paragraphs and nothing says
 * which side wrote what. Here each message is written under a line saying which side of the screen it is on.
 *
 * Only the side is said, never a name: the picture shows where a bubble is, not whose phone it was. By the convention
 * of messaging apps the right side is the person whose phone the screenshot was taken on, and the name at the top is
 * the other person; that is for a reader to apply and corroborate, not for the app to write as read.
 *
 * Worked out from the word boxes alone, so it is the same on every computer. A picture is taken for a thread only on
 * strong signs (see `messageThread`); anything else is written as it always was. What the recognizer did not read is
 * not here either: a very short bubble ("OK") is sometimes not read at all, and nothing in the words shows it.
 */

/** One block of a thread: a message on one side, or something that is not a message (a time, a name, "Delivered"). */
export interface ThreadBlock {
  side: 'left' | 'right' | 'note';
  lines: ScanWord[][];
}

/** The line written above a message, saying which side of the screen it is on. */
export const SIDE_LABEL = { left: '[message on the left]', right: '[message on the right]' } as const;

/** A picture no wider than it is tall: a phone's screen, or a piece cut from one. A slide or a wide page is not. */
const PHONE_ASPECT = 1;
/**
 * On a phone's screen the letters are large against its width: a letter is at least this share of the picture's
 * width, where on a scanned page or a form it is nearer a hundredth. A tablet's screenshot does not pass.
 */
const PHONE_LETTER = 0.015;
/** A bubble's line holds no more letters than this; a line of a letter or a report holds far more. */
const LONGEST_LINE = 46;
/** Left messages start on one line down the screen, give or take this. */
const SAME_START = 0.035;
/** A right message starts at least this far in from where the left ones start, and its words end past here. */
const RIGHT_INSET = 0.1;
const RIGHT_END = 0.78;
/** A message's words are no wider than this: a bubble never spans the screen. */
const WIDEST = 0.75;
/** The top and bottom of the screen, where the title bar and the box to type in sit. */
const TOP_BAR = 0.08;
const BOTTOM_BAR = 0.94;
/** Words this far apart on one row are two things (a back button and a name), not one message's line. */
const ROW_GAP = 0.15;
/** Lines closer than this many line heights, starting at the same place, are one message's. */
const SAME_MESSAGE_GAP = 1.2;
/** Text this much smaller than the messages' is a time, a name or a status, not a message. */
const SMALL = 0.8;
/** The fewest messages for a picture to be taken for a thread; at least one must be on each side. */
const MIN_MESSAGES = 4;
/** How far the right messages' ends may stray from one line down the screen (their words are ragged in the bubble). */
const RIGHT_SPREAD = 0.14;
/** The share of blocks that may be neither a message nor a note before the picture is not taken for a thread. */
const STRAY = 0.15;
/** A line that is only a time or what an app says of a message's delivery: beside or under a bubble, not a message. */
const TIME_OR_STATUS =
  /^(\d{1,2}[:.]\d{2}(\s?[ap]\.?m\.?)?|delivered|read(\s\d.*)?|sent|seen|today|yesterday|edited|not delivered)$/i;

interface Row {
  words: ScanWord[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** The height of its words. */
  h: number;
}

const rowOf = (words: ScanWord[]): Row => ({
  words,
  x0: Math.min(...words.map((w) => w.x0)),
  x1: Math.max(...words.map((w) => w.x1)),
  y0: Math.min(...words.map((w) => w.y0)),
  y1: Math.max(...words.map((w) => w.y1)),
  h: median(words.map((w) => w.y1 - w.y0)),
});

/** Whether a row holds two things set apart on it. */
const split = (r: Row) => {
  const sorted = [...r.words].sort((a, b) => a.x0 - b.x0);
  return sorted.some((w, i) => i > 0 && w.x0 - sorted[i - 1].x1 > ROW_GAP);
};

/**
 * The blocks of a message thread, top to bottom, or null when the lines are not laid out as one. `aspect` is the
 * picture's height over its width.
 *
 * A thread is a picture no wider than tall, with letters as large as a phone draws them and no long lines, holding at
 * least four messages: some starting on one line down the left of the screen, some set in from there and ending near
 * the right edge, and almost nothing that is neither a message nor a note (a time, a name, a status, a title bar). A
 * letter with its address on the right, a form, a two-column page, a slide and a screenshot of a document each fail
 * one of these; a picture that fails is written as it always was.
 */
export function messageThread(lines: ScanWord[][], aspect: number): ThreadBlock[] | null {
  if (!(aspect >= PHONE_ASPECT)) return null;
  const rows = lines
    .filter((l) => l.length > 0)
    .map(rowOf)
    .sort((a, b) => a.y0 - b.y0);
  if (rows.length < MIN_MESSAGES) return null;
  const lineHeight = median(rows.map((r) => r.h).filter((h) => h > 0));
  if (!(lineHeight > 0)) return null;
  const letters = rows
    .flatMap((r) => r.words)
    .filter((w) => w.text.length >= 3)
    .map((w) => (w.x1 - w.x0) / w.text.length);
  if (letters.length === 0 || median(letters) < PHONE_LETTER) return null;
  if (rows.some((r) => lineText(r.words).length > LONGEST_LINE)) return null;

  // Rows into blocks: the lines of one bubble start at the same place and follow closely.
  const groups: Row[][] = [];
  for (const r of rows) {
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    if (
      last &&
      !split(r) &&
      !split(last) &&
      !TIME_OR_STATUS.test(lineText(r.words).trim()) &&
      !TIME_OR_STATUS.test(lineText(last.words).trim()) &&
      r.y0 - last.y1 < SAME_MESSAGE_GAP * lineHeight &&
      Math.abs(r.x0 - g[0].x0) < SAME_START
    )
      g.push(r);
    else groups.push([r]);
  }

  const spans = groups.map((g) => {
    const x0 = Math.min(...g.map((r) => r.x0));
    const x1 = Math.max(...g.map((r) => r.x1));
    const bar = g[g.length - 1].y1 < TOP_BAR || g[0].y0 > BOTTOM_BAR;
    const small = Math.max(...g.map((r) => r.h)) < SMALL * lineHeight;
    const centered = Math.abs((x0 + x1) / 2 - 0.5) < 0.07 && x0 > 0.2 && x1 < 0.8;
    const said = g.length === 1 && TIME_OR_STATUS.test(lineText(g[0].words).trim());
    return { lines: g.map((r) => r.words), x0, x1, note: bar || small || centered || said || g.some(split) };
  });
  // Where the left messages start: the usual start of what sits against the left edge.
  const starts = spans.filter((b) => !b.note && b.x0 < 0.2).map((b) => b.x0);
  if (starts.length === 0) return null;
  const leftStart = median(starts);
  let stray = 0;
  const blocks = spans.map((b): ThreadBlock & { x0: number; x1: number } => {
    const side =
      b.note || b.x1 - b.x0 > WIDEST
        ? null
        : Math.abs(b.x0 - leftStart) <= SAME_START && b.x1 < RIGHT_END + 0.06
          ? 'left'
          : b.x0 >= leftStart + RIGHT_INSET && b.x1 >= RIGHT_END
            ? 'right'
            : null;
    if (!b.note && side === null) stray += 1;
    return { side: side ?? 'note', lines: b.lines, x0: b.x0, x1: b.x1 };
  });

  const left = blocks.filter((b) => b.side === 'left');
  const right = blocks.filter((b) => b.side === 'right');
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  if (left.length === 0 || right.length === 0 || left.length + right.length < MIN_MESSAGES) return null;
  if (spread(right.map((b) => b.x1)) > RIGHT_SPREAD) return null;
  // Three or more blocks against the right edge that all start at one place are a column of a page (the right side
  // of a form), not bubbles: a bubble is as wide as its words, so right-hand messages start at different places.
  if (right.length >= 3 && spread(right.map((b) => b.x0)) < 0.02) return null;
  if (stray > STRAY * (left.length + right.length + stray)) return null;
  return blocks.map(({ side, lines }) => ({ side, lines }));
}

/** A thread written as text: each message under the line saying its side, the rest as it reads, a blank line between. */
export function threadText(blocks: ThreadBlock[]): string {
  return blocks
    .map((b) => {
      const words = b.lines.map(lineText).join('\n');
      return b.side === 'note' ? words : `${SIDE_LABEL[b.side]}\n${words}`;
    })
    .join('\n\n')
    .trim();
}
