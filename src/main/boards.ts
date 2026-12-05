import type { Board, BoardItem, Project } from '../shared/types';
import { HIGHLIGHT_COLORS } from '../shared/types';
import type { AuditLog } from './audit';
import type { Store } from './store';
import { newId, now } from './util';

/**
 * Boards: a project's highlights and notes laid out by hand. A card on a board shows a highlight; it holds no words of
 * its own, so what it quotes is what the highlight quotes, checked against its page when it was made. A note on a board
 * is a person's own words and quotes nothing.
 */

/** The most cards one board holds. */
export const MAX_BOARD_ITEMS = 2000;
/** How far from the board's corner a card may be put, either way. */
const REACH = 100_000;
export const CARD_WIDTH = { min: 140, max: 1200 } as const;
export const GROUP_HEIGHT = { min: 80, max: 20_000 } as const;

const within = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v))) : fallback;

/** A board's name as kept: one line, not empty. */
function boardName(name: string): string {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!n) throw new Error('Give the board a name.');
  return n;
}

/**
 * The cards as they are kept: each on the board, of a usual size, and a highlight only once. A card for a highlight
 * that is not in the project is refused, unless it was on the board already (its highlight removed on another computer).
 */
export function checkItems(items: unknown[], project: Project, store: Store, before: BoardItem[]): BoardItem[] {
  if (items.length > MAX_BOARD_ITEMS) throw new Error(`A board holds up to ${MAX_BOARD_ITEMS} cards.`);
  const known = new Set(store.db.annotations.filter((a) => a.projectId === project.id).map((a) => a.id));
  const had = new Set(before.flatMap((i) => (i.kind === 'excerpt' ? [i.annotationId] : [])));
  const seenIds = new Set<string>();
  const seenMarks = new Set<string>();
  const out: BoardItem[] = [];
  for (const raw of items) {
    const i = raw as Record<string, unknown>;
    const id = typeof i.id === 'string' && i.id && !seenIds.has(i.id) ? i.id.slice(0, 80) : newId('card');
    seenIds.add(id);
    const place = {
      x: within(i.x, -REACH, REACH, 0),
      y: within(i.y, -REACH, REACH, 0),
      ...(i.w === undefined ? {} : { w: within(i.w, CARD_WIDTH.min, CARD_WIDTH.max, 280) }),
    };
    if (i.kind === 'excerpt') {
      const annotationId = String(i.annotationId ?? '');
      if (!known.has(annotationId) && !had.has(annotationId)) throw new Error('That highlight no longer exists.');
      if (seenMarks.has(annotationId)) continue;
      seenMarks.add(annotationId);
      out.push({ id, kind: 'excerpt', annotationId, ...place });
    } else if (i.kind === 'note') {
      const color = HIGHLIGHT_COLORS.find((c) => c === i.color);
      out.push({
        id,
        kind: 'note',
        text: String(i.text ?? '').slice(0, 10_000),
        ...(color ? { color } : {}),
        ...place,
      });
    } else if (i.kind === 'group') {
      out.push({
        id,
        kind: 'group',
        title: String(i.title ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200),
        h: within(i.h, GROUP_HEIGHT.min, GROUP_HEIGHT.max, 300),
        ...place,
      });
    } else throw new Error('A card on a board is a highlight, a note or a group.');
  }
  return out;
}

