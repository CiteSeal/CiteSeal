// @vitest-environment jsdom
import { choose } from './testPick';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppState, AuditEntry, Project } from '../../shared/types';
import type { Ctx } from './App';
import { AuditTab } from './ProjectAudit';

// The Audit log tab narrowed by status, person and file, and one entry opened in full.

const AT = '2026-12-01T10:00:00.000Z';
const project = { id: 'proj_1', name: 'Acme vendor contracts', sources: [] } as unknown as Project;
const state = {
  workspace: {
    members: [
      { id: 'mem_1', name: 'Olive Owner', email: '', role: 'owner' },
      { id: 'mem_2', name: 'Rev Reviewer', email: '', role: 'reviewer' },
    ],
  },
} as unknown as AppState;
const entry = (seq: number, actor: string, action: string, detail: Record<string, unknown>): AuditEntry => ({
  seq,
  ts: AT,
  actor,
  projectId: 'proj_1',
  action,
  detail,
  prevHash: `h${seq - 1}`,
  hash: `h${seq}`,
});
const log = [
  entry(4, 'agent:mem_1', 'model.error', { message: 'The endpoint refused the key' }),
  entry(3, 'agent:mem_1', 'evidence.access', { evidenceId: 'ev_1', name: 'contract.pdf', via: 'read_pages' }),
  entry(2, 'mem_2', 'annotation.save', { evidenceId: 'ev_2', page: 1, quote: 'net 30', color: 'yellow' }),
  entry(1, 'mem_1', 'project.create', { name: 'Acme vendor contracts' }),
];
const answers: Record<string, unknown> = {
  listAudit: log,
  verifyAudit: { ok: true, count: 4 },
  listEvidence: [
    { id: 'ev_1', name: 'contract.pdf' },
    { id: 'ev_2', name: 'letter.txt' },
  ],
};

beforeEach(() => {
  window.bridge = {
    invoke: async (method) => ({ ok: true, value: method in answers ? answers[method] : null }),
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  };
});
afterEach(cleanup);

const ctx = { state, notify: () => {} } as unknown as Ctx;
const rows = () => screen.getAllByRole('row').slice(1);
const seqs = () => rows().map((r) => r.querySelector('td')?.textContent);
const pick = choose;

