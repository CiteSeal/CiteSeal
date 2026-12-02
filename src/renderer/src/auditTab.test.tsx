// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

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
    pick('File', 'ev_1');
    expect(seqs()).toEqual(['3']);

    pick('Status', 'problem');
    expect(screen.getByText('No entry matches these filters.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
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
  });
});
