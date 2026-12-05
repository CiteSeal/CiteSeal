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
  // jsdom lays nothing out: a quote marked on the page has no boxes to draw.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

const sha = 'a'.repeat(64);
const record = (id: string, name: string, derivedFrom?: Record<string, unknown>) =>
  ({ id, projectId: 'prj_1', name, sha256: sha, derivedFrom }) as unknown as EvidenceRecord;
const original = record('ev_1', 'scan.pdf');
const text = record('ev_t', 'scan.pdf.transcribed.pdf', {
  evidenceId: 'ev_1',
  sha256: sha,
  method: 'model-transcript',
  engine: 'Qwen',
});
/** Text recognition's plain text of the scan: kept, but never offered beside it. */
const ocr = record('ev_o', 'scan.pdf.ocr.txt', {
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
const setup = (
  made: EvidenceRecord[],
  shown: {
    citations?: unknown[];
    about?: unknown[];
    findings?: unknown[];
    annotations?: unknown[];
    passageLinks?: unknown[];
    openFails?: boolean;
  } = {},
) => {
  const all = [original, ...made];
  const calls: unknown[][] = [];
  window.bridge = {
    invoke: async (name: string, ...args: unknown[]) => {
      calls.push([name, ...args]);
      if (name === 'listFindings') return { ok: true, value: shown.findings ?? [] };
      if (name === 'listEvidence') return { ok: true, value: all };
      if (name === 'listFileIndex')
        return {
          ok: true,
          value: {
            files: [
              {
                key: 'k',
                name: 'scan.pdf',
                path: '/Case/scan.pdf',
                sourceId: 's',
                fileRef: '/Case/scan.pdf',
                tags: [],
              },
              {
                key: 'k2',
                name: 'letter.txt',
                path: '/Case/letter.txt',
                sourceId: 's',
                fileRef: '/Case/letter.txt',
                tags: [],
              },
            ],
            others: [],
          },
        };
      if (name === 'openSourceFile')
        return shown.openFails
          ? { ok: false, error: 'The file is not in Dropbox any more.' }
          : { ok: true, value: 'ev_2' };
      if (name === 'listPassageLinks') return { ok: true, value: shown.passageLinks ?? [] };
      if (name === 'listHighlightTags') return { ok: true, value: [] };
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
            annotations: r.id === 'ev_1' ? (shown.annotations ?? []) : [],
            citations: r.id === 'ev_1' ? (shown.citations ?? []) : [],
            about: r.id === 'ev_1' ? (shown.about ?? []) : [],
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
  return { onOpen, onClose, open, calls };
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

  it('confirms or rejects a proposed finding from its card, and offers neither on a decided one', async () => {
    const { open, calls } = setup([], {
      citations: [
        { findingId: 'fnd_1', title: 'Lead', status: 'proposed', page: 1, quote: 'scan.pdf first page' },
        { findingId: 'fnd_2', title: 'Settled', status: 'confirmed', page: 2, quote: 'scan.pdf second page' },
      ],
      about: [{ findingId: 'fnd_3', title: 'The whole of it', status: 'proposed' }],
    });
    open('ev_1');
    await screen.findByText('“scan.pdf first page”');
    expect(screen.getAllByRole('button', { name: 'Confirm' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Reject' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject' })[0]);
    await waitFor(() => expect(calls).toContainEqual(['setFindingStatus', 'fnd_3', 'rejected']));
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm' })[1]);
    await waitFor(() => expect(calls).toContainEqual(['setFindingStatus', 'fnd_1', 'confirmed']));
  });

  it('changes or deletes a decided finding from its card', async () => {
    const settled = { id: 'fnd_2', title: 'Settled', summary: 'It was settled.', severity: 'low', status: 'confirmed' };
    const { open, calls } = setup([], {
      citations: [
        { findingId: 'fnd_2', title: 'Settled', status: 'confirmed', page: 2, quote: 'scan.pdf second page' },
      ],
      findings: [settled],
    });
    open('ev_1');
    await screen.findByText('“scan.pdf second page”');
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('form', { name: 'Change this finding' });
    const title = within(form).getByLabelText('Title') as HTMLInputElement;
    expect(title.value).toBe('Settled');
    fireEvent.change(title, { target: { value: 'Settled in 2006' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(calls).toContainEqual([
        'editFinding',
        'fnd_2',
        { title: 'Settled in 2006', summary: 'It was settled.', severity: 'low' },
      ]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete finding' }));
    await waitFor(() => expect(calls).toContainEqual(['deleteFinding', 'fnd_2']));
  });

  it('keeps what can be done to the document in one Actions menu at the head of its details', async () => {
    const { open } = setup([]);
    open('ev_1');
    await screen.findByText('scan.pdf first page');
    fireEvent.click(await screen.findByRole('button', { name: 'Actions on this document' }));
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent?.trim());
    expect(items).toEqual(expect.arrayContaining(['Edit details', 'Transcribe…']));
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Transcribe…' })).toBeNull();
  });

  it('offers nothing beside an original whose only copy is the plain text OCR made of it', async () => {
    const { open } = setup([ocr]);
    open('ev_1');
    await screen.findByText('scan.pdf first page');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('button', { name: 'View transcript' })).toBeNull();
  });

  it('offers View transcript on an original that has a transcript, and opens both panes', async () => {
    const { open } = setup([text]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    const left = await screen.findByRole('region', { name: 'Original' });
    const right = screen.getByRole('region', { name: 'Transcription' });
    await within(left).findByText('scan.pdf first page');
    await within(right).findByText('scan.pdf.transcribed.pdf first page');
    expect(within(right).getByText('Formatted transcript written by Qwen')).toBeTruthy();
    // The screen is named for the original, once, and the file names are not repeated in the panes' bars.
    expect(screen.getByRole('heading', { level: 1, name: 'scan.pdf' })).toBeTruthy();
    expect(screen.queryByText('Side by side')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'scan.pdf.transcribed.pdf' })).toBeNull();
    // One version: nothing to choose.
    expect(screen.queryByRole('button', { name: /^Transcription shown/ })).toBeNull();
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

  it('lists each transcript in the right pane, in the order made, never the OCR text, and shows the one chosen', async () => {
    const { open } = setup([text, ocr, model]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    const chooser = await screen.findByRole('button', { name: /^Transcription shown/ });
    fireEvent.click(chooser);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Formatted transcript written by Qwen',
      'Formatted transcript written by Claude',
    ]);
    await screen.findByText('scan.pdf.transcribed.pdf first page');
    fireEvent.click(screen.getByRole('option', { name: 'Formatted transcript written by Claude' }));
    await screen.findByText('scan.pdf.transcript.md first page');
    expect(screen.queryByText('scan.pdf.transcribed.pdf first page')).toBeNull();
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

  it('names the screen for the original: its title when it has one', async () => {
    const { open } = setup([text]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    await screen.findByRole('region', { name: 'Original' });
    // The fake main process gives no title, so the file name is used (a title replaces it in the same place).
    expect(await screen.findByRole('heading', { level: 1, name: 'scan.pdf' })).toBeTruthy();
  });

  it("shows each document's file, hash, length and what it was made from in an (i) beside its name", async () => {
    const { open } = setup([text]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    const left = await screen.findByRole('region', { name: 'Original' });
    const right = screen.getByRole('region', { name: 'Transcription' });
    await within(left).findByText('scan.pdf first page');
    // Closed until asked for, by pointer, focus or a press.
    expect(screen.queryByRole('group', { name: 'About the original file' })).toBeNull();
    fireEvent.click(await within(left).findByRole('button', { name: 'About the original file' }));
    const facts = await screen.findByRole('group', { name: 'About the original file' });
    expect(facts.textContent).toContain('scan.pdf');
    expect(facts.textContent).toContain(sha);
    expect(facts.textContent).toContain('2 pages');
    expect(facts.textContent).not.toContain('Made from');
    expect(within(facts).getByRole('button', { name: /Copy the hash/ })).toBeTruthy();
    // Escape puts it away, and does not leave the screen.
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('group', { name: 'About the original file' })).toBeNull());
    expect(screen.getByRole('region', { name: 'Original' })).toBeTruthy();

    fireEvent.focus(await within(right).findByRole('button', { name: 'About the transcription file' }));
    const made = await screen.findByRole('group', { name: 'About the transcription file' });
    expect(made.textContent).toContain('scan.pdf.transcribed.pdf');
    expect(made.textContent).toContain('Made fromscan.pdf');
    expect(made.textContent).toContain('Made byQwen');
  });

  it('keeps Export out of the bar of a pane and in one menu for each pane', async () => {
    const { open } = setup([text]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    const left = await screen.findByRole('region', { name: 'Original' });
    await within(left).findByText('scan.pdf first page');
    // It is not a button of the bar itself.
    expect(within(left).queryByRole('button', { name: 'Export…' })).toBeNull();
    fireEvent.click(within(left).getByRole('button', { name: 'More for the original' }));
    const menu = await screen.findByRole('menu', { name: 'More for the original' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((i) => i.textContent?.trim()),
    ).toEqual(['Side by side…', 'Export…']);
    // The transcription has a menu of its own.
    expect(screen.getByRole('button', { name: 'More for the transcription' })).toBeTruthy();
  });

  it('has nothing to say about how the panes are matched while they are page for page', async () => {
    const { open } = setup([text]);
    open('ev_1');
    fireEvent.click(await screen.findByRole('button', { name: 'View transcript' }));
    await screen.findByRole('region', { name: 'Original' });
    const toggle = screen.getByRole('button', { name: 'Link scrolling' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    // The two have two pages each here, so there is nothing to explain.
    expect(screen.queryByRole('note')).toBeNull();
  });
});

describe('any two documents side by side', () => {
  const letter = record('ev_2', 'letter.txt');

  it('shows one document twice, each pane scrolled on its own, from the Side by side button', async () => {
    const { open } = setup([letter]);
    open('ev_1');
    await screen.findByText('scan.pdf first page');
    fireEvent.click(screen.getByRole('button', { name: 'Side by side…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'This document again' }));
    const left = await screen.findByRole('region', { name: 'Left document' });
    const right = await screen.findByRole('region', { name: 'Right document' });
    await within(left).findByText('scan.pdf first page');
    await within(right).findByText('scan.pdf first page');
    expect(await screen.findByRole('heading', { name: 'scan.pdf, in two places' })).toBeTruthy();
    // Two places in one document are not kept level unless asked.
    expect(screen.getByRole('button', { name: 'Link scrolling' }).getAttribute('aria-pressed')).toBe('false');
  });

  it("opens another of the project's files beside the document, chosen by name", async () => {
    const { open, calls } = setup([letter]);
    open('ev_1');
    await screen.findByText('scan.pdf first page');
    fireEvent.click(screen.getByRole('button', { name: 'Side by side…' }));
    const box = await screen.findByRole('combobox', { name: 'Another document' });
    await waitFor(() => expect((box as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(box, { target: { value: 'lett' } });
    // The open document itself is not offered.
    expect(screen.queryByRole('option', { name: /scan\.pdf/ })).toBeNull();
    fireEvent.mouseDown(screen.getByRole('option', { name: /letter\.txt/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show side by side' }));
    const right = await screen.findByRole('region', { name: 'Right document' });
    await within(right).findByText('letter.txt first page');
    expect(calls.some(([n, , , ref]) => n === 'openSourceFile' && ref === '/Case/letter.txt')).toBe(true);
    expect(await screen.findByRole('heading', { name: 'scan.pdf beside letter.txt' })).toBeTruthy();
  });

  it("lists a highlight's linked passage, and shows the two side by side at their pages", async () => {
    const mark = {
      id: 'ann_1',
      evidenceId: 'ev_1',
      page: 1,
      quote: 'scan.pdf first page',
      color: 'yellow',
      comment: '',
      by: 'mem_1',
      at: '2026-12-01T00:00:00Z',
    };
    const end = (annotationId: string, evidenceId: string, fileName: string, page: number, quote: string) => ({
      annotationId,
      evidenceId,
      fileName,
      unit: 'page',
      page,
      quote,
      color: 'yellow',
    });
    const { open } = setup([letter], {
      annotations: [mark],
      passageLinks: [
        {
          id: 'plink_1',
          projectId: 'prj_1',
          from: 'ann_1',
          to: 'ann_2',
          note: 'contradicts',
          by: 'mem_1',
          at: '2026-12-01T00:00:00Z',
          ends: [
            end('ann_1', 'ev_1', 'scan.pdf', 1, 'scan.pdf first page'),
            end('ann_2', 'ev_2', 'letter.txt', 2, 'letter.txt second page'),
          ],
        },
      ],
    });
    open('ev_1');
    const links = await screen.findByRole('list', { name: 'Linked passages' });
    expect(within(links).getByText('letter.txt, page 2 · contradicts')).toBeTruthy();
    fireEvent.click(within(links).getByRole('button', { name: 'Show beside this: letter.txt, page 2' }));
    const right = await screen.findByRole('region', { name: 'Right document' });
    await within(right).findByText('letter.txt second page');
  });

  it('shows the file chosen with Enter, as well as with the button', async () => {
    const { open } = setup([letter]);
    open('ev_1');
    await screen.findByText('scan.pdf first page');
    fireEvent.click(screen.getByRole('button', { name: 'Side by side…' }));
    const box = await screen.findByRole('combobox', { name: 'Another document' });
    await waitFor(() => expect((box as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(box, { target: { value: 'lett' } });
    // Enter chooses from the list, and Enter again shows it.
    fireEvent.keyDown(box, { key: 'Enter' });
    expect((box as HTMLInputElement).value).toBe('letter.txt');
    fireEvent.submit(box.closest('form')!);
    const right = await screen.findByRole('region', { name: 'Right document' });
    await within(right).findByText('letter.txt first page');
  });

  it('says in the dialog why a file chosen could not be opened, and stays open', async () => {
    const { open } = setup([letter], { openFails: true });
    open('ev_1');
    await screen.findByText('scan.pdf first page');
    fireEvent.click(screen.getByRole('button', { name: 'Side by side…' }));
    const box = await screen.findByRole('combobox', { name: 'Another document' });
    await waitFor(() => expect((box as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(box, { target: { value: 'lett' } });
    fireEvent.mouseDown(screen.getByRole('option', { name: /letter\.txt/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show side by side' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /letter\.txt could not be opened: The file is not in Dropbox any more\./,
    );
    expect(screen.getByRole('dialog', { name: 'Side by side' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Right document' })).toBeNull();
  });

  it('opens each pane of a document of sections at its own section, and says where each is', async () => {
    const seen: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(
        `${this.closest('[aria-label$="document"]')?.getAttribute('aria-label')}:${(this as HTMLElement).dataset.page}`,
      );
    };
    const mark = {
      id: 'ann_1',
      evidenceId: 'ev_1',
      page: 1,
      quote: 'scan.pdf first page',
      color: 'yellow',
      comment: '',
      by: 'mem_1',
      at: '2026-12-01T00:00:00Z',
    };
    const end = (annotationId: string, page: number, quote: string) => ({
      annotationId,
      evidenceId: 'ev_1',
      fileName: 'scan.pdf',
      unit: 'page',
      page,
      quote,
      color: 'yellow',
    });
    const { open } = setup([], {
      annotations: [mark],
      passageLinks: [
        {
          id: 'plink_1',
          projectId: 'prj_1',
          from: 'ann_1',
          to: 'ann_2',
          by: 'mem_1',
          at: '2026-12-01T00:00:00Z',
          ends: [end('ann_1', 1, 'scan.pdf first page'), end('ann_2', 2, 'scan.pdf second page')],
        },
      ],
    });
    open('ev_1');
    const links = await screen.findByRole('list', { name: 'Linked passages' });
    fireEvent.click(within(links).getByRole('button', { name: 'Show beside this: scan.pdf, page 2' }));
    const right = await screen.findByRole('region', { name: 'Right document' });
    await within(right).findByText('scan.pdf second page');
    await waitFor(() => expect(seen).toContain('Right document:2'));
    expect(within(screen.getByRole('region', { name: 'Left document' })).getByText('page 1 of 2')).toBeTruthy();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
});
