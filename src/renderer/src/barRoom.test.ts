import { describe, expect, it } from 'vitest';
import { barRoom } from './SideBySide';

describe('the bar of a pane', () => {
  it('keeps the page count and the zoom figure while there is room, and leaves them out as it runs short', () => {
    // One row, room to spare.
    expect(barRoom(800, false)).toBe('');
    // One row, the name squeezed: first the count, then the figure.
    expect(barRoom(700, false)).toBe('tight');
    expect(barRoom(600, false)).toBe('tight tighter');
    // A pane with a list of transcriptions keeps one row only when wider, and runs short sooner.
    expect(barRoom(700, true)).toBe('tight tighter');
    // Two rows: the controls have a row of their own, and run short only in a narrow pane.
    expect(barRoom(530, false)).toBe('stacked');
    expect(barRoom(390, false)).toBe('stacked tight');
    expect(barRoom(340, false)).toBe('stacked tight tighter');
  });

  it('keeps a bar with no name on one row in a narrow pane', () => {
    expect(barRoom(480, false, true)).toBe('');
    expect(barRoom(290, false, true)).toContain('stacked');
  });
});
