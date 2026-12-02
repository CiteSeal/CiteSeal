import { memo, useEffect, useState } from 'react';
import { ASK_TOOL, type AskQuestion, type Chat, type ToolCall, type ToolResult } from '../../shared/types';
import { plainTools, TOOL_LABEL } from '../../shared/toolLabels';
import { SEAL_PATH } from '../../shared/brand';
import { api } from './api';
import { Icon, Markdown, SealCheck, SealTrace, warnFailed } from './ui';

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
  if (call.name === 'record_finding' && typeof input.title === 'string') return input.title;
  if (typeof input.query === 'string') return `“${input.query.replace(/^"(.*)"$/s, '$1')}”`;
  const head = parseHead(call, result);
  if (head === null) return '';
  if (call.name === 'open_document' || call.name === 'read_pages') {
    const h = head as { name: string; unit: string; returned: string; total: number };
    return `${h.name} · ${h.unit}s ${h.returned} of ${h.total}`;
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
    opened && call.name === 'save_document'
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
        {status === 'error' && <span className="tool-flag">failed</span>}
        {status === 'running' && <span className="tool-flag">running…</span>}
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
              {result.content.length > 4000
                ? `${result.content.slice(0, 4000)}\n… (${result.content.length - 4000} more characters)`
                : result.content}
            </pre>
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
export function RunStatus({
  turns,
  results,
  liveCall,
  phase,
  since,
}: {
  turns: Chat['turns'];
  results: Map<string, ToolResult>;
  liveCall: ToolCall | null;
  phase: 'tool' | 'writing' | 'thinking' | 'waiting' | 'summarizing';
  since: number;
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
          <button className="primary" disabled={answered === 0} onClick={submit}>
            {answered < questions.length && answered > 0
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

/** What the model wrote while thinking: closed until the reader opens it. While it is still thinking, the last line shows. */
export function Reasoning({ text, live }: { text: string; live?: boolean }) {
  const last = live ? (text.trim().split('\n').filter(Boolean).pop() ?? '') : '';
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
  onAnswer,
  onOpen,
}: {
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
              <div className="bubble">{t.text}</div>
            </div>
          );
        }
        if (t.role === 'assistant') {
          return (
            <div key={i} className="turn assistant">
              {t.reasoning && <Reasoning text={t.reasoning} />}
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
