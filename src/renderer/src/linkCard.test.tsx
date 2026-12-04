// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentLink, FileNote } from '../../shared/types';
import { LinkCard } from './ViewerPanel';

afterEach(cleanup);

const note = (name: string): FileNote => ({
  key: `src_1:/${name}`,
  projectId: 'p',
  sourceId: 'src_1',
  fileRef: `/${name}`,
  name,
  path: `/${name}`,
  tags: [],
  updatedBy: '',
  updatedAt: '',
});

const mentionLink = (outgoing: boolean): DocumentLink => ({
  outgoing,
  other: note(outgoing ? 'C.pdf' : 'B.pdf'),
  link: {
    id: 'mention:x→y',
    projectId: 'p',
    from: 'x',
    to: 'y',
    relation: 'mentions',
    by: 'mem_1',
    at: '2024-01-02T00:00:00Z',
    mentions: [
      { where: 'highlight', id: 'ann_1', evidenceId: 'ev_b', page: 3, by: 'mem_1', at: '2024-01-02T00:00:00Z' },
      { where: 'finding', id: 'fnd_1', evidenceId: 'ev_b', by: 'mem_1', at: '2024-01-03T00:00:00Z' },
    ],
  },
});

const card = (l: DocumentLink, over: Partial<Parameters<typeof LinkCard>[0]> = {}) => (
  <LinkCard
    l={l}
    readOnly={false}
    by="Rey"
    opening={false}
    onOpen={() => {}}
    onOpenPlace={() => {}}
    onRemove={() => {}}
    {...over}
  />
);

describe('a link that mentions make, on the document screen', () => {
  it('reads from this file to the one it mentions, lists where, and has no remove button', () => {
    const onOpenPlace = vi.fn();
    const { container } = render(card(mentionLink(true), { onOpenPlace }));
    expect(container.querySelector('.linked-line')!.textContent).toBe('This file mentions C.pdf');
    fireEvent.click(screen.getByText('A highlight on page 3'));
    expect(onOpenPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'ann_1', evidenceId: 'ev_b', page: 3 }));
    expect(screen.getByText('A finding about the whole document')).toBeTruthy();
    expect(screen.getByText('Edit the comment or finding to remove it.')).toBeTruthy();
    expect(screen.queryByText('Remove link')).toBeNull();
    expect(screen.getByText(/First mentioned by Rey/)).toBeTruthy();
  });

  it('reads from the other file when it is the one that mentions this one', () => {
    const { container } = render(card(mentionLink(false)));
    expect(container.querySelector('.linked-line')!.textContent).toBe('This file is mentioned by B.pdf');
  });

  it('keeps the remove button on a stated link', () => {
    const stated: DocumentLink = {
      outgoing: true,
      other: note('C.pdf'),
      link: { id: 'lnk_1', projectId: 'p', from: 'x', to: 'y', relation: 'refers to', by: 'mem_1', at: '2024-01-02' },
    };
    render(card(stated));
    expect(screen.getByText('Remove link')).toBeTruthy();
    expect(screen.queryByText('Edit the comment or finding to remove it.')).toBeNull();
  });
});
