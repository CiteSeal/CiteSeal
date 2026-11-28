/**
 * A short name for a review, made from the first thing the person asked. No model is involved:
 * the title has to exist before the first reply, and it must not cost a call or send anything.
 */

const OPENERS = [
  /^(hi|hello|hey|ok|okay|so|right)\b[\s,.!:-]*/i,
  /^(please|kindly)\s+/i,
  /^(can|could|would|will)\s+you\s+(please\s+)?/i,
  /^i\s*(want|need|would like|'d like|’d like)\s+(you\s+)?to\s+/i,
  /^i\s*(want|need|would like|'d like|’d like)\s+/i,
  /^(let's|let’s|lets)\s+/i,
  /^help\s+me\s+(to\s+)?/i,
  /^(go ahead and|go and|try to)\s+/i,
];
/** Words a title should not end on when it has been cut short. */
const DANGLING = /\s+(a|an|the|and|or|of|for|to|in|on|at|by|with|from|that|which|any|each|every|its|their|this|these|is|are)$/i;
const MAX = 48;

export function reviewTitle(firstMessage: string, taken: Iterable<string> = []): string {
  // What the app appends about attached files is not part of the question.
  let text = firstMessage.split('\n\nI have just added ')[0];
  // The first line that says something, without list or quote markers.
  text = text.split('\n').map((l) => l.replace(/^[\s>*#-]+/, '').trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
  text = text.replace(/\s+/g, ' ');
  for (let changed = true; changed;) {
    changed = false;
    for (const opener of OPENERS) {
      const next = text.replace(opener, '');
      if (next !== text && next.length > 0) { text = next; changed = true; }
    }
  }
  // One sentence is enough, as long as it is not just a greeting-sized fragment.
  const sentence = /^(.{12,}?[.?!])(\s|$)/.exec(text)?.[1];
  if (sentence) text = sentence;
  // Where the first clause already says what the review is, the rest is detail.
  if (text.length > MAX) {
    const clause = /^(.{16,}?)(?:[,;:]|\s[-–—]\s|\s(?:and then|then|so that|because)\s)/.exec(text)?.[1];
    if (clause && clause.length <= MAX) text = clause;
  }
  text = text.replace(/[\s.?!,;:–—-]+$/, '');
  if (text.length > MAX) {
    const cut = text.slice(0, MAX + 1);
    text = cut.slice(0, Math.max(cut.lastIndexOf(' '), 24)).replace(/[\s,;:–—-]+$/, '');
    while (DANGLING.test(text)) text = text.replace(DANGLING, '');
    text += '…';
  }
  text = text ? text[0].toUpperCase() + text.slice(1) : 'Review';

  // Two reviews in a project never carry the same name.
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  if (!used.has(text.toLowerCase())) return text;
  for (let n = 2; ; n++) if (!used.has(`${text} (${n})`.toLowerCase())) return `${text} (${n})`;
}
