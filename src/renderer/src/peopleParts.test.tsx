// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Person } from '../../shared/types';
import { UnlistedRow } from './ProjectPeople';

afterEach(cleanup);

const person = (id: string, name: string, author = 'mem_1') =>
  ({ id, name, aliases: [], status: 'confirmed', author }) as unknown as Person;
const standing = [
  person('p1', 'Tom Becker'),
  person('p2', 'Students for Fair Admissions'),
  person('p3', 'Harvard', 'agent:mem_1'),
];

function row() {
  const on = { onFacts: vi.fn(), onAdd: vi.fn(), onMerge: vi.fn(async () => {}) };
  render(
    <ul>
      <UnlistedRow name="T. Becker" facts={3} standing={standing} readOnly={false} me="mem_1" {...on} />
    </ul>,
  );
  return on;
}

describe('a name the chronology uses that is not listed yet', () => {
  it('only proposes a match when one is chosen: Merge takes the place of Add, and the row says what it will do', () => {
    const on = row();
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('T. Becker is the same as'), { target: { value: 'p1' } });
    expect(on.onMerge).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(
      '“T. Becker” becomes another name for Tom Becker, and its 3 facts join theirs.',
    );
    // Canceled: nothing merged, and the row is as it was.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(on.onMerge).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it("says when the merge puts someone else's confirmed entry back to proposed", () => {
    row();
    fireEvent.change(screen.getByLabelText('T. Becker is the same as'), { target: { value: 'p3' } });
    expect(screen.getByRole('status').textContent).toContain(
      'Harvard goes back to proposed, for someone to confirm as it then reads.',
    );
    // One of your own stays confirmed, so nothing more is said.
    fireEvent.change(screen.getByLabelText('T. Becker is the same as'), { target: { value: 'p1' } });
    expect(screen.getByRole('status').textContent).not.toContain('proposed');
  });

  it('merges into the one chosen when Merge is pressed', async () => {
    const on = row();
    fireEvent.change(screen.getByLabelText('T. Becker is the same as'), { target: { value: 'p2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Merge T. Becker into Students for Fair Admissions' }));
    await waitFor(() => expect(on.onMerge).toHaveBeenCalledWith(standing[1]));
    expect(on.onAdd).not.toHaveBeenCalled();
  });

  it('offers neither to someone who can only read', () => {
    render(
      <ul>
        <UnlistedRow
          name="T. Becker"
          facts={3}
          standing={standing}
          readOnly
          onFacts={() => {}}
          onAdd={() => {}}
          onMerge={async () => {}}
        />
      </ul>,
    );
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(screen.queryByLabelText('T. Becker is the same as')).toBeNull();
  });
});
