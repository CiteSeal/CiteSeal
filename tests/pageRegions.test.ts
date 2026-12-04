import { describe, expect, it } from 'vitest';
import { readPageText } from '../src/main/forensics/readpage';
import { findRegions, pageRows, pairedRows } from '../src/shared/pageRegions';
import { readingOrder } from '../src/shared/scanOrder';
import type { ScanWord } from '../src/shared/types';

const CHAR = 0.011;
const HEIGHT = 0.014;
/** A line of words starting at x, each character CHAR wide with a space between words. */
function line(text: string, x: number, y: number): ScanWord[] {
  let at = x;
  return text.split(' ').map((t) => {
    const w = { text: t, x0: at, y0: y, x1: at + t.length * CHAR, y1: y + HEIGHT };
    at += (t.length + 1) * CHAR;
    return w;
  });
}
const joined = (words: ScanWord[]) => words.map((w) => w.text).join(' ');
const write = (lines: ScanWord[][]) => {
  const paired = pairedRows(lines, joined);
  if (!paired) return null;
  return lines.flatMap((l, i) => paired.instead.get(i) ?? (paired.dropped.has(i) ? [] : [joined(l)]));
};
const order = (lines: ScanWord[][]) => readingOrder(lines).map(joined);

/** A pleading's caption: names and a column of ")" down the left, the court and cause down the right. */
const CAPTION = [
  line('STATE OF INDIANA', 0.1, 0.15),
  line(')', 0.36, 0.15),
  line('SS:', 0.1, 0.17),
  line(')', 0.36, 0.17),
  line('COUNTY OF ALLEN', 0.1, 0.19),
  line(')', 0.36, 0.19),
  line('IN THE CARROLL CIRCUIT COURT', 0.5, 0.15),
  line('CAUSE NO 02D08-2210-MR-1', 0.5, 0.19),
];

/** Words of running text: n lines of `perLine` words, a column wide. */
const prose = (x: number, y: number, count: number, tag: string) =>
  Array.from({ length: count }, (_, k) =>
    line(Array.from({ length: 7 }, (_, w) => `${tag}${k + 1}w${w + 1}`).join(' '), x, y + k * 0.02),
  );

describe('lines set across from each other', () => {
  it('writes a caption row by row, with the ")" column kept where it is', () => {
    expect(write(CAPTION)).toEqual([
      'STATE OF INDIANA )   IN THE CARROLL CIRCUIT COURT',
      'SS: )',
      'COUNTY OF ALLEN )   CAUSE NO 02D08-2210-MR-1',
    ]);
  });

  it('writes an address beside a date row by row', () => {
    const lines = [
      line('John Smith', 0.1, 0.1),
      line('12 Main Street', 0.1, 0.12),
      line('Springfield IL 62701', 0.1, 0.14),
      line('Date: March 1, 2020', 0.55, 0.1),
      line('Case No: 4417', 0.55, 0.14),
    ];
    expect(write(lines)).toEqual([
      'John Smith   Date: March 1, 2020',
      '12 Main Street',
      'Springfield IL 62701   Case No: 4417',
    ]);
  });

  it('leaves a page with nothing across from anything as it is', () => {
    expect(write([line('A single paragraph line one', 0.1, 0.1), line('and line two of it', 0.1, 0.12)])).toBeNull();
  });

  it('leaves two columns of running text in column order, not row by row', () => {
    const lines = [...prose(0.08, 0.1, 8, 'L'), ...prose(0.52, 0.1, 8, 'R')];
    const rows = pageRows(lines);
    expect(findRegions(rows).map((r) => [r.kind, r.prose])).toEqual([['columns', true]]);
    expect(write(lines)).toBeNull();
  });

  it('does not write the lines of a column that ends early row by row', () => {
    // The right column has run out after two lines, but each line is long: this is running text.
    const lines = [...prose(0.08, 0.1, 8, 'L'), ...prose(0.52, 0.1, 2, 'R')];
    expect(write(lines)).toBeNull();
  });

  it('leaves two blocks that each run down the page where they were read', () => {
    const left = ['Nicholas McLeland', 'Carroll County Office', '101 West Main Street', 'Delphi Indiana 46923'];
    const right = ['Bradley Rozzi', 'Hillis Hillis and Dean', '200 Fourth Street', 'Logansport Indiana'];
    const lines = [
      ...left.map((t, k) => line(t, 0.1, 0.5 + k * 0.017)),
      ...right.map((t, k) => line(t, 0.55, 0.5 + k * 0.017)),
    ];
    expect(write(lines)).toBeNull();
    expect(findRegions(pageRows(lines)).map((r) => [r.kind, r.prose])).toEqual([['columns', false]]);
    // Not running text, so the overlay keeps its row order.
    expect(order(lines)[0]).toBe('Nicholas McLeland');
    expect(order(lines)[1]).toBe('Bradley Rozzi');
  });

  it('leaves a table of three columns, and a numbered list, alone', () => {
    const table = [0, 1, 2, 3, 4].map((k) => [
      ...line(`Row${k}`, 0.1, 0.2 + k * 0.03),
      ...line('16,18', 0.4, 0.2 + k * 0.03),
      ...line('9.3', 0.7, 0.2 + k * 0.03),
    ]);
    expect(findRegions(pageRows(table.map((r) => r)))).toEqual([]);
    const list = [0, 1, 2, 3].flatMap((k) => [
      line(`${k + 1}.`, 0.1, 0.2 + k * 0.03),
      line('That the witness was present at the scene', 0.3, 0.2 + k * 0.03),
    ]);
    expect(write(list)).toBeNull();
    expect(order(list).slice(0, 4)).toEqual([
      '1.',
      'That the witness was present at the scene',
      '2.',
      'That the witness was present at the scene',
    ]);
  });
});

