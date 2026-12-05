import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorText } from '../../shared/text';
import {
  type Chat,
  type ChatMeta,
  type HelperStatus,
  COMPACT_COMMAND,
  type QueuedMessage,
  type ToolCall,
  type ToolResult,
} from '../../shared/types';
import { api, onAgentEvent, onProjectChanged } from './api';

/** How often an answer being written is redrawn. */
const STREAM_REDRAW_MS = 120;

/**
 * A project's sessions as the review screen shows them: the list, the one that is open, and what
 * its assistant is doing right now (the answer as it is written, the step under way, messages
 * waiting to go out, who is typing). It listens to what the main process reports and reads the
 * saved conversation again whenever a step has been saved. It draws nothing.
 */
export function useSessions(project: { id: string }, notify: (message: string) => void, openChatId: string | null) {
  const [chats, setChats] = useState<ChatMeta[]>([]);
  const [chatId, setChatId] = useState<string | null>(openChatId);
  const [chat, setChat] = useState<Chat | null>(null);
  const [typing, setTyping] = useState<{ chatId: string; by: string; at: number } | null>(null);
  // "Is typing" fades a few seconds after the last keystroke that was reported.
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => setTyping((t) => (t === typing ? null : t)), 6000);
    return () => clearTimeout(timer);
  }, [typing]);
  const [running, setRunning] = useState<Set<string>>(new Set());
  /** Messages waiting to go out in each session, sent while its assistant was answering. */
  const [queued, setQueued] = useState<Map<string, QueuedMessage[]>>(new Map());
  const [streamText, setStreamText] = useState('');
  const [streamReasoning, setStreamReasoning] = useState('');
  /** The model is thinking, but sent its thinking encrypted, so there is nothing to show of it. */
  const [hiddenThinking, setHiddenThinking] = useState(false);
  const pendingText = useRef('');
  const pendingReasoning = useRef('');
  const frame = useRef<number | null>(null);
  const [liveCall, setLiveCall] = useState<ToolCall | null>(null);
  /** Helpers at work in the open session, by the delegate_task call each answers. */
  const [helpers, setHelpers] = useState<Map<string, HelperStatus>>(() => new Map());
  /** True while the open session is being summarized for the model. */
  const [compacting, setCompacting] = useState(false);
  /** Results of steps that finished in the batch still running, before that batch is saved with the chat. */
  const [liveResults, setLiveResults] = useState<Map<string, ToolResult>>(() => new Map());
  /** When the assistant last did something visible, so the status line can say how long it has been waiting. */
  const [since, setSince] = useState(() => Date.now());
  /** True while the "new review" screen is showing instead of a conversation. */
  const [composing, setComposing] = useState(false);
  const loaded = useRef(false);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;

  const loadChats = useCallback(async () => {
    try {
      const list = await api.listChats(project.id);
      setChats(list);
      // This screen forgets what is running when it is left and reopened; the list knows for this computer's own sessions.
      setRunning((s) => {
        const next = new Set(s);
        for (const c of list) {
          if (c.running) next.add(c.id);
          else if (c.running === false) next.delete(c.id);
        }
        return next;
      });
      if (!loaded.current) {
        loaded.current = true;
        setChatId((current) => current ?? list[0]?.id ?? null);
        setComposing(list.length === 0);
      }
    } catch (err) {
      notify(errorText(err));
    }
  }, [project.id, notify]);

  const loadChat = useCallback(
    async (id: string) => {
      try {
        const c = await api.getChat(id);
        if (chatIdRef.current === id) setChat(c);
      } catch (err) {
        notify(errorText(err));
      }
    },
    [notify],
  );

  useEffect(() => {
    void loadChats();
  }, [loadChats]);
  // The list is shown from what this computer has; when a newer one has been fetched, show that.
  useEffect(() => onProjectChanged(project.id, ['chats'], () => void loadChats()), [project.id, loadChats]);
  useEffect(() => {
    setChat(null);
    setStreamText('');
    setStreamReasoning('');
    setHiddenThinking(false);
    setLiveCall(null);
    setHelpers(new Map());
    setCompacting(false);
    setLiveResults(new Map());
    pendingText.current = '';
    pendingReasoning.current = '';
    if (chatId) {
      void loadChat(chatId);
      // Opened again mid-answer: show the thinking and answer written while this screen was elsewhere. What was
      // heard before this reply is in it, and what comes after it arrives after it, so it replaces what is shown.
      void api.liveStep(chatId).then(
        (step) => {
          if (!step || chatIdRef.current !== chatId) return;
          pendingText.current = '';
          pendingReasoning.current = '';
          setStreamText(step.text);
          setStreamReasoning(step.reasoning);
          setLiveCall(step.call);
          setHelpers(new Map(step.helpers.map((h) => [h.callId, h])));
          // Reports that came in while this screen was elsewhere, before their batch is saved with the session.
          setLiveResults(new Map(step.results.map((r) => [r.id, r])));
          // The wait is counted from when the answer last did something, not from when this screen came back.
          if (step.since) setSince(step.since);
        },
        () => {},
      );
      void api.listQueued(chatId).then(
        (q) => setQueued((m) => new Map(m).set(chatId, q)),
        () => {},
      );
    }
  }, [chatId, loadChat]);

  useEffect(
    () =>
      onAgentEvent((ev) => {
        const current = ev.chatId === chatIdRef.current;
        if (ev.type === 'typing') {
          setTyping({ chatId: ev.chatId, by: ev.by, at: Date.now() });
          return;
        }
        if (ev.type === 'queue') {
          setQueued((m) => new Map(m).set(ev.chatId, ev.queue));
          return;
        }
        if (ev.type === 'started') {
          // A queued message went out: it joins the conversation, and its answer streams in below it.
          setRunning((s) => new Set(s).add(ev.chatId));
          if (current) {
            setStreamText('');
            setStreamReasoning('');
            setHiddenThinking(false);
            setLiveCall(null);
            // A request to summarize the session is not a message in it.
            setChat((c) =>
              c &&
              c.id === ev.chatId &&
              ev.text.trim() !== COMPACT_COMMAND &&
              !(c.turns.at(-1)?.role === 'user' && (c.turns.at(-1) as { text?: string }).text === ev.text)
                ? {
                    ...c,
                    turns: [...c.turns, { role: 'user', text: ev.text, by: ev.by, at: new Date().toISOString() }],
                  }
                : c,
            );
          }
          return;
        }
        if (ev.type === 'remote_start') {
          // A teammate asked something in their review: show the question now and their assistant's answer as it comes.
          setTyping(null);
          setRunning((s) => new Set(s).add(ev.chatId));
          if (current) {
            setStreamText('');
            setStreamReasoning('');
            setHiddenThinking(false);
            setChat((c) =>
              c && c.id === ev.chatId && ev.text.trim() !== COMPACT_COMMAND
                ? {
                    ...c,
                    turns: [...c.turns, { role: 'user', text: ev.text, by: ev.by, at: new Date().toISOString() }],
                  }
                : c,
            );
          }
          void loadChats();
          return;
        }
        if (ev.type === 'done' || ev.type === 'error') {
          setRunning((s) => {
            const n = new Set(s);
            n.delete(ev.chatId);
            return n;
          });
          if (ev.type === 'error') notify(ev.message);
          if (current) setHelpers(new Map());
          void loadChats();
        }
        if (!current) return;
        if (ev.type === 'helper') {
          setHelpers((m) => new Map(m).set(ev.status.callId, ev.status));
          setSince(Date.now());
          return;
        }
        if (ev.type === 'compacting') {
          setCompacting(true);
          setSince(Date.now());
          return;
        }
        if (ev.type === 'retrying') {
          // The step is written again from the start, so what was shown of the cut-off one goes.
          pendingText.current = '';
          pendingReasoning.current = '';
          setStreamText('');
          setStreamReasoning('');
          setHiddenThinking(false);
          setSince(Date.now());
          return;
        }
        // Anything else means the summary is written, or was given up.
        if (ev.type !== 'text' && ev.type !== 'reasoning') setCompacting(false);
        if (ev.type === 'reasoning' && ev.hidden) {
          setHiddenThinking(true);
          return;
        }
        if (ev.type === 'text' || ev.type === 'reasoning') {
          // Text arrives in many small pieces. Each redraw re-reads the whole answer so far as Markdown,
          // so it is redrawn a few times a second: often enough to read as it comes, and seldom enough
          // that a long answer does not make the message box slow to type in. Thinking comes the same way.
          if (ev.type === 'text') pendingText.current += ev.delta;
          else pendingReasoning.current += ev.delta;
          frame.current ??= window.setTimeout(() => {
            frame.current = null;
            const more = pendingText.current,
              thought = pendingReasoning.current;
            pendingText.current = '';
            pendingReasoning.current = '';
            if (more) setStreamText((t) => t + more);
            if (thought) setStreamReasoning((t) => t + thought);
          }, STREAM_REDRAW_MS);
        } else if (ev.type === 'tool_start') {
          setLiveCall(ev.call);
          setSince(Date.now());
        } else if (ev.type === 'tool_end') {
          setLiveCall((c) => (c?.id === ev.result.id ? null : c));
          setHelpers((m) => {
            if (!m.has(ev.result.id)) return m;
            const n = new Map(m);
            n.delete(ev.result.id);
            return n;
          });
          setSince(Date.now());
          setLiveResults((m) => new Map(m).set(ev.result.id, ev.result));
        } else {
          setSince(Date.now());
          setLiveResults(new Map());
          pendingText.current = '';
          pendingReasoning.current = '';
          setStreamText('');
          setStreamReasoning('');
          setHiddenThinking(false);
          setLiveCall(null);
          void loadChat(ev.chatId);
        }
      }),
    [notify, loadChat, loadChats],
  );

  const results = useMemo(() => {
    const map = new Map<string, ToolResult>();
    for (const r of liveResults.values()) map.set(r.id, r);
    for (const t of chat?.turns ?? []) if (t.role === 'tool') for (const r of t.results) map.set(r.id, r);
    return map;
  }, [chat, liveResults]);

  return {
    chats,
    chatId,
    setChatId,
    chat,
    typing,
    running,
    setRunning,
    queued,
    streamText,
    streamReasoning,
    hiddenThinking,
    liveCall,
    helpers,
    compacting,
    since,
    composing,
    setComposing,
    loadChats,
    loadChat,
    results,
    isRunning: chatId !== null && running.has(chatId),
  };
}

