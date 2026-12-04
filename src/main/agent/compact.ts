import type { EvidenceRecord, Fact, Finding, ModelProfile, Person, ReviewCell, Turn } from '../../shared/types';
import { clip } from '../../shared/text';
import { isContextOverflow } from '../models';
import type { ModelResponse, ModelTurn } from '../models/types';
import { imageKey } from '../forensics/images';
import { now } from '../util';
import { keepPictures, pictureTokens, shownPictures } from './pictures';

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

export { BETWEEN_MESSAGES_SHARE } from '../../shared/context';

/**
 * How large a conversation may grow, in tokens, before it is summarized (see compactAt in shared/context). A
 * model with a smaller window than assumed says so when it is reached, and is summarized for then.
 */
export { compactAt } from '../../shared/context';

/** Text runs at three to four characters a token; the low end errs toward summarizing early. */
const CHARS_PER_TOKEN = 3;

function turnChars(t: ModelTurn): number {
  if (t.role === 'user') return t.text.length;
  if (t.role === 'assistant') return t.text.length + (t.toolCalls.length ? JSON.stringify(t.toolCalls).length : 0);
  return t.results.reduce((n, r) => n + r.content.length, 0);
}

/**
 * The size of the next model call in tokens: what the provider last counted, plus an estimate of what was added
 * since. `overheadChars` is what every call carries besides the conversation: the instructions and the tools;
 * `window` is the model's, which decides how many pictures are attached.
 */
export function contextSize(overheadChars: number, turns: ModelTurn[], window: number): number {
  const known = turns.findLastIndex((t) => t.role === 'assistant' && t.contextTokens !== undefined);
  const counted =
    known >= 0 ? (turns[known] as { contextTokens: number }).contextTokens : overheadChars / CHARS_PER_TOKEN;
  const since = turns.slice(known + 1);
  // Only the pictures that will be sent count, each at its cost by size (see pictures.ts), and only those the
  // provider has not counted yet, which are the ones shown since its last count.
  const sent = new Set(keepPictures(shownPictures(turns), window).map(imageKey));
  const pictureTokensSince = shownPictures(since).reduce(
    (n, ref) => n + (sent.delete(imageKey(ref)) ? pictureTokens(ref) : 0),
    0,
  );
  return Math.round(counted + since.reduce((n, t) => n + turnChars(t), 0) / CHARS_PER_TOKEN + pictureTokensSince);
}

/** What the model reads in place of the conversation a summary stands for. */
/** The most of the reviewer's own words sent on with a summary. Beyond it the oldest are left to be looked up. */
const SAID_CHARS = 30_000;

/**
 * Everything the reviewer wrote before a summary, word for word, oldest first. Their messages are short and are
 * the instructions for the whole review, so they are not left to the summary to keep.
 */
function reviewerSaid(before: Turn[], pending: string | undefined): string {
  const said = before.flatMap((t) => (t.role === 'user' ? [t.text] : []));
  // The message still being answered is given on its own, below.
  if (pending !== undefined && said.at(-1) === pending) said.pop();
  let chars = 0;
  let from = said.length;
  while (from > 0 && chars + said[from - 1].length <= SAID_CHARS) chars += said[--from].length;
  if (said.length === 0) return '';
  const left =
    from > 0
      ? `[${from} earlier ${from === 1 ? 'message is' : 'messages are'} not shown here for length; search_conversation finds them.]\n\n`
      : '';
  return `\n\nWhat the reviewer wrote before this point, word for word, oldest first:\n\n<reviewer_messages>\n${left}${said
    .slice(from)
    .map((text, i) => `[${from + i + 1}] ${text}`)
    .join('\n\n')}\n</reviewer_messages>`;
}

/** What the model reads in place of the conversation a summary stands for. */
function summaryMessage(s: SummaryTurn, before: Turn[]): string {
  const head = `[From the application, not the reviewer.] The earlier part of this session grew too long to keep sending, so it has been replaced by the summary below, which you wrote. The reviewer still sees the whole conversation. The text of the documents you read before this point is no longer in front of you: read a page again before you quote it, record a finding from it or rely on its exact wording. What was said and returned before this point can still be looked up word for word with search_conversation.\n\n<summary>\n${s.text}\n</summary>`;
  const records = s.ledger
    ? `\n\nFrom the application's own records, not from your summary. Where the two differ, the records are right:\n\n<records>\n${s.ledger}\n</records>`
    : '';
  const said = reviewerSaid(before, s.pending);
  if (s.pending === undefined) return head + records + said;
  return `${head}${records}${said}\n\nThe reviewer's latest message, which you had not finished answering:\n\n<message>\n${s.pending}\n</message>\n\nCarry on with it from where the summary leaves off. Do not ask the reviewer to repeat anything.`;
}