describe('the order words are laid over a page of two columns', () => {
  it('goes down the left column, then the right', () => {
    const lines = [...prose(0.08, 0.1, 4, 'L'), ...prose(0.52, 0.1, 4, 'R')];
    const got = order(lines);
    expect(got.map((l) => l.split(' ')[0])).toEqual(['L1w1', 'L2w1', 'L3w1', 'L4w1', 'R1w1', 'R2w1', 'R3w1', 'R4w1']);
  });

  it('keeps row order for a caption, and for a line across both columns above them', () => {
    expect(order(CAPTION).slice(0, 3)).toEqual(['STATE OF INDIANA', ')', 'IN THE CARROLL CIRCUIT COURT']);
    const lines = [
      line('A heading that runs across the whole page', 0.08, 0.05),
      ...prose(0.08, 0.1, 4, 'L'),
      ...prose(0.52, 0.1, 4, 'R'),
    ];
    const got = order(lines).map((l) => l.split(' ')[0]);
    expect(got[0]).toBe('A');
    expect(got.slice(1)).toEqual(['L1w1', 'L2w1', 'L3w1', 'L4w1', 'R1w1', 'R2w1', 'R3w1', 'R4w1']);
  });

  it('does not change the words it is given', () => {
    const lines = [...prose(0.08, 0.1, 4, 'L'), ...prose(0.52, 0.1, 4, 'R')];
    const before = JSON.stringify(lines);
    readingOrder(lines);
    expect(JSON.stringify(lines)).toBe(before);
  });
});

describe('a page text with its caption written by row', () => {
  const body = CAPTION;
  const reading = [
    'STATE OF INDIANA )',
    'SS: )',
    'COUNTY OF ALLEN )',
    '',
    'IN THE CARROLL CIRCUIT COURT',
    'CAUSE NO 02D08-2210-MR-1',
  ].join('\n');
  const input = (layout: { body: ScanWord[][]; tagged: never[] }) => ({
    reading,
    layout,
    size: { width: 1000, height: 1300 },
    keptOwn: '',
  });

  it("is the caption by row, with the recognizer's paragraph breaks kept elsewhere", () => {
    const text = readPageText({ ...input({ body, tagged: [] }), reading: body.map(joined).join('\n') });
    expect(text.split('\n')).toEqual([
      'STATE OF INDIANA )   IN THE CARROLL CIRCUIT COURT',
      'SS: )',
      'COUNTY OF ALLEN )   CAUSE NO 02D08-2210-MR-1',
    ]);
  });

  it('is left as the recognizer wrote it when its text does not match the words line for line', () => {
    expect(readPageText(input({ body, tagged: [] }))).toBe(reading);
  });

  it('is left as written when the page has no pairs', () => {
    const lines = [line('Only a paragraph line', 0.1, 0.1), line('and its second line', 0.1, 0.12)];
    const text = 'Only a paragraph line\nand its second line';
    expect(readPageText({ reading: text, layout: { body: lines, tagged: [] }, size: null, keptOwn: '' })).toBe(text);
  });
});
