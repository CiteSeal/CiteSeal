import { z } from 'zod';
import { termPattern } from '../../../shared/searchTerms';
import type { Turn } from '../../../shared/types';
import { type AgentTool, defineTool, type ToolKit } from './define';

/** One thing said or returned in the session, as the model can search for it and ask for it. */
interface Message {
  /** Its place in the session, counted from 1. It never changes: nothing is removed from a session. */
  n: number;
  from: string;
  at?: string;
  text: string;
}

/** Every message, step and result of a run of turns, in order. A result is a message of its own: it is what is searched for most. */
export function sessionMessages(turns: Turn[]): Message[] {
  const out: Message[] = [];
  const add = (from: string, text: string, at?: string) => out.push({ n: out.length + 1, from, text, ...(at ? { at } : {}) });
  const calls = new Map<string, string>();
  for (const t of turns) {
    if (t.role === 'user') add('reviewer', t.text, t.at);
    else if (t.role === 'summary') add('summary of the session up to there', t.text, t.at);
    else if (t.role === 'assistant') {
      for (const c of t.toolCalls) calls.set(c.id, JSON.stringify(c.input ?? {}));
      const steps = t.toolCalls.map((c) => `[called ${c.name} with ${calls.get(c.id)}]`).join('\n');
      // Numbered even when empty, so that a message's number does not depend on what it holds.
      add('you', [t.text, steps].filter(Boolean).join('\n'), t.at);
    } else {
      for (const r of t.results) add(`result of ${r.name}${calls.has(r.id) ? ` with ${calls.get(r.id)}` : ''}${r.isError ? ' (failed)' : ''}`, r.content);
    }
  }
  return out;
}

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
      'Look up what was said or returned earlier in this session, before it was summarized for you: the reviewer\'s ' +
        'messages, your answers and steps, and the results your tools returned, word for word. Use it when the summary ' +
        'you were given leaves out a detail you need, such as the reviewer\'s exact instruction, an id, or a passage ' +
        'you read. Give query to search: a message matches when it holds every word, in any order and any case; put a ' +
        'phrase in double quotes to match it exactly, and * stands for the rest of a word. Each match comes with its ' +
        'message number and the text around it. Give message to read one of them in full. Only the part of the ' +
        'session that is no longer in front of you is covered. To quote a document in a finding, read the page again ' +
        'with read_pages: an old result shows what the page said then, cut to what was returned.',
      z.object({
        query: z.string().min(1).max(500).optional().describe('Words to find. Omit when reading one message.'),
        message: z.number().int().min(1).optional().describe('The number of a message to read in full, from an earlier search.'),
        start: z.number().int().min(0).optional().describe('With query: how many matches to skip, from next_start. With message: the character to start from, from next_start.'),
      }),
      async ({ query, message, start = 0 }) => {
        // Only the part before the latest summary is read: the rest of a long session is not needed here.
        const earlier = store.turnsBeforeSummary(ctx.chatId);
        if (!earlier) return { note: 'Nothing in this session has been summarized: the whole conversation is in front of you.' };
        const messages = sessionMessages(earlier);

        if (message !== undefined) {
          const m = messages[message - 1];
          if (!m) throw new Error(`There is no message ${message} before the summary. The earlier part of the session has ${messages.length} messages.`);
          const end = Math.min(m.text.length, start + READ_CHARS);
          return {
            message: m.n, from: m.from, ...(m.at ? { at: m.at } : {}), text: m.text.slice(start, end),
            ...(end < m.text.length ? { next_start: end, note: `Characters ${start + 1} to ${end} of ${m.text.length}. Call again with start set to next_start for the rest.` } : {}),
          };
        }
        if (!query) throw new Error('Give query to search the earlier conversation, or message to read one message of it.');

        const terms = [...query.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => m[1] ?? m[2]).filter((term) => term.replace(/\*/g, '').trim());
        if (terms.length === 0) throw new Error('The query has no words to look for.');
        const words = terms.map((term) => new RegExp(termPattern(term), 'iu'));
        const found = messages.flatMap((m) => {
          const at = excerpts(m.text, words);
          return at ? [{ message: m.n, from: m.from, ...(m.at ? { at: m.at } : {}), chars: m.text.length, excerpts: at }] : [];
        });
        const page = found.slice(start, start + MATCHES_PER_CALL);
        const next = start + page.length;
        return {
          searched: `${messages.length} messages from before the summary`,
          matches: page,
          ...(next < found.length ? { next_start: next, note: `Showing ${start + 1} to ${next} of ${found.length} messages that match. Call again with start set to next_start for the rest.` } : {}),
          ...(found.length === 0 ? { note: 'No message holds all of these words. Try fewer or other words: the wording then may have been different.' } : {}),
        };
      },
    ),
  ];
}
