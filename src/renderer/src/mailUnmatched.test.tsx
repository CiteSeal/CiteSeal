// @vitest-environment jsdom
import { choose } from './testPick';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MailParty, Person } from '../../shared/types';
import { matchName, UnmatchedRow } from './Communications';

afterEach(cleanup);

const person = (id: string, name: string, author = 'mem_1') =>
  ({ id, name, aliases: [], status: 'confirmed', author }) as unknown as Person;
const standing = [person('p1', 'Tom Becker'), person('p2', 'Harvard', 'agent:mem_1')];
const becker: MailParty = { key: 'tbecker@acme.example', label: 'T. Becker', address: 'tbecker@acme.example' };

function row(p: MailParty = becker, readOnly = false) {
  const on = { onMatch: vi.fn(async () => {}), onAdd: vi.fn(async () => {}) };
  render(
    <ul>
      <UnmatchedRow p={p} messages={4} standing={standing} readOnly={readOnly} me="mem_1" {...on} />
    </ul>,
  );
  return on;
}

describe('someone in the emails who is not in the who’s who', () => {
  it('is matched under their address, or under their name when the emails give no address', () => {
    expect(matchName(becker)).toBe('tbecker@acme.example');
    expect(matchName({ key: 'name:t. becker', label: 'T. Becker' })).toBe('T. Becker');
  });

  it('only proposes a match when one is chosen: Match takes the place of Add, and the row says what it will do', async () => {
    const on = row();
    expect(screen.getByText('4 messages')).toBeTruthy();
    expect(screen.getByRole('button', { name: "Add T. Becker to the who's who" })).toBeTruthy();
    choose('tbecker@acme.example is the same as', 'p1');
    expect(on.onMatch).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(
      '“tbecker@acme.example” becomes another name for Tom Becker, and its 4 messages are shown under that name.',
    );
    // Canceled: nothing matched, and the row is as it was.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(on.onMatch).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    // Chosen again and matched: the entry chosen is the one handed over.
    choose('tbecker@acme.example is the same as', 'p1');
    fireEvent.click(screen.getByRole('button', { name: 'Match tbecker@acme.example to Tom Becker' }));
    await waitFor(() => expect(on.onMatch).toHaveBeenCalledWith(standing[0]));
  });

  it('says when the match sends someone else’s confirmed entry back to proposed', () => {
    row();
    choose('tbecker@acme.example is the same as', 'p2');
    expect(screen.getByRole('status').textContent).toContain(
      'Harvard goes back to proposed, for someone to confirm as it then reads.',
    );
  });

  it('adds them as they are named, and offers nothing to someone who can only read', async () => {
    const on = row();
    fireEvent.click(screen.getByRole('button', { name: "Add T. Becker to the who's who" }));
    await waitFor(() => expect(on.onAdd).toHaveBeenCalled());
    cleanup();
    row(becker, true);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('T. Becker')).toBeTruthy();
  });
});
