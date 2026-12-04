// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ViewedDocument } from '../../shared/types';
import { useFrames } from './useFrames';
import { usePageTracking } from './usePageTracking';
import { marksOf } from './viewerMarks';

const doc = (over: Record<string, unknown> = {}) =>
  ({
    record: { id: 'ev_1' },
    kind: 'pdf',
    citations: [],
    annotations: [],
    grabs: [],
    ...over,
  }) as unknown as ViewedDocument;

describe('what is marked on a document', () => {
  it('is nothing while the document is still being read', () => {
    expect(marksOf(null)).toEqual({ here: [], fromCopies: [], marks: [], marksByPage: new Map() });
  });

  it("draws a highlight made on a part of the file on the file's own page, among the file's own", () => {
    const m = marksOf(
      doc({
        annotations: [
          { id: 'ann_1', evidenceId: 'ev_1', page: 5, quote: 'Either party', color: 'yellow' },
          {
            id: 'ann_2',
            evidenceId: 'ev_part',
            page: 3,
            quote: 'on the exhibit',
            color: 'green',
            markedOn: { evidenceId: 'ev_part', name: 'Exhibit 302', page: 1 },
          },
        ],
      }),
    );
    expect(m.here.map((a) => a.id)).toEqual(['ann_1', 'ann_2']);
    expect(m.fromCopies).toEqual([]);
    expect(m.marks.map((x) => [x.id, x.page])).toEqual([
      ['ann_1', 5],
      ['ann_2', 3],
    ]);
  });

  it('is the passages findings cite and the highlights made on it, page by page; highlights on a copy are listed apart', () => {
    const m = marksOf(
      doc({
        citations: [
          { page: 2, quote: 'renews yearly' },
          { page: 1, quote: 'ninety days' },
        ],
        annotations: [
          { id: 'ann_1', evidenceId: 'ev_1', page: 2, quote: 'Either party', color: 'yellow' },
          {
            id: 'ann_2',
            evidenceId: 'ev_1',
            page: 3,
            quote: '',
            region: { x0: 0, y0: 0, x1: 1, y1: 1 },
            color: 'pink',
          },
          { id: 'ann_3', evidenceId: 'ev_1_text', page: 1, quote: 'on the text copy', color: 'green' },
        ],
      }),
    );
    expect(m.here.map((a) => a.id)).toEqual(['ann_1', 'ann_2']);
    expect(m.fromCopies.map((a) => a.id)).toEqual(['ann_3']);
    expect(m.marks.map((x) => [x.id, x.page, x.kind])).toEqual([
      ['cite-0', 2, 'cited'],
      ['cite-1', 1, 'cited'],
      ['ann_1', 2, 'yellow'],
      ['ann_2', 3, 'pink'],
    ]);
    expect([...m.marksByPage].map(([page, on]) => [page, on.map((x) => x.id)])).toEqual([
      [2, ['cite-0', 'ann_1']],
      [1, ['cite-1']],
      [3, ['ann_2']],
    ]);
    expect(m.marks.find((x) => x.id === 'ann_2')?.region).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 });
  });
});

describe('the page in view', () => {
  const pane = () => ({ current: document.createElement('div') });

  it('goes to a page within the document, and nowhere before the pages are known', () => {
    const h = renderHook(({ n }) => usePageTracking(pane(), n, undefined, 'a'), {
      initialProps: { n: null as number | null },
    });
    act(() => h.result.current.jump(3));
    expect(h.result.current.current).toBe(1);
    h.rerender({ n: 12 });
    act(() => h.result.current.jump(3));
    expect(h.result.current.current).toBe(3);
    act(() => h.result.current.jump(99));
    expect(h.result.current.current).toBe(12);
    act(() => h.result.current.jump(-4));
    expect(h.result.current.current).toBe(1);
    act(() => h.result.current.jump(4.6));
    expect(h.result.current.current).toBe(5);
  });

  it('opens at the page it was asked for, once the pages are there', async () => {
    const h = renderHook(({ n }) => usePageTracking(pane(), n, 7, 'a'), { initialProps: { n: null as number | null } });
    expect(h.result.current.current).toBe(1);
    h.rerender({ n: 20 });
    await waitFor(() => expect(h.result.current.current).toBe(7));
  });
});

describe('frames captured from a video', () => {
  it("fetches each frame's picture once, and goes to a moment in the video", async () => {
    const calls: string[] = [];
    window.bridge = {
      invoke: async (method, ...args) => {
        calls.push(`${method}(${args.join(',')})`);
        return { ok: true, value: `data:image/jpeg;base64,${args[1]}` };
      },
      onAgentEvent: () => () => {},
      onStateChanged: () => () => {},
    };
    const video = { current: document.createElement('video') };
    const base = {
      projectId: 'proj_1',
      video,
      startAt: undefined,
      load: async () => {},
      act: async () => true,
      notify: vi.fn(),
      onCaptured: vi.fn(),
    };
    const h = renderHook(({ d }) => useFrames({ ...base, doc: d }), {
      initialProps: { d: doc({ kind: 'video', grabs: [{ id: 'grab_1' }, { id: 'grab_2' }] }) },
    });
    await waitFor(() => expect(Object.keys(h.result.current.pictures)).toEqual(['grab_1', 'grab_2']));
    // The document read again with one more frame: only the new one is fetched.
    h.rerender({ d: doc({ kind: 'video', grabs: [{ id: 'grab_1' }, { id: 'grab_2' }, { id: 'grab_3' }] }) });
    await waitFor(() => expect(Object.keys(h.result.current.pictures)).toHaveLength(3));
    expect(calls).toEqual(['frameImage(proj_1,grab_1)', 'frameImage(proj_1,grab_2)', 'frameImage(proj_1,grab_3)']);

    act(() => h.result.current.setOpenGrab('grab_2'));
    act(() => h.result.current.seek(42));
    expect([h.result.current.openGrab, video.current.currentTime]).toEqual([null, 42]);
  });
});

describe('a document the assistant saved, shown formatted', () => {
  it('opens the document a citation points to, at its page, and marks a checked quotation as checked', async () => {
    const { render, fireEvent } = await import('@testing-library/react');
    const { Markdown } = await import('./ui');
    const onCite = vi.fn();
    const { container } = render(
      <Markdown
        text={
          '“renews” ([contract.txt, p. 6](citeseal:ev_ab/6 "Quotation checked word for word")) and [notes.txt, section 2](citeseal:ev_cd/2)'
        }
        onCite={onCite}
      />,
    );
    const links = [...container.querySelectorAll('a')];
    expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.hasAttribute('title')])).toEqual([
      ['contract.txt, p. 6', '#cite:ev_ab:6', true],
      ['notes.txt, section 2', '#cite:ev_cd:2', false],
    ]);
    fireEvent.click(links[1]);
    expect(onCite).toHaveBeenCalledWith('ev_cd', 2);
  });
});
