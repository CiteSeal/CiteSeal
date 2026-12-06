import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messageThread, SIDE_LABEL, threadText } from '../src/main/forensics/messageThread';
import type { ScanWord } from '../src/shared/types';

/** What the recognizer read from a drawn screenshot, as lines of word boxes, and the picture's height over width. */
const read = (name: string): ScanWord[][] =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'threads', `${name}.json`), 'utf8')) as ScanWord[][];
const sides = (name: string, aspect: number) =>
  messageThread(read(name), aspect)
    ?.filter((b) => b.side !== 'note')
    .map((b) => b.side);

/** A line of words starting at `x0`, each letter 0.02 of the width, on the row at `y`. */
const line = (text: string, x0: number, y: number): ScanWord[] => {
  let x = x0;
  return text.split(' ').map((t) => {
    const w: ScanWord = { text: t, x0: x, y0: y, x1: x + t.length * 0.02, y1: y + 0.02, confidence: 95 };
    x = w.x1 + 0.012;
    return w;
  });
};
/** A line ending at `x1`. */
const lineEnding = (text: string, x1: number, y: number) => {
  const words = text.split(' ');
  return line(text, x1 - (text.length - words.length + 1) * 0.02 - (words.length - 1) * 0.012, y);
};

describe('a screenshot of a message thread', () => {
  it('says the side of each message in a thread of two people', () => {
    expect(sides('thread', 1864 / 1170)).toEqual(['left', 'right', 'left', 'right', 'right', 'left']);
    const text = threadText(messageThread(read('thread'), 1864 / 1170)!);
    expect(text).toContain(`${SIDE_LABEL.left}\nDid the deposit go out on the\n14th like we agreed?`);
    expect(text).toContain(`${SIDE_LABEL.right}\nYes. $4,500 to the account\nending 2210.`);
    // What is not a message has no side: the date between messages and the status under the last one.
    expect(text).toMatch(/\n\nTue, Mar 14 at 9:30 AM\n\n/);
    expect(text).toMatch(/\n\nDelivered$/);
  });

  it('keeps a time set inside each bubble out of the message and out of the count', () => {
    expect(sides('thread-whatsapp', 2152 / 1170)).toEqual(['left', 'right', 'left', 'right', 'right', 'left', 'right']);
    const text = threadText(messageThread(read('thread-whatsapp'), 2152 / 1170)!);
    expect(text).toContain(`${SIDE_LABEL.right}\nSending it now\n\n9:34 AM`);
  });

  it('leaves the names over the messages of a group chat as they read', () => {
    expect(sides('thread-group', 1992 / 1170)).toEqual(['left', 'right', 'left', 'right', 'right', 'left', 'right']);
    const text = threadText(messageThread(read('thread-group'), 1992 / 1170)!);
    expect(text).toContain(`Bo Chen\n\n${SIDE_LABEL.left}\n`);
  });

  it('is not seen in a letter, a form, or a thread of which only one side was read', () => {
    expect(messageThread(read('not-letter'), 1754 / 1240)).toBeNull();
    expect(messageThread(read('not-form'), 1754 / 1240)).toBeNull();
    // A dark screen: the recognizer read none of the right side's bubbles, so there are no two sides to tell.
    expect(messageThread(read('thread-dark'), 1872 / 1170)).toBeNull();
  });

  const thread = [
    line('Are you there', 0.07, 0.15),
    lineEnding('Yes I am here', 0.9, 0.22),
    line('Call me tonight', 0.07, 0.29),
    lineEnding('I will call at six', 0.9, 0.36),
  ];

  it('is seen in four messages, two a side', () => {
    expect(messageThread(thread, 2)?.map((b) => b.side)).toEqual(['left', 'right', 'left', 'right']);
  });

  it('is not seen in a wide picture, in three messages, or where a line is long', () => {
    expect(messageThread(thread, 0.6)).toBeNull();
    expect(messageThread(thread.slice(0, 3), 2)).toBeNull();
    const long = line('aa bb cc dd ee ff gg hh ii jj kk ll mm nn oo pp qq', 0.07, 0.5).map((w, i) => ({
      ...w,
      x0: 0.07 + i * 0.05,
      x1: 0.07 + i * 0.05 + 0.045,
    }));
    expect(messageThread([...thread, long], 2)).toBeNull();
  });

  it('is not seen where the letters are as small as a page prints them', () => {
    const small = thread.map((l) => l.map((w) => ({ ...w, x1: w.x0 + (w.x1 - w.x0) / 2 })));
    expect(messageThread(small, 2)).toBeNull();
  });

  it('is not seen where the right side is a column: every block starting at one place', () => {
    const column = [
      line('Name of tenant', 0.07, 0.15),
      line('Ana Diaz here', 0.6, 0.15 + 0.07),
      line('Date of lease', 0.07, 0.29),
      line('March of 2021', 0.6, 0.36),
      line('Sum of deposit', 0.07, 0.43),
      line('Paid in cash x', 0.6, 0.5),
    ];
    expect(messageThread(column, 2)).toBeNull();
  });
});
