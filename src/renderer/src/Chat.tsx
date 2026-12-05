import { useCallback, useEffect, useRef, useState } from 'react';
import { usableModel } from '../../shared/providers';
import {
  ASK_TOOL,
  COMPACT_COMMAND,
  type Chat,
  type ChatMeta,
  type Project,
  type ProviderModels,
  type Thinking,
  THINKING_ORDER,
  WORKSPACE_PROFILE_ID,
} from '../../shared/types';
import { plainTools } from '../../shared/toolLabels';
import { api } from './api';
import { Composer, QueuedList } from './ChatComposer';
import type { MentionDoc, MentionPerson } from './Mention';
import { HiddenThinking, Reasoning, RunStatus, ToolRow, Turns } from './ChatTurns';
import { useSessions } from './useSessions';
import { useTranscriptScroll } from './useTranscriptScroll';
import type { Ctx } from './App';
import type { Section } from './Settings';
import { ExportChoices } from './ProjectMenu';
import { Empty, errorText, fmtDate, Icon, type IconName, Markdown, warnFailed } from './ui';
import { Overflow } from './Overflow';

// The Review tab: the project's sessions on the left, and the open one's conversation and message box.

const STARTERS: { icon: IconName; text: string }[] = [
  { icon: 'list', text: 'List every document in this project with a one-line description of each.' },
  { icon: 'search', text: 'Find clauses about renewal or termination and record a finding for each, with citations.' },
  { icon: 'timeline', text: 'Build a timeline of the dated events in these documents, citing the page for each.' },
  {
    icon: 'layers',
    text: 'Flag anything that is inconsistent between documents: amounts, dates, names or signatures.',
  },
];