/** The conversation as the model is sent it: from the latest summary on, with the summary as the opening message. */
export function modelTurns(all: Turn[]): ModelTurn[] {
  // A delegated task's history stays with the session and never goes to the model: only its report does.
  const turns = all.map((t) =>
    t.role === 'tool' && t.results.some((r) => r.delegated)
      ? { ...t, results: t.results.map(({ delegated: _history, ...r }) => r) }
      : t,
  );
  const at = turns.findLastIndex((t) => t.role === 'summary');
  if (at < 0) return [...turns] as ModelTurn[];
  const s = turns[at] as SummaryTurn;
  const opening = summaryMessage(s, turns.slice(0, at));
  const rest = turns.slice(at + 1) as ModelTurn[];
  const next = rest[0];
  // Two messages in a row from the same side are refused by some models, so the reviewer's next message joins the summary's.
  if (next?.role === 'user')
    return [{ ...next, text: `${opening}\n\nThe reviewer's next message:\n\n${next.text}` }, ...rest.slice(1)];
  return [{ role: 'user', text: opening, by: '', at: s.at }, ...rest];
}

/** Page numbers as ranges: 1-45, 52, 60-61. */
function ranges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (sorted[j + 1] === sorted[j] + 1) j++;
    out.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]));
    i = j;
  }
  return out.join(', ');
}

/** The most documents listed in a ledger. A session that opened more is told how many are left out. */
const LEDGER_DOCUMENTS = 200;

/**
 * What a session has done so far, from the app's own records and the steps it ran, with nothing from the model's
 * account of them: the documents its steps opened or named, the pages returned to it, and the findings it recorded
 * with what has become of each. Empty when it has done none of these.
 */
