// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceRecord, StateChange } from '../../shared/types';
import { useLoader } from './useLoader';
import { mentionable, useViewedDocument } from './useViewedDocument';

// The project tabs' loader and the review screen's document, against a stand-in for the main process.

function bridge(answer: (method: string, args: unknown[]) => unknown) {
  const calls: string[] = [];
  let onChange: (change?: StateChange) => void = () => {};
  window.bridge = {
    invoke: async (method, ...args) => {
      calls.push(`${method}(${args.join(',')})`);
      try {
        return { ok: true, value: await answer(method, args) };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    onAgentEvent: () => () => {},
    onStateChanged: (handler) => {
      onChange = handler;
      return () => {
        onChange = () => {};
      };
    },
  };
  return { calls, change: (c: StateChange) => act(() => onChange(c)) };
}
const notify = vi.fn();
beforeEach(() => notify.mockClear());

describe("what a project tab reads from the project's log", () => {
  it("is read once, and again only when that project's log has moved", async () => {
    let n = 0;
    const b = bridge(() => [`finding ${++n}`]);
    const h = renderHook(() =>
      useLoader(
        'proj_1',
        () => window.bridge.invoke('listFindings', 'proj_1').then((r) => (r as { value: string[] }).value),
        notify,
      ),
    );
    await waitFor(() => expect(h.result.current[0]).toEqual(['finding 1']));
    await b.change({ scope: 'project', projectId: 'proj_other' });
    await b.change({ scope: 'chats', projectId: 'proj_1' });
    await b.change({ scope: 'files', projectId: 'proj_1' });
    expect(b.calls).toHaveLength(1);
    await b.change({ scope: 'project', projectId: 'proj_1' });
    await waitFor(() => expect(h.result.current[0]).toEqual(['finding 2']));
    await b.change({ scope: 'team' });
    await waitFor(() => expect(h.result.current[0]).toEqual(['finding 3']));
    // And when the tab asks.
    await act(() => h.result.current[1]());
    await waitFor(() => expect(h.result.current[0]).toEqual(['finding 4']));
  });

  it('says so when it cannot be read, and keeps what it had', async () => {
    let fail = false;
    const b = bridge(() => {
      if (fail) throw new Error("The project's key has not arrived yet.");
      return ['kept'];
    });
    const h = renderHook(() =>
      useLoader(
        'proj_1',
        async () => {
          const r = await window.bridge.invoke('listFindings', 'proj_1');
          if (!r.ok) throw new Error(r.error);
          return r.value as string[];
        },
        notify,
      ),
    );
    await waitFor(() => expect(h.result.current[0]).toEqual(['kept']));
    fail = true;
    await b.change({ scope: 'project', projectId: 'proj_1' });
    await waitFor(() => expect(notify).toHaveBeenCalledWith("The project's key has not arrived yet."));
    expect(h.result.current[0]).toEqual(['kept']);
  });
});

describe('the document on the review screen', () => {
  const docs = [
    { id: 'ev_1', name: 'contract.pdf' },
    { id: 'ev_2', name: 'letter.pdf' },
    { id: 'ev_3', name: 'contract.pdf (text)', derivedFrom: { evidenceId: 'ev_1' } },
  ];
  const world = (missing: string[] = []) =>
    bridge((method, args) => {
      if (method === 'viewDocument') {
        if (missing.includes(args[1] as string)) throw new Error('That document is not in this project.');
        return { record: { id: args[1] }, annotations: [] };
      }
      if (method === 'listEvidence') return docs;
      return undefined;
    });

  it('is read when the screen opens on it, kept at hand while it shows, and given up when the screen leaves', async () => {
    const b = world();
    const gone = vi.fn();
    const h = renderHook(({ id }) => useViewedDocument('proj_1', id, notify, gone), {
      initialProps: { id: 'ev_1' },
    });
    await waitFor(() => expect(h.result.current.doc?.record.id).toBe('ev_1'));
    expect(b.calls).toContain('keepOpen(proj_1,ev_1,true)');

    h.rerender({ id: 'ev_2' });
    expect(h.result.current.doc).toBeNull();
    await waitFor(() => expect(h.result.current.doc?.record.id).toBe('ev_2'));
    expect(b.calls.filter((c) => c.startsWith('keepOpen'))).toEqual([
      'keepOpen(proj_1,ev_1,true)',
      'keepOpen(proj_1,ev_1,false)',
      'keepOpen(proj_1,ev_2,true)',
    ]);

    // Reading it again (after a highlight was added, say) keeps it on screen meanwhile.
    await act(() => h.result.current.load());
    expect(h.result.current.doc?.record.id).toBe('ev_2');
    h.unmount();
    expect(b.calls.at(-1)).toBe('keepOpen(proj_1,ev_2,false)');
    expect(gone).not.toHaveBeenCalled();
  });

  it('adds what the reading shows once the document has been read, asking once, without reading the document again', async () => {
    const b = bridge((method, args) => {
      if (method === 'viewDocument') return { record: { id: args[1] }, pdf: 'AAAA', annotations: [] };
      if (method === 'documentHints') return { unsurePages: [3], tablePages: { 7: 1 }, holdsDocuments: 4 };
      return [];
    });
    const h = renderHook(() => useViewedDocument('proj_1', 'ev_1', notify, vi.fn()));
    await waitFor(() => expect(h.result.current.doc?.record.id).toBe('ev_1'));
    expect(h.result.current.doc?.unsurePages).toBeUndefined();
    const before = h.result.current.doc;
    // Each page's words are answered once the whole document is read: the first answer is the signal.
    act(() => {
      h.result.current.readNow();
      h.result.current.readNow();
    });
    await waitFor(() => expect(h.result.current.doc?.unsurePages).toEqual([3]));
    expect(h.result.current.doc).toMatchObject({ tablePages: { 7: 1 }, holdsDocuments: 4, pdf: before?.pdf });
    expect(b.calls.filter((c) => c.startsWith('documentHints'))).toHaveLength(1);
    expect(b.calls.filter((c) => c.startsWith('viewDocument'))).toHaveLength(1);
  });

  it('says why and leaves the screen when the document cannot be shown', async () => {
    world(['ev_9']);
    const gone = vi.fn();
    renderHook(() => useViewedDocument('proj_1', 'ev_9', notify, gone));
    await waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith('That document is not in this project.');
  });

  it("offers to mention the project's other documents: not itself, and not copies the app made", () => {
    const docs = [
      { id: 'ev_1', name: 'scan.pdf' },
      { id: 'ev_2', name: 'letter.pdf' },
      { id: 'ev_3', name: 'scan.txt', derivedFrom: { evidenceId: 'ev_1', method: 'ocr-text' } },
    ] as unknown as EvidenceRecord[];
    expect(mentionable(docs, 'ev_1')).toEqual([{ id: 'ev_2', name: 'letter.pdf' }]);
  });
});
