import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ACCESS_LABEL, ACCESS_TEXT, accessOf, fitThinking, missingKey, thinkingStops, usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { ASK_TOOL, type AskQuestion, type Chat, type ChatMeta, type ModelProfile, type Project, type ProviderModels, type QueuedMessage, type Thinking, THINKING_ORDER, type ToolCall, type ToolResult } from '../../shared/types';
import { plainTools, TOOL_LABEL } from '../../shared/toolLabels';
import { SEAL_PATH } from '../../shared/brand';
import { api, onAgentEvent, onProjectChanged } from './api';
import type { Ctx } from './App';
import type { Section } from './Settings';
import { AccessMark, Empty, errorText, fmtDate, Icon, Markdown, SealCheck, warnFailed } from './ui';


/** A finished step's parsed JSON head: the first line for paged reads, the whole content otherwise; null if failed or unparsable. */
function parseHead(call: ToolCall, result?: ToolResult): any {
  if (!result || result.isError) return null;
  try {
    return JSON.parse(['open_document', 'read_pages'].includes(call.name) ? result.content.split('\n')[0] : result.content);
  } catch {
    return null;
  }
}

function toolSummary(call: ToolCall, result?: ToolResult): string {
  const input = (call.input ?? {}) as Record<string, unknown>;
  if (call.name === 'record_finding' && typeof input.title === 'string') return input.title;
  if (typeof input.query === 'string') return `“${input.query.replace(/^"(.*)"$/s, '$1')}”`;
  const head = parseHead(call, result);
  if (head === null) return '';
  if (call.name === 'open_document' || call.name === 'read_pages') {
    const h = head as { name: string; unit: string; returned: string; total: number };
    return `${h.name} · ${h.unit}s ${h.returned} of ${h.total}`;
  }
  if (['inspect_metadata', 'extract_facts', 'view_image', 'video_overview'].includes(call.name)) return (head as { name: string }).name;
  if (call.name === 'list_folder') return (head as { folder: string }).folder;
  return '';
}

/** The document a finished step opened or examined, so its name can lead to the review screen. */
function documentOf(call: ToolCall, result?: ToolResult): { evidenceId: string; name: string } | null {
  const head = parseHead(call, result) as { evidence_id?: unknown; name?: unknown } | null;
  if (head === null) return null;
  const evidenceId = head.evidence_id ?? (call.input as { evidence_id?: unknown } | null)?.evidence_id;
  return typeof evidenceId === 'string' && typeof head.name === 'string' ? { evidenceId, name: head.name } : null;
}

