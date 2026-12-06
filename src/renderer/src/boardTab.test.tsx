// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board, BoardItem, Project } from '../../shared/types';
import type { Ctx } from './App';
import { BoardTab } from './ProjectBoard';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const highlight = (id: string, quote: string, fileName: string, page: number) => ({
  id,
  projectId: 'prj_1',
  evidenceId: `ev_${id}`,
  sha256: 'a'.repeat(64),
  page,
  quote,
  color: 'yellow',
  comment: '',
  by: 'mem_1',
  at: '2026-12-01T00:00:00Z',
  fileName,
  unit: 'page',
  replies: 0,
  tags: ['alibi'],
});

/** A stand-in for the main process that keeps boards as the real one would, and records each call. */
const setup = (opts: { boards?: Board[]; links?: unknown[]; readOnly?: boolean; failSave?: boolean } = {}) => {
  let boards: Board[] = opts.boards ?? [];
  const calls: unknown[][] = [];
  const highlights = [
    highlight('ann_1', 'I was at home all evening', 'statement.pdf', 2),
    highlight('ann_2', 'Cell site 114 at 21:40', 'phone.xlsx', 1),
  ];
  window.bridge = {
    invoke: async (name: string, ...args: unknown[]) => {
      calls.push([name, ...args]);
      if (name === 'listBoards') return { ok: true, value: boards };
      if (name === 'listHighlights') return { ok: true, value: highlights };
      if (name === 'listPassageLinks') return { ok: true, value: opts.links ?? [] };
      if (name === 'createBoard') {
        const b = {
          id: 'board_1',
          projectId: 'prj_1',
          name: args[1] as string,
          items: [],
          by: 'mem_1',
          at: '2026-12-05T00:00:00Z',
        };
        boards = [...boards, b];
        return { ok: true, value: b };
      }
      if (name === 'saveBoard' && opts.failSave) return { ok: false, error: 'That board no longer exists.' };
      if (name === 'saveBoard') {
        const input = args[1] as { id: string; name?: string; items?: BoardItem[] };
        boards = boards.map((b) =>
          b.id === input.id
            ? {
                ...b,
                ...(input.name ? { name: input.name } : {}),
                ...(input.items ? { items: input.items } : {}),
                updatedAt: new Date().toISOString(),
              }
            : b,
        );
        return { ok: true, value: boards.find((b) => b.id === input.id) };
      }
      if (name === 'linkPassages') return { ok: true, value: { id: 'plink_1' } };
      if (name === 'notePassageLink') {
        const link = (opts.links as { id: string }[]).find((l) => l.id === args[1]);
        return { ok: true, value: { ...link, note: args[2] || undefined } };
      }
      return { ok: true, value: null };
    },
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  } as unknown as typeof window.bridge;
  const openDocument = vi.fn();
  const openSideBySide = vi.fn();
  const removeLater = vi.fn();
  const ctx = { notify: vi.fn(), removeLater, state: { workspace: { members: [] } } } as unknown as Ctx;
  render(
    <BoardTab
      ctx={ctx}
      project={{ id: 'prj_1', memberIds: ['mem_1'] } as Project}
      readOnly={opts.readOnly ?? false}
      openDocument={openDocument}
      openSideBySide={openSideBySide}
      changed={0}
      goHighlights={() => {}}
    />,
  );
  const saved = () => calls.filter((c) => c[0] === 'saveBoard').map((c) => (c[2] as { items?: BoardItem[] }).items);
  return { calls, openDocument, openSideBySide, removeLater, saved };
};

const board = (items: BoardItem[]): Board => ({
  id: 'board_1',
  projectId: 'prj_1',
  name: 'Alibi',
  items,
  by: 'mem_1',
  at: '2026-12-05T00:00:00Z',
});

