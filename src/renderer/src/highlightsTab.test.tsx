// @vitest-environment jsdom
import { choose } from './testPick';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppState, HighlightEntry, Project } from '../../shared/types';
import type { Ctx } from './App';
import { HighlightsTab } from './ProjectHighlights';

// The Highlights tab narrowed by words, by who marked and by color, and its documents put in an order by hand.

const project = { id: 'proj_1', name: 'Acme vendor contracts', sources: [] } as unknown as Project;
const state = {
  workspace: {
    members: [
      { id: 'mem_1', name: 'Olive Owner', email: '', role: 'owner' },
      { id: 'mem_2', name: 'Rev Reviewer', email: '', role: 'reviewer' },
    ],
  },
} as unknown as AppState;
let n = 0;
const mark = (
  file: string,
  page: number,
  quote: string,
  color: HighlightEntry['color'],
  by: string,
  comment = '',
): HighlightEntry =>
  ({
    id: `ann_${++n}`,
    projectId: 'proj_1',
    evidenceId: `ev_${file}`,
    fileName: `${file}.pdf`,
    sha256: 'x',
    page,
    unit: 'page',
    quote,
    color,
    comment,
    by,
    at: '2026-12-01T10:00:00.000Z',
    replies: 0,
  }) as HighlightEntry;
// Newest first, as the app lists them: the documents come as alpha, bravo, charlie.
const highlights = [
  mark('alpha', 1, 'payment is due net 30', 'yellow', 'mem_1'),
  mark('bravo', 2, 'the supplier shall indemnify', 'green', 'mem_2', 'Ask about the cap on liability'),
  mark('charlie', 3, 'terminated for convenience', 'yellow', 'agent:mem_1'),
  mark('alpha', 4, 'governed by the laws of Ohio', 'green', 'mem_1'),
];

beforeEach(() => {
  localStorage.clear();
  window.bridge = {
    invoke: async (method) => ({ ok: true, value: method === 'listHighlights' ? highlights : null }),
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  };
});
afterEach(cleanup);

