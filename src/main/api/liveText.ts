import type { AgentEvent } from '../../shared/types';
import type { Share } from '../share';
import type { Store } from '../store';
import type { ApiDeps } from '../api';

/** The most of a step's input relayed live; the server takes 100,000 characters of ciphertext per message. */
const LIVE_INPUT_CHARS = 20_000;

/** The review's events for this computer's screen, relayed live (text batched) to teammates watching it. */
export function createLiveText({ deps, store, share }: { deps: ApiDeps; store: Store; share: Share }) {
  const db = store.db;
  // Live relay to online teammates: what the assistant writes as it writes it, and who is typing.
  // Text arrives in many small pieces, so it is gathered and sent a few times a second.
  // Thinking and answer are gathered apart, and the thinking is sent first: the model thinks before it answers.
  const liveText = new Map<string, { text: string; reasoning: string; timer: NodeJS.Timeout }>();
  const projectOfChat = (chatId: string) => db.chats.find((c) => c.id === chatId)?.projectId ?? null;
  const flushLiveText = (chatId: string) => {
    const pending = liveText.get(chatId);
    const projectId = projectOfChat(chatId);
    if (!pending) return;
    clearTimeout(pending.timer);
    liveText.delete(chatId);
    if (projectId && pending.reasoning)
      share.publishLive(projectId, { kind: 'event', event: { chatId, type: 'reasoning', delta: pending.reasoning } });
    if (projectId && pending.text)
      share.publishLive(projectId, { kind: 'event', event: { chatId, type: 'text', delta: pending.text } });
  };
  /** Everything the review tells this computer's screen also goes, encrypted, to teammates watching it. */
  const emit = (ev: AgentEvent): void => {
    deps.emit(ev);
    const projectId = projectOfChat(ev.chatId);
    if (!share.isShared(projectId)) return;
    if (ev.type === 'text' || ev.type === 'reasoning') {
      let pending = liveText.get(ev.chatId);
      if (!pending)
        liveText.set(
          ev.chatId,
          (pending = { text: '', reasoning: '', timer: setTimeout(() => flushLiveText(ev.chatId), 200) }),
        );
      // Thinking that arrives after answer text has been gathered belongs to a later step: send what came before it first.
      if (ev.type === 'reasoning' && pending.text) {
        flushLiveText(ev.chatId);
        liveText.set(
          ev.chatId,
          (pending = { text: '', reasoning: '', timer: setTimeout(() => flushLiveText(ev.chatId), 200) }),
        );
      }
      pending[ev.type === 'text' ? 'text' : 'reasoning'] += ev.delta;
      return;
    }
    flushLiveText(ev.chatId);
    // A step's input can be long (a helper's brief, a document to save); live, its start is enough.
    if (ev.type === 'tool_start')
      share.publishLive(projectId, {
        kind: 'event',
        event:
          JSON.stringify(ev.call.input ?? null).length > LIVE_INPUT_CHARS
            ? { ...ev, call: { ...ev.call, input: { shortened: true } } }
            : ev,
      });
    // The full result reaches teammates with the saved conversation; live, a short excerpt is enough. A helper's
    // whole working history rides on its result and would be too big to relay, so it is left for the saved copy.
    else if (ev.type === 'tool_end')
      share.publishLive(projectId, {
        kind: 'event',
        event: {
          ...ev,
          result: { ...ev.result, content: ev.result.content.slice(0, 2000), images: undefined, delegated: undefined },
        },
      });
    // Teammates are told to fetch a step once it has actually been saved to the server (see below).
    else if (ev.type === 'turn_saved') share.queueChat(ev.chatId);
    // "Done" is passed on once the finished conversation has been saved to the server (below), so
    // a teammate who fetches it on hearing "done" gets the whole of it.
  };
  return { emit, projectOfChat };
}
