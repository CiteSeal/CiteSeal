import { z } from 'zod';
import { termPattern } from '../../../shared/searchTerms';
import type { Turn } from '../../../shared/types';
import { type AgentTool, defineTool, type ToolKit } from './define';

/** One thing said or returned in the session, as the model can search for it and ask for it. */
interface Message {
  /** Its place in the session, counted from 1. It never changes: nothing is removed from a session. */
  n: number;
  from: string;
  /** Whose it is, and for a step or a result, the tools it is of. */
  kind: 'reviewer' | 'assistant' | 'result' | 'summary';
  tools: string[];
  at?: string;
  text: string;
  /** Set for a step of a delegated task: the task's title. Its history is never in front of the model. */
  delegated?: string;
  /** Before the latest summary, so no longer in front of the model. */
  earlier: boolean;
}

/**
 * Every message, step and result of a run of turns, in order. A result is a message of its own: it is what is
 * searched for most. A delegated task's whole history follows the report it returned, numbered with the rest.
 */
export function sessionMessages(turns: Turn[]): Message[] {
  const out: Message[] = [];
  const cut = turns.findLastIndex((t) => t.role === 'summary');
  const walk = (list: Turn[], earlierUpTo: number, task?: string) => {
    const calls = new Map<string, string>();
    const who = (whose: string) => (task ? `helper on "${task}": ${whose}` : whose);
    list.forEach((t, i) => {
      const earlier = i < earlierUpTo;
      const add = (kind: Message['kind'], from: string, text: string, at?: string, tools: string[] = []) =>
        out.push({
          n: out.length + 1,
          kind,
          tools,
          from,
          text,
          earlier,
          ...(at ? { at } : {}),
          ...(task ? { delegated: task } : {}),
        });
      if (t.role === 'user')
        add(
          task ? 'assistant' : 'reviewer',
          task && i === 0 ? `your brief for "${task}"` : who('reviewer'),
          t.text,
          t.at,
        );
      else if (t.role === 'summary')
        add('summary', 'summary of the session up to there', [t.text, t.ledger].filter(Boolean).join('\n\n'), t.at);
      else if (t.role === 'assistant') {
        for (const c of t.toolCalls) calls.set(c.id, JSON.stringify(c.input ?? {}));
        const steps = t.toolCalls.map((c) => `[called ${c.name} with ${calls.get(c.id)}]`).join('\n');
        // Numbered even when empty, so that a message's number does not depend on what it holds.
        add(
          'assistant',
          who('you'),
          [t.text, steps].filter(Boolean).join('\n'),
          t.at,
          t.toolCalls.map((c) => c.name),
        );
      } else {
        for (const r of t.results) {
          add(
            'result',
            who(
              `result of ${r.name}${calls.has(r.id) ? ` with ${calls.get(r.id)}` : ''}${r.isError ? ' (failed)' : ''}`,
            ),
            r.content,
            undefined,
            [r.name],
          );
          if (r.delegated) walk(r.delegated.turns, Infinity, r.delegated.title);
        }
      }
    });
  };
  walk(turns, cut);
  return out;
}

/** What search_conversation reaches: everything before the latest summary, and every delegated task's history. */
const reachable = (m: Message) => m.earlier || m.delegated !== undefined;

/** How much is shown on each side of a match. */
const AROUND = 400;
const EXCERPTS_PER_MESSAGE = 3;
const MATCHES_PER_CALL = 20;
/** How much of one message is returned at a time when it is asked for whole. */
const READ_CHARS = 60_000;

/** The text around the first few places a search word is found, or null when the text does not hold every word. */
function excerpts(text: string, words: RegExp[]): string[] | null {
  if (!words.every((w) => new RegExp(w.source, 'iu').test(text))) return null;
  const out: string[] = [];
  let covered = -1;
  for (const m of text.matchAll(new RegExp(words.map((w) => w.source).join('|'), 'giu'))) {
    if (m.index < covered) continue;
    const from = Math.max(0, m.index - AROUND);
    const to = Math.min(text.length, m.index + m[0].length + AROUND);
    out.push(`${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`);
    covered = to;
    if (out.length === EXCERPTS_PER_MESSAGE) break;
  }
  return out;
}

