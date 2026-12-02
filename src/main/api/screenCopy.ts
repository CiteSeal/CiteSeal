import type { AgentEvent, DelegatedRun, LiveStep, ToolResult, Turn } from '../../shared/types';

/**
 * What a session's window is sent: the conversation as kept, less what no screen shows. A long session's helpers
 * keep every page they read and every thought they had, which can come to megabytes, and the window would be
 * sent all of it each time the session is opened or a step is saved. The saved session, the audit log, exports
 * and the model's own view are untouched: this is only the copy for the screen.
 */

/** The most of a step's result the screen shows; past it, the screen says how many characters are left. */
export const SCREEN_RESULT_CHARS = 4000;

/**
 * Steps whose result can be long and whose line on the screen comes from their first line or from what was asked,
 * never from the rest: a document's pages, the chronology as listed, matches in a document.
 */
const LONG_RESULTS = new Set(['open_document', 'read_pages', 'list_chronology', 'search_document']);

/** A step's result as the screen shows it: its start, with its whole length, when it is long. */
export function resultForScreen(result: ToolResult): ToolResult {
  let out = result;
  if (LONG_RESULTS.has(result.name) && result.content.length > SCREEN_RESULT_CHARS) {
    // The first line is a step's heading, read whole whatever its length.
    const firstLine = result.content.indexOf('\n');
    out = {
      ...result,
      content: result.content.slice(0, Math.max(SCREEN_RESULT_CHARS, firstLine)),
      contentChars: result.content.length,
    };
  }
  return out.delegated ? { ...out, delegated: runForScreen(out.delegated) } : out;
}

/** A helper's history as its card shows it: each step and what it returned, without its thinking. */
function runForScreen(run: DelegatedRun): DelegatedRun {
  return {
    ...run,
    turns: run.turns.map((t) =>
      t.role === 'assistant'
        ? { ...t, raw: undefined, reasoning: undefined }
        : t.role === 'tool'
          ? { ...t, results: t.results.map(resultForScreen) }
          : t,
    ),
  };
}

/** A session's turns as the screen is sent them. Provider-native content is of no use there either. */
export function turnsForScreen(turns: Turn[]): Turn[] {
  return turns.map((t) =>
    t.role === 'assistant'
      ? { ...t, raw: undefined }
      : t.role === 'tool'
        ? { ...t, results: t.results.map(resultForScreen) }
        : t,
  );
}

/** An event as the screen is sent it: a finished step carries the screen's copy of its result. */
export function eventForScreen(event: AgentEvent): AgentEvent {
  return event.type === 'tool_end' ? { ...event, result: resultForScreen(event.result) } : event;
}

/** The answer under way, as a screen opened mid-answer is sent it. */
export function liveStepForScreen(step: LiveStep | null): LiveStep | null {
  return step && { ...step, results: step.results.map(resultForScreen) };
}