const ToolRow = memo(function ToolRow({ call, result, running, onOpen }: { call: ToolCall; result?: ToolResult; running: boolean; onOpen?(evidenceId: string): void }) {
  const status = result ? (result.isError ? 'error' : 'ok') : running ? 'running' : 'pending';
  const summary = toolSummary(call, result);
  const opened = onOpen ? documentOf(call, result) : null;
  // A document the assistant saved: open it here, and for a folder on this computer, show the file.
  const saved = opened && call.name === 'save_document' ? { evidenceId: opened.evidenceId, local: result!.content.includes('"on_this_computer": true') } : null;
  return (
    <details className={`tool ${status}`}>
      <summary>
        <span className="tool-dot" />
        <span className="tool-name">{TOOL_LABEL[call.name] ?? call.name}</span>
        <span className="tool-sum">
          {opened && summary.startsWith(opened.name)
            ? <><button className="doc-link" title="Open the document" onClick={(e) => { e.preventDefault(); onOpen!(opened.evidenceId); }}>{opened.name}</button>{summary.slice(opened.name.length)}</>
            : summary}
        </span>
        {saved && (
          <span className="tool-actions">
            <button className="small" title="Open the document in the app" onClick={(e) => { e.preventDefault(); onOpen!(saved.evidenceId); }}>Open</button>
            {saved.local && <button className="small" title="Show the file in its folder" onClick={(e) => { e.preventDefault(); void api.showSavedFile(saved.evidenceId).catch(warnFailed('showSavedFile')); }}>Show in folder</button>}
          </span>
        )}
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
});

/**
 * One line under the live answer saying what the assistant is doing right now: which step of the
 * current batch it is on and how many are done, or that it is thinking, writing, or waiting on the model.
 */
function RunStatus({ turns, results, liveCall, phase, since }: {
  turns: Chat['turns']; results: Map<string, ToolResult>; liveCall: ToolCall | null;
  phase: 'tool' | 'writing' | 'thinking' | 'waiting'; since: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const last = turns[turns.length - 1];
  const batch = last?.role === 'assistant' ? last.toolCalls.filter((c) => c.name !== ASK_TOOL) : [];
  const done = batch.filter((c) => results.has(c.id)).length;
  const secs = Math.max(0, Math.round((now - since) / 1000));
  let text: string;
  if (phase === 'tool' && liveCall) {
    const label = (TOOL_LABEL[liveCall.name] ?? liveCall.name).replace(/^Opened/, 'Opening').replace(/^Read /, 'Reading ').replace(/^Searched/, 'Searching');
    text = batch.length > 1 ? `Step ${Math.min(done + 1, batch.length)} of ${batch.length}: ${label.toLowerCase()}` : label;
  } else if (phase === 'thinking') text = 'Thinking';
  else if (phase === 'writing') text = 'Writing the answer';
  else if (batch.length && done === batch.length) text = `All ${batch.length} steps done · the model is reading the results`;
  else text = 'Waiting for the model';
  return (
    <div className="run-status" aria-hidden="true">
      <span className="run-seal"><svg width={18} height={18} viewBox="0 0 64 64" aria-hidden="true"><path d={SEAL_PATH} fill="currentColor" /></svg></span>
      <span>{text}</span>
      {batch.length > 1 && phase !== 'tool' && done < batch.length && <span className="muted">{done} of {batch.length} steps done</span>}
      {secs >= 5 && <span className="muted">{secs}s</span>}
    </div>
  );
}

/** The person's next message after turn `i`, if they have sent one. */
const replyAfter = (turns: Chat['turns'], i: number): string | undefined => {
  const next = turns.slice(i + 1).find((t) => t.role === 'user');
  return next?.role === 'user' ? next.text : undefined;
};

/**
 * True when a person's message is only their answers to the questions just above it, which the question card
 * already shows: every part of it answers one of those questions. Anything else they wrote keeps it on screen.
 */
const isAskReply = (turns: Chat['turns'], i: number): boolean => {
  const t = turns[i];
  if (t?.role !== 'user') return false;
  let j = i - 1;
  while (j >= 0 && turns[j].role === 'tool') j--;
  const prev = turns[j];
  if (prev?.role !== 'assistant') return false;
  const questions = prev.toolCalls.filter((c) => c.name === ASK_TOOL).flatMap(askQuestions);
  if (!questions.length) return false;
  return t.text.split('\n\n').every((b) => questions.some((q) => b.startsWith(`${q.question}\n→ `)));
};

const askQuestions = (call: ToolCall): AskQuestion[] => {
  const list = (call.input as { questions?: unknown } | null)?.questions;
  return Array.isArray(list) ? (list as AskQuestion[]).filter((q) => q && typeof q.question === 'string' && Array.isArray(q.options)) : [];
};

/**
 * Questions the assistant has put to the person. While they are open, each takes clicks on
 * its choices, words of the person's own, or both; the answers go back as an ordinary message,
 * so they are in the transcript and the audit log like anything else the person says.
 */
/** What the person answered to each question, read back out of the message their answers were sent as. */
function answersIn(text: string | undefined, questions: AskQuestion[]): (string[] | null)[] {
  const blocks = (text ?? '').split('\n\n');
  return questions.map((q) => {
    const block = blocks.find((b) => b.startsWith(`${q.question}\n→ `));
    return block ? block.slice(q.question.length + 3).split('; ') : null;
  });
}

/** Shown when the assistant paused at its step limit: the person decides whether it carries on. */
function LimitCard({ open, onAnswer }: { open: boolean; onAnswer(text: string): void }) {
  const [stopped, setStopped] = useState(false);
  if (!open || stopped) return <div className="note">The assistant paused here after a long run of steps.</div>;
  return (
    <div className="ask">
      <div className="ask-head">
        <Icon name="chat" size={15} />
        <strong>The assistant has paused</strong>
      </div>
      <div className="muted">
        It took many steps on this request and stopped to check with you before going further. It may not be finished.
        Keep going to let it pick up where it left off.
      </div>
      <div className="row end">
        <button onClick={() => setStopped(true)}>Stop here</button>
        <button className="primary" onClick={() => onAnswer('Please keep going from where you left off.')}>Keep going</button>
      </div>
    </div>
  );
}

function AskCard({ call, open, reply, onAnswer }: { call: ToolCall; open: boolean; reply?: string; onAnswer(text: string): void }) {
  const questions = askQuestions(call);
  const given = answersIn(reply, questions);
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [own, setOwn] = useState<Record<number, string>>({});
  const answerOf = (i: number) => [...(picked[i] ?? []), ...(own[i]?.trim() ? [own[i].trim()] : [])];
  const answered = questions.filter((_, i) => answerOf(i).length > 0).length;
  const pick = (i: number, label: string, several: boolean) =>
    setPicked((p) => {
      const now = p[i] ?? [];
      return { ...p, [i]: now.includes(label) ? now.filter((l) => l !== label) : several ? [...now, label] : [label] };
    });
  const submit = () =>
    onAnswer(questions.map((q, i) => `${q.question}\n→ ${answerOf(i).join('; ') || 'No preference. Use your judgment and tell me what you assumed.'}`).join('\n\n'));

  if (questions.length === 0) return null;
  return (
    <div className={`ask${open ? '' : ' closed'}`}>
      <div className="ask-head">
        <Icon name="chat" size={15} />
        <strong>{questions.length === 1 ? 'A question for you' : `${questions.length} questions for you`}</strong>
        {open && questions.length > 1 && <span className="muted small">{answered} of {questions.length} answered</span>}
      </div>
      {questions.map((q, i) => (
        <fieldset key={i} className="ask-q" disabled={!open}>
          <legend>{questions.length > 1 && <span className="ask-n">{i + 1}</span>}{plainTools(q.question)}</legend>
          {q.why && <div className="muted small">{plainTools(q.why)}</div>}
          {open ? (
            <>
              <div className="ask-options">
                {q.options.map((o) => {
                  const on = (picked[i] ?? []).includes(o.label);
                  return (
                    <button key={o.label} type="button" className={`ask-option${on ? ' on' : ''}`} aria-pressed={on} onClick={() => pick(i, o.label, Boolean(q.allow_several))}>
                      <span className="ask-label">{plainTools(o.label)}</span>
                      {o.description && <span className="ask-desc">{plainTools(o.description)}</span>}
                    </button>
                  );
                })}
              </div>
              <input
                className="ask-own" value={own[i] ?? ''} onChange={(e) => setOwn((s) => ({ ...s, [i]: e.target.value }))}
                placeholder={q.allow_several ? 'Choose any that apply, or answer in your own words' : 'Or answer in your own words'}
                aria-label={`Your own answer to: ${q.question}`}
              />
            </>
          ) : (
            // Once answered, the card is a record: what was offered, and what the person chose.
            <div className="ask-options listed">
              {q.options.map((o) => {
                const chosen = given[i]?.includes(o.label);
                return <span key={o.label} className={chosen ? 'ask-chosen' : 'muted small'}>{chosen && <SealCheck size={13} />}{plainTools(o.label)}</span>;
              })}
              {given[i]?.filter((a) => !q.options.some((o) => o.label === a)).map((a) => (
                <span key={a} className={a.startsWith('No preference.') ? 'muted small' : 'ask-chosen own'}>{a.startsWith('No preference.') ? 'Left to the assistant' : <><SealCheck size={13} />“{a}”</>}</span>
              ))}
            </div>
          )}
        </fieldset>
      ))}
      {open && (
        <div className="ask-foot">
          <span className="muted small">Questions you leave empty are left to the assistant's judgment. You can also just type a reply below.</span>
          <button className="primary" disabled={answered === 0} onClick={submit}>{answered < questions.length && answered > 0 ? (answered === 1 ? 'Send 1 answer' : `Send ${answered} answers`) : 'Send answers'}</button>
        </div>
      )}
    </div>
  );
}

/**
 * Where a message is written. The same box sits at the bottom of a new review and of a running
 * one: the text, then one row with "add files", the model that will answer, and send.
 */

/**
 * The model menu in the message box: the provider at the top (click it to switch), the models that
 * provider offers below, and how hard the model thinks at the bottom.
 */
function ModelMenu(props: {
  profiles: ModelProfile[]; profileId: string; modelId: string; offered: ProviderModels[];
  thinking: Thinking; visionModels?: Record<string, boolean>;
  onProfile(id: string, model: string): void; onThinking(level: Thinking): void;
}) {
  const [open, setOpen] = useState(false);
  const [choosingProvider, setChoosingProvider] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const picked = props.profiles.find((p) => p.id === props.profileId);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  useEffect(() => { if (!open) { setChoosingProvider(false); setQuery(''); } }, [open]);

  const modelsOf = (p: ModelProfile) => {
    const listed = props.offered.find((o) => o.profileId === p.id)?.models ?? [p.model];
    return p.id === props.profileId && props.modelId && !listed.includes(props.modelId) ? [props.modelId, ...listed] : listed;
  };
  const models = picked ? modelsOf(picked).filter((m) => m.toLowerCase().includes(query.trim().toLowerCase())) : [];
  // The slider runs from no thinking to the most this model does, with only the levels it takes in between.
  // The level chosen is kept as asked; a model without it shows the nearest one it has.
  const current = picked ? { ...picked, model: props.modelId || picked.model } : undefined;
  const stops = current ? thinkingStops(current) : [];
  const fitted = current ? fitThinking(current, props.thinking) : props.thinking;
  const at = Math.max(0, stops.findIndex((s) => s.level === fitted));
  const label = stops[at]?.label ?? 'Default';
  const fixed = stops.length < 2;

  return (
    <div className="model-menu-wrap" ref={box}>
      <button className="model-pick" aria-haspopup="dialog" aria-expanded={open} title="The model that answers the next message, and how hard it thinks" onClick={() => setOpen((o) => !o)}>
        <Icon name="ai" size={14} />
        <span className="model-pick-name">{props.modelId || picked?.model || 'Choose a model'}</span>
        <span className="model-pick-think">· {fitted === 'off' ? 'no thinking' : `thinking ${label.toLowerCase()}`}</span>
      </button>
      {open && (
        <div className="model-menu" role="dialog" aria-label="Model and thinking">
          <button className="mm-provider" aria-expanded={choosingProvider} onClick={() => setChoosingProvider((c) => !c)}>
            <span className="mm-provider-name">{picked?.name ?? 'Choose a provider'}</span>
            {picked && <span className="mm-row-note">{ACCESS_LABEL[accessOf(picked)].toLowerCase()}</span>}
            <span className={`mm-chevron${choosingProvider ? ' open' : ''}`}><Icon name="chevron" size={14} /></span>
          </button>
          <div className="mm-sep" />
          {choosingProvider ? (
            <div className="mm-list" role="group" aria-label="Provider">
              {props.profiles.map((p) => (
                <button
                  key={p.id} aria-current={p.id === props.profileId ? 'true' : undefined} className="mm-row"
                  onClick={() => { props.onProfile(p.id, p.id === props.profileId ? props.modelId || p.model : p.model); setChoosingProvider(false); }}
                >
                  <span className="mm-row-name">{p.name}</span>
                  <span className="mm-row-note">{ACCESS_LABEL[accessOf(p)].toLowerCase()}{missingKey(p) ? ' · needs its API key' : ''}</span>
                  {p.id === props.profileId && <span className="mm-check"><Icon name="check" size={14} /></span>}
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="mm-search">
                <Icon name="search" size={14} />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search models…" aria-label="Search models" autoFocus />
              </div>
              <div className="mm-list" role="group" aria-label="Model">
                {models.length === 0 && <div className="mm-empty">No model matches.</div>}
                {picked && models.map((m) => {
                  const current = m === (props.modelId || picked.model);
                  return (
                    <button key={m} aria-current={current ? 'true' : undefined} className="mm-row" onClick={() => { props.onProfile(picked.id, m); setOpen(false); }}>
                      <span className="mm-row-name">{m}</span>
                      {seesPictures({ ...picked, model: m }, props.visionModels) && <span className="badge keep-case mm-vision">Vision</span>}
                      {current && <span className="mm-check"><Icon name="check" size={14} /></span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <div className="mm-sep" />
          <div
            className="mm-think"
            title={fixed ? (fitted === 'off' ? 'This model does not think before answering.' : 'This model always thinks and takes no level.') : fitted === 'off'
              ? 'Answers sooner. Models that cannot stop thinking use their lowest setting instead.'
              : 'Thinks before answering: slower, better on hard questions. What it writes while thinking is kept with the answer and in the audit log.'}
          >
            <div className="mm-think-head"><span>Thinking</span><strong>{label}</strong></div>
            {!fixed && (
              <input
                type="range" min={0} max={stops.length - 1} step={1} value={at} aria-label="How hard the model thinks" aria-valuetext={label}
                // No fill at the bottom stop; otherwise up to the thumb's right edge.
                style={{ ['--fill' as string]: at === 0 ? '0px' : `calc(18px + (100% - 18px) * ${at / (stops.length - 1)})` }}
                onChange={(e) => props.onThinking(stops[Number(e.target.value)].level)}
              />
            )}
            {!fixed && stops.length > 2 && (
              <div className="mm-ticks" aria-hidden="true">
                <span>{stops[0].level === 'off' ? 'None' : stops[0].label}</span><span>{stops[stops.length - 1].label}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Messages waiting for the assistant to finish, oldest first, between the conversation and the box.
 * After a stop they stay put until sent on or removed, so a stop is never undone by the queue.
 */
function QueuedList({ queue, running, removable, onRemove, onResume }: { queue: QueuedMessage[]; running: boolean; removable: boolean; onRemove(id: string): void; onResume(): void }) {
  return (
    <section className="queued" aria-label="Queued messages">
      <header className="queued-head">
        <span>{running ? `Queued · sent when the answer is finished` : 'Queued · paused after you stopped the assistant'}</span>
        {!running && <button className="small" onClick={onResume}>Send now</button>}
      </header>
      <ol>
        {queue.map((m, i) => (
          <li key={m.id}>
            <span className="queued-n" aria-hidden="true">{i + 1}</span>
            <span className="queued-text">{m.text}</span>
            {removable && <button className="icon-btn ghost" aria-label="Remove from the queue" title="Remove from the queue" onClick={() => onRemove(m.id)}><Icon name="close" size={13} /></button>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Composer(props: {
  value: string; placeholder: string; running: boolean; autoFocus?: boolean;
  profiles: ModelProfile[]; profileId: string; modelId: string; offered: ProviderModels[]; attached: string[];
  onChange(text: string): void; onSend(): void; onStop(): void; onProfile(id: string, model: string): void; onAttach(): void; onDetach(name: string): void;
  openSettings(at: Section): void;
  thinking: Thinking; onThinking(level: Thinking): void; visionModels?: Record<string, boolean>;
}) {
  const picked = props.profiles.find((p) => p.id === props.profileId);
  const lines = Math.min(10, Math.max(2, props.value.split('\n').length));
  const canSend = props.value.trim() !== '' && Boolean(picked);
  return (
    <div className="composer">
      <div className="composer-box">
        <textarea
          rows={lines} value={props.value} placeholder={props.placeholder} autoFocus={props.autoFocus} aria-label="Message to the assistant"
          onChange={(e) => props.onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (canSend) props.onSend();
            }
          }}
        />
        {props.attached.length > 0 && (
          <div className="chips">
            {props.attached.map((name) => (
              <span key={name} className="chip">
                <Icon name="file" size={13} /> {name}
                <button className="chip-x" aria-label={`Do not mention ${name}`} onClick={() => props.onDetach(name)}>×</button>
              </span>
            ))}
          </div>
        )}
        <div className="composer-bar">
          <button className="icon-btn" title="Add files from this computer. They stay on this computer." aria-label="Add files from this computer" onClick={props.onAttach}>
            <Icon name="plus" size={16} />
          </button>
          <ModelMenu
            profiles={props.profiles} profileId={props.profileId} modelId={props.modelId} offered={props.offered}
            thinking={props.thinking} visionModels={props.visionModels} onProfile={props.onProfile} onThinking={props.onThinking}
          />
          {picked && <AccessMark access={accessOf(picked)} />}
          <span className="grow" />
          {props.running && <button className="send stop" aria-label="Stop the assistant" title="Stop the assistant" onClick={props.onStop}><span /></button>}
          {(!props.running || canSend) && (
            <button
              className="send primary" aria-label={props.running ? 'Queue message' : 'Send message'} disabled={!canSend} onClick={props.onSend}
              title={props.running ? 'Queue (Enter): it goes out when the assistant has finished' : 'Send (Enter)'}
            ><Icon name="arrow" size={16} /></button>
          )}
        </div>
      </div>
      {picked && missingKey(picked) ? (
        <div className="composer-note warn">
          {picked.name} has no API key saved on this computer, so it cannot answer yet.{' '}
          <button className="link" onClick={() => props.openSettings('AI models')}>Add the key</button>
        </div>
      ) : picked && (
        <div className="composer-note">
          {accessOf(picked) === 'private'
            ? `${picked.name} runs on hardware you control. What the assistant reads stays there.`
            : `What the assistant reads, and any picture it looks at, is sent to ${picked.name}. Each call is logged; the audit log shows which documents went where.`}
        </div>
      )}
    </div>
  );
}

const STARTERS = [
  'List every document in this project with a one-line description of each.',
  'Find clauses about renewal or termination and record a finding for each, with citations.',
  'Build a timeline of the dated events in these documents, citing the page for each.',
  'Flag anything that is inconsistent between documents: amounts, dates, names or signatures.',
];

/**
 * What has been said so far. Kept apart and remembered so that typing a message, or the assistant's
 * answer arriving piece by piece, does not redraw every earlier step: a long session has hundreds.
 */
/** What the model wrote while thinking: closed until the reader opens it. While it is still thinking, the last line shows. */
function Reasoning({ text, live }: { text: string; live?: boolean }) {
  const last = live ? text.trim().split('\n').filter(Boolean).pop() ?? '' : '';
  return (
    <details className={`reasoning${live ? ' live' : ''}`}>
      <summary>
        <span className="reasoning-label">{live ? 'Thinking…' : 'Thinking'}</span>
        {last && <span className="reasoning-peek">{last}</span>}
      </summary>
      <div className="reasoning-body">{text.trim()}</div>
    </details>
  );
}

const Turns = memo(function Turns({ turns, results, members, readOnly, theirs, isRunning, liveCallId, onAnswer, onOpen }: {
  turns: Chat['turns']; results: Map<string, ToolResult>; members: { id: string; name: string }[]; readOnly: boolean; theirs: boolean;
  isRunning: boolean; liveCallId: string | null; onAnswer(text: string): void; onOpen(evidenceId: string): void;
}) {
  const member = (id: string) => members.find((m) => m.id === id)?.name ?? 'Unknown';
  return (
    <>
    {turns.map((t, i) => {
      if (t.role === 'user') {
        if (isAskReply(turns, i)) return null;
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
            {t.reasoning && <Reasoning text={t.reasoning} />}
            {t.text && <Markdown text={plainTools(t.text)} />}
            {t.toolCalls.map((c) => c.name === ASK_TOOL && results.get(c.id) && !results.get(c.id)!.isError
              ? <AskCard key={c.id} call={c} open={!readOnly && !theirs && !isRunning && i === turns.length - 2} reply={replyAfter(turns, i)} onAnswer={onAnswer} />
              : <ToolRow key={c.id} call={c} result={results.get(c.id)} running={isRunning && liveCallId === c.id} onOpen={onOpen} />)}
            {t.limitReached
              ? <LimitCard open={!readOnly && !theirs && !isRunning && i === turns.length - 1} onAnswer={onAnswer} />
              : t.note && <div className="note">{t.note}</div>}
          </div>
        );
      }
      return null;
    })}
    </>
  );
});

/** How often the answer being written is redrawn. */
const STREAM_REDRAW_MS = 120;

export function ReviewTab({ ctx, project, readOnly, openSettings, goSources, open, openDocument }: {
  ctx: Ctx; project: Project; readOnly: boolean; openSettings(at: Section): void; goSources(): void; openDocument(evidenceId: string): void;
  /** A review to show, from a search result, or a new one with a request already written in. */
  open?: { chatId?: string; draft?: string; n: number } | null;
}) {
  const profiles = ctx.state.settings.modelProfiles;
  const { notify } = ctx;
  const [chats, setChats] = useState<ChatMeta[]>([]);
  const [chatId, setChatId] = useState<string | null>(open?.chatId ?? null);
  const [chat, setChat] = useState<Chat | null>(null);
  // Start on the default model, unless it is the built-in Claude profile that was never given a key.
  const usable = (id: string | null | undefined) => profiles.find((p) => p.id === id && usableModel(p));
  const [profileId, setProfileId] = useState(
    (usable(ctx.state.settings.defaultModelProfileId) ?? profiles.find((p) => usable(p.id)) ?? profiles[0])?.id ?? '',
  );
  const picked = profiles.find((p) => p.id === profileId);
  // Which of the provider's models answers; the profile's own unless another was picked.
  const [modelId, setModelId] = useState(picked?.model ?? '');
  const [offered, setOffered] = useState<ProviderModels[]>([]);
  const profileKey = profiles.map((p) => `${p.id}:${p.model}:${p.hasKey}`).join(',');
  useEffect(() => {
    let live = true;
    void api.listProviderModels().then((list) => { if (live) setOffered(list); }).catch(warnFailed('listProviderModels'));
    return () => { live = false; };
  }, [profileKey]);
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
    void api.notifyTyping(project.id, id).catch(warnFailed('notifyTyping'));
  };
  const [draft, setDraft] = useState('');
  const [running, setRunning] = useState<Set<string>>(new Set());
  /** Messages waiting to go out in each session, sent while its assistant was answering. */
  const [queued, setQueued] = useState<Map<string, QueuedMessage[]>>(new Map());
  const [streamText, setStreamText] = useState('');
  const [streamReasoning, setStreamReasoning] = useState('');
  const pendingText = useRef('');
  const pendingReasoning = useRef('');
  const frame = useRef<number | null>(null);
  const [liveCall, setLiveCall] = useState<ToolCall | null>(null);
  /** Results of steps that finished in the batch still running, before that batch is saved with the chat. */
  const [liveResults, setLiveResults] = useState<Map<string, ToolResult>>(() => new Map());
  /** When the assistant last did something visible, so the status line can say how long it has been waiting. */
  const [since, setSince] = useState(() => Date.now());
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

  const loadChat = useCallback(async (id: string) => {
    try {
      const c = await api.getChat(id);
      if (chatIdRef.current === id) setChat(c);
    } catch (err) {
      notify(errorText(err));
    }
  }, [notify]);

  useEffect(() => { void loadChats(); }, [loadChats]);
  // The list is shown from what this computer has; when a newer one has been fetched, show that.
  useEffect(() => onProjectChanged(project.id, ['chats'], () => void loadChats()), [project.id, loadChats]);
  useEffect(() => {
    if (open?.draft) { setComposing(true); setDraft(open.draft); return; }
    if (!open?.chatId) return;
    setChatId(open.chatId);
    setComposing(false);
  }, [open]);
  useEffect(() => {
    setChat(null);
    setStreamText('');
    setStreamReasoning('');
    setLiveCall(null);
    setLiveResults(new Map());
    if (chatId) {
      void loadChat(chatId);
      void api.listQueued(chatId).then((q) => setQueued((m) => new Map(m).set(chatId, q)), () => {});
    }
  }, [chatId, loadChat]);

  useEffect(() => onAgentEvent((ev) => {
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
        setLiveCall(null);
        setChat((c) => (c && c.id === ev.chatId && !(c.turns.at(-1)?.role === 'user' && (c.turns.at(-1) as { text?: string }).text === ev.text)
          ? { ...c, turns: [...c.turns, { role: 'user', text: ev.text, by: ev.by, at: new Date().toISOString() }] } : c));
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
    if (ev.type === 'text' || ev.type === 'reasoning') {
      // Text arrives in many small pieces. Each redraw re-reads the whole answer so far as Markdown,
      // so it is redrawn a few times a second: often enough to read as it comes, and seldom enough
      // that a long answer does not make the message box slow to type in. Thinking comes the same way.
      if (ev.type === 'text') pendingText.current += ev.delta;
      else pendingReasoning.current += ev.delta;
      frame.current ??= window.setTimeout(() => {
        frame.current = null;
        const more = pendingText.current, thought = pendingReasoning.current;
        pendingText.current = '';
        pendingReasoning.current = '';
        if (more) setStreamText((t) => t + more);
        if (thought) setStreamReasoning((t) => t + thought);
      }, STREAM_REDRAW_MS);
    }
    else if (ev.type === 'tool_start') { setLiveCall(ev.call); setSince(Date.now()); }
    else if (ev.type === 'tool_end') {
      setLiveCall(null);
      setSince(Date.now());
      setLiveResults((m) => new Map(m).set(ev.result.id, ev.result));
    }
    else {
      setSince(Date.now());
      setLiveResults(new Map());
      pendingText.current = '';
      pendingReasoning.current = '';
      setStreamText('');
      setStreamReasoning('');
      setLiveCall(null);
      void loadChat(ev.chatId);
    }
  }), [notify, loadChat, loadChats]);

  // Follow the answer as it comes in only while the reader is at the bottom; once they scroll up to
  // read, stay put and offer a button back down, which says so when something new has arrived.
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(false);
  const following = useRef(true);
  // Off-screen turns are laid out lazily (content-visibility), so the height keeps growing for a few frames after
  // the first jump. Keep pinning to the bottom until it stops changing.
  const settle = useRef(0);
  const pin = () => {
    cancelAnimationFrame(settle.current);
    let last = -1, still = 0, frames = 0;
    const step = () => {
      const el = scroller.current;
      if (!el || !following.current) return;
      el.scrollTop = el.scrollHeight;
      still = el.scrollHeight === last ? still + 1 : 0;
      last = el.scrollHeight;
      if (still < 3 && ++frames < 60) settle.current = requestAnimationFrame(step);
    };
    settle.current = requestAnimationFrame(step);
  };
  const toBottom = (smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else pin();
  };
  const onTranscriptScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    following.current = bottom;
    setAtBottom(bottom);
    if (bottom) setUnseen(false);
  };
  // A session opens at its latest message, and comes back to it whenever the window regains focus.
  useEffect(() => { toBottom(); }, [chatId]);
  useEffect(() => {
    const onFocus = () => toBottom();
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener('focus', onFocus); cancelAnimationFrame(settle.current); };
  }, []);
  useEffect(() => {
    if (following.current) pin();
    else setUnseen(true);
  }, [chat, streamText, streamReasoning, liveCall]);

  const results = useMemo(() => {
    const map = new Map<string, ToolResult>();
    for (const r of liveResults.values()) map.set(r.id, r);
    for (const t of chat?.turns ?? []) if (t.role === 'tool') for (const r of t.results) map.set(r.id, r);
    return map;
  }, [chat, liveResults]);

  const isRunning = chatId !== null && running.has(chatId);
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
    attached.length === 0 ? text : `${text}\n\nI have just added ${attached.length === 1 ? 'this file' : 'these files'} to the project's uploaded files: ${attached.join(', ')}`;

  // Remembered on this computer, for every review.
  const [thinking, setThinking] = useState<Thinking>(() => {
    try {
      const saved = localStorage.getItem('citeseal:thinking');
      return THINKING_ORDER.includes(saved as Thinking) ? (saved as Thinking) : 'high';
    } catch { return 'high'; }
  });
  const changeThinking = (level: Thinking) => {
    setThinking(level);
    try { localStorage.setItem('citeseal:thinking', level); } catch { /* not remembered */ }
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
    following.current = true;
    try {
      // While the assistant is answering, the message waits its turn in the queue instead.
      await api.sendMessage(id, text, { thinking });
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
  const chatProfile = chat ? profileOf(chat.modelProfileId) : undefined;
  // Opening a review shows the model it is set to answer with.
  const openModel = chat && !composing ? chat.modelProfileId : null;
  const openModelId = chat && !composing ? (chat.modelId ?? profiles.find((p) => p.id === chat.modelProfileId)?.model ?? '') : null;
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
  const sharedChat = chat !== null && Boolean(chats.find((c) => c.id === chat.id)?.shared || (chat as Chat & { shared?: boolean }).shared);
  const theirs = startedByOther && !sharedChat;
  // While a shared session is on screen, this app watches its queue, and runs a waiting message no one else has.
  const watchId = sharedChat && chat ? chat.id : null;
  useEffect(() => {
    if (!watchId) return;
    void api.watchChat(watchId, true).catch(() => {});
    return () => { void api.watchChat(watchId, false).catch(() => {}); };
  }, [watchId]);

  if (profiles.length === 0 && chats.length === 0) {
    return (
      <Empty icon="ai" title="Connect an AI model first" action={!readOnly && <button className="primary" onClick={() => openSettings('AI models')}>Connect an AI model</button>}>
        The assistant needs an AI model to read your documents. Connecting one takes about a minute.
      </Empty>
    );
  }
  if (project.sources.length === 0 && chats.length === 0) {
    return (
      <Empty icon="folder" title="Choose the folder to review" action={!readOnly && <button className="primary" onClick={goSources}>Add a folder</button>}>
        This project has no folder yet, so the assistant has nothing to read.
      </Empty>
    );
  }
  const showStart = !readOnly && (composing || chats.length === 0);

  return (
    <div className="review">
      <div className="chat-list">
        {!readOnly && (
          <button className={`new-review${showStart ? ' active' : ''}`} onClick={() => { setComposing(true); setDraft(''); }}>
            <Icon name="plus" size={14} /> New session
          </button>
        )}
        {chats.map((c) => (
          <button key={c.id} className={`nav-item${!showStart && c.id === chatId ? ' active' : ''}`} onClick={() => { setComposing(false); setChatId(c.id); }}>
            <span className="nav-title">{running.has(c.id) && c.createdBy !== meId ? '● ' : ''}{c.title}</span>
            <span className="nav-sub nav-sub-line" title={modelName(c)}>
              {ctx.state.sync.signedIn && c.createdBy !== meId ? `${member(c.createdBy)} · ` : ''}{modelName(c)}
            </span>
            <span className="nav-sub">{fmtDate(c.createdAt)}</span>
          </button>
        ))}
        {chats.length === 0 && <div className="muted pad small">Sessions you start appear here.</div>}
      </div>

      <div className="chat">
        {showStart ? (
          <>
            <div className="transcript empty">
              <div className="start">
                <h2 className="display">What should the assistant look for?</h2>
                <p className="muted">
                  It can browse {project.sources.length === 1 ? 'the project folder' : `the ${project.sources.length} project folders`}, open
                  documents, quote them and label them. It cannot write to, change or delete anything in them.
                </p>
                <div className="starters">
                  {STARTERS.map((s) => <button key={s} onClick={() => setDraft(s)}>{s}</button>)}
                </div>
              </div>
            </div>
            <Composer
              autoFocus value={draft} placeholder="Describe what to find, or ask a question about the documents…" running={false}
              profiles={profiles} profileId={profileId} modelId={modelId} offered={offered} attached={attached}
              onChange={setDraft} onSend={() => void begin()} onStop={() => {}} onProfile={(id, model) => void changeModel(id, model)}
              onAttach={() => void attach()} onDetach={(n) => setAttached((a) => a.filter((x) => x !== n))} openSettings={openSettings}
              thinking={thinking} onThinking={changeThinking} visionModels={ctx.state.settings.visionModels}
            />
          </>
        ) : !chat ? (
          <Empty icon="chat" title={chats.length === 0 ? 'No sessions yet' : 'Pick a session'}>
            {chats.length === 0 ? 'A session is a conversation with the assistant about this project\'s documents.' : 'Choose one on the left to read it, or start a new one.'}
          </Empty>
        ) : (
          <>
            <div className="chat-head">
              <strong>{chat.title}</strong>
              {/* The model that answers is shown in the message box, so the heading carries only what that does not. */}
              {startedByOther && <span className="muted">{member(chat.createdBy)}</span>}
              {sharedChat && <span className="badge keep-case" title="The project's owners and reviewers can send in this session, one turn at a time">Shared</span>}
              {ctx.state.sync.signedIn && !startedByOther && !readOnly && (
                <button
                  className="small" disabled={isRunning}
                  title={sharedChat
                    ? 'Make this session yours alone again. Everything said in it so far stays.'
                    : 'Let the project\'s owners and reviewers send in this session. They get its model, API key and cloud sign-ins, encrypted so viewers cannot read them.'}
                  onClick={() => void ctx.act(async () => {
                    await api.setChatShared(chat.id, !sharedChat);
                    await loadChats();
                    void loadChat(chat.id);
                  })}
                >{sharedChat ? 'Stop sharing' : 'Share with reviewers'}</button>
              )}
              <button
                className="chat-export small" disabled={isRunning || chat.turns.length === 0}
                title="Save this session as a PDF: your messages, the replies and every step the assistant took"
                onClick={() => void ctx.act(async () => {
                  const saved = await api.exportChat(chat.id);
                  if (saved) ctx.notify(`Session saved as ${saved.file.split(/[\\/]/).pop()}. Its fingerprint (SHA-256 ${saved.sha256}) is in the audit log.`, 'info');
                })}
              >
                Export session
              </button>
            </div>
            <div className="transcript-wrap">
            <div className="transcript" ref={scroller} onScroll={onTranscriptScroll}>
              {chat.turns.length === 0 && (
                <div className="muted pad">
                  Ask a question about the documents, or describe what to look for. For example: “List the agreements in
                  this folder and flag any with auto-renewal clauses.”
                </div>
              )}
              <Turns
                turns={chat.turns} results={results} members={ctx.state.workspace.members} readOnly={readOnly} theirs={theirs}
                isRunning={isRunning} liveCallId={liveCall?.id ?? null} onAnswer={onAnswer} onOpen={onOpen}
              />
              {isRunning && (
                <div className="turn assistant live">
                  {streamReasoning && <Reasoning text={streamReasoning} live={!streamText} />}
                  {streamText && <Markdown text={plainTools(streamText)} />}
                  {liveCall && !results.has(liveCall.id) && <ToolRow call={liveCall} running />}
                </div>
              )}
              {isRunning && (
                <RunStatus
                  turns={chat.turns} results={results} liveCall={liveCall} since={since}
                  phase={liveCall ? 'tool' : streamText ? 'writing' : streamReasoning ? 'thinking' : 'waiting'}
                />
              )}
            </div>
            {!atBottom && (
              <button className={`to-latest${unseen ? ' unseen' : ''}`} onClick={() => toBottom(true)} aria-label={unseen ? 'New messages: jump to the latest' : 'Jump to the latest message'}>
                <Icon name="arrow" size={14} />
                {unseen && <span>New messages</span>}
              </button>
            )}
            </div>
            {/* Said aloud by a screen reader: the answer itself streams in too fast to be read out as it comes. */}
            <div className="sr-only" role="status">
              {isRunning ? 'The assistant is working.' : waitingOnYou ? 'The assistant has questions for you.' : chat.turns.length > 0 ? 'The assistant has answered.' : ''}
            </div>
            {typing && typing.chatId === chat.id && <div className="typing">{member(typing.by)} is typing…</div>}
            {theirs && (
              <div className="composer-locked muted">
                {member(chat.createdBy)} started this session, so only they can add to it. Start your own with “New session”.
                {isRunning && ' You are watching their assistant answer live.'}
              </div>
            )}
            {!readOnly && !theirs && (queued.get(chat.id)?.length ?? 0) > 0 && (
              <QueuedList
                queue={queued.get(chat.id)!} running={isRunning} removable={!sharedChat}
                onRemove={(id) => void api.removeQueued(chat.id, id).catch((err) => notify(errorText(err)))}
                onResume={() => void api.resumeQueue(chat.id).catch((err) => notify(errorText(err)))}
              />
            )}
            {!readOnly && !theirs && (
              <Composer
                value={draft} placeholder={project.sources.length === 0 ? 'Add a folder under Sources first, or add files with +.' : 'Ask a follow-up…'} running={isRunning}
                profiles={profiles} profileId={profileId} modelId={modelId} offered={offered} attached={attached}
                onChange={(text) => { setDraft(text); reportTyping(chatId); }} onSend={() => void send()} onStop={() => chatId && void api.cancelRun(chatId)}
                onProfile={(id, model) => void changeModel(id, model)} onAttach={() => void attach()} onDetach={(n) => setAttached((a) => a.filter((x) => x !== n))}
                openSettings={openSettings} thinking={thinking} onThinking={changeThinking} visionModels={ctx.state.settings.visionModels}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
