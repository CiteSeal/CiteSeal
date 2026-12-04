// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceRecord, Project } from '../../shared/types';
import type { Ctx } from './App';
import { DocumentViewer } from './Viewer';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
});

const sha = 'a'.repeat(64);
const record = (id: string, name: string, derivedFrom?: Record<string, unknown>) =>
  ({ id, projectId: 'prj_1', name, sha256: sha, derivedFrom }) as unknown as EvidenceRecord;
const original = record('ev_1', 'scan.pdf');
const text = record('ev_t', 'scan.pdf.ocr.txt', {
  evidenceId: 'ev_1',
  sha256: sha,
  method: 'ocr-text',
  engine: 'tesseract',
});
const model = record('ev_m', 'scan.pdf.transcript.md', {
  evidenceId: 'ev_1',
  sha256: sha,
  method: 'model-transcript',
  engine: 'Claude',
});

/** What the main process answers: every document here is shown as text, in two pages, so no PDF has to be drawn. */
const setup = (made: EvidenceRecord[]) => {
  const all = [original, ...made];
  window.bridge = {
    invoke: async (name: string, ...args: unknown[]) => {
      if (name === 'listEvidence') return { ok: true, value: all };
      if (name === 'viewDocument') {
        const r = all.find((e) => e.id === args[1])!;
        return {
          ok: true,
          value: {
            record: r,
            kind: 'text',
            unit: 'page',
            sections: [`${r.name} first page`, `${r.name} second page`],
            ...(r.id === 'ev_1' ? { textVersionId: 'ev_t' } : {}),
            annotations: [],
            citations: [],
            about: [],
            facts: [],
            grabs: [],
            replies: [],
            links: [],
            note: null,
            fileKey: 'k',
          },
        };
      }
      return { ok: true, value: null };
    },
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  } as unknown as typeof window.bridge;
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const ctx = {
    notify: vi.fn(),
    act: async (fn: () => Promise<unknown>) => (await fn(), true),
    state: { workspace: { currentMemberId: 'mem_1', members: [{ id: 'mem_1', name: 'Olive', role: 'owner' }] } },
  } as unknown as Ctx;
  const open = (evidenceId: string) =>
    render(
      <DocumentViewer
        ctx={ctx}
        project={{ id: 'prj_1', memberIds: ['mem_1'] } as Project}
        evidenceId={evidenceId}
        readOnly={false}
        onClose={onClose}
        onOpen={onOpen}
      />,
    );
  return { onOpen, onClose, open };
};

describe('a document beside its transcription', () => {
  it('offers no button on an original that has nothing made from it', async () => {
    const { open } = setup([]);
    open('ev_1');
    await screen.findByText('scan.pdf first page');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('button', { name: 'View transcript' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'View original' })).toBeNull();
  });

  it('offers View transcript on an original that has a text version, and opens both panes', async () => {
    const { open } = setup([text]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    const left = await screen.findByRole('region', { name: 'Original' });
    const right = screen.getByRole('region', { name: 'Transcription' });
    await within(left).findByText('scan.pdf first page');
    await within(right).findByText('scan.pdf.ocr.txt first page');
    expect(within(right).getByText('Text version made by OCR (tesseract)')).toBeTruthy();
    // One version: nothing to choose.
    expect(screen.queryByRole('combobox', { name: 'Transcription shown' })).toBeNull();
    const divider = screen.getByRole('separator', { name: /Width of the two documents/ });
    expect(divider.getAttribute('aria-orientation')).toBe('vertical');
    expect(divider.getAttribute('aria-valuenow')).toBe('50');
  });

  it('offers View original on a transcript, which opens the same two panes', async () => {
    const { open } = setup([text, model]);
    open('ev_m');
    fireEvent.click(await screen.findByRole('button', { name: 'View original' }));
    const right = await screen.findByRole('region', { name: 'Transcription' });
    await within(right).findByText('scan.pdf.transcript.md first page');
    await within(await screen.findByRole('region', { name: 'Original' })).findByText('scan.pdf first page');
    // The transcript's own pane is the one whose details are shown.
    expect(await screen.findByText('These are the details of the transcription.')).toBeTruthy();
  });

  it('lists each version in the right pane, the model transcript first, and shows the one chosen', async () => {
    const { open } = setup([text, model]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    const chooser = (await screen.findByRole('combobox', { name: 'Transcription shown' })) as HTMLSelectElement;
    expect([...chooser.options].map((o) => o.textContent)).toEqual([
      'Formatted transcript written by Claude',
      'Text version made by OCR (tesseract)',
    ]);
    await screen.findByText('scan.pdf.transcript.md first page');
    fireEvent.change(chooser, { target: { value: 'ev_t' } });
    await screen.findByText('scan.pdf.ocr.txt first page');
    expect(screen.queryByText('scan.pdf.transcript.md first page')).toBeNull();
  });

  it('closes the transcription to leave the original, and the original to leave the transcription', async () => {
    const { open, onOpen } = setup([text]);
    const view = open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    await screen.findByRole('region', { name: 'Transcription' });
    fireEvent.click(screen.getByRole('button', { name: 'Close the transcription' }));
    expect(onOpen).toHaveBeenLastCalledWith('ev_1', undefined);
    // The screen is the project's to move on; the panes are gone and the one document is back.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Original' })).toBeNull());
    view.unmount();

    const again = open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    await screen.findByRole('region', { name: 'Original' });
    fireEvent.click(screen.getByRole('button', { name: 'Close the original' }));
    expect(onOpen).toHaveBeenLastCalledWith('ev_t', undefined);
    again.unmount();
  });

  it('moves the divider with the arrow keys, shares the width again with Home, and remembers where it was left', async () => {
    const { open } = setup([text]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    const divider = await screen.findByRole('separator', { name: /Width of the two documents/ });
    divider.focus();
    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(Number(localStorage.getItem('citeseal:side-by-side'))).toBeCloseTo(0.52);
    fireEvent.keyDown(divider, { key: 'Home' });
    expect(Number(localStorage.getItem('citeseal:side-by-side'))).toBe(0.5);
  });
});
