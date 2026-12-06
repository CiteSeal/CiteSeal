// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_TOOL, type Chat, HELPER_GO_ON, type ToolCall, type ToolResult } from '../../shared/types';
import { Composer, QueuedList } from './ChatComposer';
import { answersIn, HelperRow, isAskReply, toolSummary, Turns } from './ChatTurns';

afterEach(cleanup);

const call = (name: string, input: unknown, id = 'c1') => ({ id, name, input }) as ToolCall;
const ok = (content: string, id = 'c1', name = 'x') =>
  ({ toolCallId: id, name, content, isError: false }) as unknown as ToolResult;

describe('what a step says for itself', () => {
  it("is the finding's title, the words searched for, or the document and how much of it was read", () => {
    expect(toolSummary(call('record_finding', { title: 'Auto-renewal in the lease' }))).toBe(
      'Auto-renewal in the lease',
    );
    expect(toolSummary(call('search_files', { query: '"renewal"' }))).toBe('“renewal”');
    expect(toolSummary(call('highlight_passage', { evidence_id: 'e', page: 3, quote: 'the\n  lease ends' }))).toBe(
      '“the lease ends” · page 3',
    );
    const head = JSON.stringify({ name: 'lease.pdf', unit: 'page', returned: '1-3', total: 9 });
    expect(toolSummary(call('read_pages', {}), ok(`${head}\nthe pages themselves, which are not JSON`))).toBe(
      'lease.pdf · pages 1–3 of 9',
    );
    expect(toolSummary(call('list_folder', {}), ok(JSON.stringify({ folder: '/Contracts' })))).toBe('/Contracts');
  });
  it('is nothing for a step that failed or has not finished', () => {
    expect(toolSummary(call('read_pages', {}))).toBe('');
    expect(toolSummary(call('read_pages', {}), { ...ok('{"name":"a"}'), isError: true })).toBe('');
    expect(toolSummary(call('read_pages', {}), ok('not json'))).toBe('');
  });
});

const questions = [
  { question: 'Which year?', options: [{ label: '2024' }, { label: '2025' }] },
  { question: 'Which party?', options: [{ label: 'Tenant' }] },
];
const asked: Chat['turns'] = [
  { role: 'user', by: 'mem_1', text: 'Review the lease.' },
  { role: 'assistant', text: '', toolCalls: [call(ASK_TOOL, { questions }, 'ask1')] },
  { role: 'tool', results: [ok('asked', 'ask1', ASK_TOOL)] },
] as unknown as Chat['turns'];

describe("answers to the assistant's questions", () => {
  it('are read back out of the message they were sent as', () => {
    expect(answersIn('Which year?\n→ 2024; and part of 2025\n\nWhich party?\n→ Tenant', questions as never)).toEqual([
      ['2024', 'and part of 2025'],
      ['Tenant'],
    ]);
    expect(answersIn('Which party?\n→ Tenant', questions as never)).toEqual([null, ['Tenant']]);
    expect(answersIn(undefined, questions as never)).toEqual([null, null]);
  });
  it('are not shown a second time as a message, unless the person wrote something else too', () => {
    const turns = (text: string) => [...asked, { role: 'user', by: 'mem_1', text }] as unknown as Chat['turns'];
    expect(isAskReply(turns('Which year?\n→ 2024'), 3)).toBe(true);
    expect(isAskReply(turns('Which year?\n→ 2024\n\nAlso check the deposit.'), 3)).toBe(false);
    expect(isAskReply(turns('Just read it all.'), 3)).toBe(false);
    expect(isAskReply(asked, 0)).toBe(false);
  });
});

