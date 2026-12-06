import { memo, useState } from 'react';
import {
  ASK_TOOL,
  type AskQuestion,
  type Chat,
  DELEGATE_TOOL,
  HELPER_ASK_TOOL,
  HELPER_GO_ON,
  type HelperStatus,
  type ToolCall,
  type ToolResult,
} from '../../shared/types';
import { plainTools, TOOL_LABEL } from '../../shared/toolLabels';
import { SEAL_PATH } from '../../shared/brand';
import { api } from './api';
import { count, Icon, Markdown, SealCheck, SealTrace, useNow, warnFailed } from './ui';
import { Mentions } from './Mention';

// What has been said in a session, as it is drawn: the person's messages, the assistant's answers,
// each step it took, and the questions it put to the person.

/** A finished step's parsed JSON head: the first line for paged reads, the whole content otherwise; null if failed or unparsable. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool's result has its own shape, read by the caller
function parseHead(call: ToolCall, result?: ToolResult): any {
  if (!result || result.isError) return null;
  try {
    return JSON.parse(
      ['open_document', 'read_pages'].includes(call.name) ? result.content.split('\n')[0] : result.content,
    );
  } catch {
    return null;
  }
}

export function toolSummary(call: ToolCall, result?: ToolResult): string {
  const input = (call.input ?? {}) as Record<string, unknown>;
  if (call.name === DELEGATE_TOOL && typeof input.title === 'string') return input.title;
  if (call.name === 'record_finding' && typeof input.title === 'string') return input.title;
  if (call.name === 'add_person' && typeof input.name === 'string') return input.name;
  if (call.name === 'add_person_names' && Array.isArray(input.names)) return input.names.join(', ');
  if (/^(amend_chronology_event|amend_person|withdraw_entry)$/.test(call.name) && typeof input.reason === 'string')
    return input.reason;
  if (call.name === 'add_to_chronology' && typeof input.statement === 'string')
    return typeof input.date === 'string' ? `${input.date} · ${input.statement}` : input.statement;
  if (typeof input.query === 'string') return `“${input.query.replace(/^"(.*)"$/s, '$1')}”`;
  // A run of highlights otherwise reads as the same line over and over; the words marked tell them apart.
  if (call.name === 'highlight_passage' && typeof input.quote === 'string')
    return `“${input.quote.replace(/\s+/g, ' ').trim()}”${typeof input.page === 'number' ? ` · page ${input.page}` : ''}`;
  const head = parseHead(call, result);
  if (head === null) return '';
  if (call.name === 'open_document' || call.name === 'read_pages') {
    const h = head as { name: string; unit: string; returned: string; total: number };
    const [from, to] = String(h.returned).split('-');
    const which = to && to !== from ? `${h.unit}s ${from}–${to}` : `${h.unit} ${from}`;
    return `${h.name} · ${which} of ${h.total}`;
  }
  if (['inspect_metadata', 'extract_facts', 'view_image', 'video_overview'].includes(call.name))
    return (head as { name: string }).name;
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

/** A length of time as a reader takes it in: tenths under ten seconds, whole seconds under a minute, then minutes. */
export function duration(ms: number): string {
  if (ms < 10_000) return `${(Math.max(ms, 100) / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export const ToolRow = memo(function ToolRow({
  call,
  result,
  running,
  onOpen,
}: {
  call: ToolCall;
  result?: ToolResult;
  running: boolean;
  onOpen?(evidenceId: string): void;
}) {
  const status = result ? (result.isError ? 'error' : 'ok') : running ? 'running' : 'pending';
  const summary = toolSummary(call, result);
  const opened = onOpen ? documentOf(call, result) : null;
  // A document the assistant saved: open it here, and for a folder on this computer, show the file.
  const saved =
    opened && (call.name === 'save_document' || call.name === 'save_spreadsheet')
      ? { evidenceId: opened.evidenceId, local: result!.content.includes('"on_this_computer": true') }
      : null;
  return (
    <details className={`tool ${status}`}>
      <summary>
        <span className="tool-dot" />
        <span className="tool-name">{TOOL_LABEL[call.name] ?? call.name}</span>
        <span className="tool-sum">
          {opened && summary.startsWith(opened.name) ? (
            <>
              <button
                className="doc-link"
                title="Open the document"
                onClick={(e) => {
                  e.preventDefault();
                  onOpen!(opened.evidenceId);
                }}
              >
                {opened.name}
              </button>
              {summary.slice(opened.name.length)}
            </>
          ) : (
            summary
          )}
        </span>
        {saved && (
          <span className="tool-actions">
            <button
              className="small"
              title="Open the document in the app"
              onClick={(e) => {
                e.preventDefault();
                onOpen!(saved.evidenceId);
              }}
            >
              Open
            </button>
            {saved.local && (
              <button
                className="small"
                title="Show the file in its folder"
                onClick={(e) => {
                  e.preventDefault();
                  void api.showSavedFile(saved.evidenceId).catch(warnFailed('showSavedFile'));
                }}
              >
                Show in folder
              </button>
            )}
          </span>
        )}
        {status === 'error' &&
          (result?.withheld ? (
            <span className="tool-flag" title={withheldTitle(result.withheld)}>
              not sent · refused by the provider
            </span>
          ) : (
            <span className="tool-flag">failed</span>
          ))}
        {result?.withheld?.readBy && (
          <span className="tool-flag" title={withheldTitle(result.withheld)}>
            read by {result.withheld.readBy} instead
          </span>
        )}
        {status === 'running' && <span className="tool-flag">running…</span>}
        {result?.ms !== undefined && (
          <span
            className="tool-flag tool-time"
            title={result.startedAt ? `Started ${new Date(result.startedAt).toLocaleTimeString()}` : undefined}
          >
            {duration(result.ms)}
          </span>
        )}
      </summary>
      <div className="tool-detail">
        <div className="label">Input</div>
        <pre>{JSON.stringify(call.input, null, 2)}</pre>
        {result && (
          <>
            <div className="label">
              {result.isError ? 'Error returned to the model' : 'Result returned to the model'}
            </div>
            <pre>
              {(result.contentChars ?? result.content.length) > 4000
                ? `${result.content.slice(0, 4000)}\n… (${(result.contentChars ?? result.content.length) - 4000} more characters)`
                : result.content}
            </pre>
          </>
        )}
      </div>
    </details>
  );
});

/** A step a helper is taking, as the status line says it: "reading pages", "searching files". */
const doingLabel = (call: ToolCall) =>
  (TOOL_LABEL[call.name] ?? call.name)
    .replace(/^Opened/, 'Opening')
    .replace(/^Read /, 'Reading ')
    .replace(/^Searched/, 'Searching')
    .replace(/^Listed/, 'Listing')
    .replace(/^Looked/, 'Looking')
    .replace(/^Recorded/, 'Recording')
    .replace(/^Highlighted/, 'Highlighting')
    .toLowerCase();

/** Why a step failed, in a line: what the tool said, without the note to the model that may follow it. */
function whyFailed(content: string): string {
  const said = content.split(/\n\n\[From the application\.\]/)[0].trim();
  const line = said.split('\n')[0];
  return line.length > 240 ? `${line.slice(0, 240)}…` : line || 'The tool gave no reason.';
}

/** What a step under way is about, from what it was asked: a file's name, the words looked for. */
function askedAbout(call: ToolCall): string {
  const i = (call.input ?? {}) as Record<string, unknown>;
  const file = typeof i.file_id === 'string' ? i.file_id : typeof i.folder_id === 'string' ? i.folder_id : '';
  // A path reads by its last part; a provider's opaque id ("id:vZ2I…") says nothing, so it is left out.
  if (file) return file.includes('/') ? (file.split('/').filter(Boolean).pop() ?? file) : '';
  if (typeof i.query === 'string') return `“${i.query}”`;
  if (typeof i.title === 'string') return i.title;
  return '';
}

/** A length of time as the status line gives it: "42s", "3:07", "1 h 12 min". Seconds tick, so work shows as alive. */
export function span(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const mins = Math.floor(secs / 60);
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

const OUTCOME: Record<string, string> = {
  limit: 'stopped at its step limit',
  stopped: 'stopped',
  failed: 'failed',
  refused: "refused by the model's provider",
};

/** What a step whose result was withheld from the model says when pointed at. */
function withheldTitle(w: { profile: string; code: string; readBy?: string }): string {
  return w.readBy
    ? `${w.profile}'s content filter refused this text (${w.code}). The project's backup reader, ${w.readBy}, read it instead, and the model was given its report.`
    : `${w.profile}'s content filter refused this text (${w.code}), so the model was not sent it and went on without it. Another model, from another provider, can read it.`;
}

