import type { ToolResult, Turn } from '../../shared/types';
import type { InputRefusedError } from '../models/refusal';

/*
 * When a provider refuses what it was sent for its content, what changed since its last answer is the latest tool
 * results: the pages just read. Those are taken out of what the model is sent, in place, and the call is made again.
 * The model is told what it did not get, so it can go on with the rest and say what was not read. The pages stay in
 * the evidence store; only this model is not sent them.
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
    withheld: { profile: err.profile, code: err.code },
  };
  turns[turns.length - 1] = { ...last, results: last.results.map((x) => (x === r ? out : x)) };
  return out;
}