describe('the conversation', () => {
  const draw = (turns: Chat['turns'], over: Partial<Parameters<typeof Turns>[0]> = {}) => {
    const onAnswer = vi.fn();
    const results = new Map<string, ToolResult>();
    for (const t of turns)
      if (t.role === 'tool')
        for (const r of t.results) results.set((r as unknown as { toolCallId: string }).toolCallId, r);
    render(
      <Turns
        chatId="chat_1"
        turns={turns}
        results={results}
        members={[{ id: 'mem_1', name: 'Olive' }]}
        readOnly={false}
        theirs={false}
        isRunning={false}
        liveCallId={null}
        onAnswer={onAnswer}
        onOpen={() => {}}
        {...over}
      />,
    );
    return onAnswer;
  };

  it('sends the choices made on an open question back as one message', () => {
    const onAnswer = draw(asked);
    expect(screen.getByText('2 questions for you')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '2025' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    expect(onAnswer).toHaveBeenCalledWith(
      'Which year?\n→ 2025\n\nWhich party?\n→ No preference. Use your judgment and tell me what you assumed.',
    );
  });

  it("shows an answered question as a record, and takes no more answers in someone else's session", () => {
    draw([...asked, { role: 'user', by: 'mem_1', text: 'Which year?\n→ 2024' }] as unknown as Chat['turns']);
    expect(screen.queryByRole('button', { name: /Send/ })).toBeNull();
    expect(screen.getByText('2024').className).toBe('ask-chosen');
    // The message that carried the answer is not drawn again as a bubble.
    expect(document.querySelectorAll('.turn.user')).toHaveLength(1);
    cleanup();
    draw(asked, { theirs: true });
    expect(screen.queryByRole('button', { name: /Send/ })).toBeNull();
  });

  it('names who wrote each message', () => {
    draw([
      { role: 'user', by: 'mem_1', text: 'Hello' },
      { role: 'user', by: 'mem_9', text: 'And me' },
    ] as unknown as Chat['turns']);
    expect([...document.querySelectorAll('.who')].map((e) => e.textContent)).toEqual(['Olive', 'Unknown']);
  });
});

describe('a step whose result reached the screen in part', () => {
  it('says how much more there is from the whole length, not from what was sent', async () => {
    const { ToolRow } = await import('./ChatTurns');
    const head = JSON.stringify({ name: 'Day-1.pdf', unit: 'page', returned: '1-45', total: 187 });
    const sent = `${head}\n${'x'.repeat(4000 - head.length - 1)}`;
    render(
      <ToolRow
        call={call('read_pages', {}, 'r1')}
        result={{ id: 'r1', name: 'read_pages', content: sent, isError: false, contentChars: 90_000 }}
        running={false}
      />,
    );
    expect(screen.getByText(/… \(86000 more characters\)/)).toBeTruthy();
    expect(screen.getByText('Day-1.pdf · pages 1–45 of 187')).toBeTruthy();
  });
});

describe('the message box', () => {
  const profile = {
    id: 'model_1',
    name: 'Local model',
    kind: 'openai-compatible',
    model: 'm-1',
    baseUrl: 'http://localhost:1234/v1',
    hasKey: true,
  };
  const box = (over: Record<string, unknown> = {}) => {
    const on = { onSend: vi.fn(), onStop: vi.fn(), onChange: vi.fn() };
    render(
      <Composer
        value=""
        placeholder="Ask…"
        running={false}
        profiles={[profile] as never}
        profileId="model_1"
        modelId="m-1"
        offered={[]}
        attached={[]}
        onProfile={() => {}}
        onAttach={() => {}}
        onDetach={() => {}}
        openSettings={() => {}}
        thinking="high"
        onThinking={() => {}}
        {...on}
        {...over}
      />,
    );
    return on;
  };

  it('sends on Enter only when there is something to send, and a new line on Shift+Enter', () => {
    const empty = box();
    fireEvent.keyDown(screen.getByLabelText('Message to the assistant'), { key: 'Enter' });
    expect(empty.onSend).not.toHaveBeenCalled();
    cleanup();
    const full = box({ value: 'Find the renewal clause' });
    fireEvent.keyDown(screen.getByLabelText('Message to the assistant'), { key: 'Enter', shiftKey: true });
    expect(full.onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText('Message to the assistant'), { key: 'Enter' });
    expect(full.onSend).toHaveBeenCalledTimes(1);
  });

  it('offers to stop a running assistant, and to queue a message behind it once one is written', () => {
    const on = box({ running: true });
    expect(screen.queryByLabelText('Queue message')).toBeNull();
    fireEvent.click(screen.getByLabelText('Stop the assistant'));
    expect(on.onStop).toHaveBeenCalled();
    cleanup();
    box({ running: true, value: 'And the deposit?' });
    expect(screen.getByLabelText('Queue message')).toBeTruthy();
  });

  it('shows how full the session is against the whole context, warns when the next message starts with a summary, and says where the size comes from', () => {
    const openSettings = vi.fn();
    const onCompact = vi.fn();
    box({ context: { used: 30_000, limit: 89_600, window: 128_000, windowFrom: 'unknown' }, onCompact, openSettings });
    fireEvent.click(screen.getByLabelText(/at 33% of the size/));
    expect(screen.getByRole('dialog', { name: 'Session size' }).textContent).toContain('30k of 90k tokens');
    expect(screen.getByText(/so 128k is assumed/)).toBeTruthy();
    // A third of the way there: no warning yet.
    expect(screen.queryByText(/next message you send starts with a summary/)).toBeNull();
    fireEvent.click(screen.getByText('Change it in Settings'));
    expect(openSettings).toHaveBeenCalledWith('AI models');
    cleanup();

    // Three quarters of the way, the point at which a new message is summarized before it is answered.
    box({ context: { used: 67_200, limit: 89_600, window: 200_000, windowFrom: 'set' }, onCompact, openSettings });
    fireEvent.click(screen.getByLabelText(/at 75% of the size/));
    expect(screen.getByText(/next message you send starts with a summary/)).toBeTruthy();
    expect(screen.getByText(/200k is the context size set for this model/)).toBeTruthy();
    fireEvent.click(screen.getByText('Summarize now'));
    expect(onCompact).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists what is waiting, and offers to send it on only after a stop', () => {
    const onRemove = vi.fn();
    const onResume = vi.fn();
    const queue = [
      { id: 'q1', text: 'First' },
      { id: 'q2', text: 'Second' },
    ] as never;
    render(<QueuedList queue={queue} running removable onRemove={onRemove} onResume={onResume} />);
    expect(screen.queryByText('Send now')).toBeNull();
    fireEvent.click(screen.getAllByLabelText('Remove from the queue')[1]);
    expect(onRemove).toHaveBeenCalledWith('q2');
    cleanup();
    render(<QueuedList queue={queue} running={false} removable={false} onRemove={onRemove} onResume={onResume} />);
    expect(screen.queryByLabelText('Remove from the queue')).toBeNull();
    fireEvent.click(screen.getByText('Send now'));
    expect(onResume).toHaveBeenCalled();
  });
});

describe('a task handed to a helper', () => {
  const task = call('delegate_task', { title: 'Read the exhibits', task: 'Describe each exhibit.' }, 'd1');
  it('shows the steps a helper has taken while it works, the one under way with how long it has taken', () => {
    const at = new Date(Date.now() - 95_000).toISOString();
    const opened = call('open_document', { source_id: 's', file_id: '/Jail/log.pdf' }, 'o1');
    const reading = call('read_pages', { evidence_id: 'ev_1', start_page: 3 }, 'r1');
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        status={{
          callId: 'd1',
          title: 'Read the exhibits',
          steps: 2,
          doing: reading,
          stepSince: at,
          taken: [
            {
              call: opened,
              at,
              done: at,
              result: {
                content: '{"evidence_id":"ev_1","name":"log.pdf","unit":"page","total":40}\n--- page 1 ---',
                isError: false,
              },
            },
            { call: reading, at },
          ],
        }}
        readOnly={false}
      />,
    );
    expect(screen.getByText('What the helper has done so far')).toBeTruthy();
    const steps = [...document.querySelectorAll('.helper-steps li')].map((li) => li.textContent);
    expect(steps[0]).toMatch(/Open|log\.pdf/);
    expect(steps[1]).toMatch(/under way · 1:3\d/);
    expect(document.querySelector('.helper-steps li.under-way')).toBeTruthy();
    cleanup();
  });

  it('names each step by its file, not a provider id, marks one next, and numbers the line above like the list', () => {
    const at = new Date(Date.now() - 13_000).toISOString();
    const list = call('list_folder', { source_id: 's', folder_id: 'id:F1' }, 'l1');
    const a = call('open_document', { source_id: 's', file_id: 'id:A' }, 'a');
    const b = call('open_document', { source_id: 's', file_id: 'id:B' }, 'b');
    const c = call('open_document', { source_id: 's', file_id: 'id:C' }, 'c');
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        status={{
          callId: 'd1',
          title: 'Read the exhibits',
          steps: 2,
          doing: a,
          stepSince: new Date().toISOString(),
          taken: [
            // A listing whose result was cut short for the screen: the name comes from the step itself.
            {
              call: list,
              at,
              done: at,
              about: '/Case/Exhibits',
              result: { content: '{"folder":"/Case/Ex…', isError: false },
            },
            { call: a, at, about: 'Jury Questionnaire.pdf' },
            { call: b, at, about: 'Arrest Report.pdf' },
            { call: c, at },
          ],
        }}
        readOnly={false}
      />,
    );
    const steps = [...document.querySelectorAll('.helper-steps li')].map((li) => li.textContent);
    expect(steps).toEqual([
      'Listed folder · /Case/Exhibits',
      expect.stringMatching(/^Opening document · Jury Questionnaire\.pdfunder way · 1[34]s$/),
      'Opening document · Arrest Report.pdfnext',
      'Opening document',
    ]);
    expect(document.querySelectorAll('.helper-steps li.to-do')).toHaveLength(2);
    expect(document.querySelector('summary .tool-flag')!.textContent).toMatch(
      /^step 2 of 4 · opening document Jury Questionnaire\.pdf · 1[34]s$/,
    );
    cleanup();
  });

  it('says what it is doing while it works, and offers a box when it waits on the reviewer', () => {
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        status={{ callId: 'd1', title: 'Read the exhibits', steps: 2, doing: call('read_pages', {}, 'r1') }}
        readOnly={false}
      />,
    );
    expect(screen.getByText('Read the exhibits')).toBeTruthy();
    expect(screen.getByText('step 2 · reading pages')).toBeTruthy();
    cleanup();
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        status={{
          callId: 'd1',
          title: 'Read the exhibits',
          steps: 3,
          doing: null,
          question: { id: 'hq1', text: 'Is P-12 in scope?', to: 'reviewer' },
        }}
        readOnly={false}
      />,
    );
    expect(screen.getByText('waiting for your answer')).toBeTruthy();
    expect(screen.getByLabelText('Answer the helper working on Read the exhibits')).toBeTruthy();
  });
  it('asks, at its step limit, with two buttons: go on, or report now', async () => {
    const sent: unknown[][] = [];
    window.bridge = {
      invoke: async (...args: unknown[]) => {
        sent.push(args);
        return { ok: true, value: null };
      },
      onAgentEvent: () => () => {},
      onStateChanged: () => () => {},
    } as unknown as typeof window.bridge;
    const atLimit = (id: string) => ({
      callId: 'd1',
      title: 'Read the exhibits',
      steps: 200,
      doing: null,
      question: {
        id,
        text: 'This helper has taken 200 steps on “Read the exhibits”.',
        to: 'reviewer' as const,
        goOn: true as const,
      },
    });
    render(<HelperRow chatId="chat_1" call={task} status={atLimit('hq2')} readOnly={false} />);
    expect(screen.getByText('The helper reached its step limit')).toBeTruthy();
    expect(screen.queryByLabelText('Answer the helper working on Read the exhibits')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Let it go on' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.at(-1)).toEqual(['answerHelper', 'chat_1', 'hq2', HELPER_GO_ON]);
    cleanup();
    render(<HelperRow chatId="chat_1" call={task} status={atLimit('hq3')} readOnly={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Have it report now' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.at(-1)).toEqual(['answerHelper', 'chat_1', 'hq3', 'stop']);
  });
  it('says how many steps it took once it has reported', () => {
    const run = {
      id: 'dlg1',
      title: 'Read the exhibits',
      task: 'Describe each exhibit.',
      startedAt: '',
      endedAt: '',
      outcome: 'limit' as const,
      turns: [
        {
          role: 'assistant' as const,
          text: '',
          toolCalls: [call('list_folder', {}, 'l1')],
          profileId: 'p',
          model: 'm',
          at: '',
        },
        { role: 'assistant' as const, text: 'Report', toolCalls: [], profileId: 'p', model: 'm', at: '' },
      ],
    };
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        result={{ id: 'd1', name: 'delegate_task', content: 'Report', isError: false, delegated: run }}
        readOnly={false}
      />,
    );
    expect(screen.getByText('2 steps · stopped at its step limit')).toBeTruthy();
    expect(screen.getByText('Listed folder')).toBeTruthy();
  });
  it('shows how long the model has been answering, that a task is queued, and how long a finished one took', () => {
    const ago = (secs: number) => new Date(Date.now() - secs * 1000).toISOString();
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        status={{
          callId: 'd1',
          title: 'Read the exhibits',
          steps: 7,
          doing: null,
          startedAt: ago(1500),
          stepSince: ago(185),
        }}
        readOnly={false}
      />,
    );
    const flag = screen.getByText(/^step 8 · waiting on the model 3:0\d$/);
    expect(flag.getAttribute('title')).toMatch(/^Working on this for 2(4|5):\d\d$/);
    cleanup();
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        status={{ callId: 'd1', title: 'Read the exhibits', steps: 0, doing: null, queued: true }}
        readOnly={false}
      />,
    );
    expect(screen.getByText('queued · starts when a helper is free')).toBeTruthy();
    // Styled as a helper row waiting its turn, not as the message queue.
    expect(document.querySelector('.tool.helper.awaiting')).toBeTruthy();
    expect(document.querySelector('.tool.queued')).toBeNull();
    cleanup();
    // No status at all is not "queued".
    render(<HelperRow chatId="chat_1" call={task} readOnly={false} />);
    expect(screen.queryByText(/queued/)).toBeNull();
    cleanup();
    const run = {
      id: 'dlg1',
      title: 'Read the exhibits',
      task: 'Describe each exhibit.',
      startedAt: '2026-12-02T13:40:35.000Z',
      endedAt: '2026-12-02T14:04:49.000Z',
      outcome: 'done' as const,
      turns: [{ role: 'assistant' as const, text: 'Report', toolCalls: [], profileId: 'p', model: 'm', at: '' }],
    };
    render(
      <HelperRow
        chatId="chat_1"
        call={task}
        result={{ id: 'd1', name: 'delegate_task', content: 'Report', isError: false, delegated: run }}
        readOnly={false}
      />,
    );
    expect(screen.getByText('1 step · 24 min')).toBeTruthy();
  });
});
