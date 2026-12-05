import { describe, expect, it } from 'vitest';
import { everyCallAnswered, NOT_RUN } from '../src/main/agent/answered';
import { toWireMessages } from '../src/main/models/openaiCompat';
import type { ModelTurn } from '../src/main/models/types';

const step = (...ids: string[]): ModelTurn => ({
  role: 'assistant',
  text: '',
  toolCalls: ids.map((id) => ({ id, name: 'read_pages', input: {} })),
  profileId: 'p',
  model: 'deepseek-flash',
  at: '',
});
const result = (id: string) => ({ id, name: 'read_pages', content: `pages for ${id}`, isError: false });
const user = (text: string): ModelTurn => ({ role: 'user', text, by: 'm', at: '' });

describe('a history sent to a model', () => {
  it('answers a tool call whose result was never written, as DeepSeek requires', () => {
    // The answer was stopped after the model asked for two tools and before their results were saved.
    const turns: ModelTurn[] = [user('Read the report'), step('a', 'b'), user('Go on')];
    const sent = everyCallAnswered(turns);
    expect(sent.map((t) => t.role)).toEqual(['user', 'assistant', 'tool', 'user']);
    expect(sent[2]).toEqual({
      role: 'tool',
      results: [
        { id: 'a', name: 'read_pages', content: NOT_RUN, isError: true },
        { id: 'b', name: 'read_pages', content: NOT_RUN, isError: true },
      ],
    });
    const wire = toWireMessages('sys', sent);
    expect(wire.filter((m) => m.role === 'tool').map((m) => (m as { tool_call_id: string }).tool_call_id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('fills in a missing result, puts results in the order of the calls, and leaves out stray ones', () => {
    const turns: ModelTurn[] = [
      user('Read'),
      step('a', 'b'),
      { role: 'tool', results: [result('b'), result('z')] },
      { role: 'tool', results: [result('q')] },
    ];
    const sent = everyCallAnswered(turns);
    expect(sent).toHaveLength(3);
    expect((sent[2] as Extract<ModelTurn, { role: 'tool' }>).results.map((r) => [r.id, r.content])).toEqual([
      ['a', NOT_RUN],
      ['b', 'pages for b'],
    ]);
  });

  it('leaves a complete history as it is', () => {
    const turns: ModelTurn[] = [user('Read'), step('a'), { role: 'tool', results: [result('a')] }, user('Thanks')];
    const sent = everyCallAnswered(turns);
    expect(sent).toEqual(turns);
    expect(sent[2]).toBe(turns[2]);
  });
});
