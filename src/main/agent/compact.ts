import type { ModelProfile, Turn } from '../../shared/types';
import { contextWindow } from '../../shared/context';
import { isContextOverflow } from '../models';
import type { ModelResponse, ModelTurn } from '../models/types';
import { now } from '../util';

/**
 * Every model call carries the whole conversation, and a long review outgrows what a model can take in. When it
 * does, the model is asked to summarize the conversation so far; the summary is kept in the transcript as a turn
 * of its own, and from then on the model is sent that summary and what follows it. Nothing is removed: the
 * reviewer, the exports and the audit log keep every turn.
 *
 * The whole conversation up to that point is summarized, with no recent turns kept word for word. Claude's
 * thinking blocks are only valid after the exact history that produced them, so turns kept behind a summary
 * would be refused.
 */

type SummaryTurn = Extract<Turn, { role: 'summary' }>;

/**
 * How large a conversation may grow, in tokens, before it is summarized: most of the model's window, but well
 * under it, because a single step can add a long document and the summary itself has to be asked for with the
 * whole conversation attached. Past a point a longer wait on every call buys little, so it is capped. A model
 * with a smaller window than assumed says so when it is reached, and is summarized for then.
 */
export function compactAt(profile: ModelProfile, learned?: Record<string, number>): number {
  const window = contextWindow(profile, learned);
  return window === undefined ? COMPACT_AT_UNKNOWN : Math.min(Math.floor(window * COMPACT_SHARE), COMPACT_AT_MOST);
}

/** The share of a model's window used before summarizing. */
const COMPACT_SHARE = 0.7;
const COMPACT_AT_MOST = 400_000;
/** For a model nothing is known about: small enough for the 128,000-token windows most models have. */
const COMPACT_AT_UNKNOWN = 90_000;

/** Text runs at three to four characters a token; the low end errs toward summarizing early. */
const CHARS_PER_TOKEN = 3;
/** Roughly what a page-sized picture costs. Only the latest few are sent. */
const IMAGE_CHARS = 1_500 * CHARS_PER_TOKEN;
const MAX_IMAGES_COUNTED = 4;

function turnChars(t: ModelTurn): number {
  if (t.role === 'user') return t.text.length;
  if (t.role === 'assistant') return t.text.length + (t.toolCalls.length ? JSON.stringify(t.toolCalls).length : 0);
  return t.results.reduce((n, r) => n + r.content.length, 0);
}

/**
 * The size of the next model call in tokens: what the provider last counted, plus an estimate of what was added
 * since. `overheadChars` is what every call carries besides the conversation: the instructions and the tools.
 */
export function contextSize(overheadChars: number, turns: ModelTurn[]): number {
  const known = turns.findLastIndex((t) => t.role === 'assistant' && t.contextTokens !== undefined);
  const counted = known >= 0 ? (turns[known] as { contextTokens: number }).contextTokens : overheadChars / CHARS_PER_TOKEN;
  const since = turns.slice(known + 1);
  const pictures = Math.min(MAX_IMAGES_COUNTED, since.reduce((n, t) => n + (t.role === 'tool' ? t.results.reduce((m, r) => m + (r.images?.length ?? 0), 0) : 0), 0));
  return Math.round(counted + (since.reduce((n, t) => n + turnChars(t), 0) + pictures * IMAGE_CHARS) / CHARS_PER_TOKEN);
}

/** What the model reads in place of the conversation a summary stands for. */
function summaryMessage(s: SummaryTurn): string {
  const head = `[From the application, not the reviewer.] The earlier part of this session grew too long to keep sending, so it has been replaced by the summary below, which you wrote. The reviewer still sees the whole conversation. The text of the documents you read before this point is no longer in front of you: read a page again before you quote it, record a finding from it or rely on its exact wording. What was said and returned before this point can still be looked up word for word with search_conversation.\n\n<summary>\n${s.text}\n</summary>`;
  if (s.pending === undefined) return head;
  return `${head}\n\nThe reviewer's latest message, which you had not finished answering:\n\n<message>\n${s.pending}\n</message>\n\nCarry on with it from where the summary leaves off. Do not ask the reviewer to repeat anything.`;
}

/** The conversation as the model is sent it: from the latest summary on, with the summary as the opening message. */
export function modelTurns(turns: Turn[]): ModelTurn[] {
  const at = turns.findLastIndex((t) => t.role === 'summary');
  if (at < 0) return [...turns] as ModelTurn[];
  const s = turns[at] as SummaryTurn;
  const rest = turns.slice(at + 1) as ModelTurn[];
  const next = rest[0];
  // Two messages in a row from the same side are refused by some models, so the reviewer's next message joins the summary's.
  if (next?.role === 'user') return [{ ...next, text: `${summaryMessage(s)}\n\nThe reviewer's next message:\n\n${next.text}` }, ...rest.slice(1)];
  return [{ role: 'user', text: summaryMessage(s), by: '', at: s.at }, ...rest];
}

