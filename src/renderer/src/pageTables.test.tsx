// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DismissedTable, PageTable } from '../../shared/types';
import type { Ctx } from './App';
import { PageTables } from './PageTables';

const invoke = vi.fn();
const grid = (head: string[]): PageTable => ({ rows: [head, ['1', '2', '3']], x0: 0.1, y0: 0.2, x1: 0.8, y1: 0.4 });
const mark = (id: string, heading: string, applied = true): DismissedTable => ({
  id,
  rows: 4,
  columns: 3,
  heading,
  applied,
});

/** The calls the panel makes, answered from what is "on record" here, which dismissing and restoring change. */
function record(initial: { tables: PageTable[]; dismissed: DismissedTable[] }) {
  const on = { ...initial };
  invoke.mockImplementation(async (method: string, ...args: unknown[]) => {
    if (method === 'pageTables') return { ok: true, value: on.tables };
    if (method === 'dismissedTables') return { ok: true, value: on.dismissed };
    if (method === 'dismissTable') {
      const [, , , index] = args as [string, string, number, number];
      const [gone] = on.tables.splice(index, 1);
      on.dismissed.push(mark(`tdm_${gone.rows[0][0]}`, gone.rows[0].join(', ')));
      return { ok: true, value: undefined };
    }
    if (method === 'restoreTable') {
      const id = args[2] as string;
      const back = on.dismissed.find((d) => d.id === id)!;
      on.dismissed = on.dismissed.filter((d) => d.id !== id);
      on.tables.push(grid(back.heading.split(', ')));
      return { ok: true, value: undefined };
    }
    return { ok: true, value: undefined };
  });
  return on;
}

const notify = vi.fn();
const panel = (canChange = true, onChanged = vi.fn()) =>
  render(
    <PageTables
      ctx={{ notify } as unknown as Ctx}
      projectId="proj_1"
      evidenceId="ev_1"
      page={4}
      readKey={0}
      canChange={canChange}
      onChanged={onChanged}
    />,
  );

beforeEach(() => {
  invoke.mockReset();
  notify.mockReset();
  window.bridge = { invoke, onAgentEvent: () => () => {}, onStateChanged: () => () => {} };
});
afterEach(cleanup);

describe('the tables panel of a page', () => {
  it('offers Not a table beside the copy and save buttons, as an ordinary button without a question', async () => {
    record({ tables: [grid(['A', 'B', 'C'])], dismissed: [] });
    panel();
    const not = await screen.findByRole('button', { name: 'Not a table' });
    expect(not.className).not.toMatch(/danger|destructive/);
    expect(screen.getByRole('button', { name: 'Copy as CSV' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save as Excel' })).toBeTruthy();
    // It does not ask first: it is undone with a click.
    const ask = vi.spyOn(window, 'confirm');
    fireEvent.click(not);
    await screen.findByRole('button', { name: 'Show it as a table again' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('takes the grid away, says so for the page, puts focus on the way back, and tells the screen', async () => {
    record({ tables: [grid(['A', 'B', 'C']), grid(['Year', 'Seen', 'Rate'])], dismissed: [] });
    const onChanged = vi.fn();
    panel(true, onChanged);
    expect(await screen.findByText('Table 1 of 2')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Not a table' })[1]);

    const again = await screen.findByRole('button', { name: 'Show it as a table again' });
    expect(screen.getByText(/1 table found on this page was dismissed as not a table\./)).toBeTruthy();
    // One table is left: it is no longer "Table 1 of 2", and the dismissed one has no copy or save.
    expect(screen.queryByText('Table 1 of 2')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Copy as CSV' })).toHaveLength(1);
    expect(screen.queryByText('Year')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Table on this page' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(again));
    expect(invoke).toHaveBeenCalledWith('dismissTable', 'proj_1', 'ev_1', 4, 1);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('shows the last table dismissed as a sentence with a way back, and brings the table back when asked', async () => {
    record({ tables: [grid(['A', 'B', 'C'])], dismissed: [] });
    const onChanged = vi.fn();
    panel(true, onChanged);
    fireEvent.click(await screen.findByRole('button', { name: 'Not a table' }));
    const again = await screen.findByRole('button', { name: 'Show it as a table again' });
    expect(screen.queryByRole('button', { name: 'Copy as CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save as Excel' })).toBeNull();
    expect(screen.getByText(/in the order they sit on the page/)).toBeTruthy();
    expect(screen.getByText(/plain-text version made when the document was read is as it was/)).toBeTruthy();

    fireEvent.click(again);
    expect(await screen.findByRole('button', { name: 'Not a table' })).toBeTruthy();
    expect(screen.queryByText(/was dismissed as not a table/)).toBeNull();
    expect(invoke).toHaveBeenCalledWith('restoreTable', 'proj_1', 'ev_1', 'tdm_A');
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it('lists several dismissed tables so that one can be shown again', async () => {
    record({ tables: [], dismissed: [mark('tdm_1', 'Year, Seen, Rate'), mark('tdm_2', 'Item, Note, Total')] });
    panel();
    expect(await screen.findByText(/2 tables found on this page were dismissed as not tables\./)).toBeTruthy();
    expect(screen.getByText(/Table of 4 rows and 3 columns: Year, Seen, Rate/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /\(Year, Seen, Rate\) as a table again/ }));
    expect(invoke).toHaveBeenCalledWith('restoreTable', 'proj_1', 'ev_1', expect.stringMatching(/^tdm_/));
  });

  it('gives a viewer the table to copy and the sentence, but not the buttons that change it', async () => {
    record({ tables: [grid(['A', 'B', 'C'])], dismissed: [mark('tdm_1', 'Year, Seen, Rate')] });
    panel(false);
    expect(await screen.findByRole('button', { name: 'Copy as CSV' })).toBeTruthy();
    expect(screen.getByText(/1 table found on this page was dismissed as not a table\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Not a table' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show it as a table again' })).toBeNull();
  });

  it('says a table is left out once the document is read again, when it is not yet written without it', async () => {
    record({ tables: [grid(['A', 'B', 'C'])], dismissed: [mark('tdm_1', 'A, B, C', false)] });
    panel();
    expect(
      await screen.findByText(
        /1 table dismissed on this page is left out of its text once the document is read again\./,
      ),
    ).toBeTruthy();
  });

  it('says why when a table cannot be dismissed, and keeps it', async () => {
    record({ tables: [grid(['A', 'B', 'C'])], dismissed: [] });
    invoke.mockImplementation(async (method: string) =>
      method === 'dismissTable'
        ? { ok: false, error: 'Read it again first.' }
        : { ok: true, value: method === 'pageTables' ? [grid(['A', 'B', 'C'])] : [] },
    );
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Not a table' }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('Read it again first.')));
    expect(screen.getByRole('button', { name: 'Not a table' })).toBeTruthy();
  });
});
