// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentPartsFound, EvidenceRecord, Project } from '../../shared/types';
import { SplitReview } from './SplitReview';
import type { Pdf } from './ViewerPages';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A PDF that records the pages asked of it and the width each was drawn at, and the drawings cancelled. */
const fakePdf = () => {
  const asked: number[] = [];
  const widths: number[] = [];
  const cancelled = vi.fn();
  const pdf = {
    numPages: 10,
    getPage: async (n: number) => {
      asked.push(n);
      return {
        getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
        render: ({ viewport }: { viewport: { width: number } }) => {
          widths.push(Math.round(viewport.width));
          return { promise: Promise.resolve(), cancel: cancelled };
        },
      };
    },
  } as unknown as Pdf;
  return { pdf, asked, widths, cancelled };
};

const found = (over: Partial<DocumentPartsFound> = {}): DocumentPartsFound => ({
  evidenceId: 'ev_1',
  name: 'Volume.pdf',
  pages: 10,
  bookmarks: false,
  attachments: [],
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

const setup = (result: DocumentPartsFound | Error, split: (...a: unknown[]) => unknown = async () => [], pdf?: Pdf) => {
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
      pdf={pdf}
      {...props}
    />,
  );
  return props;
};

describe('the review of a file that holds several documents', () => {
  it('says why a file cannot be split, with only a Close button', async () => {
    const props = setup(found({ parts: [], unavailable: 'This file is a copy, so it cannot be split.' }));
    expect(await screen.findByText('This file is a copy, so it cannot be split.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Split into/ })).toBeNull();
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

  it('names the files attached inside the PDF, and says they are not split out', async () => {
    setup(
      found({
        attachments: [
          { name: 'costs.xlsx', size: 80 },
          { name: 'note.msg', size: 13 },
        ],
      }),
    );
    expect(
      await screen.findByText(
        /2 files are attached inside this PDF: costs\.xlsx, note\.msg\. They are not split out here\./,
      ),
    ).toBeTruthy();
  });

  it('says nothing of attached files when there are none', async () => {
    setup(found());
    await screen.findByDisplayValue('Cover');
    expect(screen.queryByText(/attached inside/)).toBeNull();
  });

  it('sends what is in, with the corrected title and who drew each boundary, then reports the parts made', async () => {
    const split = vi.fn(async () => [{ id: 'ev_a' }, { id: 'ev_b' }]);
    const props = setup(found(), split);
    const title = await screen.findByDisplayValue("State's Exhibit 202");
    fireEvent.change(title, { target: { value: "State's Exhibit 302" } });
    fireEvent.click(screen.getByRole('button', { name: /^Split into \d+ documents?$/ }));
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
    expect((screen.getByRole('button', { name: /^Split into \d+ documents?$/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText('Every part that is in needs a title.')).toBeTruthy();
    fireEvent.change(cover, { target: { value: 'Cover' } });
    fireEvent.click(screen.getByRole('button', { name: /^Split into \d+ documents?$/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('overlap a part that was made earlier');
  });
});

describe('the first page of each part', () => {
  const canvas = () =>
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);

  it('is drawn for each part that is to be made, and for none that was made earlier', async () => {
    canvas();
    const fake = fakePdf();
    setup(found(), undefined, fake.pdf);
    await screen.findByDisplayValue('Cover');
    await waitFor(() => expect([...fake.asked].sort()).toEqual([1, 3, 6]));
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('aria-label'))).toContain('First page of pages 3–5');
  });

  it('is drawn only once it is about to be seen', async () => {
    canvas();
    const watching: { callback: IntersectionObserverCallback; target: Element }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private callback: IntersectionObserverCallback) {}
        observe(target: Element) {
          watching.push({ callback: this.callback, target });
        }
        disconnect() {}
      },
    );
    const fake = fakePdf();
    setup(found(), undefined, fake.pdf);
    await screen.findByDisplayValue('Cover');
    expect(fake.asked).toEqual([]);
    const second = watching[1];
    second.callback(
      [{ isIntersecting: true, target: second.target } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await waitFor(() => expect(fake.asked).toEqual([3]));
  });

  it('is shown larger on a press of its button, and smaller on another', async () => {
    canvas();
    const fake = fakePdf();
    setup(found(), undefined, fake.pdf);
    await screen.findByDisplayValue('Cover');
    const button = await screen.findByRole('button', { name: 'Enlarge the first page of pages 3–5' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(fake.widths.length).toBe(3));
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Make smaller the first page of pages 3–5');
    expect(screen.getByRole('img', { name: 'First page of pages 3–5, larger' })).toBeTruthy();
    // Drawn at the larger width, so a stamp can be read.
    await waitFor(() => expect(Math.max(...fake.widths)).toBeGreaterThanOrEqual(640));
    fireEvent.click(button);
    expect(screen.queryByRole('img', { name: 'First page of pages 3–5, larger' })).toBeNull();
  });

  it('is drawn no more once the review closes, and a drawing under way is dropped', async () => {
    canvas();
    const fake = fakePdf();
    setup(found(), undefined, fake.pdf);
    await screen.findByDisplayValue('Cover');
    await waitFor(() => expect(fake.widths.length).toBe(3));
    cleanup();
    expect(fake.cancelled).toHaveBeenCalled();
  });

  it('has no picture where the file is not open as a PDF, and the review works as before', async () => {
    setup(found());
    await screen.findByDisplayValue('Cover');
    expect(screen.queryByRole('button', { name: /^Enlarge/ })).toBeNull();
  });
});

describe('the keyboard in the review', () => {
  it('starts on the first title that is not sure, with the caret at its end', async () => {
    setup(found());
    const title = (await screen.findByDisplayValue("State's Exhibit 202")) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(title.selectionStart).toBe(title.value.length);
  });

  it('moves to the next title on Enter, and to the split button after the last', async () => {
    setup(found());
    const cover = (await screen.findByDisplayValue('Cover')) as HTMLInputElement;
    fireEvent.keyDown(cover, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByDisplayValue("State's Exhibit 202"));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Split into/ }));
  });

  it('says how many documents the button will make', async () => {
    setup(found());
    await screen.findByDisplayValue('Cover');
    expect(screen.getByRole('button', { name: 'Split into 2 documents' })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /^Leave out/ })[0]);
    expect(screen.getByRole('button', { name: 'Split into 1 document' })).toBeTruthy();
  });
});
