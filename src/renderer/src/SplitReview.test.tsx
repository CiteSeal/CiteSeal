// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentPartsFound, EvidenceRecord, Project } from '../../shared/types';
import { SplitReview } from './SplitReview';

afterEach(cleanup);

const found = (over: Partial<DocumentPartsFound> = {}): DocumentPartsFound => ({
  evidenceId: 'ev_1',
  name: 'Volume.pdf',
  pages: 10,
  bookmarks: false,
  attachmentsNotChecked: true,
  parts: [
    {
      from: 1,
      to: 2,
      title: 'Cover',
      reasons: ['The first page.'],
      confidence: 0.9,
      firstWords: 'Court of Appeals',
    },
    {
      from: 3,
      to: 5,
      title: "State's Exhibit 202",
      reasons: ['A stamp reads “State’s Exhibit 202”.'],
      confidence: 0.4,
      firstWords: 'Statement of the witness',
    },
    { from: 6, to: 8, title: 'Pages 6–8', reasons: [], confidence: 0.9, firstWords: '', placeholder: true },
    {
      from: 9,
      to: 10,
      title: "State's Exhibit 303",
      reasons: [],
      confidence: 0.9,
      firstWords: 'Receipt',
      splitAs: { evidenceId: 'ev_9', name: 'ex303.pdf' },
    },
  ],
  ...over,
});

const setup = (result: DocumentPartsFound | Error, split: (...a: unknown[]) => unknown = async () => []) => {
  window.bridge = {
    invoke: async (name: string, ...args: unknown[]) => {
      if (name === 'findDocumentParts') {
        if (result instanceof Error) return { ok: false, error: result.message };
        return { ok: true, value: result };
      }
      if (name === 'splitDocument') {
        try {
          return { ok: true, value: await split(...args) };
        } catch (err) {
          return { ok: false, error: (err as Error).message };
        }
      }
      return { ok: true, value: null };
    },
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  } as unknown as typeof window.bridge;
  const props = { onClose: vi.fn(), onOpen: vi.fn(), onDone: vi.fn() };
  render(
    <SplitReview
      project={{ id: 'prj_1' } as Project}
      record={{ id: 'ev_1', name: 'Volume.pdf' } as EvidenceRecord}
      {...props}
    />,
  );
  return props;
};

describe('the review of a file that holds several documents', () => {
  it('says why a file cannot be split, with only a Close button', async () => {
    const props = setup(found({ parts: [], unavailable: 'This file is a copy, so it cannot be split.' }));
    expect(await screen.findByText('This file is a copy, so it cannot be split.')).toBeTruthy();
    expect(screen.queryByText('Split into documents')).toBeNull();
    fireEvent.click(screen.getByText('Close'));
    expect(props.onClose).toHaveBeenCalled();
  });

  it('lists the parts in page order, left-out placeholders and parts already split included', async () => {
    const props = setup(found());
    expect(await screen.findByDisplayValue('Cover')).toBeTruthy();
    expect(screen.getByDisplayValue("State's Exhibit 202")).toBeTruthy();
    expect(screen.getByText('No document found on these pages')).toBeTruthy();
    expect(screen.getByText('not sure')).toBeTruthy();
    expect(screen.getByText(/Made earlier as/).textContent).toContain('ex303.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(props.onOpen).toHaveBeenCalledWith('ev_9');
  });

  it('sends what is in, with the corrected title and who drew each boundary, then reports the parts made', async () => {
    const split = vi.fn(async () => [{ id: 'ev_a' }, { id: 'ev_b' }]);
    const props = setup(found(), split);
    const title = await screen.findByDisplayValue("State's Exhibit 202");
    fireEvent.change(title, { target: { value: "State's Exhibit 302" } });
    fireEvent.click(screen.getByRole('button', { name: 'Split into documents' }));
    await waitFor(() => expect(props.onDone).toHaveBeenCalled());
    expect(split).toHaveBeenCalledWith('prj_1', 'ev_1', [
      { from: 1, to: 2, title: 'Cover', proposedBy: 'detector' },
      { from: 3, to: 5, title: "State's Exhibit 302", proposedBy: 'person' },
    ]);
  });

  it('splits a part at a page and merges it back', async () => {
    setup(found());
    await screen.findByDisplayValue('Cover');
    fireEvent.click(screen.getAllByRole('button', { name: 'Split at a page…' })[1]);
    const page = screen.getByLabelText('New document starts at page') as HTMLInputElement;
    fireEvent.change(page, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split here' }));
    expect(screen.getByDisplayValue('Page 5')).toBeTruthy();
    expect(screen.getByDisplayValue("State's Exhibit 202")).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Merge with next' })[1]);
    expect(screen.queryByDisplayValue('Page 5')).toBeNull();
  });

  it("will not send a title that is empty, and shows the main process's refusal as its sentence", async () => {
    const split = vi.fn(async () => {
      throw new Error('Pages 3 to 5 overlap a part that was made earlier.');
    });
    setup(found(), split);
    const cover = await screen.findByDisplayValue('Cover');
    fireEvent.change(cover, { target: { value: '  ' } });
    expect((screen.getByRole('button', { name: 'Split into documents' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Every part that is in needs a title.')).toBeTruthy();
    fireEvent.change(cover, { target: { value: 'Cover' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split into documents' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('overlap a part that was made earlier');
  });
});