/** A question a helper put to the reviewer, with a box to answer it in. */
function HelperQuestion({ chatId, status }: { chatId: string; status: HelperStatus }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const q = status.question!;
  const send = async (reply = text) => {
    if (!reply.trim()) return;
    setSending(true);
    try {
      await api.answerHelper(chatId, q.id, reply);
    } catch (err) {
      warnFailed('answerHelper')(err);
      setSending(false);
    }
  };
  // At its step limit: whether it may go on is a yes or a no, not something to write.
  if (q.goOn)
    return (
      <div className="helper-question">
        <div className="label">The helper reached its step limit</div>
        <Markdown text={q.text} />
        <div className="row">
          <button className="primary small" disabled={sending} onClick={() => void send(HELPER_GO_ON)}>
            Let it go on
          </button>
          <button className="small" disabled={sending} onClick={() => void send('stop')}>
            Have it report now
          </button>
        </div>
      </div>
    );
  return (
    <div className="helper-question">
      <div className="label">The helper asks you (the assistant could not answer)</div>
      <Markdown text={q.text} />
      <textarea
        value={text}
        rows={2}
        placeholder="Your answer"
        aria-label={`Answer the helper working on ${status.title}`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <div className="row">
        <button className="primary small" disabled={sending || !text.trim()} onClick={() => void send()}>
          Send to the helper
        </button>
      </div>
    </div>
  );
}

/**
 * A task the assistant handed to a helper: its title, and while it works, how far it has got and what it is
 * doing; a question it is waiting on; once done, how many steps it took. Opened: the brief, each step the helper
 * took, the questions it asked and their answers, and its report.
 */
export const HelperRow = memo(function HelperRow({
  chatId,
  call,
  result,
  status,
  readOnly,
  onOpen,
}: {
  chatId: string;
  call: ToolCall;
  result?: ToolResult;
  status?: HelperStatus;
  readOnly: boolean;
  onOpen?(evidenceId: string): void;
}) {
  const input = (call.input ?? {}) as { title?: string; task?: string };
  const run = result?.delegated;
  // Queued only when the engine says so: a status that has not reached this screen is not a helper waiting its turn.
  const state = result
    ? result.isError
      ? 'error'
      : 'ok'
    : status?.queued
      ? 'awaiting'
      : status
        ? 'running'
        : 'pending';
  const steps = run ? run.turns.filter((t) => t.role === 'assistant').length : (status?.steps ?? 0);
  const now = useNow(state === 'running');
  const since = (iso?: string) => (iso ? span(now - Date.parse(iso)) : '');
  let flag = '';
  let title: string | undefined;
  if (run) {
    const took = run.startedAt && run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.startedAt) : NaN;
    flag = [
      count(steps, 'step', 'steps'),
      Number.isFinite(took) ? span(took).replace(/^(\d+):\d\d$/, '$1 min') : '',
      OUTCOME[run.outcome] ?? '',
    ]
      .filter(Boolean)
      .join(' · ');
  } else if (status?.question?.to === 'reviewer') flag = 'waiting for your answer';
  else if (status?.question) flag = 'asking the assistant';
  else if (status?.queued) flag = 'queued · starts when a helper is free';
  else if (status) {
    // What it is doing, and for how long: a model that takes minutes to answer then reads as slow, not stuck. The
    // step's number is its place in the list of steps below, and its clock the one shown there.
    const list = status.taken ?? [];
    const at = status.doing ? list.findIndex((s) => s.call.id === status.doing!.id) : -1;
    const step = at >= 0 ? list[at] : null;
    const subject = status.doing ? (step?.about ?? askedAbout(status.doing)) : '';
    const doing = status.doing ? `${doingLabel(status.doing)}${subject ? ` ${subject}` : ''}` : 'waiting on the model';
    const clock = step?.at ?? status.stepSince;
    flag =
      list.length === 0
        ? // From an engine that does not report its steps: the model's turns are all there is to count.
          `step ${status.steps + (status.doing ? 0 : 1)} · ${doing}${clock ? ` ${since(clock)}` : ''}`
        : `${at >= 0 ? `step ${at + 1} of ${list.length}` : `${count(list.length, 'step', 'steps')} done`} · ${doing}${clock ? ` · ${since(clock)}` : ''}`;
    if (status.startedAt) title = `Working on this for ${since(status.startedAt)}`;
  }
  // Each step the helper took, with what it returned: from its history once it has finished, and while it works, from
  // the steps it reports as it goes, the one under way marked with how long it has taken.
  const done = new Map<string, ToolResult>();
  const live = !run && status?.taken ? status.taken : null;
  for (const t of run?.turns ?? []) if (t.role === 'tool') for (const r of t.results) done.set(r.id, r);
  for (const s of live ?? [])
    if (s.result)
      done.set(s.call.id, {
        id: s.call.id,
        name: s.call.name,
        content: s.result.content,
        isError: s.result.isError,
        ...(s.result.withheld ? { withheld: s.result.withheld } : {}),
      });
  const taken = live
    ? live.map((s) => s.call)
    : (run?.turns ?? []).flatMap((t) => (t.role === 'assistant' ? t.toolCalls : []));
  const startedAt = new Map((live ?? []).map((s) => [s.call.id, s.at]));
  const aboutById = new Map((live ?? []).filter((s) => s.about).map((s) => [s.call.id, s.about!]));
  // Of the steps not started, the first is next; the rest wait behind it.
  const firstWaiting = live?.find((s) => !s.result && s.call.id !== status?.doing?.id)?.call.id;
  return (
    <>
      <details className={`tool helper ${state}`}>
        <summary>
          <span className="tool-dot" />
          <span className="tool-name">{TOOL_LABEL[call.name] ?? call.name}</span>
          <span className="tool-sum">{input.title ?? ''}</span>
          {flag && (
            <span className={`tool-flag${state === 'running' ? ' live' : ''}`} title={title}>
              {flag}
            </span>
          )}
        </summary>
        <div className="tool-detail">
          <div className="label">Brief</div>
          <pre>{input.task ?? JSON.stringify(call.input, null, 2)}</pre>
          {live && taken.length === 0 && (
            <>
              <div className="label">What the helper is doing</div>
              <p className="muted small">Reading its brief and deciding where to start.</p>
            </>
          )}
          {taken.length > 0 && (
            <>
              <div className="label">{live ? 'What the helper has done so far' : 'What the helper did'}</div>
              <ol className="helper-steps">
                {taken.map((c) =>
                  c.name === HELPER_ASK_TOOL ? (
                    <li key={c.id}>
                      <b>Asked:</b> {(c.input as { question?: string }).question}
                      {done.get(c.id) && <div className="muted">{done.get(c.id)!.content}</div>}
                    </li>
                  ) : (
                    <li
                      key={c.id}
                      className={
                        done.get(c.id)?.isError
                          ? 'failed'
                          : live && !done.has(c.id)
                            ? status?.doing?.id === c.id
                              ? 'under-way'
                              : 'to-do'
                            : ''
                      }
                    >
                      {live && !done.has(c.id) ? (
                        <>
                          {doingLabel(c).replace(/^./, (x) => x.toUpperCase())}
                          {(aboutById.get(c.id) ?? askedAbout(c)) && (
                            <span className="muted"> · {aboutById.get(c.id) ?? askedAbout(c)}</span>
                          )}
                        </>
                      ) : (
                        <>
                          {TOOL_LABEL[c.name] ?? c.name}
                          {(toolSummary(c, done.get(c.id)) ||
                            aboutById.get(c.id) ||
                            (done.get(c.id)?.isError ? askedAbout(c) : '')) && (
                            <span className="muted">
                              {' · '}
                              {toolSummary(c, done.get(c.id)) ||
                                aboutById.get(c.id) ||
                                (done.get(c.id)?.isError ? askedAbout(c) : '')}
                            </span>
                          )}
                        </>
                      )}
                      {!done.get(c.id)?.isError && done.get(c.id)?.withheld?.readBy && (
                        <span className="tool-flag" title={withheldTitle(done.get(c.id)!.withheld!)}>
                          read by {done.get(c.id)!.withheld!.readBy} instead
                        </span>
                      )}
                      {done.get(c.id)?.isError &&
                        (done.get(c.id)?.withheld ? (
                          <span className="tool-flag" title={withheldTitle(done.get(c.id)!.withheld!)}>
                            not sent · refused by the provider
                          </span>
                        ) : (
                          <>
                            <span className="tool-flag step-failed">failed</span>
                            <div className="step-why">{whyFailed(done.get(c.id)!.content)}</div>
                          </>
                        ))}
                      {live && !done.has(c.id) && (status?.doing?.id === c.id || c.id === firstWaiting) && (
                        <span className={`tool-flag helper-step-flag${status?.doing?.id === c.id ? ' live' : ''}`}>
                          {status?.doing?.id === c.id ? `under way · ${since(startedAt.get(c.id))}` : 'next'}
                        </span>
                      )}
                      {onOpen && documentOf(c, done.get(c.id)) && (
                        <button
                          className="doc-link small"
                          onClick={() => onOpen(documentOf(c, done.get(c.id))!.evidenceId)}
                        >
                          open
                        </button>
                      )}
                    </li>
                  ),
                )}
              </ol>
            </>
          )}
          {result && (
            <>
              <div className="label">{result.isError ? 'What went wrong' : 'Report given to the assistant'}</div>
              {result.isError ? (
                <div className="went-wrong" role="note">
                  <Markdown text={result.content} />
                </div>
              ) : (
                <Markdown text={result.content} />
              )}
            </>
          )}
        </div>
      </details>
      {status?.question?.to === 'reviewer' && !result && !readOnly && (
        <HelperQuestion chatId={chatId} status={status} />
      )}
    </>
  );
});

