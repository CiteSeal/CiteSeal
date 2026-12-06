// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HighlightEntry } from '../../shared/types';
import { PassageLinks } from './PassageLinks';

afterEach(cleanup);

const highlight = (id: string, quote: string): HighlightEntry =>
  ({
    id,
    projectId: 'prj_1',
    evidenceId: `ev_${id}`,
    sha256: 'a'.repeat(64),
    page: 1,
    quote,
    color: 'yellow',
    comment: '',
    by: 'mem_1',
    at: '2026-12-01T00:00:00Z',
    fileName: `${id}.txt`,
    unit: 'page',
    replies: 0,
  }) as HighlightEntry;

describe('linking a passage to another', () => {
  const setup = () => {
    const onLink = vi.fn(async () => true);
    render(
      <PassageLinks
        annotationId="ann_1"
        links={[]}
        readOnly={false}
        highlights={async () => [highlight('ann_1', 'at home all evening'), highlight('ann_2', 'Cell site 114')]}
        onOpen={() => {}}
        onLink={onLink}
        onUnlink={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Link to another passage' }));
    return { onLink };
  };

  it('starts in the box, offers the common reasons at a press, and links with the reason chosen', async () => {
    const { onLink } = setup();
    const box = await screen.findByRole('combobox', { name: 'Link to' });
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.change(box, { target: { value: 'cell' } });
    // The passage itself is not offered.
    expect(screen.queryByRole('option', { name: /at home all evening/ })).toBeNull();
    fireEvent.mouseDown(screen.getByRole('option', { name: /Cell site 114/ }));
    fireEvent.click(screen.getByRole('button', { name: 'contradicts' }));
    expect((screen.getByRole('textbox', { name: 'Why' }) as HTMLInputElement).value).toBe('contradicts');
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(onLink).toHaveBeenCalledWith('ann_2', 'contradicts'));
  });

  it('closes with Esc: the first closes the list under the box, the second the form', async () => {
    setup();
    const box = await screen.findByRole('combobox', { name: 'Link to' });
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.getByRole('form', { name: 'Link this passage to another' })).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('form', { name: 'Link this passage to another' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Link to another passage' })).toBeTruthy();
  });
});
