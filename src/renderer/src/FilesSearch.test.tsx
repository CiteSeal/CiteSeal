// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, SearchResult } from '../../shared/types';
import type { Ctx } from './App';
import type { FilesProps } from './filesShared';
import { FileSearch } from './FilesSearch';

afterEach(cleanup);

const result = (): SearchResult => ({
  query: 'witness',
  terms: ['witness'],
  totalPages: 2,
  documents: [
    { evidenceId: 'ev_part', name: "State's Exhibit 302.pdf", path: '/Case/x', pages: 1 },
    { evidenceId: 'ev_other', name: 'Letter.pdf', path: '/Case/letter.pdf', pages: 1 },
  ],
  hits: [
    {
      evidenceId: 'ev_part',
      name: "State's Exhibit 302.pdf",
      path: '/Case/x',
      unit: 'page',
      page: 2,
      snippet: 'the witness said',
      partOf: { evidenceId: 'ev_vol', name: 'Exhibits Volume 13.pdf', from: 3, to: 5 },
    },
    {
      evidenceId: 'ev_other',
      name: 'Letter.pdf',
      path: '/Case/letter.pdf',
      unit: 'page',
      page: 1,
      snippet: 'a witness',
    },
  ],
  searched: { documents: 2, pages: 9, notSearchable: 0 },
  files: [],
  providers: [],
});

describe('the Files search', () => {
  it('says which file and pages a hit in a part belongs to, and opens the part at the hit’s own page', async () => {
    window.bridge = {
      invoke: async (name: string) => {
        if (name === 'searchProject') return { ok: true, value: result() };
        if (name === 'searchIndexStatus')
          return { ok: true, value: { builtAt: 'now', files: 2, searchable: 2, pages: 9, skipped: 0, bytes: 1 } };
        if (name === 'listFindings' || name === 'listHighlights' || name === 'listReviewTables')
          return { ok: true, value: [] };
        return { ok: true, value: null };
      },
      onAgentEvent: () => () => {},
      onStateChanged: () => () => {},
    } as unknown as typeof window.bridge;
    const open = vi.fn();
    const slot = document.body.appendChild(document.createElement('div'));
    render(
      <FileSearch
        ctx={{ state: {}, notify: vi.fn(), refresh: async () => {}, act: async () => true } as unknown as Ctx}
        project={{ id: 'prj_1', name: 'Case', sources: [{ provider: 'local' }] } as unknown as Project}
        readOnly={false}
        openDocument={open}
        slot={slot}
        suggestions={[]}
        files={{ index: { files: [], links: [], others: [], derived: [] } } as unknown as FilesProps}
        initial={{ query: 'witness', n: 1 }}
      />,
    );
    const hit = await screen.findByText(/pages 3–5 of Exhibits Volume 13\.pdf/, undefined, { timeout: 3000 });
    // Beside the part's own name and its own page number.
    expect(hit.closest('.hit-where')?.textContent).toMatch(
      /^State's Exhibit 302\.pdf · page 2 · pages 3–5 of Exhibits Volume 13\.pdf/,
    );
    // A hit in a file that is no part says nothing of one.
    expect(screen.getAllByText(/ of Exhibits Volume/)).toHaveLength(1);
    fireEvent.click(hit.closest('button')!);
    await waitFor(() => expect(open).toHaveBeenCalledWith('ev_part', 2));
  });
});