// What the assistant can look up in its own session, once the earlier part of it has been summarized.
export function sessionTools(kit: ToolKit): AgentTool[] {
  const { ctx, store } = kit;

  return [
    defineTool(
      'search_conversation',
      'Look up what was said or returned earlier in this session, before it was summarized for you, and everything ' +
        "the helpers of your delegated tasks did and read, which you were given only the reports of: the reviewer's " +
        'messages, your answers and steps, and the results your tools returned, word for word. Use it when the summary ' +
        "you were given leaves out a detail you need, such as the reviewer's exact instruction, an id, or a passage " +
        'you read. Give query to search: a message matches when it holds every word, in any order and any case; put a ' +
        'phrase in double quotes to match it exactly, and * stands for the rest of a word. Each match comes with its ' +
        "message number and the text around it. Narrow a search with from (the reviewer's messages, your own, or " +
        'what tools returned) and with tool (only steps and results of that tool, such as read_pages). With from or ' +
        "tool and no query, every such message is listed, oldest first; from delegated lists only the helpers' work. " +
        'Give message to read one in full. Only what is no longer, or never was, in front of you is covered. To quote a document in a finding, read the page again ' +
        'with read_pages: an old result shows what the page said then, cut to what was returned.',
      z.object({
        query: z.string().min(1).max(500).optional().describe('Words to find. Omit when reading one message.'),
        from: z
          .enum(['reviewer', 'assistant', 'results', 'delegated'])
          .optional()
          .describe(
            "Only the reviewer's messages, only your own answers and steps, only what tools returned, or only the work of your delegated tasks.",
          ),
        tool: z
          .string()
          .max(100)
          .optional()
          .describe("Only your steps that called this tool and what it returned, by the tool's name."),
        message: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('The number of a message to read in full, from an earlier search.'),
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            'With query: how many matches to skip, from next_start. With message: the character to start from, from next_start.',
          ),
      }),
      async ({ query, from, tool, message, start = 0 }) => {
        const all = sessionMessages(store.loadChat(ctx.chatId).turns);
        const messages = all.filter(reachable);
        const helpers = messages.some((m) => m.delegated !== undefined);
        if (messages.length === 0)
          return {
            note: 'Nothing in this session has been summarized or delegated: the whole conversation is in front of you.',
          };
        const where = helpers ? 'from before the summary and from delegated tasks' : 'from before the summary';

        if (message !== undefined) {
          const m = all[message - 1];
          if (!m || !reachable(m))
            throw new Error(
              m
                ? `Message ${message} is in front of you already; only what was summarized or delegated is looked up here.`
                : `There is no message ${message} ${where}. The session has ${all.length} messages.`,
            );
          const end = Math.min(m.text.length, start + READ_CHARS);
          return {
            message: m.n,
            from: m.from,
            ...(m.at ? { at: m.at } : {}),
            text: m.text.slice(start, end),
            ...(end < m.text.length
              ? {
                  next_start: end,
                  note: `Characters ${start + 1} to ${end} of ${m.text.length}. Call again with start set to next_start for the rest.`,
                }
              : {}),
          };
        }
        if (!query && !from && !tool)
          throw new Error('Give query to search the earlier conversation, or message to read one message of it.');

        const kind = from === 'results' ? 'result' : from === 'delegated' ? undefined : from;
        const within = messages.filter(
          (m) =>
            (!kind || m.kind === kind) &&
            (from !== 'delegated' || m.delegated !== undefined) &&
            (!tool || m.tools.includes(tool)),
        );
        const terms = [...(query ?? '').matchAll(/"([^"]+)"|(\S+)/g)]
          .map((m) => m[1] ?? m[2])
          .filter((term) => term.replace(/\*/g, '').trim());
        if (query && terms.length === 0) throw new Error('The query has no words to look for.');
        const words = terms.map((term) => new RegExp(termPattern(term), 'iu'));
        const found = within.flatMap((m) => {
          // With nothing to look for, each message of the kind asked for is shown by how it begins.
          const at = words.length
            ? excerpts(m.text, words)
            : [m.text.length > 2 * AROUND ? `${m.text.slice(0, 2 * AROUND)}…` : m.text];
          return at
            ? [{ message: m.n, from: m.from, ...(m.at ? { at: m.at } : {}), chars: m.text.length, excerpts: at }]
            : [];
        });
        const page = found.slice(start, start + MATCHES_PER_CALL);
        const next = start + page.length;
        return {
          searched: `${within.length} ${within.length === messages.length ? '' : `of ${messages.length} `}messages ${where}`,
          matches: page,
          ...(next < found.length
            ? {
                next_start: next,
                note: `Showing ${start + 1} to ${next} of ${found.length} messages that match. Call again with start set to next_start for the rest.`,
              }
            : {}),
          ...(found.length === 0
            ? {
                note:
                  within.length === 0
                    ? `No message of that kind is ${where}.`
                    : 'No message holds all of these words. Try fewer or other words: the wording then may have been different.',
              }
            : {}),
        };
      },
    ),
  ];
}