const SUMMARY_PROMPT = `[From the application, not the reviewer.] Stop here, and do not use any tools. This conversation has grown too long to send in full, so everything above is about to be replaced by a summary that you write now. You will carry on the review from that summary alone, so write it for yourself, inside <summary></summary> tags.

Keep these, exactly:
1. What the reviewer asked for and told you: the purpose, the scope, the people and terms, their preferences and decisions, and anything they ruled out, close to their own words. If their latest message is not yet answered, say what it asks and how far you have got with it.
2. Which sources, folders and documents you have listed, searched, opened and read: each by name, with its source id, file id and evidence id (ev_…) and the pages read, and what you have not got to.
3. What the documents established: the facts, names, dates, amounts and reference numbers that matter, each with the document and page it comes from. Give a quotation only where you can copy it from the text above, and copy it exactly.
4. What is on record: findings recorded, labels, links, highlights and documents saved, and the questions you put to the reviewer with their answers.
5. Problems met (files that could not be read, doubtful OCR, steps that failed) and how each was handled.
6. Where the work stands: what you were doing at this moment, what is still open, and what comes next.

Be complete on these even at the cost of length. Leave out your own reasoning except what it concluded. Answer with text only.`;

/** The conversation with the request for a summary at its end. Two messages in a row from the same side are refused by some models, so a trailing message takes the request in. */
function withPrompt(turns: ModelTurn[]): ModelTurn[] {
  const last = turns.at(-1);
  if (last?.role === 'user') return [...turns.slice(0, -1), { ...last, text: `${last.text}\n\n${SUMMARY_PROMPT}` }];
  return [...turns, { role: 'user', text: SUMMARY_PROMPT, by: '', at: last?.role === 'assistant' ? last.at : '' }];
}

/**
 * The conversation with every tool result cut to a length, for a model that cannot take it whole even to
 * summarize it. Provider-native content is dropped with it: thinking blocks are not valid after edited history.
 */
function clipped(turns: ModelTurn[], max: number): ModelTurn[] {
  return turns.map((t) => {
    if (t.role === 'assistant') return { ...t, raw: undefined };
    if (t.role !== 'tool') return t;
    return {
      ...t,
      results: t.results.map((r) => (r.content.length > max
        ? { ...r, content: `${r.content.slice(0, max)}\n[Cut here to make room: ${r.content.length - max} more characters were returned.]` }
        : r)),
    };
  });
}

/** Tool results are sent whole first, then cut harder each time the model says the request is still too long. */
const CLIPS = [undefined, 4_000, 400] as const;

export interface CompactArgs {
  turns: Turn[];
  profile: ModelProfile;
  /** True when the model has just refused the conversation as too long: asking with it whole again is pointless. */
  overflowed: boolean;
  /** True when the reviewer's latest message is still being answered: it is sent on with the summary, word for word. */
  open: boolean;
  /** One model call with these turns, written to the audit log as a request for a summary. */
  call(turns: ModelTurn[]): Promise<ModelResponse>;
}

/**
 * Asks the model for a summary of the conversation so far and returns it as a turn to append, or null when there
 * is nothing to summarize or the model gave nothing usable. Errors other than "too long" are the caller's.
 */
export async function summarize({ turns, profile, overflowed, open, call }: CompactArgs): Promise<SummaryTurn | null> {
  const view = modelTurns(turns);
  // Only a summary and the reviewer's message since: there is nothing more to take out.
  if (!view.some((t) => t.role !== 'user')) return null;

  let res: ModelResponse | undefined;
  for (const max of overflowed ? CLIPS.slice(1) : CLIPS) {
    try {
      res = await call(withPrompt(max === undefined ? view : clipped(view, max)));
      break;
    } catch (err) {
      if (!isContextOverflow(err) || max === CLIPS.at(-1)) throw err;
    }
  }
  if (!res || res.stop === 'refusal') return null;
  const text = (/<summary>([\s\S]*?)(?:<\/summary>|$)/.exec(res.text)?.[1] ?? res.text).trim();
  if (!text) return null;

  const pending = open ? turns.findLast((t) => t.role === 'user') : undefined;
  return {
    role: 'summary', text, at: now(), profileId: profile.id, model: res.servedModel,
    ...(pending?.role === 'user' ? { pending: pending.text } : {}),
  };
}