export function ReviewTab({
  ctx,
  project,
  readOnly,
  openSettings,
  goSources,
  open,
  openDocument,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openSettings(at: Section): void;
  goSources(): void;
  openDocument(evidenceId: string): void;
  /** A review to show, from a search result, or a new one with a request already written in. */
  open?: { chatId?: string; draft?: string; n: number } | null;
}) {
  const profiles = ctx.state.settings.modelProfiles;
  const { notify } = ctx;
  // The sessions themselves, and what the open one's assistant is doing, are kept by useSessions; this screen draws them.
  const {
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
    isRunning,
  } = useSessions(project, notify, open?.chatId ?? null);
  // Start on the default model, unless it is the built-in Claude profile that was never given a key.
  const usable = (id: string | null | undefined) => profiles.find((p) => p.id === id && usableModel(p));
  // A new session starts on the project's model on this computer; else, in a team workspace, on the workspace's own
  // setup when there is one; else on the default. Any session can pick another.
  const [profileId, setProfileId] = useState(
    (
      usable(ctx.state.settings.projectModels?.[project.id]?.model) ??
      usable(WORKSPACE_PROFILE_ID) ??
      usable(ctx.state.settings.defaultModelProfileId) ??
      profiles.find((p) => usable(p.id)) ??
      profiles[0]
    )?.id ?? '',
  );
  const picked = profiles.find((p) => p.id === profileId);
  /** The project's model for pictures on this computer, by name: it looks for a session whose model cannot. */
  const picturesModel = profiles.find((p) => p.id === ctx.state.settings.projectModels?.[project.id]?.vision)?.name;
  // Which of the provider's models answers; the profile's own unless another was picked.
  const [modelId, setModelId] = useState(
    // On the project's provider, the model the project chose of it.
    (picked && picked.id === ctx.state.settings.projectModels?.[project.id]?.model
      ? ctx.state.settings.projectModels[project.id].modelId
      : undefined) ??
      picked?.model ??
      '',
  );
  const [offered, setOffered] = useState<ProviderModels[]>([]);
  const profileKey = profiles.map((p) => `${p.id}:${p.model}:${p.hasKey}`).join(',');
  useEffect(() => {
    let live = true;
    void api
      .listProviderModels()
      .then((list) => {
        if (live) setOffered(list);
      })
      .catch(warnFailed('listProviderModels'));
    return () => {
      live = false;
    };
  }, [profileKey]);
  // What the message box offers after @: the project's documents and the people in its who's who, read again when an
  // answer ends, since the assistant may have read documents or added people.
  const [mentionDocs, setMentionDocs] = useState<MentionDoc[]>([]);
  const [mentionPeople, setMentionPeople] = useState<MentionPerson[]>([]);
  useEffect(() => {
    if (isRunning) return;
    let live = true;
    void Promise.all([api.listEvidence(project.id), api.listPeople(project.id)])
      .then(([docs, people]) => {
        if (!live) return;
        // A .txt beside a file of the same name is most likely its text copy: offered after the original.
        const originals = docs.filter((d) => !d.derivedFrom);
        const stem = (n: string) => n.replace(/\.[^.]+$/, '').toLowerCase();
        const named = new Set(originals.filter((d) => !/\.txt$/i.test(d.name)).map((d) => stem(d.name)));
        const copy = (n: string) => /\.txt$/i.test(n) && named.has(stem(n));
        setMentionDocs(
          [...originals.filter((d) => !copy(d.name)), ...originals.filter((d) => copy(d.name))].map((d) => ({
            id: d.id,
            name: d.name,
          })),
        );
        setMentionPeople(
          people
            .filter((p) => p.status !== 'rejected')
            .map((p) => ({ id: p.id, name: p.name, ...(p.role ? { title: p.role } : {}) })),
        );
      })
      .catch(warnFailed('mentions'));
    return () => {
      live = false;
    };
  }, [project.id, isRunning]);
  // How often each model's provider refused text in this project, read again when an answer ends.
  const [refusals, setRefusals] = useState<Record<string, number>>({});
  /** The choice of what to export the session as is open. */
  const [exporting, setExporting] = useState(false);
  // The project's backup reader on this computer: the model that reads what a session's model is refused.
  const [backup, setBackup] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api
      .backupReader(project.id)
      .then((id) => {
        if (live) setBackup(id);
      })
      .catch(warnFailed('backupReader'));
    return () => {
      live = false;
    };
  }, [project.id]);
  const chooseBackup = (id: string | null) =>
    void api
      .setBackupReader(project.id, id)
      .then(() => setBackup(id))
      .catch(warnFailed('setBackupReader'));
  useEffect(() => {
    if (isRunning) return;
    let live = true;
    void api
      .refusalsByProfile(project.id)
      .then((counts) => {
        if (live) setRefusals(counts);
      })
      .catch(warnFailed('refusalsByProfile'));
    return () => {
      live = false;
    };
  }, [project.id, isRunning, profileKey]);
  const lastTypingSent = useRef(0);
  const reportTyping = (id: string | null) => {
    if (!id || !ctx.state.sync.signedIn || Date.now() - lastTypingSent.current < 2500) return;
    lastTypingSent.current = Date.now();
    void api.notifyTyping(project.id, id).catch(warnFailed('notifyTyping'));
  };
  const [draft, setDraft] = useState('');
  // Archived sessions are left out of the list until asked for; the open one stays listed either way.
  const [showArchived, setShowArchived] = useState(false);
  // The new name being typed for the open session, while it is being renamed.
  const [renaming, setRenaming] = useState<string | null>(null);
  // Where focus goes back to when renaming ends, so the keyboard is not dropped at the top of the page.
  const renameButton = useRef<HTMLButtonElement>(null);
  const endRename = () => {
    setRenaming(null);
    requestAnimationFrame(() => renameButton.current?.focus());
  };
  useEffect(() => setRenaming(null), [chatId]);
  // A session being filed away folds out of the list; one just renamed or brought back takes a wash of ink.
  const [filing, setFiling] = useState<string | null>(null);
  const [inked, setInked] = useState<string | null>(null);
  // Bumped on each archive, so the count on Show archived ticks over where the session went.
  const [filedCount, setFiledCount] = useState(0);
  const archive = async (id: string, on: boolean) => {
    await api.setChatArchived(id, on);
    if (!on) {
      setInked(id);
      await loadChats();
      void loadChat(id);
      return;
    }
    // Saved first; only then does the row fold away, toward the count it joins.
    setFiling(id);
    setFiledCount((n) => n + 1);
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (motion) await new Promise((r) => setTimeout(r, 280));
    const next = chats.find((c) => c.id !== id && !c.archived);
    setFiling(null);
    await loadChats();
    if (next) setChatId(next.id);
    else setComposing(true);
  };
  useEffect(() => {
    if (open?.draft) {
      setComposing(true);
      setDraft(open.draft);
      return;
    }
    if (!open?.chatId) return;
    setChatId(open.chatId);
    setComposing(false);
  }, [open]);
  const {
    scroller,
    atBottom,
    unseen,
    toBottom,
    handlers: transcriptHandlers,
    follow,
  } = useTranscriptScroll(chatId, [chat, streamText, streamReasoning, liveCall]);

  const member = (id: string) => ctx.state.workspace.members.find((m) => m.id === id)?.name ?? 'Unknown';
  const profileOf = (id: string) => profiles.find((p) => p.id === id);

  const [attached, setAttached] = useState<string[]>([]);
  const attach = async () => {
    try {
      const names = await api.uploadFiles(project.id);
      if (names.length === 0) return;
      setAttached((a) => [...new Set([...a, ...names])]);
      await ctx.refresh();
    } catch (err) {
      notify(errorText(err));
    }
  };
  /** The message as sent: what was typed, plus the names of files just added so the assistant knows to look at them. */
  const withAttached = (text: string) =>
    attached.length === 0
      ? text
      : `${text}\n\nI have just added ${attached.length === 1 ? 'this file' : 'these files'} to the project's uploaded files: ${attached.join(', ')}`;

  // Remembered on this computer, for every review.
  const [thinking, setThinking] = useState<Thinking>(() => {
    try {
      const saved = localStorage.getItem('citeseal:thinking');
      return THINKING_ORDER.includes(saved as Thinking) ? (saved as Thinking) : 'high';
    } catch {
      return 'high';
    }
  });
  const changeThinking = (level: Thinking) => {
    setThinking(level);
    try {
      localStorage.setItem('citeseal:thinking', level);
    } catch {
      /* not remembered */
    }
  };

  const changeModel = async (id: string, model: string) => {
    setProfileId(id);
    setModelId(model);
    if (!chatId || composing) return;
    try {
      await api.setChatModel(chatId, id, model);
      void loadChat(chatId);
      void loadChats();
    } catch (err) {
      notify(errorText(err));
    }
  };

  const sendTo = async (id: string, text: string) => {
    // Your own message brings you back to the bottom to watch the answer.
    follow();
    try {
      // While the assistant is answering, the message waits its turn in the queue instead.
      await api.sendMessage(id, text, { thinking });
      return true;
    } catch (err) {
      setRunning((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      notify(errorText(err));
      return false;
    }
  };

  /** A review is created by its first question, so no empty conversations pile up. */
  const begin = async () => {
    const text = draft.trim();
    if (!text || !profileId) return;
    if (text === COMPACT_COMMAND) {
      notify('There is no session to summarize yet. Start one with a question.');
      return;
    }
    try {
      const c = await api.createChat(project.id, profileId, modelId || undefined);
      setDraft('');
      setComposing(false);
      setChatId(c.id);
      await sendTo(c.id, withAttached(text));
      setAttached([]);
      await loadChats();
      void loadChat(c.id);
    } catch (err) {
      notify(errorText(err));
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || !chatId) return;
    setDraft('');
    if (!(await sendTo(chatId, withAttached(text)))) setDraft(text);
    else setAttached([]);
  };

  /** Answers to the assistant's questions go back as a message of the person's own. */
  const answer = async (text: string) => {
    if (!chatId || isRunning) return;
    if (await sendTo(chatId, text)) void loadChat(chatId);
  };

  // The transcript is only redrawn when what it shows changes, so what it calls must not change either.
  const answerRef = useRef(answer);
  answerRef.current = answer;
  const onAnswer = useCallback((text: string) => void answerRef.current(text), []);
  const openRef = useRef(openDocument);
  openRef.current = openDocument;
  const onOpen = useCallback((evidenceId: string) => openRef.current(evidenceId), []);

  const lastTurn = chat?.turns[chat.turns.length - 1];
  const waitingOnYou = lastTurn?.role === 'tool' && lastTurn.results.some((r) => r.name === ASK_TOOL && !r.isError);
  // Opening a review shows the model it is set to answer with.
  const openModel = chat && !composing ? chat.modelProfileId : null;
  const openModelId =
    chat && !composing ? (chat.modelId ?? profiles.find((p) => p.id === chat.modelProfileId)?.model ?? '') : null;
  useEffect(() => {
    if (!openModel || !profiles.some((p) => p.id === openModel)) return;
    setProfileId(openModel);
    setModelId(openModelId ?? '');
  }, [openModel, openModelId, profiles]);
  const meId = ctx.state.workspace.currentMemberId;
  /** Model profiles are per computer, so a teammate's conversation only carries the label it was started with. */
  const modelName = (c: ChatMeta) => c.modelLabel || profileOf(c.modelProfileId)?.name || 'removed model';
  const startedByOther = ctx.state.sync.signedIn && chat !== null && chat.createdBy !== meId;
  /** Open to the project's owners and reviewers: any of them can send in it, one turn at a time. */
  const sharedChat =
    chat !== null &&
    Boolean(chats.find((c) => c.id === chat.id)?.shared || (chat as Chat & { shared?: boolean }).shared);
  const theirs = startedByOther && !sharedChat;
  // While a shared session is on screen, this app watches its queue, and runs a waiting message no one else has.
  const watchId = sharedChat && chat ? chat.id : null;
  useEffect(() => {
    if (!watchId) return;
    void api.watchChat(watchId, true).catch(() => {});
    return () => {
      void api.watchChat(watchId, false).catch(() => {});
    };
  }, [watchId]);

  if (profiles.length === 0 && chats.length === 0) {
    return (
      <Empty
        icon="ai"
        title="Connect an AI model first"
        action={
          !readOnly && (
            <button className="primary" onClick={() => openSettings('AI models')}>
              Connect an AI model
            </button>
          )
        }
      >
        The assistant needs an AI model to read your documents. Connecting one takes about a minute.
      </Empty>
    );
  }
  if (project.sources.length === 0 && chats.length === 0) {
    return (
      <Empty
        icon="folder"
        title="Choose the folder to review"
        action={
          !readOnly && (
            <button className="primary" onClick={goSources}>
              Add a folder
            </button>
          )
        }
      >
        This project has no folder yet, so the assistant has nothing to read.
      </Empty>
    );
  }
  const showStart = !readOnly && (composing || chats.length === 0);

  return (
    <div className="review">
      <div className="chat-list">
        {!readOnly && (
          <button
            className={`new-review${showStart ? ' active' : ''}`}
            onClick={() => {
              setComposing(true);
              setDraft('');
            }}
          >
            <Icon name="plus" size={14} /> New session
          </button>
        )}
        {chats.some((c) => c.archived) && (
          <button
            key={filedCount}
            className={`small archived-toggle${filedCount ? ' ticked' : ''}`}
            aria-pressed={showArchived}
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? 'Hide archived' : 'Show archived'} ({chats.filter((c) => c.archived).length})
          </button>
        )}
        {chats
          .filter((c) => showArchived || !c.archived || (!showStart && c.id === chatId))
          .map((c) => (
            <button
              key={c.id}
              className={`nav-item${!showStart && c.id === chatId ? ' active' : ''}${c.id === filing ? ' filing' : ''}${c.id === inked ? ' inked' : ''}`}
              onAnimationEnd={(e) => {
                if (e.animationName === 'session-inked') setInked(null);
              }}
              onClick={() => {
                setComposing(false);
                setChatId(c.id);
              }}
            >
              <span className="nav-title">
                {running.has(c.id) && c.createdBy !== meId ? '● ' : ''}
                {c.title}
              </span>
              {c.archived && <span className="nav-sub">Archived</span>}
              <span className="nav-sub nav-sub-line" title={modelName(c)}>
                {ctx.state.sync.signedIn && c.createdBy !== meId ? `${member(c.createdBy)} · ` : ''}
                {modelName(c)}
              </span>
              <span className="nav-sub">{fmtDate(c.createdAt)}</span>
            </button>
          ))}
        {chats.length === 0 && <div className="muted pad small">Sessions you start appear here.</div>}
        {chats.length > 0 && !showArchived && chats.every((c) => c.archived) && (showStart || !chat?.archived) && (
          <div className="muted pad small">Every session here is archived. Show archived lists them.</div>
        )}
      </div>

      <div className="chat">
        {showStart ? (
          <>
            <div className="transcript empty">
              <div className="start">
                <h2 className="display">What should the assistant look for?</h2>
                <p className="muted">
                  It can browse{' '}
                  {project.sources.length === 1
                    ? 'the project folder'
                    : `the ${project.sources.length} project folders`}
                  , open documents, quote them and label them. It cannot write to, change or delete anything in them.
                </p>
                <div className="starters">
                  {STARTERS.map((s) => (
                    <button key={s.text} onClick={() => setDraft(s.text)}>
                      <span className="starter-icon">
                        <Icon name={s.icon} size={15} />
                      </span>
                      <span>{s.text}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <Composer
              autoFocus
              value={draft}
              placeholder="Describe what to find, or ask a question about the documents…"
              running={false}
              profiles={profiles}
              profileId={profileId}
              modelId={modelId}
              offered={offered}
              attached={attached}
              onChange={setDraft}
              onSend={() => void begin()}
              onStop={() => {}}
              onProfile={(id, model) => void changeModel(id, model)}
              onAttach={() => void attach()}
              onDetach={(n) => setAttached((a) => a.filter((x) => x !== n))}
              openSettings={openSettings}
              thinking={thinking}
              onThinking={changeThinking}
              visionModels={ctx.state.settings.visionModels}
              pictures={picturesModel}
              refusals={refusals}
              docs={mentionDocs}
              people={mentionPeople}
              starting
              backup={backup}
              onBackup={chooseBackup}
            />
          </>
        ) : !chat ? (
          <Empty icon="chat" title={chats.length === 0 ? 'No sessions yet' : 'Pick a session'}>
            {chats.length === 0
              ? "A session is a conversation with the assistant about this project's documents."
              : 'Choose one on the left to read it, or start a new one.'}
          </Empty>
        ) : (
          <>
            <div className="chat-head">
              {renaming !== null ? (
                <form
                  className="chat-rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void ctx.act(async () => {
                      await api.renameChat(chat.id, renaming);
                      endRename();
                      setInked(chat.id);
                      await loadChats();
                      void loadChat(chat.id);
                    });
                  }}
                >
                  <input
                    autoFocus
                    aria-label="Session name"
                    value={renaming}
                    maxLength={120}
                    onChange={(e) => setRenaming(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') endRename();
                    }}
                  />
                  <button className="small primary" type="submit" disabled={!renaming.trim()}>
                    Save
                  </button>
                  <button className="small" type="button" onClick={endRename}>
                    Cancel
                  </button>
                </form>
              ) : (
                <strong
                  key={chat.title}
                  className={`chat-title${inked === chat.id ? ' inked' : ''}`}
                  title={chat.title}
                >
                  {chat.title}
                </strong>
              )}
              {chat.archived && <span className="badge keep-case">Archived</span>}
              {/* The model that answers is shown in the message box, so the heading carries only what that does not. */}
              {startedByOther && <span className="muted">{member(chat.createdBy)}</span>}
              {sharedChat && (
                <span
                  className="badge keep-case"
                  title="The project's owners and reviewers can send in this session, one turn at a time"
                  data-note="The project's owners and reviewers can send in this session, one turn at a time"
                  tabIndex={0}
                >
                  Shared
                </span>
              )}
              <div className="row-actions chat-actions">
                <Overflow
                  label="Actions for this session"
                  text="Actions"
                  triggerRef={renameButton}
                  items={[
                    ...(ctx.state.sync.signedIn && !startedByOther && !readOnly
                      ? [
                          {
                            label: sharedChat ? 'Stop sharing' : 'Share with reviewers',
                            icon: 'user' as const,
                            disabled: isRunning,
                            hint: sharedChat
                              ? 'Make this session yours alone again. Everything said in it so far stays.'
                              : "Let the project's owners and reviewers send in this session. They get its model, API key and cloud sign-ins, encrypted so viewers cannot read them.",
                            onSelect: () =>
                              void ctx.act(async () => {
                                await api.setChatShared(chat.id, !sharedChat);
                                await loadChats();
                                void loadChat(chat.id);
                              }),
                          },
                        ]
                      : []),
                    ...(!startedByOther && !readOnly && renaming === null
                      ? [
                          {
                            label: 'Rename',
                            icon: 'pencil' as const,
                            disabled: isRunning || sharedChat,
                            hint: sharedChat
                              ? 'Stop sharing this session to rename it'
                              : 'Give this session a new name',
                            onSelect: () => setRenaming(chat.title),
                          },
                          {
                            label: chat.archived ? 'Unarchive' : 'Archive',
                            icon: 'layers' as const,
                            disabled: isRunning,
                            hint: chat.archived
                              ? 'Put this session back in the session list'
                              : 'Take this session out of the session list. Nothing in it is deleted, and Show archived brings it back.',
                            onSelect: () => void ctx.act(() => archive(chat.id, !chat.archived)),
                          },
                        ]
                      : []),
                    {
                      label: 'Export session…',
                      icon: 'file' as const,
                      apart: true,
                      disabled: isRunning || chat.turns.length === 0,
                      hint: 'Save this session as a PDF or a Word document: your messages, the replies and every step the assistant took',
                      onSelect: () => setExporting(true),
                    },
                  ]}
                />
                {exporting && (
                  <ExportChoices<'pdf' | 'docx'>
                    ctx={ctx}
                    title="Export session"
                    choices={[
                      {
                        format: 'pdf',
                        title: 'PDF',
                        busyTitle: 'Preparing the PDF…',
                        text: 'To read and hand over: your messages, the replies and every step the assistant took, with what each step returned.',
                        saved: 'Session saved',
                      },
                      {
                        format: 'docx',
                        title: 'Word document',
                        busyTitle: 'Writing the document…',
                        text: 'The same, to edit or paste from.',
                        saved: 'Session saved',
                      },
                    ]}
                    save={(format) => api.exportChat(chat.id, format)}
                    note="Each export is noted in the audit log with the file's fingerprint."
                    onClose={() => setExporting(false)}
                  />
                )}
              </div>
            </div>
            <div className="transcript-wrap">
              <div className="transcript" ref={scroller} {...transcriptHandlers}>
                {chat.turns.length === 0 && (
                  <div className="muted pad">
                    Ask a question about the documents, or describe what to look for. For example: “List the agreements
                    in this folder and flag any with auto-renewal clauses.”
                  </div>
                )}
                <Turns
                  turns={chat.turns}
                  results={results}
                  members={ctx.state.workspace.members}
                  readOnly={readOnly}
                  theirs={theirs}
                  isRunning={isRunning}
                  liveCallId={liveCall?.id ?? null}
                  helpers={helpers}
                  chatId={chat.id}
                  onAnswer={onAnswer}
                  onOpen={onOpen}
                />
                {isRunning && (
                  <div className="turn assistant live">
                    {streamReasoning && <Reasoning text={streamReasoning} live={!streamText} />}
                    {hiddenThinking && !streamReasoning && !streamText && <HiddenThinking />}
                    {streamText && <Markdown text={plainTools(streamText)} />}
                    {liveCall &&
                      !results.has(liveCall.id) &&
                      // Already drawn with the step it belongs to, once that step is saved.
                      !(
                        chat.turns.at(-1)?.role === 'assistant' &&
                        (chat.turns.at(-1) as { toolCalls: { id: string }[] }).toolCalls.some(
                          (c) => c.id === liveCall.id,
                        )
                      ) && <ToolRow call={liveCall} running />}
                  </div>
                )}
                {isRunning && (
                  <RunStatus
                    turns={chat.turns}
                    results={results}
                    liveCall={liveCall}
                    helpers={helpers}
                    since={since}
                    phase={
                      compacting
                        ? 'summarizing'
                        : liveCall
                          ? 'tool'
                          : streamText
                            ? 'writing'
                            : streamReasoning || hiddenThinking
                              ? 'thinking'
                              : 'waiting'
                    }
                  />
                )}
              </div>
              {!atBottom && (
                <button
                  className={`to-latest${unseen ? ' unseen' : ''}`}
                  onClick={() => toBottom(true)}
                  aria-label={unseen ? 'New messages: jump to the latest' : 'Jump to the latest message'}
                >
                  <Icon name="arrow" size={14} />
                  {unseen && <span>New messages</span>}
                </button>
              )}
            </div>
            {/* Said aloud by a screen reader: the answer itself streams in too fast to be read out as it comes. */}
            <div className="sr-only" role="status">
              {isRunning
                ? 'The assistant is working.'
                : waitingOnYou
                  ? 'The assistant has questions for you.'
                  : chat.turns.length > 0
                    ? 'The assistant has answered.'
                    : ''}
            </div>
            {typing && typing.chatId === chat.id && <div className="typing">{member(typing.by)} is typing…</div>}
            {theirs && (
              <div className="composer-locked muted">
                {member(chat.createdBy)} started this session, so only they can add to it. Start your own with “New
                session”.
                {isRunning && ' You are watching their assistant answer live.'}
              </div>
            )}
            {!readOnly && !theirs && (queued.get(chat.id)?.length ?? 0) > 0 && (
              <QueuedList
                queue={queued.get(chat.id)!}
                running={isRunning}
                removable={!sharedChat}
                onRemove={(id) => void api.removeQueued(chat.id, id).catch((err) => notify(errorText(err)))}
                onResume={() => void api.resumeQueue(chat.id).catch((err) => notify(errorText(err)))}
              />
            )}
            {!readOnly && !theirs && (
              <Composer
                value={draft}
                placeholder={
                  project.sources.length === 0
                    ? 'Add a folder under Sources first, or add files with +.'
                    : 'Ask a follow-up…'
                }
                running={isRunning}
                profiles={profiles}
                profileId={profileId}
                modelId={modelId}
                offered={offered}
                attached={attached}
                onChange={(text) => {
                  setDraft(text);
                  reportTyping(chatId);
                }}
                onSend={() => void send()}
                onStop={() => chatId && void api.cancelRun(chatId)}
                onProfile={(id, model) => void changeModel(id, model)}
                onAttach={() => void attach()}
                onDetach={(n) => setAttached((a) => a.filter((x) => x !== n))}
                openSettings={openSettings}
                thinking={thinking}
                onThinking={changeThinking}
                visionModels={ctx.state.settings.visionModels}
                pictures={picturesModel}
                refusals={refusals}
                docs={mentionDocs}
                people={mentionPeople}
                context={chat.context}
                nothingNew={
                  chat.turns.at(-1)?.role === 'summary'
                    ? 'summarized'
                    : chat.turns.some((t) => t.role === 'assistant')
                      ? undefined
                      : 'empty'
                }
                onCompact={() => chatId && void sendTo(chatId, COMPACT_COMMAND)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
