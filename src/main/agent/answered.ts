import type { ModelTurn } from '../models/types';
import type { ToolResult } from '../../shared/types';

/** What a model is told of a tool call in a session's history that never got its result. */
export const NOT_RUN = 'This tool was not run: the answer stopped before it did. Issue it again if it is still needed.';

/**
 * The history with every tool call answered, as providers require: each step that called tools is followed by one
 * result for each of its calls, in their order. A session can hold a step whose results were never written, when
 * the answer was stopped, the app closed or a tool failed outright between the two; such a call is answered as not
 * run. Results answering no call of the step before them are left out. The session's own record is not changed.
 */
export function everyCallAnswered(turns: ModelTurn[]): ModelTurn[] {
  const out: ModelTurn[] = [];
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (turn.role === 'tool') continue; // Kept only as the answer to the step before it, below.
    out.push(turn);
    if (turn.role !== 'assistant' || turn.toolCalls.length === 0) continue;
    const next = turns[i + 1];
    const given = next?.role === 'tool' ? next.results : [];
    const results: ToolResult[] = turn.toolCalls.map(
      (c) => given.find((r) => r.id === c.id) ?? { id: c.id, name: c.name, content: NOT_RUN, isError: true },
    );
    const same = next?.role === 'tool' && given.length === results.length && given.every((r, k) => r === results[k]);
    out.push(same ? next : { role: 'tool', results });
  }
  return out;
}
