import { describe, expect, it } from 'vitest';
import { cueAt, speechCues, speechMoment, speechRows } from '../src/shared/speechLines';

const section = [
  'Speech transcript of "Deposition.mp4"',
  'Times are approximate.',
  '',
  '[0:05 - 0:09] Please state your name for the record.',
  '[0:09 - 0:12] My name is Jordan Avery.',
  '[0:20 - 0:31] And where were you on the night of the fourth?',
  '',
].join('\n');

describe('reading a speech transcript back', () => {
  const rows = speechRows(section);

  it('finds the times at the start of each line and leaves the text as stored', () => {
    expect(rows.map((r) => r.text).join('\n')).toBe(section);
    expect(rows[0].start).toBeUndefined();
    expect(rows[3]).toMatchObject({ start: 5, end: 9, stamp: '[0:05 - 0:09]'.length });
  });

  it('reads times past an hour', () => {
    expect(speechRows('[1:02:03 - 1:02:10] Late.')[0]).toMatchObject({ start: 3723, end: 3730 });
  });

  it('does not take a line that only mentions a time for a timed line', () => {
    expect(speechRows('[No speech was recognised in this recording.]')[0].start).toBeUndefined();
    expect(speechRows('He said [0:05 - 0:09] later.')[0].start).toBeUndefined();
  });

  it('makes a subtitle of each timed line, held a second unless the next has begun', () => {
    expect(speechCues([rows])).toEqual([
      { start: 5, until: 9, text: 'Please state your name for the record.' },
      { start: 9, until: 13, text: 'My name is Jordan Avery.' },
      { start: 20, until: 32, text: 'And where were you on the night of the fourth?' },
    ]);
  });

  it('says which line is being said at a moment', () => {
    const cues = speechCues([rows]);
    expect(cueAt(cues, 2)).toBe(-1);
    expect(cueAt(cues, 5)).toBe(0);
    expect(cueAt(cues, 15)).toBe(1);
    expect(cueAt(cues, 500)).toBe(2);
  });

  it('gives quoted words the time of the line they are on', () => {
    expect(speechMoment(rows, 'Jordan Avery')).toEqual({ start: 9, end: 12 });
  });

  it('gives a quote across lines the start of its first line and the end of its last', () => {
    expect(speechMoment(rows, 'for the record.\n[0:09 - 0:12] My name')).toEqual({ start: 5, end: 12 });
    // Spacing does not count, as when a quote is checked.
    expect(speechMoment(rows, 'for the record. [0:09 - 0:12]   My name')).toEqual({ start: 5, end: 12 });
  });

  it('has no time for words that are not there, or that sit in the heading', () => {
    expect(speechMoment(rows, 'never said')).toBeNull();
    expect(speechMoment(rows, 'Times are approximate')).toBeNull();
  });
});
