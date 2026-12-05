import type { ChatMeta, ToolResult, Turn, UnreadPassage } from '../shared/types';

/*
 * What a project's models were not sent because a provider refused it, gathered from its sessions: every result
 * marked withheld, in a session or in one of its helpers, with the document and pages it held. A passage counts as
 * read when a reading in any session of the project, before or after, returned the same pages, or the project's
 * backup reader read it in its place. Nothing is stored for this: the sessions are the record.
 */

/** "561-615" as a first and last page; a single page as both. */
function span(pages: string): [number, number] | null {
  const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(pages.trim());
  if (!m) return null;
  const a = Number(m[1]);
  return [a, m[2] ? Number(m[2]) : a];
}

export interface Reading {
  evidenceId: string;
  pages: [number, number];
  by: string;
  chatId: string;
  at: string;
}

/** Every step of a session and of the helpers it started, with the model that took it. */
function* steps(turns: Turn[], label: string): Generator<{ result: ToolResult; by: string }> {
  let by = label;
  for (const t of turns) {
    if (t.role === 'assistant') by = t.model || label;
    if (t.role !== 'tool') continue;
    for (const r of t.results) {
      yield { result: r, by };
      if (r.delegated) yield* steps(r.delegated.turns, by);
    }
  }
}

/** What a reading tool's result returned, from its first line, where it says. */
function readingOf(r: ToolResult): { evidenceId: string; pages: [number, number] } | null {
  if (r.isError || r.withheld) return null;
  try {
    const head = JSON.parse(r.content.split('\n')[0]) as { evidence_id?: unknown; returned?: unknown };
    if (typeof head.evidence_id !== 'string' || typeof head.returned !== 'string') return null;
    const pages = span(head.returned);
    return pages ? { evidenceId: head.evidence_id, pages } : null;
  } catch {
    return null;
  }
}

/** What one session holds for `unreadPassages`: the passages withheld in it, and the pages it read. */
export interface SessionMarks {
  gaps: UnreadPassage[];
  readings: Reading[];
}

/** One session's withheld passages and readings, worked out once and kept until the session changes. */
export function sessionMarks({ meta, turns }: { meta: ChatMeta; turns: Turn[] }): SessionMarks {
  const gaps: UnreadPassage[] = [];
  const readings: Reading[] = [];
  {
    const label = meta.modelLabel?.split(' · ').pop() ?? meta.modelLabel ?? '';
    for (const { result: r, by } of steps(turns, label)) {
      const at = r.startedAt ?? meta.createdAt;
      const w = r.withheld;
      if (w?.evidenceId && w.pages) {
        gaps.push({
          evidenceId: w.evidenceId,
          name: w.name ?? w.evidenceId,
          pages: w.pages,
          refusedBy: w.profile,
          code: w.code,
          chatId: meta.id,
          chatTitle: meta.title,
          at,
          ...(w.readBy ? { readLater: { by: w.readBy, chatId: meta.id, at } } : {}),
        });
        continue;
      }
      const read = readingOf(r);
      if (read) readings.push({ ...read, by, chatId: meta.id, at });
    }
  }
  return { gaps, readings };
}

/** The passages a project's models were not sent, oldest first, each with whether it has been read since. */
export function unreadPassages(sessions: { meta: ChatMeta; turns: Turn[] }[]): UnreadPassage[] {
  return unreadFromMarks(sessions.map(sessionMarks));
}

/** The same, from each session's marks: a passage withheld in one is read if a reading in any covers it. */
export function unreadFromMarks(marks: SessionMarks[]): UnreadPassage[] {
  // Copies: what is kept for a session is not changed by what another session closes.
  const gaps = marks.flatMap((m) => m.gaps.map((g) => ({ ...g })));
  const readings = marks.flatMap((m) => m.readings);
  for (const g of gaps) {
    if (g.readLater) continue;
    const want = span(g.pages);
    if (!want) continue;
    const by = readings.find((x) => x.evidenceId === g.evidenceId && x.pages[0] <= want[0] && x.pages[1] >= want[1]);
    if (by) g.readLater = { by: by.by, chatId: by.chatId, at: by.at };
  }
  // The same pages refused more than once are one gap: the first refusal, read later if any reading closed it.
  const seen = new Map<string, UnreadPassage>();
  for (const g of gaps.sort((a, b) => a.at.localeCompare(b.at))) {
    const key = `${g.evidenceId}|${g.pages}`;
    const had = seen.get(key);
    if (!had) seen.set(key, g);
    else if (!had.readLater && g.readLater) had.readLater = g.readLater;
  }
  return [...seen.values()];
}

/**
 * The pages of one document read in a project's sessions and their helpers, merged into runs, with the models that
 * read them: so the assistant can see what is already read before it hands the same pages out again.
 */
export function pagesRead(
  sessions: { meta: ChatMeta; turns: Turn[] }[],
  evidenceId: string,
): { pages: string; by: string[] }[] {
  const byPage = new Map<number, Set<string>>();
  for (const { meta, turns } of sessions) {
    const label = meta.modelLabel?.split(' · ').pop() ?? meta.modelLabel ?? '';
    for (const { result, by } of steps(turns, label)) {
      const read = readingOf(result);
      if (!read || read.evidenceId !== evidenceId) continue;
      for (let p = read.pages[0]; p <= read.pages[1]; p++) (byPage.get(p) ?? byPage.set(p, new Set()).get(p)!).add(by);
    }
  }
  const runs: { from: number; to: number; by: Set<string> }[] = [];
  for (const p of [...byPage.keys()].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && last.to === p - 1) {
      last.to = p;
      for (const b of byPage.get(p)!) last.by.add(b);
    } else runs.push({ from: p, to: p, by: new Set(byPage.get(p)) });
  }
  return runs.map((r) => ({ pages: r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`, by: [...r.by] }));
}
