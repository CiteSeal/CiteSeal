import type { AgentEvent, HelperStatus, LiveStep, ToolCall, ToolResult } from '../../shared/types';

/**
 * What each session's assistant is in the middle of writing, and where each of its helpers has got to, kept here
 * so a screen that was left and opened again mid-answer shows it, not only what comes after. It follows the
 * same events the screen does. The step written so far is forgotten once it is saved; helpers, once they report.
 * What a step's tools and helpers returned is kept until the answer ends: a batch is saved with the session only
 * when its last helper reports, and a report that came in while the screen was elsewhere would otherwise not be shown.
 */
export function createLiveSteps() {
  const steps = new Map<string, { text: string; reasoning: string; call: ToolCall | null }>();
  const helpers = new Map<string, Map<string, HelperStatus>>();
  const results = new Map<string, Map<string, ToolResult>>();
  /** When each answer last did something visible, as the screen counts it (see LiveStep.since). */
  const since = new Map<string, number>();
  const track = (ev: AgentEvent): void => {
    // The same events the screen starts its count again on: all but the words as they come and news of other work.
    if (
      ![
        'text',
        'reasoning',
        'typing',
        'queue',
        'progress',
        'speech_job',
        'batch_job',
        'ocr_job',
        'done',
        'error',
      ].includes(ev.type)
    )
      since.set(ev.chatId, Date.now());
    switch (ev.type) {
      case 'text':
      case 'reasoning': {
        let step = steps.get(ev.chatId);
        if (!step) steps.set(ev.chatId, (step = { text: '', reasoning: '', call: null }));
        step[ev.type] += ev.delta;
        return;
      }
      case 'tool_start': {
        const step = steps.get(ev.chatId) ?? { text: '', reasoning: '', call: null };
        steps.set(ev.chatId, { ...step, call: ev.call });
        return;
      }
      case 'tool_end': {
        const step = steps.get(ev.chatId);
        if (step?.call?.id === ev.result.id) step.call = null;
        helpers.get(ev.chatId)?.delete(ev.result.id);
        let done = results.get(ev.chatId);
        if (!done) results.set(ev.chatId, (done = new Map()));
        done.set(ev.result.id, ev.result);
        return;
      }
      case 'helper': {
        let mine = helpers.get(ev.chatId);
        if (!mine) helpers.set(ev.chatId, (mine = new Map()));
        mine.set(ev.status.callId, ev.status);
        return;
      }
      // Not about what is being written.
      case 'typing':
      case 'queue':
      case 'compacting':
      case 'progress':
      case 'speech_job':
      case 'batch_job':
      case 'ocr_job':
        return;
      case 'started':
      case 'remote_start':
      case 'done':
      case 'error':
        helpers.delete(ev.chatId);
        steps.delete(ev.chatId);
        results.delete(ev.chatId);
        if (ev.type === 'done' || ev.type === 'error') since.delete(ev.chatId);
        return;
      default:
        steps.delete(ev.chatId);
    }
  };
  const get = (chatId: string): LiveStep | null => {
    const step = steps.get(chatId);
    const working = [...(helpers.get(chatId)?.values() ?? [])];
    const done = [...(results.get(chatId)?.values() ?? [])];
    const at = since.get(chatId);
    if (!step && working.length === 0 && done.length === 0 && at === undefined) return null;
    return {
      text: '',
      reasoning: '',
      call: null,
      ...step,
      helpers: working,
      results: done,
      ...(at !== undefined ? { since: at } : {}),
    };
  };
  return { track, get };
}
