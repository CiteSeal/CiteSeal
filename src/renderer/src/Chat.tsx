import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chat, ChatMeta, Project, ToolCall, ToolResult } from '../../shared/types';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import { Empty, errorText, fmtDate, Markdown } from './ui';

const TOOL_LABEL: Record<string, string> = {
  list_sources: 'Listed sources',
  list_folder: 'Listed folder',
  search_files: 'Searched files',
  open_document: 'Opened document',
  read_pages: 'Read pages',
  search_document: 'Searched document',
  record_finding: 'Recorded finding',
  list_findings: 'Listed findings',
};

function toolSummary(call: ToolCall, result?: ToolResult): string {
  const input = (call.input ?? {}) as Record<string, unknown>;
  if (call.name === 'record_finding' && typeof input.title === 'string') return input.title;
  if (typeof input.query === 'string') return `“${input.query}”`;
  if (result && !result.isError && (call.name === 'open_document' || call.name === 'read_pages')) {
    try {
      const head = JSON.parse(result.content.split('\n')[0]) as { name: string; unit: string; returned: string; total: number };
      return `${head.name} · ${head.unit}s ${head.returned} of ${head.total}`;
    } catch { /* fall through */ }
  }
  if (result && !result.isError && call.name === 'list_folder') {
    try {
      return (JSON.parse(result.content) as { folder: string }).folder;
    } catch { /* fall through */ }
  }
  return '';
}

function ToolRow({ call, result, running }: { call: ToolCall; result?: ToolResult; running: boolean }) {
  const status = result ? (result.isError ? 'error' : 'ok') : running ? 'running' : 'pending';
  return (
    <details className={`tool ${status}`}>
      <summary>
        <span className="tool-dot" />
        <span className="tool-name">{TOOL_LABEL[call.name] ?? call.name}</span>
        <span className="tool-sum">{toolSummary(call, result)}</span>
        {status === 'error' && <span className="tool-flag">failed</span>}
        {status === 'running' && <span className="tool-flag">running…</span>}
      </summary>
      <div className="tool-detail">
        <div className="label">Input</div>
        <pre>{JSON.stringify(call.input, null, 2)}</pre>
        {result && (
          <>
            <div className="label">{result.isError ? 'Error returned to the model' : 'Result returned to the model'}</div>
            <pre>{result.content.length > 4000 ? `${result.content.slice(0, 4000)}\n… (${result.content.length - 4000} more characters)` : result.content}</pre>
          </>
        )}
      </div>
    </details>
  );
}

