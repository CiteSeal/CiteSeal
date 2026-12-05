// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent, OcrJob } from '../../shared/types';
import type { Ctx } from './App';
import { OcrTray } from './OcrTray';

afterEach(cleanup);

const job = (over: Partial<OcrJob> = {}): OcrJob => ({
  id: 'ocr:ev_1',
  projectId: 'prj_1',
  evidenceId: 'ev_1',
  name: 'Jail Log.pdf',
  stage: 'reading',
  done: 3,
  total: 12,
  startedAt: new Date(Date.now() - 90_000).toISOString(),
  ...over,
});

describe('documents being read by text recognition, in the sidebar', () => {
  it('lists each with its pages read, follows it as it moves on, opens it, and lets it go when it ends', () => {
    let send: (ev: AgentEvent) => void = () => {};
    window.bridge = {
      invoke: async () => ({ ok: true, value: null }),
      onAgentEvent: (handler: (ev: AgentEvent) => void) => {
        send = handler;
        return () => {};
      },
      onStateChanged: () => () => {},
    } as unknown as typeof window.bridge;
    const openDocument = vi.fn();
    const ctx = { state: { ocrJobs: [job()] } } as unknown as Ctx;
    render(<OcrTray ctx={ctx} openDocument={openDocument} />);
    const row = screen.getByTitle(/Jail Log\.pdf/);
    expect(row.textContent?.replace(/\u00a0/g, ' ')).toBe('Jail Log.pdfReading text · 3 of 12 pages · 1 min');
    // The time and the count of pages never break from their units.
    expect(row.textContent).toContain('3\u00a0of\u00a012\u00a0pages ·\u00a01\u00a0min');

    act(() => send({ chatId: 'ocr:ev_1', type: 'ocr_job', job: job({ done: 7 }) }));
    expect(screen.getByTitle(/Jail Log\.pdf/).textContent).toContain('7\u00a0of\u00a012\u00a0pages');
    act(() =>
      send({
        chatId: 'ocr:ev_2',
        type: 'ocr_job',
        job: job({
          id: 'ocr:ev_2',
          evidenceId: 'ev_2',
          name: 'a.png',
          startedAt: new Date().toISOString(),
          done: 0,
          total: 1,
        }),
      }),
    );
    expect(screen.getByTitle(/a\.png/).textContent).toMatch(/^a\.pngReading text ·\u00a0\d+\u00a0s$/);

    fireEvent.click(screen.getByTitle(/Jail Log\.pdf/));
    expect(openDocument).toHaveBeenCalledWith('prj_1', 'ev_1');

    act(() => send({ chatId: 'ocr:ev_1', type: 'ocr_job', job: job({ stage: 'done', done: 12 }) }));
    act(() =>
      send({ chatId: 'ocr:ev_2', type: 'ocr_job', job: job({ id: 'ocr:ev_2', evidenceId: 'ev_2', stage: 'failed' }) }),
    );
    expect(screen.queryByLabelText('Text recognition and transcripts')).toBeNull();
  });

  it('shows a transcript being written beside a reading of the same document, with the model in its title', () => {
    let send: (ev: AgentEvent) => void = () => {};
    window.bridge = {
      invoke: async () => ({ ok: true, value: null }),
      onAgentEvent: (handler: (ev: AgentEvent) => void) => {
        send = handler;
        return () => {};
      },
      onStateChanged: () => () => {},
    } as unknown as typeof window.bridge;
    const writing = job({
      id: 'transcribe:ev_1',
      kind: 'transcribe',
      step: 'Transcribing pages',
      done: 45,
      total: 109,
      by: 'DeepSeek · deepseek-flash',
    });
    const ctx = { state: { ocrJobs: [job(), writing] } } as unknown as Ctx;
    render(<OcrTray ctx={ctx} openDocument={() => {}} />);
    const rows = screen.getAllByTitle(/Jail Log\.pdf/);
    expect(rows).toHaveLength(2);
    const transcribing = screen.getByTitle(/by DeepSeek · deepseek-flash/);
    expect(transcribing.textContent?.replace(/\u00a0/g, ' ')).toBe(
      'Jail Log.pdfTranscribing · 45 of 109 pages · 1 min',
    );

    // The transcript ends; the reading of the same document stays.
    act(() => send({ chatId: 'transcribe:ev_1', type: 'ocr_job', job: { ...writing, stage: 'done' } }));
    expect(screen.getAllByTitle(/Jail Log\.pdf/)).toHaveLength(1);
    expect(screen.getByTitle(/Jail Log\.pdf/).textContent).toContain('Reading text');
  });
});