const ctx = { state, notify: () => {} } as unknown as Ctx;
const show = async () => {
  const view = render(
    <HighlightsTab ctx={ctx} project={project} openDocument={() => {}} changed={0} goFiles={() => {}} />,
  );
  await screen.findByText('4 highlights in 3 files');
  return view;
};
const files = () => [...document.querySelectorAll('.hl-doc-name')].map((el) => el.textContent);
const quotes = () => [...document.querySelectorAll('.highlight-quote')].map((el) => el.textContent);
const chip = (name: RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('the highlights tab', () => {
  it('before anything is marked, shows a passage in the color tried on it and the way to the files', async () => {
    window.bridge.invoke = async () => ({ ok: true, value: [] });
    let went = false;
    render(
      <HighlightsTab ctx={ctx} project={project} openDocument={() => {}} changed={0} goFiles={() => (went = true)} />,
    );
    await screen.findByText('No highlights yet');
    const passage = () => document.querySelector('.hl-specimen mark')!;
    expect(passage().className).toContain('mark-yellow');
    fireEvent.click(screen.getByRole('radio', { name: 'teal' }));
    expect(passage().className).toContain('mark-teal');
    expect(screen.getByRole('radio', { name: 'teal' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Browse the files' }));
    expect(went).toBe(true);
  });

  it('with nothing matching, says what was asked for and what letting one filter go would show', async () => {
    await show();
    fireEvent.click(chip(/^green, 2 highlights/));
    fireEvent.change(screen.getByLabelText('Filter the highlights by their words'), { target: { value: 'net 30' } });
    const none = await waitFor(() => {
      const el = document.querySelector('.hl-none');
      if (!el) throw new Error('still showing highlights');
      return el;
    });
    expect(none.querySelector('p')?.textContent).toBe('No green highlights with net 30.');
    // The yellow passage has those words; no green one does. Letting the color go shows it.
    fireEvent.click(screen.getByRole('button', { name: '1 in any color' }));
    await waitFor(() => expect(quotes()).toEqual(['“payment is due net 30”']));
  });

  it('finds highlights by words in the quote or the comment, and counts the colors among them', async () => {
    await show();
    const box = screen.getByLabelText('Filter the highlights by their words');
    fireEvent.change(box, { target: { value: 'liability' } });
    await waitFor(() => expect(quotes()).toEqual(['“the supplier shall indemnify”']));
    expect(screen.getByText(/1 of 4 highlights in 1 file/)).toBeTruthy();
    expect(document.querySelector('.highlight-comment mark')?.textContent).toBe('liability');
    // The colors are counted in what the words leave: no yellow here, so it cannot be chosen.
    expect(chip(/^yellow, 0 highlights/).disabled).toBe(true);
    expect(chip(/^green, 1 highlight/).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(quotes()).toHaveLength(4));
    expect(document.activeElement).toBe(box);
  });

  it('says which highlights the assistant made, and shows only those', async () => {
    await show();
    expect(document.querySelectorAll('.hl-ai')).toHaveLength(1);
    choose('Marked by', 'ai');
    await waitFor(() => expect(quotes()).toEqual(['“terminated for convenience”']));
    choose('Marked by', 'mem_2');
    await waitFor(() => expect(quotes()).toEqual(['“the supplier shall indemnify”']));
  });

  it('copies a passage with its citation, and goes from one highlight to the next with the arrow keys', async () => {
    let copied = '';
    Object.assign(navigator, { clipboard: { writeText: async (text: string) => void (copied = text) } });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the quote with its citation: bravo.pdf, page 2' }));
    await screen.findByText('Copied with its citation');
    expect(copied).toBe('“the supplier shall indemnify” (bravo.pdf, page 2)');

    const rows = [...document.querySelectorAll<HTMLElement>('.highlight-row')];
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(rows[0]);
  });

  it('shows the colors in a folded document, and opens it for a highlight made since', async () => {
    const view = await show();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    const alpha = document.querySelector('section[aria-label="alpha.pdf"]')!;
    expect(alpha.querySelector('.hl-ticks')?.getAttribute('title')).toBe('1 yellow, 1 green');
    expect(document.querySelectorAll('.hl-row.fresh')).toHaveLength(0);

    // A highlight is made in the document screen; closing it tells the tab something changed.
    const made = mark('alpha', 9, 'time is of the essence', 'pink', 'mem_1');
    window.bridge.invoke = async (method) => ({
      ok: true,
      value: method === 'listHighlights' ? [made, ...highlights] : null,
    });
    view.rerender(<HighlightsTab ctx={ctx} project={project} openDocument={() => {}} changed={1} goFiles={() => {}} />);
    await waitFor(() => expect(document.querySelectorAll('.hl-row.fresh')).toHaveLength(1));
    expect(document.querySelector('.hl-row.fresh .highlight-quote')?.textContent).toBe('“time is of the essence”');
    // Its document was folded, and is open again; the others stay folded.
    expect(quotes()).toHaveLength(3);
  });

  it('moves a document among those shown without moving the hidden ones, and keeps the order for the project', async () => {
    const first = await show();
    expect(files()).toEqual(['alpha.pdf', 'bravo.pdf', 'charlie.pdf']);
    // Yellow shows alpha and charlie; bravo is hidden between them.
    fireEvent.click(chip(/^yellow, 2 highlights/));
    await waitFor(() => expect(files()).toEqual(['alpha.pdf', 'charlie.pdf']));
    fireEvent.click(screen.getByRole('button', { name: 'Move alpha.pdf down' }));
    expect(files()).toEqual(['charlie.pdf', 'alpha.pdf']);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(files()).toEqual(['charlie.pdf', 'bravo.pdf', 'alpha.pdf']));

    // Another order does not throw the hand-made one away.
    choose('Order', 'name');
    expect(files()).toEqual(['alpha.pdf', 'bravo.pdf', 'charlie.pdf']);
    choose('Order', 'manual');
    expect(files()).toEqual(['charlie.pdf', 'bravo.pdf', 'alpha.pdf']);

    // Leaving the tab and coming back finds it as it was left.
    first.unmount();
    await show();
    expect(files()).toEqual(['charlie.pdf', 'bravo.pdf', 'alpha.pdf']);
  });
});