export function sessionLedger(
  turns: Turn[],
  chatId: string,
  records: {
    evidence: EvidenceRecord[];
    findings: Finding[];
    facts?: Fact[];
    people?: Person[];
    reviewCells?: ReviewCell[];
  },
): string {
  const EVIDENCE_ID = /\bev_[0-9a-f]{8,}\b/g;
  const pages = new Map<string, number[]>();
  const note = (id: string) => {
    if (!pages.has(id)) pages.set(id, []);
    return pages.get(id)!;
  };
  const calls = new Map<string, { name: string; ids: string[] }>();
  for (const t of turns) {
    if (t.role === 'assistant') {
      for (const c of t.toolCalls)
        calls.set(c.id, { name: c.name, ids: JSON.stringify(c.input ?? {}).match(EVIDENCE_ID) ?? [] });
    } else if (t.role === 'tool') {
      for (const r of t.results) {
        const call = calls.get(r.id);
        if (!call || r.isError) continue;
        // A document just opened is named in what came back, not in what was asked for.
        const ids =
          call.name === 'open_document'
            ? [r.content.match(EVIDENCE_ID)?.[0]].filter((id): id is string => Boolean(id))
            : call.ids;
        for (const id of ids) note(id);
        if ((call.name === 'open_document' || call.name === 'read_pages') && ids.length === 1) {
          for (const m of r.content.matchAll(/^--- (?:page|section|frame) (\d+)/gm)) note(ids[0]).push(Number(m[1]));
        }
      }
    }
  }
  const out: string[] = [];
  if (pages.size > 0) {
    const byId = new Map(records.evidence.map((e) => [e.id, e]));
    const lines = [...pages].slice(0, LEDGER_DOCUMENTS).map(([id, read]) => {
      const rec = byId.get(id);
      return `- ${rec ? `${rec.name} (${id})` : id}: ${read.length ? `pages returned to you: ${ranges(read)}` : 'used by a step, no pages returned'}`;
    });
    out.push(
      `Documents this session opened or worked on (${pages.size}):\n${lines.join('\n')}${pages.size > LEDGER_DOCUMENTS ? `\n- and ${pages.size - LEDGER_DOCUMENTS} more, not listed` : ''}`,
    );
  }
  const findings = records.findings.filter((f) => f.chatId === chatId);
  if (findings.length > 0) {
    out.push(
      `Findings this session recorded (${findings.length}), with their status now:\n${findings
        .map((f) => {
          const cited = [...new Set(f.citations.map((c) => `${c.fileName} ${c.unit} ${c.page}`))].join('; ');
          return `- ${f.id} [${f.severity}, ${f.status}] ${f.title}${cited ? ` (cites ${cited})` : ''}`;
        })
        .join('\n')}`,
    );
  }
  const people = (records.people ?? []).filter((p) => p.chatId === chatId);
  if (people.length > 0) {
    out.push(
      `People and organizations this session added to who's who (${people.length}), with their status now:\n${people
        .map(
          (p) =>
            `- ${p.id} [${p.kind}, ${p.status}] ${p.name}${p.aliases.length ? ` (also ${p.aliases.join(', ')})` : ''}`,
        )
        .join('\n')}`,
    );
  }
  const facts = (records.facts ?? []).filter((f) => f.chatId === chatId);
  if (facts.length > 0) {
    out.push(
      `Events this session added to the chronology (${facts.length}), with their status now:\n${facts
        .map((f) => `- ${f.id} [${f.date}${f.until ? ` to ${f.until}` : ''}, ${f.status}] ${clip(f.statement, 200)}`)
        .join('\n')}`,
    );
  }
  const cells = (records.reviewCells ?? []).filter((c) => c.chatId === chatId);
  if (cells.length > 0) {
    const byTable = new Map<string, ReviewCell[]>();
    for (const c of cells) byTable.set(c.tableId, [...(byTable.get(c.tableId) ?? []), c]);
    out.push(
      `Cells this session answered in review tables (${cells.length}), with their status now:\n${[...byTable]
        .map(([tableId, list]) => {
          const n = (s: ReviewCell['status']) => list.filter((c) => c.status === s).length;
          const docs = new Set(list.map((c) => c.evidenceId)).size;
          return `- table ${tableId}: ${list.length} cells across ${docs} documents (${n('proposed')} proposed, ${n('confirmed')} confirmed, ${n('rejected')} rejected); read_review_table shows which`;
        })
        .join('\n')}`,
    );
  }
  return out.join('\n\n');
}

const SUMMARY_PROMPT = `[From the application, not the reviewer.] Stop here, and do not use any tools. This conversation has grown too long to send in full, so everything above is about to be replaced by a summary that you write now. You will carry on the review from that summary alone, so write it for yourself, inside <summary></summary> tags.

Keep these, exactly:
1. What the reviewer asked for and told you: the purpose, the scope, the people and terms, their preferences and decisions, and anything they ruled out, close to their own words. If their latest message is not yet answered, say what it asks and how far you have got with it.
2. Which sources, folders and documents you have listed, searched, opened and read: each by name, with its source id, file id and evidence id (ev_…) and the pages read, and what you have not got to.
3. What the documents established: the facts, names, dates, amounts and reference numbers that matter, each with the document and page it comes from. Give a quotation only where you can copy it from the text above, and copy it exactly.
4. What is on record: findings recorded, events added to the chronology, people added to who's who, labels, links, highlights and documents saved, and the questions you put to the reviewer with their answers.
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
      results: t.results.map((r) =>
        r.content.length > max
          ? {
              ...r,
              content: `${r.content.slice(0, max)}\n[Cut here to make room: ${r.content.length - max} more characters were returned.]`,
            }
          : r,
      ),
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
  /** What the app's records say the session has done, to go with the summary. */
  ledger?: string;
  /** One model call with these turns, written to the audit log as a request for a summary. */
  call(turns: ModelTurn[]): Promise<ModelResponse>;
}

/**
 * Asks the model for a summary of the conversation so far and returns it as a turn to append, or null when there
 * is nothing to summarize or the model gave nothing usable. Errors other than "too long" are the caller's.
 */
export async function summarize({
  turns,
  profile,
  overflowed,
  open,
  ledger,
  call,
}: CompactArgs): Promise<SummaryTurn | null> {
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
    role: 'summary',
    text,
    at: now(),
    profileId: profile.id,
    model: res.servedModel,
    ...(pending?.role === 'user' ? { pending: pending.text } : {}),
    ...(ledger ? { ledger } : {}),
  };
}
