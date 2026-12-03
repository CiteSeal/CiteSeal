// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceRecord, Project } from '../../shared/types';
import { UnlockDocument } from './UnlockDocument';

const project = { id: 'proj_1', name: 'Acme vendor contracts' } as Project;
const record = { id: 'ev_1', name: 'Quarterly.docx' } as EvidenceRecord;
const invoke = vi.fn();

beforeEach(() => {
  invoke.mockReset();
  window.bridge = { invoke, onAgentEvent: () => () => {}, onStateChanged: () => () => {} };
});
afterEach(cleanup);

describe('a document saved with a password to open', () => {
  it('asks for the password, and sends it to the main process, which answers with the document shown', async () => {
    invoke.mockResolvedValue({ ok: true, value: undefined });
    const onOpened = vi.fn();
    render(<UnlockDocument project={project} record={record} onOpened={onOpened} />);
    expect(screen.getByRole('heading').textContent).toBe('This document is protected with a password');
    expect(screen.getByText(/Quarterly\.docx was saved with a password to open/)).toBeTruthy();

    // Nothing is asked of the main process until there is a password to send.
    const open = screen.getByRole('button', { name: 'Open' });
    expect(open).toHaveProperty('disabled', true);
    const field = screen.getByLabelText('Password') as HTMLInputElement;
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: 'Evidence-2026' } });
    expect(invoke).not.toHaveBeenCalled();

    fireEvent.click(open);
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith('unlockDocument', 'proj_1', 'ev_1', 'Evidence-2026');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says a password does not open the document, keeps what was typed, and lets it be corrected', async () => {
    invoke.mockResolvedValueOnce({
      ok: false,
      error: 'That password does not open this document. Check it and try again.',
    });
    const onOpened = vi.fn();
    render(<UnlockDocument project={project} record={record} onOpened={onOpened} />);
    const field = screen.getByLabelText('Password') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'wrong' } });
    fireEvent.submit(field.closest('form')!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/does not open this document/));
    expect(onOpened).not.toHaveBeenCalled();
    // What was typed is still there to be put right.
    expect(field.value).toBe('wrong');

    invoke.mockResolvedValueOnce({ ok: true, value: undefined });
    fireEvent.change(field, { target: { value: 'Evidence-2026' } });
    fireEvent.submit(field.closest('form')!);
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenLastCalledWith('unlockDocument', 'proj_1', 'ev_1', 'Evidence-2026');
  });
});
