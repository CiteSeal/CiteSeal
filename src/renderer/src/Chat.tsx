import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ACCESS_LABEL, accessOf } from '../../shared/providers';
import type { Chat, ChatMeta, Project, ToolCall, ToolResult } from '../../shared/types';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import type { Section } from './Settings';
import { Empty, errorText, fmtDate, Icon, Markdown } from './ui';

const TOOL_LABEL: Record<string, string> = {
  list_sources: 'Listed sources',
  list_folder: 'Listed folder',
  search_files: 'Searched files',
  open_document: 'Opened document',
  read_pages: 'Read pages',
  search_document: 'Searched document',
  record_finding: 'Recorded finding',
  list_findings: 'Listed findings',
  list_evidence: 'Listed evidence',
  inspect_metadata: 'Inspected metadata',
  compare_documents: 'Compared documents',
  extract_facts: 'Extracted dates and amounts',
  view_image: 'Looked at picture',
  video_overview: 'Looked through video',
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
  if (result && !result.isError && ['inspect_metadata', 'extract_facts', 'view_image', 'video_overview'].includes(call.name)) {
    try {
      return (JSON.parse(result.content) as { name: string }).name;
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

const STARTERS = [
  'List every document in this project with a one-line description of each.',
  'Find clauses about renewal or termination and record a finding for each, with citations.',
  'Build a timeline of the dated events in these documents, citing the page for each.',
  'Flag anything that is inconsistent between documents: amounts, dates, names or signatures.',
];

export function ReviewTab({ ctx, project, readOnly, openSettings, goSources }: {
  ctx: Ctx; project: Project; readOnly: boolean; openSettings(at: Section): void; goSources(): void;
}) {
  const profiles = ctx.state.settings.modelProfiles;
  const { notify } = ctx;
  const [chats, setChats] = useState<ChatMeta[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chat, setChat] = useState<Chat | null>(null);
  // Start on the default model, unless it is the built-in Claude profile that was never given a key.
  const usable = (id: string | null | undefined) => profiles.find((p) => p.id === id && (p.hasKey || p.kind !== 'anthropic'));
  const [profileId, setProfileId] = useState(
    (usable(ctx.state.settings.defaultModelProfileId) ?? profiles.find((p) => usable(p.id)) ?? profiles[0])?.id ?? '',
  );
  const picked = profiles.find((p) => p.id === profileId);
  const [typing, setTyping] = useState<{ chatId: string; by: string; at: number } | null>(null);
  // "Is typing" fades a few seconds after the last keystroke that was reported.
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => setTyping((t) => (t === typing ? null : t)), 6000);
    return () => clearTimeout(timer);
  }, [typing]);
  const lastTypingSent = useRef(0);
  const reportTyping = (id: string | null) => {
    if (!id || !ctx.state.sync.signedIn || Date.now() - lastTypingSent.current < 2500) return;
    lastTypingSent.current = Date.now();
    void api.notifyTyping(project.id, id).catch(() => {});
  };
  const [draft, setDraft] = useState('');
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [streamText, setStreamText] = useState('');
  const [liveCall, setLiveCall] = useState<ToolCall | null>(null);
  /** True while the "new review" screen is showing instead of a conversation. */
  const [composing, setComposing] = useState(false);
  const loaded = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;

  const loadChats = useCallback(async () => {
    try {
      const list = await api.listChats(project.id);
      setChats(list);
      if (!loaded.current) {
        loaded.current = true;
        setChatId(list[0]?.id ?? null);
        setComposing(list.length === 0);
      }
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
    if (ev.type === 'typing') {
      setTyping({ chatId: ev.chatId, by: ev.by, at: Date.now() });
      return;
    }
    if (ev.type === 'remote_start') {
      // A teammate asked something in their review: show the question now and their reviewer's answer as it comes.
      setTyping(null);
      setRunning((s) => new Set(s).add(ev.chatId));
      if (current) {
        setStreamText('');
        setChat((c) => (c && c.id === ev.chatId ? { ...c, turns: [...c.turns, { role: 'user', text: ev.text, by: ev.by, at: new Date().toISOString() }] } : c));
      }
      void loadChats();
      return;
    }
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

  const sendTo = async (id: string, text: string) => {
    setRunning((s) => new Set(s).add(id));
    try {
      await api.sendMessage(id, text);
      return true;
    } catch (err) {
      setRunning((s) => { const n = new Set(s); n.delete(id); return n; });
      notify(errorText(err));
      return false;
    }
  };

  /** A review is created by its first question, so no empty conversations pile up. */
  const begin = async () => {
    const text = draft.trim();
    if (!text || !profileId) return;
    try {
      const c = await api.createChat(project.id, profileId);
      setDraft('');
      setComposing(false);
      setChatId(c.id);
      await sendTo(c.id, text);
      await loadChats();
      void loadChat(c.id);
    } catch (err) {
      notify(errorText(err));
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || !chatId || isRunning) return;
    setDraft('');
    if (!(await sendTo(chatId, text))) setDraft(text);
    else void loadChat(chatId);
  };

  const onEnter = (action: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      action();
    }
  };

  const chatProfile = chat ? profileOf(chat.modelProfileId) : undefined;
  const meId = ctx.state.workspace.currentMemberId;
  /** Model profiles are per computer, so a teammate's conversation only carries the label it was started with. */
  const modelName = (c: ChatMeta) => c.modelLabel || profileOf(c.modelProfileId)?.name || 'removed model';
  const theirs = ctx.state.sync.signedIn && chat !== null && chat.createdBy !== meId;

  if (profiles.length === 0 && chats.length === 0) {
    return (
      <Empty icon="ai" title="Connect an AI model first" action={!readOnly && <button className="primary" onClick={() => openSettings('AI models')}>Connect an AI model</button>}>
        A review needs a model to read the documents. Connect Claude or a private endpoint; it takes a minute.
      </Empty>
    );
  }
  if (project.sources.length === 0 && chats.length === 0) {
    return (
      <Empty icon="folder" title="Choose the folder to review" action={!readOnly && <button className="primary" onClick={goSources}>Add a folder</button>}>
        This project has no folder yet, so the reviewer has nothing to read.
      </Empty>
    );
  }
  const showStart = !readOnly && (composing || chats.length === 0);

  return (
    <div className="review">
      <div className="chat-list">
        {!readOnly && (
          <button className={`new-review${showStart ? ' active' : ''}`} onClick={() => { setComposing(true); setDraft(''); }}>
            <Icon name="plus" size={14} /> New review
          </button>
        )}
        {chats.map((c) => (
          <button key={c.id} className={`nav-item${!showStart && c.id === chatId ? ' active' : ''}`} onClick={() => { setComposing(false); setChatId(c.id); }}>
            <span className="nav-title">{running.has(c.id) && c.createdBy !== meId ? '● ' : ''}{c.title}</span>
            <span className="nav-sub">
              {ctx.state.sync.signedIn && c.createdBy !== meId ? `${member(c.createdBy)} · ` : ''}{modelName(c)} · {fmtDate(c.createdAt)}
            </span>
          </button>
        ))}
        {chats.length === 0 && <div className="muted pad small">Reviews you start appear here.</div>}
      </div>

      <div className="chat">
        {showStart ? (
          <div className="scroll">
            <div className="start">
              <h2 className="display">What should the reviewer look for?</h2>
              <p className="muted">
                It can browse {project.sources.length === 1 ? 'the project folder' : `the ${project.sources.length} project folders`}, open
                documents and quote them. It cannot change or delete anything.
              </p>
              <div className="start-box">
                <textarea
                  autoFocus rows={4} value={draft} placeholder="Describe what to find, or ask a question about the documents…"
                  onChange={(e) => setDraft(e.target.value)} onKeyDown={onEnter(() => void begin())}
                />
                <div className="row between">
                  <label className="row model-pick">
                    <Icon name="ai" size={14} />
                    <select value={profileId} onChange={(e) => setProfileId(e.target.value)} aria-label="AI model for this review">
                      {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} · {ACCESS_LABEL[accessOf(p)].toLowerCase()}</option>)}
                    </select>
                  </label>
                  <button className="primary" disabled={!draft.trim() || !profileId} onClick={() => void begin()}>Start review <Icon name="arrow" size={14} /></button>
                </div>
              </div>
              {picked && (
                <div className="hint">
                  <span className={`badge access-${accessOf(picked)}`}>{ACCESS_LABEL[accessOf(picked)]}</span>{' '}
                  {accessOf(picked) === 'private'
                    ? `${picked.name} runs on hardware you control. What the reviewer reads stays there.`
                    : `Everything the reviewer reads in this review, and any picture it looks at, is sent to ${picked.name}. Each call is logged, and the Evidence tab shows which documents went where.`}
                </div>
              )}
              <div className="field-label">Or start from one of these</div>
              <div className="starters">
                {STARTERS.map((s) => <button key={s} onClick={() => setDraft(s)}>{s}</button>)}
              </div>
            </div>
          </div>
        ) : !chat ? (
          <Empty icon="chat" title={chats.length === 0 ? 'No reviews yet' : 'Select a review'} />
        ) : (
          <>
            <div className="chat-head">
              <strong>{chat.title}</strong>
              <span className="muted">
                {theirs ? `${member(chat.createdBy)} · ` : ''}{modelName(chat)}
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
            {typing && typing.chatId === chat.id && <div className="typing">{member(typing.by)} is typing…</div>}
            {theirs && (
              <div className="composer muted">
                {member(chat.createdBy)} started this review, so only they can add to it. Start your own with “New review”.
                {isRunning && ' You are watching their reviewer answer live.'}
              </div>
            )}
            {!readOnly && !theirs && (
              <div className="composer">
                <textarea
                  rows={3}
                  value={draft}
                  placeholder={project.sources.length === 0 ? 'Add a folder under Sources first.' : 'Ask a follow-up…'}
                  onChange={(e) => { setDraft(e.target.value); reportTyping(chatId); }}
                  onKeyDown={onEnter(() => void send())}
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
