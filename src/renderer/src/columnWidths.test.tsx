// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSort } from './ui';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function Table({ widthsKey }: { widthsKey?: string }) {
  const sort = useSort<{ name: string; size: number }>({ name: (r) => r.name, size: (r) => r.size }, widthsKey);
  return (
    <table ref={sort.table}>
      <thead>
        <tr>
          {sort.th('name', 'Name')}
          {sort.th('size', 'Size')}
        </tr>
      </thead>
    </table>
  );
}
const KEY = 'citeseal:columns:files:proj_1';
const head = (name: string) => screen.getByRole('columnheader', { name: new RegExp(name) });
const edge = (name: string) => screen.getByRole('separator', { name: new RegExp(`Width of the ${name} column`) });

describe("a table that keeps its columns' widths", () => {
  it('keeps the width a column is given under its own name, and gives it back when shown again', () => {
    const first = render(<Table widthsKey={KEY} />);
    // This DOM lays nothing out, so a column starts at no width and the first step takes it to the least allowed.
    fireEvent.keyDown(edge('Name'), { key: 'ArrowRight', shiftKey: true });
    const width = head('Name').style.width;
    expect(parseFloat(width)).toBeGreaterThanOrEqual(48);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ name: parseFloat(width) });
    first.unmount();

    render(<Table widthsKey={KEY} />);
    expect(head('Name').style.width).toBe(width);
    expect(screen.getByRole('table').style.tableLayout).toBe('fixed');
  });

  it('keeps each project its own widths, and forgets them when the columns are put back', () => {
    localStorage.setItem(KEY, JSON.stringify({ name: 300, size: 90 }));
    const one = render(<Table widthsKey={KEY} />);
    expect(head('Name').style.width).toBe('300px');
    expect(screen.getByRole('table').style.minWidth).toBe('390px');
    one.rerender(<Table widthsKey="citeseal:columns:files:proj_2" />);
    expect(head('Name').style.width).toBe('');
    one.rerender(<Table widthsKey={KEY} />);
    expect(head('Name').style.width).toBe('300px');

    fireEvent.keyDown(edge('Name'), { key: 'Home' });
    expect(head('Name').style.width).toBe('');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('ignores widths kept for other columns, or in a form it does not read', () => {
    localStorage.setItem(KEY, JSON.stringify({ title: 300 }));
    const one = render(<Table widthsKey={KEY} />);
    expect(head('Name').style.width).toBe('');
    localStorage.setItem(KEY, 'not json');
    one.rerender(<Table widthsKey="other" />);
    one.rerender(<Table widthsKey={KEY} />);
    expect(head('Name').style.width).toBe('');
  });

  it('keeps nothing for a table that was not given a name', () => {
    render(<Table />);
    fireEvent.keyDown(edge('Name'), { key: 'ArrowRight' });
    expect(localStorage.length).toBe(0);
  });
});
