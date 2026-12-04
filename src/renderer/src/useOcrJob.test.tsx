// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent, OcrJob } from '../../shared/types';
import { PagesNamed } from './PagesNamed';
import { Loading } from './ui';
import { ocrCount, useOcrJob } from './useOcrJob';

afterEach(cleanup);

const job = (over: Partial<OcrJob> = {}): OcrJob => ({
  id: 'ocr:ev_1',
  projectId: 'prj_1',
  evidenceId: 'ev_1',
  name: 'Volume.pdf',
  stage: 'reading',
  done: 0,
  total: 250,
  startedAt: '2026-12-04T10:00:00.000Z',
  ...over,
});

/** A bridge whose agent events are sent by the test. */
const bridge = () => {
  let send: (ev: AgentEvent) => void = () => {};
  window.bridge = {
    invoke: async () => ({ ok: true, value: null }),
    onAgentEvent: (handler: (ev: AgentEvent) => void) => {
      send = handler;
      return () => {};
    },
    onStateChanged: () => () => {},
  } as unknown as typeof window.bridge;
  return (j: OcrJob) => act(() => send({ chatId: j.id, type: 'ocr_job', job: j }));
};

describe('the reading of a document, as the screen waiting on it hears it', () => {
  it('follows the pages read, and is nothing once the reading ends', () => {
    const tell = bridge();
    const { result } = renderHook(() => useOcrJob('ev_1'));
    expect(result.current).toBeNull();
    tell(job({ done: 112 }));
    expect(ocrCount(result.current!)).toBe('112 of 250 pages');
    tell(job({ done: 250, stage: 'done' }));
    expect(result.current).toBeNull();
  });

  it('starts from a reading the app already knew of, and ignores the reading of other documents', () => {
    const tell = bridge();
    const { result } = renderHook(() => useOcrJob('ev_1', [job({ done: 9 })]));
    expect(result.current?.done).toBe(9);
    tell(job({ evidenceId: 'ev_2', done: 50 }));
    expect(result.current?.done).toBe(9);
  });

  it('takes the reading of the document a text version was made from', () => {
    const tell = bridge();
    const { result } = renderHook(() => useOcrJob('ev_text', [], 'ev_1'));
    tell(job({ done: 3 }));
    expect(result.current?.done).toBe(3);
  });

  it('counts no pages for a single picture', () => {
    expect(ocrCount(job({ total: 1 }))).toBeNull();
  });
});

describe('a wait that says how far it has got', () => {
  it('announces the label once, and shows the count and a bar that are not read out at each page', () => {
    render(<Loading label="Reading the pages with text recognition" detail="112 of 250 pages" progress={0.45} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Reading the pages with text recognition');
    expect(screen.getByText('112 of 250 pages').getAttribute('aria-hidden')).toBe('true');
    expect((status.querySelector('progress') as HTMLProgressElement).value).toBe(0.45);
  });

  it('has no bar when no progress is known', () => {
    render(<Loading label="Opening the document…" />);
    expect(document.querySelector('progress')).toBeNull();
  });
});

describe('pages named in a sentence', () => {
  it('makes each of the first six a way to go to its page, and counts the rest', () => {
    const go = vi.fn();
    render(<PagesNamed pages={[21, 51, 52, 66, 101, 109, 110, 111]} onGo={go} />);
    expect(screen.getAllByRole('button')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Go to page 66' }));
    expect(go).toHaveBeenCalledWith(66);
    expect(document.body.textContent).toBe('pages 21, 51, 52, 66, 101, 109 and 2 more');
  });

  it('reads as a short list when there are few', () => {
    render(<PagesNamed pages={[4]} onGo={() => {}} />);
    expect(document.body.textContent).toBe('page 4');
    cleanup();
    render(<PagesNamed pages={[4, 9]} onGo={() => {}} />);
    expect(document.body.textContent).toBe('pages 4 and 9');
  });
});
