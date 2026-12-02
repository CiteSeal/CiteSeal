import type { AgentEvent, LiveStep, ToolCall } from '../../shared/types';

/**
 * What each session's assistant is in the middle of writing, kept here so a screen that was left and
 * opened again mid-answer shows the thinking and answer written so far, not only what comes after.
 * It follows the same events the screen does and forgets a step once it has been saved.
 */
export function createLiveSteps() {
  const steps = new Map<string, { text: string; reasoning: string; call: ToolCall | null }>();
  const track = (ev: AgentEvent): void => {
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
        if (step) step.call = null;
        return;
      }
      // Not about what is being written.
      case 'typing':
      case 'queue':
      case 'compacting':
      case 'progress':
      case 'speech_job':
      case 'batch_job':
        return;
      default:
        steps.delete(ev.chatId);
    }
  };
  const get = (chatId: string): LiveStep | null => {
    const step = steps.get(chatId);
    return step ? { ...step } : null;
  };
  return { track, get };
}