/** What changed between two layouts of a board, in counts and the highlights brought on or taken off. */
export function boardChanges(before: BoardItem[], after: BoardItem[]) {
  const was = new Map(before.map((i) => [i.id, i]));
  const is = new Map(after.map((i) => [i.id, i]));
  const added = after.filter((i) => !was.has(i.id));
  const removed = before.filter((i) => !is.has(i.id));
  let moved = 0;
  let edited = 0;
  for (const i of after) {
    const o = was.get(i.id);
    if (!o) continue;
    if (o.x !== i.x || o.y !== i.y || o.w !== i.w || (o.kind === 'group' && i.kind === 'group' && o.h !== i.h)) moved++;
    if (
      (o.kind === 'note' && i.kind === 'note' && (o.text !== i.text || o.color !== i.color)) ||
      (o.kind === 'group' && i.kind === 'group' && o.title !== i.title)
    )
      edited++;
  }
  const marks = (list: BoardItem[]) => list.flatMap((i) => (i.kind === 'excerpt' ? [i.annotationId] : []));
  const notes = (list: BoardItem[]) => list.filter((i) => i.kind === 'note').length;
  const groups = (list: BoardItem[]) => list.filter((i) => i.kind === 'group').length;
  return {
    highlightsAdded: marks(added),
    highlightsRemoved: marks(removed),
    notesAdded: notes(added),
    notesRemoved: notes(removed),
    groupsAdded: groups(added),
    groupsRemoved: groups(removed),
    moved,
    edited,
    // A note's own words are kept in the log when it is written or changed, as a comment's are.
    notes: after
      .filter((i): i is Extract<BoardItem, { kind: 'note' }> => i.kind === 'note')
      .filter((i) => {
        const o = was.get(i.id);
        return !o || (o.kind === 'note' && o.text !== i.text);
      })
      .map((i) => i.text),
  };
}

export function createBoard(
  deps: { store: Store; audit: AuditLog },
  project: Project,
  name: string,
  items: unknown[],
  actor: string,
): Board {
  const board: Board = {
    id: newId('board'),
    projectId: project.id,
    name: boardName(name),
    items: checkItems(items, project, deps.store, []),
    by: actor,
    at: now(),
  };
  deps.store.db.boards = [...deps.store.db.boards, board];
  deps.store.save();
  deps.audit.append({
    actor,
    projectId: project.id,
    action: 'board.create',
    detail: { boardId: board.id, name: board.name, ...boardChanges([], board.items) },
  });
  return board;
}

/** Changes a board's name, its cards, or both. The cards given are all of them, as the screen lays them out. */
export function saveBoard(
  deps: { store: Store; audit: AuditLog },
  project: Project,
  input: { id: string; name?: string; items?: unknown[] },
  actor: string,
): Board {
  const db = deps.store.db;
  const before = db.boards.find((b) => b.id === input.id && b.projectId === project.id);
  if (!before) throw new Error('That board no longer exists.');
  const name = input.name === undefined ? before.name : boardName(input.name);
  const items = input.items ? checkItems(input.items, project, deps.store, before.items) : before.items;
  const board: Board = { ...before, name, items, updatedAt: now(), updatedBy: actor };
  db.boards = db.boards.map((b) => (b.id === board.id ? board : b));
  deps.store.save();
  deps.audit.append({
    actor,
    projectId: project.id,
    action: 'board.save',
    detail: {
      boardId: board.id,
      name,
      ...(name !== before.name ? { renamedFrom: before.name } : {}),
      ...boardChanges(before.items, items),
    },
  });
  return board;
}

export function deleteBoard(
  deps: { store: Store; audit: AuditLog },
  project: Project,
  boardId: string,
  actor: string,
): void {
  const db = deps.store.db;
  const gone = db.boards.find((b) => b.id === boardId && b.projectId === project.id);
  if (!gone) return;
  db.boards = db.boards.filter((b) => b.id !== boardId);
  deps.store.save();
  // What was on it stays in the log: the highlights it showed, and the words of its notes.
  deps.audit.append({
    actor,
    projectId: project.id,
    action: 'board.delete',
    detail: {
      boardId,
      name: gone.name,
      ...boardChanges(gone.items, []),
      notes: gone.items.flatMap((i) => (i.kind === 'note' ? [i.text] : [])),
    },
  });
}

/** A project's boards, oldest first. */
export function boardsOf(store: Store, projectId: string): Board[] {
  return store.db.boards.filter((b) => b.projectId === projectId).sort((a, b) => a.at.localeCompare(b.at));
}
