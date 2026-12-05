// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OcrJob } from '../../shared/types';
import { ocrWords } from './OcrTray';
import { ocrCount } from './useOcrJob';
import { MAILBOX_WINDOW, MailboxWindow, windowAt } from './ViewerEmail';

afterEach(cleanup);

describe('a long mailbox on the document screen', () => {
  it('is shown a stretch of messages at a time, the stretch holding a message found from its number', () => {
    expect(MAILBOX_WINDOW).toBe(200);
    expect([1, 200, 201, 30_000].map(windowAt)).toEqual([0, 0, 200, 29_800]);
  });

  it('says which messages are shown and moves to the next and previous stretch', () => {
    const onShow = vi.fn();
    render(<MailboxWindow from={200} total={450} onShow={onShow} />);
    expect(screen.getByRole('navigation', { name: 'Messages shown' }).textContent).toContain(
      'Messages 201–400 of 450, shown 200 at a time',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next 200' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous 200' }));
    expect(onShow.mock.calls).toEqual([[400], [0]]);
    cleanup();
    render(<MailboxWindow from={400} total={450} onShow={onShow} />);
    expect((screen.getByRole('button', { name: 'Next 200' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('an Outlook data file being read, in the sidebar', () => {
  it('counts its messages rather than pages', () => {
    const job: OcrJob = {
      id: 'ocr:ev_1',
      projectId: 'prj_1',
      evidenceId: 'ev_1',
      name: 'mail.pst',
      stage: 'reading',
      done: 1200,
      total: 48_000,
      counting: 'messages',
      startedAt: new Date(Date.now() - 120_000).toISOString(),
    };
    expect(ocrWords(job, Date.now()).replaceAll(String.fromCharCode(160), ' ')).toBe(
      'Reading messages · 1,200 of 48,000 messages · 2 min',
    );
    expect(ocrCount(job)).toBe('1,200 of 48,000 messages');
  });
});
