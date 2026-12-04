import { describe, expect, it } from 'vitest';
import { around, markWords, plainLine } from '../src/renderer/src/snippet';

describe('plainLine', () => {
  it('keeps underscores and asterisks inside words', () => {
    expect(plainLine('the 2004-2012 civil suits (07_civil_suit), and 2*3')).toBe(
      'the 2004-2012 civil suits (07_civil_suit), and 2*3',
    );
  });

  it('takes off emphasis, code, headings, quotes, tables and links', () => {
    expect(plainLine('## Key dates\n> **Halbach** was _last_ seen at `2:45 pm`.')).toBe(
      'Key dates Halbach was last seen at 2:45 pm.',
    );
    expect(plainLine('| Date | Event |\n|---|---|')).toBe('Date Event');
    expect(plainLine('See [the warrant](https://example.com/w) and __the return__.')).toBe(
      'See the warrant and the return.',
    );
  });
});

describe('around', () => {
  it('quotes the words around the first word searched for, underscores kept', () => {
    const text = `${'x '.repeat(40)}Avery's 2004-2012 civil suits (07_civil_suit), Teresa Halbach's disappearance`;
    const line = around(text, ['halbach', 'rav4']);
    expect(line).toContain('(07_civil_suit), Teresa Halbach');
    expect(line.startsWith('…')).toBe(true);
  });
});

describe('markWords', () => {
  it('marks each word searched for, whatever its case', () => {
    expect(markWords('Halbach RAV4 key and the halbach car', ['halbach', 'key'])).toEqual([
      { text: 'Halbach', hit: true },
      { text: ' RAV4 ', hit: false },
      { text: 'key', hit: true },
      { text: ' and the ', hit: false },
      { text: 'halbach', hit: true },
      { text: ' car', hit: false },
    ]);
  });

  it('takes a word with a special character as it is', () => {
    expect(markWords('a (b) c', ['(b)'])).toEqual([
      { text: 'a ', hit: false },
      { text: '(b)', hit: true },
      { text: ' c', hit: false },
    ]);
  });
});
