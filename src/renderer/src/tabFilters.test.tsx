// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppState, Fact, Finding, Person, Project } from '../../shared/types';
import type { Ctx } from './App';
import { FindingsTab } from './ProjectFindings';
import { PeopleTab } from './ProjectPeople';

// The words typed at the top of Findings and of the who's who narrow what is listed under them.

const project = { id: 'proj_1', name: 'Acme', sources: [] } as unknown as Project;
const state = {
  workspace: { members: [{ id: 'mem_1', name: 'Olive Owner', email: '', role: 'owner' }], currentMemberId: 'mem_1' },
  sync: {},
} as unknown as AppState;
const ctx = { state, notify: () => {}, act: async () => true } as unknown as Ctx;
const serve = (values: Record<string, unknown>) => {
  window.bridge = {
    invoke: async (method) => ({ ok: true, value: values[method] ?? null }),
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  };
};
afterEach(cleanup);

const finding = (id: string, title: string, quote: string, fileName: string): Finding =>
  ({
    id,
    projectId: 'proj_1',
    title,
    summary: '',
    severity: 'medium',
    status: 'proposed',
    proposedBy: 'Claude',
    createdAt: '2026-12-01T10:00:00.000Z',
    reviewedBy: null,
    reviewedAt: null,
    citations: [
      { evidenceId: 'ev_1', page: 1, quote, fileName, filePath: '/', sha256: 'x', version: null, unit: 'page' },
    ],
  }) as unknown as Finding;

describe('the findings filter', () => {
  it('keeps the findings with every word typed, in their title, quotes or documents', async () => {
    serve({
      listFindings: [
        finding('f1', 'The golf cart was supplied by the investigators', 'No, Barb’s.', 'School.pdf'),
        finding('f2', 'Miranda warning given late', 'one will be appointed for you', 'Police.pdf'),
      ],
    });
    render(<FindingsTab ctx={ctx} project={project} readOnly={false} openDocument={() => {}} focus={null} />);
    await screen.findByText(/2 findings · 2 wait for a decision/);
    const box = screen.getByRole('searchbox', { name: 'Filter the findings by their words' });

    fireEvent.change(box, { target: { value: 'appointed police' } });
    await waitFor(() => expect(screen.queryByText('The golf cart was supplied by the investigators')).toBeNull());
    expect(screen.getByText('Miranda warning given late')).toBeTruthy();
    expect(screen.getByText(/1 of 2 findings · 2 wait for a decision/)).toBeTruthy();

    fireEvent.change(box, { target: { value: 'nowhere' } });
    await screen.findByText(/No finding matches these filters/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    await screen.findByText('The golf cart was supplied by the investigators');
    expect(screen.getByText('Miranda warning given late')).toBeTruthy();
  });
});

const fact = (id: string, people: string[]): Fact =>
  ({
    id,
    projectId: 'proj_1',
    chatId: '',
    date: '2005-10-31',
    statement: 'Something happened.',
    people,
    issues: [],
    citations: [],
    status: 'proposed',
    createdAt: '2026-12-01T10:00:00.000Z',
    proposedBy: 'Claude',
    reviewedBy: null,
    reviewedAt: null,
  }) as unknown as Fact;

describe('the who’s who filter', () => {
  it('narrows the names the chronology uses that are not listed yet', async () => {
    serve({
      listPeople: [] as Person[],
      listFacts: [fact('a', ['Steven Avery', 'Mark Wiegert']), fact('b', ['Steven Schmitz', 'Tom Fassbender'])],
    });
    render(
      <PeopleTab
        ctx={ctx}
        project={project}
        readOnly={false}
        openDocument={() => {}}
        focus={null}
        goChronology={() => {}}
        lead={<span>the view switch</span>}
      />,
    );
    const names = () => [...document.querySelectorAll('.unlisted-name')].map((el) => el.textContent);
    await waitFor(() => expect(names()).toHaveLength(4));
    // The People tab's choice of view sits in the row of filters.
    expect(document.querySelector('.tab-bar-lead')?.textContent).toContain('the view switch');

    fireEvent.change(screen.getByRole('searchbox', { name: "Filter who's who" }), { target: { value: 'steven' } });
    await waitFor(() => expect(names()).toEqual(['Steven Avery', 'Steven Schmitz']));
    expect(screen.getByText('2 of 4')).toBeTruthy();
    expect(screen.getByText(/0 of 0 entries · 2 of 4 names from the chronology/)).toBeTruthy();
  });
});