/**
 * One line under the live answer saying what the assistant is doing right now: which step of the
 * current batch it is on and how many are done, or that it is thinking, writing, or waiting on the model.
 */
export function RunStatus({
  turns,
  results,
  liveCall,
  phase,
  since,
  helpers,
}: {
  turns: Chat['turns'];
  results: Map<string, ToolResult>;
  liveCall: ToolCall | null;
  helpers?: Map<string, HelperStatus>;
  phase: 'tool' | 'writing' | 'thinking' | 'waiting' | 'summarizing';
  since: number;
}) {
  const now = useNow(true);
  const last = turns[turns.length - 1];
  const batch = last?.role === 'assistant' ? last.toolCalls.filter((c) => c.name !== ASK_TOOL) : [];
  const done = batch.filter((c) => results.has(c.id)).length;
  const secs = Math.max(0, Math.round((now - since) / 1000));
  let text: string;
  const unfinished = [...(helpers?.values() ?? [])].filter((h) => !results.has(h.callId));
  const working = unfinished.filter((h) => !h.queued);
  const queuedCount = unfinished.length - working.length;
  if (unfinished.length > 0 && (phase === 'waiting' || liveCall?.name === DELEGATE_TOOL)) {
    const asking = working.filter((h) => h.question?.to === 'reviewer').length;
    // The whole hand-over at a glance: how many are working, waiting their turn, and finished.
    const handed = batch.filter((c) => c.name === DELEGATE_TOOL);
    const finished = handed.filter((c) => results.has(c.id)).length;
    text = [
      asking
        ? `${asking === 1 ? 'A helper is' : `${asking} helpers are`} waiting for your answer`
        : `${count(working.length, 'helper', 'helpers')} at work`,
      queuedCount > 0 ? `${queuedCount} queued` : '',
      finished > 0 ? `${finished} of ${handed.length} done` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  } else if (phase === 'tool' && liveCall) {
    const label = (TOOL_LABEL[liveCall.name] ?? liveCall.name)
      .replace(/^Opened/, 'Opening')
      .replace(/^Read /, 'Reading ')
      .replace(/^Searched/, 'Searching');
    text =
      batch.length > 1 ? `Step ${Math.min(done + 1, batch.length)} of ${batch.length}: ${label.toLowerCase()}` : label;
  } else if (phase === 'summarizing') text = 'Summarizing the session for the model';
  else if (phase === 'thinking') text = 'Thinking';
  else if (phase === 'writing') text = 'Writing the answer';
  else if (batch.length && done === batch.length)
    text = `All ${batch.length} steps done · the model is reading the results`;
  else text = 'Waiting for the model';
  // Summarizing is the session being set down and sealed, so it is shown with the seal being inked, and says what is safe.
  if (phase === 'summarizing') {
    return (
      <div className="run-status summarizing" aria-hidden="true">
        <SealTrace size={18} />
        <span>{text}</span>
        <span className="muted">Nothing is removed from the session</span>
        {secs >= 5 && <span className="muted">{secs}s</span>}
      </div>
    );
  }
  return (
    <div className="run-status" aria-hidden="true">
      <span className="run-seal">
        <svg width={18} height={18} viewBox="0 0 64 64" aria-hidden="true">
          <path d={SEAL_PATH} fill="currentColor" />
        </svg>
      </span>
      <span>{text}</span>
      {batch.length > 1 && phase !== 'tool' && done < batch.length && (
        <span className="muted">
          {done} of {batch.length} steps done
        </span>
      )}
      {secs >= 5 && <span className="muted">{secs}s</span>}
    </div>
  );
}

/** How long after it was made a summary still counts as just arrived. */
const FRESH_MS = 15_000;
/** A message younger than this was just sent from here, and slides into place; a session opened later shows it still. */
const SENT_MS = 3_000;

/** The person's next message after turn `i`, if they have sent one. */
const replyAfter = (turns: Chat['turns'], i: number): string | undefined => {
  const next = turns.slice(i + 1).find((t) => t.role === 'user');
  return next?.role === 'user' ? next.text : undefined;
};

/**
 * True when a person's message is only their answers to the questions just above it, which the question card
 * already shows: every part of it answers one of those questions. Anything else they wrote keeps it on screen.
 */
export const isAskReply = (turns: Chat['turns'], i: number): boolean => {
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
  return Array.isArray(list)
    ? (list as AskQuestion[]).filter((q) => q && typeof q.question === 'string' && Array.isArray(q.options))
    : [];
};

/** What the person answered to each question, read back out of the message their answers were sent as. */
export function answersIn(text: string | undefined, questions: AskQuestion[]): (string[] | null)[] {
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
        <button className="primary" onClick={() => onAnswer('Please keep going from where you left off.')}>
          Keep going
        </button>
      </div>
    </div>
  );
}

