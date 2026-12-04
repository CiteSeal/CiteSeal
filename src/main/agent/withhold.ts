import type { DelegatedRun, ToolCall, ToolResult, Turn, Withheld } from '../../shared/types';
import type { InputRefusedError } from '../models/refusal';

/*
 * When a provider refuses what it was sent for its content, what changed since its last answer is the latest tool
 * results: the pages just read. Those are taken out of what the model is sent, and the call is made again. The model
 * is told what it did not get, so it can go on with the rest and say what was not read. The pages stay in the
 * evidence store; only this model is not sent them. Where the project has a backup reader, a helper on that model
 * reads them instead, and its report takes their place.
 */

/** What the model is sent in place of a result its provider refused. */
export function withheldNote(profile: string, code: string): string {
  return (
    `[From the application.] What this tool returned was not sent to you: ${profile}'s content filter refused it ` +
    `(${code}). Do not ask for the same pages or passage again, and do not reword anything to get past the filter: ` +
    'the same text is refused again. Go on with the rest of ' +
    'the task. In your answer or report, list what was not read, with the document and pages, and say that the ' +
    "model provider's content filter refused it, so the reviewer can have another model read it."
  );
}

/** What the model is sent in place of a refused result that the project's backup reader read instead. */
export function backupNote(w: Withheld, reader: string, report: string): string {
  const what = w.name ? `"${w.name}"${w.pages ? `, pages ${w.pages}` : ''}` : 'it';
  return (
    `[From the application.] What this tool returned was not sent to you: ${w.profile}'s content filter refused it ` +
    `(${w.code}). The project's backup reader, ${reader}, read ${what} instead and did what the task asks with it. ` +
    'Its report follows. Do not ask for the same pages again with this model, and do not hand them to a helper: ' +
    `they are read.\n\n${report}`
  );
}

/** The document and pages a reading tool's result returned, from its first line, where it says. */
function whatWasRead(content: string): Pick<Withheld, 'evidenceId' | 'name' | 'pages'> {
  try {
    const head = JSON.parse(content.split('\n')[0]) as Record<string, unknown>;
    return {
      ...(typeof head.evidence_id === 'string' ? { evidenceId: head.evidence_id } : {}),
      ...(typeof head.name === 'string' ? { name: head.name } : {}),
      ...(typeof head.returned === 'string' ? { pages: head.returned } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * Takes one result of the last tool step out of what the model is sent, after its provider refused the call: the
 * longest one not yet withheld, as the likeliest to hold what was refused. The caller asks again, and withholds the
 * next if it is refused again, so a step that read several things loses only what the provider will not take.
 * Returns the result withheld, or null when there is nothing left to withhold: the last turn is not a tool step, or
 * all of it was withheld, so the refused text is somewhere else (the brief, the reviewer's message).
 *
 * The last turn is replaced, not changed in place: a saved turn is frozen and known by its identity, so a change
 * inside it would reach the model but never the stored session.
 */
export function withholdOneResult(turns: Turn[], err: InputRefusedError): ToolResult | null {
  const last = turns[turns.length - 1];
  if (!last || last.role !== 'tool') return null;
  const weight = (x: ToolResult) => x.content.length + (x.images?.length ?? 0) * 4000;
  const r = last.results.filter((x) => !x.withheld).sort((a, b) => weight(b) - weight(a))[0];
  if (!r) return null;
  const { images: _images, contentChars: _chars, ...rest } = r;
  const out: ToolResult = {
    ...rest,
    content: withheldNote(err.profile, err.code),
    isError: true,
    withheld: { profile: err.profile, code: err.code, ...whatWasRead(r.content) },
  };
  turns[turns.length - 1] = { ...last, results: last.results.map((x) => (x === r ? out : x)) };
  return out;
}

/** Puts what the backup reader reported in place of a withheld result in the last tool step. */
export function takeBackupReading(
  turns: Turn[],
  resultId: string,
  reader: string,
  report: string,
  run?: DelegatedRun,
): ToolResult | null {
  const last = turns[turns.length - 1];
  if (!last || last.role !== 'tool') return null;
  const r = last.results.find((x) => x.id === resultId && x.withheld);
  if (!r?.withheld) return null;
  const out: ToolResult = {
    ...r,
    content: backupNote(r.withheld, reader, report),
    isError: false,
    withheld: { ...r.withheld, readBy: reader },
    ...(run ? { delegated: run } : {}),
  };
  turns[turns.length - 1] = { ...last, results: last.results.map((x) => (x === r ? out : x)) };
  return out;
}

/** The call in the step before the last that produced the result with this id. */
export function callFor(turns: Turn[], resultId: string): ToolCall | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.role === 'assistant') return t.toolCalls.find((c) => c.id === resultId) ?? null;
  }
  return null;
}

/** The brief for a helper on the backup reader: what was refused, and what it is wanted for. */
export function backupBrief(call: ToolCall, w: Withheld, request: string): string {
  const what = w.name
    ? `"${w.name}"${w.evidenceId ? ` (evidence_id ${w.evidenceId})` : ''}${w.pages ? `, pages ${w.pages}` : ''}`
    : 'what the tool call below returns';
  return (
    `Another model's provider refused to be sent ${what} for its content, so you are reading it instead. ` +
    `Make this tool call to read it: ${call.name} ${JSON.stringify(call.input)}. Read only what that call returns ` +
    '(and the next pages only if the task below plainly needs the rest of the same passage). Then do with it what ' +
    'this task asks, with the same tools and standards, recording what it calls for yourself (chronology entries, ' +
    'findings, highlights) and quoting the page word for word:\n\n' +
    `${request.trim().slice(0, 8000)}\n\n` +
    'Report what you read, what you recorded, and anything on those pages the task needs that you could not record.'
  );
}