export function ReviewTab({ ctx, project, readOnly, openSettings }: { ctx: Ctx; project: Project; readOnly: boolean; openSettings(): void }) {
  const profiles = ctx.state.settings.modelProfiles;
  const { notify } = ctx;
  const [chats, setChats] = useState<ChatMeta[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chat, setChat] = useState<Chat | null>(null);
  const [profileId, setProfileId] = useState(ctx.state.settings.defaultModelProfileId ?? profiles[0]?.id ?? '');
  const [draft, setDraft] = useState('');
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [streamText, setStreamText] = useState('');
  const [liveCall, setLiveCall] = useState<ToolCall | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;

  const loadChats = useCallback(async () => {
    try {
      const list = await api.listChats(project.id);
      setChats(list);
      setChatId((cur) => cur ?? list[0]?.id ?? null);
    } catch (err) {
      notify(errorText(err));
    }
  }, [project.id, notify]);

  const loadChat = useCallback(async (id: string) => {
    try {
      const c = await api.getChat(id);
      if (chatIdRef.current === id) setChat(c);
    } catch (err) {
      notify(errorText(err));
    }
  }, [notify]);

  useEffect(() => { void loadChats(); }, [loadChats]);
  useEffect(() => {
    setChat(null);
    setStreamText('');
    setLiveCall(null);
    if (chatId) void loadChat(chatId);
  }, [chatId, loadChat]);

  useEffect(() => onAgentEvent((ev) => {
    const current = ev.chatId === chatIdRef.current;
    if (ev.type === 'done' || ev.type === 'error') {
      setRunning((s) => { const n = new Set(s); n.delete(ev.chatId); return n; });
      if (ev.type === 'error') notify(ev.message);
      void loadChats();
    }
    if (!current) return;
    if (ev.type === 'text') setStreamText((t) => t + ev.delta);
    else if (ev.type === 'tool_start') setLiveCall(ev.call);
    else if (ev.type === 'tool_end') setLiveCall(null);
    else {
      setStreamText('');
      setLiveCall(null);
      void loadChat(ev.chatId);
    }
  }), [notify, loadChat, loadChats]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [chat, streamText, liveCall]);

  const results = useMemo(() => {
    const map = new Map<string, ToolResult>();
    for (const t of chat?.turns ?? []) if (t.role === 'tool') for (const r of t.results) map.set(r.id, r);
    return map;
  }, [chat]);

  const isRunning = chatId !== null && running.has(chatId);
  const member = (id: string) => ctx.state.workspace.members.find((m) => m.id === id)?.name ?? 'Unknown';
  const profileOf = (id: string) => profiles.find((p) => p.id === id);

  const newChat = async () => {
    try {
      const c = await api.createChat(project.id, profileId);
      await loadChats();
      setChatId(c.id);
    } catch (err) {
      notify(errorText(err));
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || !chatId || isRunning) return;
    setDraft('');
    setRunning((s) => new Set(s).add(chatId));
    try {
      await api.sendMessage(chatId, text);
    } catch (err) {
      setRunning((s) => { const n = new Set(s); n.delete(chatId); return n; });
      setDraft(text);
      notify(errorText(err));
    }
  };

  const chatProfile = chat ? profileOf(chat.modelProfileId) : undefined;

  return (
    <div className="review">
      <div className="chat-list">
        {!readOnly && (
          <div className="new-chat">
            <select value={profileId} onChange={(e) => setProfileId(e.target.value)} aria-label="AI model for the new review">
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button className="primary" disabled={!profileId} onClick={() => void newChat()}>New review</button>
          </div>
        )}
        {chats.map((c) => (
          <button key={c.id} className={`nav-item${c.id === chatId ? ' active' : ''}`} onClick={() => setChatId(c.id)}>
            <span className="nav-title">{c.title}</span>
            <span className="nav-sub">{profileOf(c.modelProfileId)?.name ?? 'removed model'} · {fmtDate(c.createdAt)}</span>
          </button>
        ))}
        {chats.length === 0 && <div className="muted pad">No reviews yet.</div>}
      </div>

      <div className="chat">
        {!chat ? (
          <Empty title="Start a review">
            {profiles.length === 0
              ? 'Add an AI model in Settings first.'
              : 'Pick an AI model and choose “New review”. The reviewer can browse and read the project\'s sources, and records findings with exact citations for you to confirm.'}
            {profiles.length === 0 && <><br /><button onClick={openSettings}>Open Settings</button></>}
          </Empty>
        ) : (
          <>
            <div className="chat-head">
              <strong>{chat.title}</strong>
              <span className="muted">
                {chatProfile ? `${chatProfile.name} · ${chatProfile.model}` : 'model removed'}
                {chatProfile?.dataPolicy ? ` · ${chatProfile.dataPolicy}` : ''}
              </span>
            </div>
            <div className="transcript" ref={scroller}>
              {chat.turns.length === 0 && (
                <div className="muted pad">
                  Ask a question about the documents, or describe what to look for. For example: “List the agreements in
                  this folder and flag any with auto-renewal clauses.”
                </div>
              )}
              {chat.turns.map((t, i) => {
                if (t.role === 'user') {
                  return (
                    <div key={i} className="turn user">
                      <div className="who">{member(t.by)}</div>
                      <div className="bubble">{t.text}</div>
                    </div>
                  );
                }
                if (t.role === 'assistant') {
                  return (
                    <div key={i} className="turn assistant">
                      {t.text && <Markdown text={t.text} />}
                      {t.toolCalls.map((c) => <ToolRow key={c.id} call={c} result={results.get(c.id)} running={isRunning && liveCall?.id === c.id} />)}
                      {t.note && <div className="note">{t.note}</div>}
                    </div>
                  );
                }
                return null;
              })}
              {isRunning && (
                <div className="turn assistant live">
                  {streamText && <Markdown text={streamText} />}
                  {liveCall && !results.has(liveCall.id) && <ToolRow call={liveCall} running />}
                  {!streamText && !liveCall && <div className="muted">Working…</div>}
                </div>
              )}
            </div>
            {!readOnly && (
              <div className="composer">
                <textarea
                  rows={3}
                  value={draft}
                  placeholder={project.sources.length === 0 ? 'Add a cloud folder under Sources first.' : 'Ask the reviewer…'}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                />
                {isRunning
                  ? <button onClick={() => chatId && void api.cancelRun(chatId)}>Stop</button>
                  : <button className="primary" disabled={!draft.trim()} onClick={() => void send()}>Send</button>}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
