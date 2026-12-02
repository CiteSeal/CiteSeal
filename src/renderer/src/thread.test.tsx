// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Thread } from './Thread';

afterEach(cleanup);

const props = (comment: string) => ({
  opening: { text: comment, canEdit: true, onSave: async () => true },
  replies: [],
  canWrite: true,
  me: 'mem_1',
  about: 'the highlight on page 8',
  name: () => 'Rey',
  docs: [],
  people: [],
  onOpenDoc: () => {},
  onReply: async () => true,
  onEdit: async () => true,
  onDelete: async () => true,
  onResolve: async () => true,
});

describe('the thread under a highlight', () => {
  it('offers Comment, with no box open, until there is a comment; then Reply', () => {
    render(<Thread {...props('')} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText('Reply')).toBeNull();
    expect(screen.queryByText('Resolve')).toBeNull();
    fireEvent.click(screen.getByText('Comment'));
    expect(screen.getByRole('combobox', { name: 'Comment on the highlight on page 8' })).toBeTruthy();
    cleanup();
    render(<Thread {...props('Omitted variable bias, see p. 9.')} />);
    expect(screen.queryByText('Comment')).toBeNull();
    fireEvent.click(screen.getByText('Reply'));
    expect(screen.getByRole('combobox', { name: 'Reply on the highlight on page 8' })).toBeTruthy();
  });
});