describe('the Board tab', () => {
  it('makes a first board, puts a highlight on it from the list, and writes a note beside it', async () => {
    const { saved } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Make a board' }));
    const side = await screen.findByRole('complementary', { name: 'Highlights to put on the board' });
    fireEvent.click(within(side).getByRole('button', { name: /Put on the board: “I was at home/ }));
    await waitFor(() => expect(saved().at(-1)).toMatchObject([{ kind: 'excerpt', annotationId: 'ann_1' }]));
    const canvas = screen.getByRole('region', { name: /^Board: / });
    expect(within(canvas).getByText('“I was at home all evening”')).toBeTruthy();
    // Once on the board, the highlight is offered to be shown there, not put on again.
    expect(within(side).getByRole('button', { name: 'Show it on the board' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Note' }));
    const note = await within(canvas).findByRole('textbox', { name: 'Note' });
    fireEvent.change(note, { target: { value: 'Ask about the 4th' } });
    fireEvent.blur(note);
    await waitFor(() =>
      expect(saved().at(-1)).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: 'note', text: 'Ask about the 4th' })]),
      ),
    );
  });

  it('opens a card’s passage, and filters the list by tag or document', async () => {
    const { openDocument } = setup({
      boards: [board([{ id: 'c1', kind: 'excerpt', annotationId: 'ann_2', x: 10, y: 10 }])],
    });
    const canvas = await screen.findByRole('region', { name: 'Board: Alibi' });
    fireEvent.click(await within(canvas).findByRole('button', { name: 'phone.xlsx, page 1' }));
    expect(openDocument).toHaveBeenCalledWith('ev_ann_2', 1, 'Cell site 114 at 21:40');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a highlight' }), { target: { value: 'statement' } });
    const side = screen.getByRole('complementary', { name: 'Highlights to put on the board' });
    expect(within(side).getAllByRole('listitem')).toHaveLength(1);
  });

  it('moves a card with the arrow keys, kept once the keys are let go', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { saved } = setup({
      boards: [board([{ id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 100, y: 100 }])],
    });
    const grip = await screen.findByRole('button', { name: /Move the highlight from statement\.pdf/ });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: 'ArrowDown', shiftKey: true });
    expect(saved()).toHaveLength(0);
    vi.advanceTimersByTime(600);
    await waitFor(() =>
      expect(saved()).toEqual([[{ id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 110, y: 150 }]]),
    );
    vi.useRealTimers();
  });

  it('links two passages on the board and draws the line between them', async () => {
    const items: BoardItem[] = [
      { id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 0, y: 0 },
      { id: 'c2', kind: 'excerpt', annotationId: 'ann_2', x: 400, y: 0 },
    ];
    const { calls } = setup({ boards: [board(items)] });
    const canvas = await screen.findByRole('region', { name: 'Board: Alibi' });
    const [first] = await within(canvas).findAllByRole('button', { name: 'Link this passage to another on the board' });
    fireEvent.click(first);
    expect(screen.getByRole('status').textContent).toMatch(/Choose the passage to link it to/);
    fireEvent.click(within(canvas).getByText('“Cell site 114 at 21:40”'));
    await waitFor(() =>
      expect(calls.some((c) => c[0] === 'linkPassages' && c[2] === 'ann_1' && c[3] === 'ann_2')).toBe(true),
    );
  });

  it('opens a link from the middle of its line: says why, shows the two side by side, and removes it', async () => {
    const end = (annotationId: string, fileName: string, page: number, quote: string) => ({
      annotationId,
      evidenceId: `ev_${annotationId}`,
      fileName,
      unit: 'page',
      page,
      quote,
      color: 'yellow',
    });
    const link = {
      id: 'plink_1',
      projectId: 'prj_1',
      from: 'ann_1',
      to: 'ann_2',
      by: 'mem_1',
      at: '2026-12-05T00:00:00Z',
      ends: [
        end('ann_1', 'statement.pdf', 2, 'I was at home all evening'),
        end('ann_2', 'phone.xlsx', 1, 'Cell site 114 at 21:40'),
      ],
    };
    const items: BoardItem[] = [
      { id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 0, y: 0 },
      { id: 'c2', kind: 'excerpt', annotationId: 'ann_2', x: 400, y: 0 },
    ];
    const { calls, openSideBySide, removeLater } = setup({ boards: [board(items)], links: [link] });
    const canvas = await screen.findByRole('region', { name: 'Board: Alibi' });
    fireEvent.click(
      await within(canvas).findByRole('button', { name: /^Link between .* Press to say why, or remove it/ }),
    );
    const box = screen.getByRole('dialog', { name: 'Link between two passages' });
    expect(box.textContent).toMatch(/statement\.pdf, page 2/);
    // A reason given here is saved to the link, and written on its line.
    fireEvent.click(within(box).getByRole('button', { name: 'contradicts' }));
    fireEvent.click(within(box).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.some((c) => c[0] === 'notePassageLink' && c[2] === 'plink_1' && c[3] === 'contradicts')).toBe(true),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const mid = within(canvas).getByRole('button', { name: /because contradicts/ });
    expect(mid.textContent).toBe('contradicts');
    // Opened again: the two passages side by side, each at its page.
    fireEvent.click(mid);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Show side by side/ }));
    expect(openSideBySide.mock.calls[0].map((e: { page: number }) => e.page)).toEqual([2, 1]);
    // Removing it takes the line away at once, with Undo on the notice.
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove link' }));
    expect(removeLater).toHaveBeenCalledWith('Link removed.', expect.any(Function), expect.any(Function));
    expect(within(canvas).queryByRole('button', { name: /^Link between/ })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows a board to a viewer without anything to change it with', async () => {
    setup({ readOnly: true, boards: [board([{ id: 'n1', kind: 'note', text: 'Ask about the 4th', x: 0, y: 0 }])] });
    const canvas = await screen.findByRole('region', { name: 'Board: Alibi' });
    expect(await within(canvas).findByText('Ask about the 4th')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Note' })).toBeNull();
    expect(within(canvas).queryByRole('textbox')).toBeNull();
  });

  it('links two passages from the keyboard: the link button of the second card completes it', async () => {
    const items: BoardItem[] = [
      { id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 0, y: 0 },
      { id: 'c2', kind: 'excerpt', annotationId: 'ann_2', x: 400, y: 0 },
    ];
    const { calls } = setup({ boards: [board(items)] });
    const canvas = await screen.findByRole('region', { name: 'Board: Alibi' });
    const [first] = await within(canvas).findAllByRole('button', { name: 'Link this passage to another on the board' });
    fireEvent.click(first);
    expect(within(canvas).getByRole('button', { name: 'Stop linking' })).toBeTruthy();
    fireEvent.click(within(canvas).getByRole('button', { name: 'Link to this passage' }));
    await waitFor(() =>
      expect(calls.some((c) => c[0] === 'linkPassages' && c[2] === 'ann_1' && c[3] === 'ann_2')).toBe(true),
    );
  });

  it('says so and shows the board as last saved when a change cannot be kept', async () => {
    const { calls } = setup({
      failSave: true,
      boards: [board([{ id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 0, y: 0 }])],
    });
    const canvas = await screen.findByRole('region', { name: 'Board: Alibi' });
    await within(canvas).findByText('“I was at home all evening”');
    fireEvent.click(within(canvas).getByRole('button', { name: 'Take it off the board' }));
    expect(within(canvas).queryByText('“I was at home all evening”')).toBeNull();
    // Put back as the server has it, once the save is refused.
    expect(await within(canvas).findByText('“I was at home all evening”')).toBeTruthy();
    expect(calls.filter((c) => c[0] === 'listBoards').length).toBeGreaterThan(1);
  });

  it('zooms in and out, back to actual size, and says how many cards are out of view until Fit brings them in', async () => {
    setup({
      boards: [
        board([
          { id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 10, y: 10 },
          { id: 'c2', kind: 'excerpt', annotationId: 'ann_2', x: 2500, y: 1500 },
        ]),
      ],
    });
    const zoom = await screen.findByRole('group', { name: 'Zoom' });
    expect(within(zoom).getByRole('button', { name: /^Zoom 100%/ })).toBeTruthy();
    fireEvent.click(within(zoom).getByRole('button', { name: 'Zoom in' }));
    expect(within(zoom).getByRole('button', { name: /^Zoom 125%/ })).toBeTruthy();
    fireEvent.click(within(zoom).getByRole('button', { name: /^Zoom 125%/ }));
    expect(within(zoom).getByRole('button', { name: /^Zoom 100%/ })).toBeTruthy();
    // The card far out is not in the window: the board says so, and Fit brings every card in.
    fireEvent.click(await within(zoom).findByRole('button', { name: '1 card out of view' }));
    await waitFor(() => expect(within(zoom).queryByRole('button', { name: /out of view/ })).toBeNull());
    expect(within(zoom).getByRole('button', { name: /^Zoom \d+%/ }).textContent).not.toBe('100%');
  });

  it('makes a card wider from the keyboard with Alt and the arrow keys', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { saved } = setup({
      boards: [board([{ id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 100, y: 100 }])],
    });
    const grip = await screen.findByRole('button', { name: /Move the highlight from statement\.pdf/ });
    fireEvent.keyDown(grip, { key: 'ArrowRight', altKey: true });
    fireEvent.keyDown(grip, { key: 'ArrowRight', altKey: true });
    vi.advanceTimersByTime(600);
    await waitFor(() =>
      expect(saved().at(-1)).toEqual([{ id: 'c1', kind: 'excerpt', annotationId: 'ann_1', x: 100, y: 100, w: 300 }]),
    );
    vi.useRealTimers();
  });

  it('sizes a group from the keyboard with Alt and the arrows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { saved } = setup({
      boards: [board([{ id: 'g1', kind: 'group', title: 'Where', x: 0, y: 0, w: 400, h: 300 }])],
    });
    const grip = await screen.findByRole('button', { name: /Move the group Where/ });
    fireEvent.keyDown(grip, { key: 'ArrowRight', altKey: true });
    fireEvent.keyDown(grip, { key: 'ArrowDown', altKey: true });
    vi.advanceTimersByTime(600);
    await waitFor(() =>
      expect(saved().at(-1)).toEqual([{ id: 'g1', kind: 'group', title: 'Where', x: 0, y: 0, w: 420, h: 320 }]),
    );
    vi.useRealTimers();
  });
});