/**
 * Whether an assistant is at work in one of this project's sessions, for the screens it adds to: the session it is
 * working in (the most recent, if several are), and a count that moves each time one of the project's sessions
 * saves a step, so a list the assistant may have added to is read again without a click.
 */
export function useProjectWork(projectId: string): { working: ChatMeta | null; saved: number } {
  const [chats, setChats] = useState<ChatMeta[]>([]);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState(0);
  /** This project's sessions, and every session an event has come from that the list was read again for. */
  const mine = useRef<Set<string>>(new Set());
  const checked = useRef<Set<string>>(new Set());
  const load = useCallback(async () => {
    try {
      const list = await api.listChats(projectId);
      mine.current = new Set(list.map((c) => c.id));
      setChats(list);
      setRunning((s) => {
        const next = new Set(s);
        for (const c of list) {
          if (c.running) next.add(c.id);
          else if (c.running === false) next.delete(c.id);
        }
        return next;
      });
    } catch {
      // The sessions screen reports a list it cannot read; here the empty screens simply say less.
    }
  }, [projectId]);
  useEffect(() => {
    setRunning(new Set());
    checked.current = new Set();
    void load();
  }, [load]);
  useEffect(() => onProjectChanged(projectId, ['chats'], () => void load()), [projectId, load]);
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type === 'typing' || ev.type === 'queue') return;
        // A session started since the list was read: read it again to learn whether it is this project's.
        if (!mine.current.has(ev.chatId)) {
          if (!checked.current.has(ev.chatId)) {
            checked.current.add(ev.chatId);
            void load();
          }
          return;
        }
        if (ev.type === 'done' || ev.type === 'error') {
          setRunning((s) => {
            const n = new Set(s);
            n.delete(ev.chatId);
            return n;
          });
          setSaved((n) => n + 1);
          return;
        }
        if (ev.type === 'turn_saved') setSaved((n) => n + 1);
        setRunning((s) => (s.has(ev.chatId) ? s : new Set(s).add(ev.chatId)));
      }),
    [load],
  );
  const working = useMemo(
    () => chats.filter((c) => running.has(c.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
    [chats, running],
  );
  return { working, saved };
}
