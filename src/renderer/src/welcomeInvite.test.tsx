// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../shared/types';
import type { Ctx } from './App';
import { Welcome } from './Welcome';

afterEach(cleanup);

const LINK = `https://cloud.citeseal.org/acme/join#${'a'.repeat(32)}`;
const fresh = {
  workspace: {
    name: 'My workspace',
    currentMemberId: 'mem_1',
    members: [{ id: 'mem_1', name: 'Owner', email: '', role: 'owner' }],
  },
  settings: { modelProfiles: [], cloud: {}, sync: { serverUrl: '' } },
  connections: [],
  projects: [],
  sync: { signedIn: false, status: 'local', pendingAuditEvents: 0 },
  workspaceProvider: { setup: null },
  firstRun: true,
} as unknown as AppState;
const joined = {
  ...fresh,
  workspace: {
    name: 'Acme',
    currentMemberId: 'mem_9',
    members: [{ id: 'mem_9', name: 'Ana Diaz', email: 'ana@acme.example', role: 'owner' }],
  },
  sync: { signedIn: true, status: 'connected', pendingAuditEvents: 0, team: 'Acme' },
  workspaceProvider: { setup: { name: 'Claude', model: 'claude-opus-5-5' } },
} as unknown as AppState;

/** The welcome screen against a stand-in for the main process that joins when asked. */
function welcome(invite?: string) {
  let state = fresh;
  const calls: [string, unknown[]][] = [];
  window.bridge = {
    invoke: vi.fn(async (method: string, ...args: unknown[]) => {
      calls.push([method, args]);
      if (method === 'syncJoin') state = joined;
      return { ok: true as const, value: method === 'getState' ? state : undefined };
    }),
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  };
  const ctx = (s: AppState) =>
    ({
      state: s,
      refresh: async () => view.rerender(<Welcome ctx={ctx(state)} invite={invite} />),
      act: async (fn: () => Promise<unknown>) => (await fn(), true),
      notify: vi.fn(),
    }) as unknown as Ctx;
  const view = render(<Welcome ctx={ctx(state)} invite={invite} />);
  return { calls, view };
}

describe('the welcome screen, for someone sent an invite link', () => {
  it('asks for the link under the first step, joins with it, and writes in the name the workspace has', async () => {
    const { calls } = welcome();
    expect(screen.getByRole('heading', { name: 'Have an invite link?' })).toBeTruthy();
    const join = screen.getByRole('button', { name: 'Join the workspace' }) as HTMLButtonElement;
    expect(join.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Invite link'), { target: { value: LINK } });
    expect(join.disabled).toBe(false);
    fireEvent.click(join);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('You are connected to Acme'));
    expect(calls.find(([m]) => m === 'syncJoin')?.[1]).toEqual([LINK, '']);
    expect(screen.getByRole('status').textContent).toContain('came with its AI model (Claude)');
    expect((screen.getByLabelText(/^Your name/) as HTMLInputElement).value).toBe('Ana Diaz');
    expect((screen.getByLabelText(/^Email address/) as HTMLInputElement).value).toBe('ana@acme.example');
    // The link is used: its box is gone, and the first step goes on from here.
    expect(screen.queryByLabelText('Invite link')).toBeNull();
    expect((screen.getByRole('button', { name: /Continue/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('has a link the computer handed over already filled in, and joins only when asked', () => {
    const { calls } = welcome(LINK);
    expect((screen.getByLabelText('Invite link') as HTMLInputElement).value).toBe(LINK);
    expect(calls.some(([m]) => m === 'syncJoin')).toBe(false);
  });

  it('joins on Enter in the link box without sending the first step on', async () => {
    const { calls } = welcome(LINK);
    fireEvent.keyDown(screen.getByLabelText('Invite link'), { key: 'Enter' });
    await waitFor(() => expect(calls.some(([m]) => m === 'syncJoin')).toBe(true));
    expect(calls.some(([m]) => m === 'setProfile')).toBe(false);
  });
});