/**
 * Questions the assistant has put to the person. While they are open, each takes clicks on
 * its choices, words of the person's own, or both; the answers go back as an ordinary message,
 * so they are in the transcript and the audit log like anything else the person says.
 */
function AskCard({
  call,
  open,
  reply,
  onAnswer,
}: {
  call: ToolCall;
  open: boolean;
  reply?: string;
  onAnswer(text: string): void;
}) {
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
    onAnswer(
      questions
        .map(
          (q, i) =>
            `${q.question}\n→ ${answerOf(i).join('; ') || 'No preference. Use your judgment and tell me what you assumed.'}`,
        )
        .join('\n\n'),
    );

  if (questions.length === 0) return null;
  return (
    <div className={`ask${open ? '' : ' closed'}`}>
      <div className="ask-head">
        <Icon name="chat" size={15} />
        <strong>{questions.length === 1 ? 'A question for you' : `${questions.length} questions for you`}</strong>
        {open && questions.length > 1 && (
          <span className="muted small">
            {answered} of {questions.length} answered
          </span>
        )}
      </div>
      {questions.map((q, i) => (
        <fieldset key={i} className="ask-q" disabled={!open}>
          <legend>
            {questions.length > 1 && <span className="ask-n">{i + 1}</span>}
            {plainTools(q.question)}
          </legend>
          {q.why && <div className="muted small">{plainTools(q.why)}</div>}
          {open ? (
            <>
              <div className="ask-options">
                {q.options.map((o) => {
                  const on = (picked[i] ?? []).includes(o.label);
                  return (
                    <button
                      key={o.label}
                      type="button"
                      className={`ask-option${on ? ' on' : ''}`}
                      aria-pressed={on}
                      onClick={() => pick(i, o.label, Boolean(q.allow_several))}
                    >
                      <span className="ask-label">{plainTools(o.label)}</span>
                      {o.description && <span className="ask-desc">{plainTools(o.description)}</span>}
                    </button>
                  );
                })}
              </div>
              <input
                className="ask-own"
                value={own[i] ?? ''}
                onChange={(e) => setOwn((s) => ({ ...s, [i]: e.target.value }))}
                placeholder={
                  q.allow_several ? 'Choose any that apply, or answer in your own words' : 'Or answer in your own words'
                }
                aria-label={`Your own answer to: ${q.question}`}
              />
            </>
          ) : (
            // Once answered, the card is a record: what was offered, and what the person chose.
            <div className="ask-options listed">
              {q.options.map((o) => {
                const chosen = given[i]?.includes(o.label);
                return (
                  <span key={o.label} className={chosen ? 'ask-chosen' : 'muted small'}>
                    {chosen && <SealCheck size={13} />}
                    {plainTools(o.label)}
                  </span>
                );
              })}
              {given[i]
                ?.filter((a) => !q.options.some((o) => o.label === a))
                .map((a) => (
                  <span key={a} className={a.startsWith('No preference.') ? 'muted small' : 'ask-chosen own'}>
                    {a.startsWith('No preference.') ? (
                      'Left to the assistant'
                    ) : (
                      <>
                        <SealCheck size={13} />“{a}”
                      </>
                    )}
                  </span>
                ))}
            </div>
          )}
        </fieldset>
      ))}
      {open && (
        <div className="ask-foot">
          <span className="muted small">
            Questions you leave empty are left to the assistant's judgment. You can also just type a reply below.
          </span>
          {/* Nothing chosen is an answer too: every question is left to the assistant, as the line beside says. */}
          <button className="primary" onClick={submit}>
            {answered === 0
              ? 'Let the assistant decide'
              : answered < questions.length
                ? answered === 1
                  ? 'Send 1 answer'
                  : `Send ${answered} answers`
                : 'Send answers'}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The model is thinking, but its provider sends the thinking encrypted, so there is nothing to read: three dots
 * pulse in its place for as long as it thinks.
 */
export function HiddenThinking() {
  return (
    <div className="reasoning hidden-thinking" role="status" aria-label="Thinking">
      <span className="reasoning-label">Thinking</span>
      <span className="thinking-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </div>
  );
}

/** What the model wrote while thinking: closed until the reader opens it. While it is still thinking, the last line shows. */
export function Reasoning({ text, live, ms }: { text: string; live?: boolean; ms?: number }) {
  const last = live ? (text.trim().split('\n').filter(Boolean).pop() ?? '') : '';
  return (
    <details className={`reasoning${live ? ' live' : ''}`}>
      <summary>
        <span className="reasoning-label">
          {live ? 'Thinking…' : ms !== undefined ? `Thought for ${duration(ms)}` : 'Thinking'}
        </span>
        {last && <span className="reasoning-peek">{last}</span>}
      </summary>
      <div className="reasoning-body">{text.trim()}</div>
    </details>
  );
}

/**
 * What has been said so far. Kept apart and remembered so that typing a message, or the assistant's
 * answer arriving piece by piece, does not redraw every earlier step: a long session has hundreds.
 */
export const Turns = memo(function Turns({
  turns,
  results,
  members,
  readOnly,
  theirs,
  isRunning,
  liveCallId,
  helpers,
  chatId,
  onAnswer,
  onOpen,
}: {
  chatId: string;
  helpers?: Map<string, HelperStatus>;
  turns: Chat['turns'];
  results: Map<string, ToolResult>;
  members: { id: string; name: string }[];
  readOnly: boolean;
  theirs: boolean;
  isRunning: boolean;
  liveCallId: string | null;
  onAnswer(text: string): void;
  onOpen(evidenceId: string): void;
}) {
  const member = (id: string) => members.find((m) => m.id === id)?.name ?? 'Unknown';
  return (
    <>
      {turns.map((t, i) => {
        if (t.role === 'user') {
          if (isAskReply(turns, i)) return null;
          return (
            <div key={i} className={`turn user${Date.now() - Date.parse(t.at) < SENT_MS ? ' sent' : ''}`}>
              <div className="who">{member(t.by)}</div>
              <div className="bubble">
                <Mentions text={t.text} onOpen={onOpen} />
              </div>
            </div>
          );
        }
        if (t.role === 'assistant') {
          return (
            <div key={i} className="turn assistant">
              {t.reasoning ? (
                <Reasoning text={t.reasoning} ms={t.thinkingMs} />
              ) : (
                // Thinking that came encrypted: nothing to open, only how long it took.
                t.thinkingMs !== undefined && (
                  <div className="reasoning thought-time">Thought for {duration(t.thinkingMs)}</div>
                )
              )}
              {t.text && <Markdown text={plainTools(t.text)} />}
              {t.toolCalls.map((c) =>
                c.name === ASK_TOOL && results.get(c.id) && !results.get(c.id)!.isError ? (
                  <AskCard
                    key={c.id}
                    call={c}
                    open={!readOnly && !theirs && !isRunning && i === turns.length - 2}
                    reply={replyAfter(turns, i)}
                    onAnswer={onAnswer}
                  />
                ) : c.name === DELEGATE_TOOL ? (
                  <HelperRow
                    key={c.id}
                    chatId={chatId}
                    call={c}
                    result={results.get(c.id)}
                    status={isRunning ? helpers?.get(c.id) : undefined}
                    readOnly={readOnly || theirs}
                    onOpen={onOpen}
                  />
                ) : (
                  <ToolRow
                    key={c.id}
                    call={c}
                    result={results.get(c.id)}
                    running={isRunning && liveCallId === c.id}
                    onOpen={onOpen}
                  />
                ),
              )}
              {t.limitReached ? (
                <LimitCard open={!readOnly && !theirs && !isRunning && i === turns.length - 1} onAnswer={onAnswer} />
              ) : (
                t.note && <div className="note">{t.note}</div>
              )}
            </div>
          );
        }
        if (t.role === 'summary') {
          return (
            // The mark is pressed on once, as the summary arrives; a session opened later shows it already set.
            <details key={i} className={`turn compacted${Date.now() - Date.parse(t.at) < FRESH_MS ? ' fresh' : ''}`}>
              <summary>
                <svg className="compacted-seal" width={14} height={14} viewBox="0 0 64 64" aria-hidden="true">
                  <path d={SEAL_PATH} fill="currentColor" />
                </svg>
                <span>Earlier conversation summarized for the model</span>
              </summary>
              <p className="compacted-why">
                This session grew too long to send to the model in full. From here the model works from this summary of
                everything above, which it wrote, and no longer has the text of the documents it read before. Everything
                above stays on record.
              </p>
              <Markdown text={t.text} />
              {t.ledger && (
                <>
                  <p className="compacted-why">
                    Sent with it, from the app's own records and not written by the model, along with every message you
                    wrote above, word for word:
                  </p>
                  <pre className="compacted-ledger">{t.ledger}</pre>
                </>
              )}
            </details>
          );
        }
        return null;
      })}
    </>
  );
});