describe('the audit log tab', () => {
  it('narrows the log by status, person and file', async () => {
    render(<AuditTab ctx={ctx} project={project} />);
    await screen.findByText(/Olive Owner created the project/);
    expect(seqs()).toEqual(['4', '3', '2', '1']);

    pick('Status', 'problem');
    expect(seqs()).toEqual(['4']);
    expect(screen.getByText('1 entry of 4 match.')).toBeTruthy();

    pick('Status', '');
    pick('Person', 'mem_1');
    expect(seqs()).toEqual(['4', '3', '1']);
    pick('Person', 'agent:mem_1');
    expect(seqs()).toEqual(['4', '3']);
    pick('Person', 'mem_2');
    expect(seqs()).toEqual(['2']);

    pick('Person', '');
    const file = screen.getByRole('combobox', { name: 'File' });
    fireEvent.focus(file);
    fireEvent.change(file, { target: { value: 'contr' } });
    const offered = within(screen.getByRole('listbox', { name: 'Files named in this log' })).getAllByRole('option');
    expect(offered.map((o) => o.textContent)).toEqual(['contract.pdf1 entry']);
    fireEvent.keyDown(file, { key: 'Enter' });
    expect(seqs()).toEqual(['3']);
    expect((file as HTMLInputElement).value).toBe('contract.pdf');

    pick('Status', 'problem');
    expect(screen.getByText('No entry matches these filters.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    expect(seqs()).toEqual(['4', '3', '2', '1']);
  });

  it('opens an entry in full and steps through the entries shown', async () => {
    render(<AuditTab ctx={ctx} project={project} />);
    await screen.findByText(/Olive Owner created the project/);
    fireEvent.click(screen.getByRole('button', { name: 'Details of entry 3' }));
    const dialog = screen.getByRole('dialog', { name: 'Audit entry 3' });
    expect(within(dialog).getByText(/opened “contract\.pdf”/)).toBeTruthy();
    expect(within(dialog).getByText('ev_1', { selector: 'li span' })).toBeTruthy();
    expect(within(dialog).getByText('read_pages')).toBeTruthy();
    expect(within(dialog).getByText('h3')).toBeTruthy();
    expect(within(dialog).getByText('2 of 4')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Previous' }));
    const newer = screen.getByRole('dialog', { name: 'Audit entry 4' });
    expect(within(newer).getByText('Failed or refused', { selector: '.banner' })).toBeTruthy();
    expect(within(newer).getByRole('button', { name: 'Previous' })).toHaveProperty('disabled', true);

    // The chain: entry 4 links back to entry 3, which is a click away.
    fireEvent.click(within(newer).getByRole('button', { name: 'Entry 3, evidence.access' }));
    const back = screen.getByRole('dialog', { name: 'Audit entry 3' });
    fireEvent.click(within(back).getByRole('button', { name: 'Only this file' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(seqs()).toEqual(['3']);
  });

  it('marks the chain as recomputed only after Verify has passed', async () => {
    render(<AuditTab ctx={ctx} project={project} />);
    await screen.findByText(/Olive Owner created the project/);
    fireEvent.click(screen.getByRole('button', { name: 'Details of entry 2' }));
    expect(screen.queryByText(/Recomputed by Verify/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify the audit log' }));
    await screen.findByText(/Chain intact/);
    fireEvent.click(screen.getByRole('button', { name: 'Details of entry 2' }));
    expect(screen.getByText(/Recomputed by Verify in this visit/)).toBeTruthy();
  });

  it('reads older entries from the end of the table and from Next on the last entry loaded', async () => {
    // A log longer than one read (drawing 1,200 rows in this DOM is slow when the whole suite runs at once): 1,200 entries, newest first, served as many as asked for.
    const long = Array.from({ length: 1200 }, (_, i) => entry(1200 - i, 'mem_1', 'chat.user_message', { chars: 10 }));
    const asked: number[] = [];
    window.bridge.invoke = async (method, ...args) => {
      if (method === 'listAudit') asked.push(args[1] as number);
      return { ok: true, value: method === 'listAudit' ? long.slice(0, args[1] as number) : null };
    };
    render(<AuditTab ctx={ctx} project={project} />);
    await waitFor(() => expect(rows()).toHaveLength(500), { timeout: 10_000 });

    // The end of the table offers the next 500.
    fireEvent.click(screen.getAllByRole('button', { name: 'Load 500 older entries' }).at(-1)!);
    await waitFor(() => expect(rows()).toHaveLength(1000), { timeout: 10_000 });

    // On the last entry loaded, Next reads older entries and steps on to the first of them.
    fireEvent.click(screen.getByRole('button', { name: 'Details of entry 201' }));
    const last = screen.getByRole('dialog', { name: 'Audit entry 201' });
    fireEvent.click(within(last).getByRole('button', { name: /Load older entries/ }));
    await screen.findByRole('dialog', { name: 'Audit entry 200' }, { timeout: 10_000 });
    expect(rows()).toHaveLength(1200);
    expect(asked).toEqual([500, 1000, 1500]);

    // With the whole log loaded, the end says so and offers nothing more.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText(/whole log of this project/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /older entries/ })).toBeNull();
  }, 30_000);

  it('keeps apart the entries of a shared project still waiting to be sent, which have no number yet', async () => {
    // The team's log lists this computer's unsent entries last, each numbered 0 until the server takes it.
    const waiting = (hash: string, query: string): AuditEntry => ({
      ...entry(0, 'mem_1', 'project.search', { query, documentsMatching: 0 }),
      prevHash: `local-before-${hash}`,
      hash,
    });
    answers.listAudit = [waiting('w2', 'lease end'), waiting('w1', 'renewal'), ...log];
    try {
      render(<AuditTab ctx={ctx} project={project} />);
      await screen.findByText(/“renewal”/);
      expect(seqs()).toEqual(['–waiting to be sent', '–waiting to be sent', '4', '3', '2', '1']);
      expect(screen.getByText(/“lease end”/)).toBeTruthy();
      fireEvent.click(screen.getAllByRole('button', { name: 'Details of the entry waiting to be sent' })[1]);
      const dialog = screen.getByRole('dialog', { name: 'Audit entry waiting to be sent' });
      expect(within(dialog).getByText(/searched the project for “renewal”/)).toBeTruthy();
      expect(within(dialog).getByText(/joins the team's chain when the server takes it/)).toBeTruthy();
    } finally {
      answers.listAudit = log;
    }
  });
});
