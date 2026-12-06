import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  Board,
  BoardItem,
  HighlightColor,
  HighlightEntry,
  PassageEnd,
  PassageLinkView,
  Project,
} from '../../shared/types';
import { HIGHLIGHT_COLORS } from '../../shared/types';
import { clip, errorText } from '../../shared/text';
import { api, onProjectChanged } from './api';
import type { Ctx } from './App';
import { BoardLinkEditor } from './BoardLink';
import { endOf, passagePlace, passageWords } from './PassageLinks';
import { Picker } from './Picker';
import { recall, remember } from './remembered';
import { Overflow } from './Overflow';
import { MOD_KEY } from './filesShared';
import { ConfirmDialog, count, Empty, Icon, Loading } from './ui';

// The Board tab: a project's highlights and notes laid out by hand, grouped, with the links between passages drawn.

/** The usual width of a card, and the size a new group starts at. */
const CARD_W = 260;
const GROUP = { w: 560, h: 380 };
/** How far an arrow key moves a card, and with Shift. */
const STEP = 10;
const BIG_STEP = 50;
/** Room left past the cards furthest out, to drop more there. */
const MARGIN = 600;
const DRAG_TYPE = 'application/x-citeseal-highlight';
/** How many highlights the list draws before asking for words to narrow it. */
const LISTED = 300;
/** How far the board zooms out and in, and how far one press of − or + goes. */
const ZOOM = { min: 0.1, max: 2.5, step: 1.25 } as const;
/** How wide a card can be made, as the main process keeps it (`CARD_WIDTH` in boards.ts); a group's least size. */
const CARD = { min: 140, max: 1200 } as const;
const GROUP_MIN = { w: 200, h: 120 } as const;
/** How far one press of an arrow key moves the board, and changes a card's width with Alt. */
const PAN_STEP = 80;
const WIDTH_STEP = 20;
const clampZoom = (k: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, k));
/** Where the board is looked at from: its zoom, and where its corner is in the window. */
interface View {
  k: number;
  x: number;
  y: number;
}
const START: View = { k: 1, x: 0, y: 0 };
const viewKey = (boardId: string) => `citeseal:board-view:${boardId}`;
function readView(boardId: string): View {
  try {
    const v = JSON.parse(recall(viewKey(boardId)) ?? 'null') as Partial<View> | null;
    if (v && [v.k, v.x, v.y].every((n) => typeof n === 'number' && Number.isFinite(n)))
      return { k: clampZoom(v.k!), x: v.x!, y: v.y! };
  } catch {
    /* kept in an older form: start from the corner */
  }
  return START;
}
/** How long a card just put on the board, or a link just made, keeps its arrival. */
const ARRIVAL_MS = 1400;

type Excerpt = Extract<BoardItem, { kind: 'excerpt' }>;
type Group = Extract<BoardItem, { kind: 'group' }>;

const newId = () => `card_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
const widthOf = (i: BoardItem) => i.w ?? (i.kind === 'group' ? GROUP.w : CARD_W);
const boardKey = (projectId: string) => `citeseal:board:${projectId}`;

/** The cards whose corner is inside a group: they move with it. */
function inside(g: Group, items: BoardItem[]): string[] {
  const w = widthOf(g);
  return items
    .filter((i) => i.id !== g.id && i.kind !== 'group' && i.x >= g.x && i.x < g.x + w && i.y >= g.y && i.y < g.y + g.h)
    .map((i) => i.id);
}

export function BoardTab(props: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number, quote?: string): void;
  /** Opens the two passages of a link side by side, each at its page. */
  openSideBySide?(a: PassageEnd, b: PassageEnd): void;
  /** Counts each time the document screen is closed: highlights may have changed there. */
  changed: number;
  goHighlights(): void;
}) {
  const { ctx, project, readOnly } = props;
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [highlights, setHighlights] = useState<HighlightEntry[]>([]);
  const [links, setLinks] = useState<PassageLinkView[]>([]);
  const [boardId, setBoardId] = useState(() => recall(boardKey(project.id)) ?? '');
  const [items, setItems] = useState<BoardItem[]>([]);
  /** The cards as last drawn, for a move to be kept as it ends. */
  const itemsNow = useRef(items);
  itemsNow.current = items;
  /** A save or a move under way: what the server says of the board is not laid over it until it is done. */
  const busy = useRef(0);
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  const loadAll = useCallback(async () => {
    try {
      const [b, h, l] = await Promise.all([
        api.listBoards(project.id),
        api.listHighlights(project.id),
        api.listPassageLinks(project.id),
      ]);
      setBoards(b ?? []);
      setHighlights(h ?? []);
      setLinks(l ?? []);
    } catch (err) {
      ctx.notify(errorText(err));
      setBoards((x) => x ?? []);
    }
  }, [project.id, ctx]);
  useEffect(() => void loadAll(), [loadAll, props.changed]);
  useEffect(() => onProjectChanged(project.id, ['project'], () => void loadAll()), [project.id, loadAll]);

  const board = boards?.find((b) => b.id === boardId) ?? boards?.[0] ?? null;
  useEffect(() => {
    if (board && board.id !== boardId) setBoardId(board.id);
  }, [board, boardId]);
  useEffect(() => {
    if (board) remember(boardKey(project.id), board.id);
  }, [board, project.id]);
  // The board as kept, laid out here, unless a card is being moved or saved.
  const stamp = board ? `${board.id}|${board.updatedAt ?? board.at}` : '';
  useEffect(() => {
    if (busy.current === 0) setItems(board?.items ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the board's stamp, not the identity of its items array
  }, [stamp]);

  /** Lays the cards out as given and keeps them so, one save after another in the order made. */
  const commit = (next: BoardItem[]) => {
    if (!board || readOnly) return;
    setItems(next);
    busy.current++;
    const id = board.id;
    saving.current = saving.current
      .then(() => api.saveBoard(project.id, { id, items: next }))
      .then(
        (saved) => setBoards((all) => all?.map((b) => (b.id === saved.id ? saved : b)) ?? all),
        async (err) => {
          // The screen does not keep showing what was not kept: the board goes back to how it was last saved.
          ctx.notify(`The board could not be saved: ${errorText(err)} It is shown as it was last saved.`);
          try {
            const fresh = (await api.listBoards(project.id)) ?? [];
            setBoards(fresh);
            setItems(fresh.find((b) => b.id === id)?.items ?? []);
          } catch {
            /* the board stays as drawn; the notice has said it was not saved */
          }
        },
      )
      .finally(() => {
        busy.current--;
      });
  };
  /** The latest save, for a move still waiting on the keyboard to be kept when the tab is left. */
  const commitNow = useRef(commit);
  commitNow.current = commit;

  const byId = useMemo(() => new Map(highlights.map((h) => [h.id, h])), [highlights]);
  const onBoard = useMemo(
    () => new Map(items.flatMap((i) => (i.kind === 'excerpt' ? [[i.annotationId, i.id] as const] : []))),
    [items],
  );

  // ---------- making and naming boards ----------
  const [naming, setNaming] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const makeBoard = async () => {
    if (making) return;
    setMaking(true);
    try {
      const n = (boards?.length ?? 0) + 1;
      const made = await api.createBoard(project.id, n === 1 ? 'Board' : `Board ${n}`);
      setBoards((all) => [...(all ?? []), made]);
      setBoardId(made.id);
      setItems([]);
      setNaming(made.name);
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setMaking(false);
    }
  };
  const rename = async (name: string) => {
    setNaming(null);
    if (!board || !name.trim() || name.trim() === board.name) return;
    try {
      const saved = await api.saveBoard(project.id, { id: board.id, name });
      setBoards((all) => all?.map((b) => (b.id === saved.id ? saved : b)) ?? all);
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };

  // ---------- the canvas ----------
  const canvas = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // ---------- looking around the board: zoom and pan ----------
  /** Where the board is looked at from, kept for each board on this computer. */
  const [view, setView] = useState<View>(START);
  const viewNow = useRef(view);
  viewNow.current = view;
  const boardIdShown = board?.id;
  useEffect(() => {
    if (boardIdShown) setView(readView(boardIdShown));
  }, [boardIdShown]);
  useEffect(() => {
    if (boardIdShown) remember(viewKey(boardIdShown), JSON.stringify(view));
  }, [view, boardIdShown]);
  /** The size of the window onto the board. */
  const [port, setPort] = useState({ w: 800, h: 600 });
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setPort({ w: el.clientWidth || 800, h: el.clientHeight || 600 });
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    measure();
    return () => watch.disconnect();
  }, [boardIdShown]);
  /** Zooms by a factor about a point of the window (its middle when none is given), keeping that point still. */
  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) =>
      setView((v) => {
        const k = clampZoom(v.k * factor);
        const px = cx ?? (scroller.current?.clientWidth ?? 800) / 2;
        const py = cy ?? (scroller.current?.clientHeight ?? 600) / 2;
        return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
      }),
    [],
  );
  /** A point of the window, as a place on the board. */
  const onBoardAt = (clientX: number, clientY: number) => {
    const r = scroller.current?.getBoundingClientRect();
    const v = viewNow.current;
    return { x: (clientX - (r?.left ?? 0) - v.x) / v.k, y: (clientY - (r?.top ?? 0) - v.y) / v.k };
  };
  // A scroll moves the board; a pinch, or a scroll with Cmd or Ctrl held, zooms about the pointer. Registered by
  // hand because it must stop the window scrolling.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey)
        zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
      else {
        const line = e.deltaMode === 1 ? 16 : 1;
        setView((v) => ({ ...v, x: v.x - e.deltaX * line, y: v.y - e.deltaY * line }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, boardIdShown]);
  /** Moving the board by dragging its background. */
  const pan = useRef<{ px: number; py: number; x: number; y: number; pointer: number } | null>(null);
  const [panning, setPanning] = useState(false);

  /** Each card's height as drawn, for the lines between passages to meet their middles. */
  const [heights, setHeights] = useState<Record<string, number>>({});
  // Measured when cards come or go, and then only when one changes size (its words, or its width): moving a card
  // does not change its height, so a drag reads nothing from the page.
  const cardIds = items.map((i) => i.id).join(',');
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const read = () =>
      setHeights((was) => {
        const next: Record<string, number> = {};
        let changed = false;
        for (const card of el.querySelectorAll<HTMLElement>('[data-card]')) {
          const id = card.dataset.card!;
          next[id] = card.offsetHeight;
          if (was[id] !== next[id]) changed = true;
        }
        return changed || Object.keys(was).length !== Object.keys(next).length ? next : was;
      });
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(read);
    for (const card of el.querySelectorAll<HTMLElement>('[data-card]')) watch.observe(card);
    return () => watch.disconnect();
  }, [cardIds, boardIdShown]);
  const extent = useMemo(() => {
    let w = 0;
    let h = 0;
    for (const i of items) {
      w = Math.max(w, i.x + widthOf(i));
      h = Math.max(h, i.y + (i.kind === 'group' ? i.h : (heights[i.id] ?? 160)));
    }
    return { w: Math.max(1800, w + MARGIN), h: Math.max(1200, h + MARGIN) };
  }, [items, heights]);

  const heightOf = (i: BoardItem) => (i.kind === 'group' ? i.h : (heights[i.id] ?? 160));
  /** Zooms and moves the board so that every card is in view, no larger than its actual size. */
  const fit = () => {
    if (items.length === 0) return setView(START);
    const x0 = Math.min(...items.map((i) => i.x));
    const y0 = Math.min(...items.map((i) => i.y));
    const x1 = Math.max(...items.map((i) => i.x + widthOf(i)));
    const y1 = Math.max(...items.map((i) => i.y + heightOf(i)));
    const k = clampZoom(Math.min((port.w - 64) / (x1 - x0), (port.h - 64) / (y1 - y0), 1));
    setView({ k, x: (port.w - (x1 - x0) * k) / 2 - x0 * k, y: (port.h - (y1 - y0) * k) / 2 - y0 * k });
  };
  /** The cards wholly out of the window, which Fit brings back. */
  const outOfView = items.filter((i) => {
    const left = view.x + i.x * view.k;
    const top = view.y + i.y * view.k;
    return left > port.w || top > port.h || left + widthOf(i) * view.k < 0 || top + heightOf(i) * view.k < 0;
  }).length;
  /** Where a new card goes: near the top left of what is in view, each a little further on so none is hidden. */
  const nextSpot = () => {
    const n = items.length % 8;
    const v = viewNow.current;
    return {
      x: Math.max(0, Math.round(-v.x / v.k + 40 + n * 22)),
      y: Math.max(0, Math.round(-v.y / v.k + 40 + n * 22)),
    };
  };
  /** Cards just put on the board: their passage is inked again as it lands. */
  const [landed, setLanded] = useState<ReadonlySet<string>>(new Set());
  const land = (id: string) => {
    setLanded((s) => new Set(s).add(id));
    window.setTimeout(
      () =>
        setLanded((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        }),
      ARRIVAL_MS,
    );
  };
  const addExcerpt = (annotationId: string, at = nextSpot()) => {
    const there = onBoard.get(annotationId);
    if (there) return reveal(there);
    const id = newId();
    commit([...items, { id, kind: 'excerpt', annotationId, x: Math.max(0, at.x), y: Math.max(0, at.y) }]);
    land(id);
  };
  const addNote = () => {
    const id = newId();
    commit([...items, { id, kind: 'note', text: '', ...nextSpot() }]);
    setFocus(id);
  };
  const addGroup = () => {
    const id = newId();
    // A group is drawn under the cards, so it goes first.
    commit([{ id, kind: 'group', title: '', ...nextSpot(), w: GROUP.w, h: GROUP.h }, ...items]);
    setFocus(id);
  };
  const remove = (id: string) => commit(items.filter((i) => i.id !== id));
  const patch = (id: string, change: Partial<BoardItem>) =>
    commit(items.map((i) => (i.id === id ? ({ ...i, ...change } as BoardItem) : i)));

  /** A card just made, whose words are to be typed. */
  const [focus, setFocus] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const reveal = (cardId: string) => {
    const it = items.find((i) => i.id === cardId);
    if (it)
      setView((v) => ({
        ...v,
        x: port.w / 2 - (it.x + widthOf(it) / 2) * v.k,
        y: port.h / 2 - (it.y + heightOf(it) / 2) * v.k,
      }));
    setLit(cardId);
    setTimeout(() => setLit((x) => (x === cardId ? null : x)), 1400);
  };

  // Moving cards by the pointer: a card, or a group and the cards inside it; or a group's size, by its corner.
  const drag = useRef<{
    id: string;
    mode: 'move' | 'size';
    px: number;
    py: number;
    from: Map<string, { x: number; y: number; w: number; h: number }>;
    moved: boolean;
    pointer: number;
  } | null>(null);
  /** The card being carried, lifted off the board until it is put down. */
  const [carried, setCarried] = useState<string | null>(null);
  const startDrag = (e: ReactPointerEvent, item: BoardItem, mode: 'move' | 'size') => {
    // A second finger or button while one card is carried changes nothing.
    if (readOnly || e.button !== 0 || drag.current) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const ids = mode === 'move' && item.kind === 'group' ? [item.id, ...inside(item, items)] : [item.id];
    const from = new Map(
      items
        .filter((i) => ids.includes(i.id))
        .map((i) => [i.id, { x: i.x, y: i.y, w: widthOf(i), h: i.kind === 'group' ? i.h : 0 }]),
    );
    drag.current = { id: item.id, mode, px: e.clientX, py: e.clientY, from, moved: false, pointer: e.pointerId };
    busy.current++;
  };
  const onDrag = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    // The pointer moves in the window; the card moves on the board, which may be zoomed.
    const k = viewNow.current.k;
    if (!d.moved && Math.abs(e.clientX - d.px) + Math.abs(e.clientY - d.py) < 3) return;
    const dx = Math.round((e.clientX - d.px) / k);
    const dy = Math.round((e.clientY - d.py) / k);
    if (!d.moved && d.mode === 'move') setCarried(d.id);
    d.moved = true;
    setItems((all) =>
      all.map((i) => {
        const was = d.from.get(i.id);
        if (!was) return i;
        if (d.mode === 'size')
          return i.kind === 'group'
            ? { ...i, w: Math.max(GROUP_MIN.w, was.w + dx), h: Math.max(GROUP_MIN.h, was.h + dy) }
            : { ...i, w: Math.min(CARD.max, Math.max(CARD.min, was.w + dx)) };
        return { ...i, x: Math.max(0, was.x + dx), y: Math.max(0, was.y + dy) };
      }),
    );
  };
  /** Puts a carried card down where it is, however the carrying ended: let go, cancelled, or the window left. */
  const endDrag = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setCarried(null);
    busy.current--;
    if (d.moved) commit(itemsNow.current);
  };
  const endDragNow = useRef(endDrag);
  endDragNow.current = endDrag;
  useEffect(() => {
    const leave = () => endDragNow.current();
    window.addEventListener('blur', leave);
    return () => window.removeEventListener('blur', leave);
  }, []);
  /** Arrow keys move a card, and Shift with them further; the move is kept once the keys are let go. */
  const keyTimer = useRef(0);
  const nudge = (item: BoardItem, key: string, far: boolean, widen = false) => {
    const step = far ? BIG_STEP : STEP;
    const [dx, dy] =
      key === 'ArrowLeft' ? [-step, 0] : key === 'ArrowRight' ? [step, 0] : key === 'ArrowUp' ? [0, -step] : [0, step];
    const ids = new Set(item.kind === 'group' ? [item.id, ...inside(item, items)] : [item.id]);
    // With Alt, the arrows size it instead of moving it: a card narrower or wider, a group also shorter or taller.
    const next = widen
      ? items.map((i) =>
          i.id !== item.id
            ? i
            : i.kind === 'group'
              ? {
                  ...i,
                  w: Math.max(GROUP_MIN.w, widthOf(i) + Math.sign(dx) * WIDTH_STEP),
                  h: Math.max(GROUP_MIN.h, i.h + Math.sign(dy) * WIDTH_STEP),
                }
              : { ...i, w: Math.min(CARD.max, Math.max(CARD.min, widthOf(i) + Math.sign(dx) * WIDTH_STEP)) },
        )
      : items.map((i) => (ids.has(i.id) ? { ...i, x: Math.max(0, i.x + dx), y: Math.max(0, i.y + dy) } : i));
    setItems(next);
    itemsNow.current = next;
    if (keyTimer.current) window.clearTimeout(keyTimer.current);
    else busy.current++;
    keyTimer.current = window.setTimeout(() => {
      keyTimer.current = 0;
      busy.current--;
      commit(itemsNow.current);
    }, 500);
  };
  // A move made with the keys and not yet kept is kept when the tab is left.
  useEffect(
    () => () => {
      if (!keyTimer.current) return;
      window.clearTimeout(keyTimer.current);
      keyTimer.current = 0;
      commitNow.current(itemsNow.current);
    },
    [],
  );

  // ---------- linking passages on the board ----------
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  useEffect(() => {
    if (!linkFrom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLinkFrom(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [linkFrom]);
  /** The link just made on the board: its line draws itself from one passage to the other. */
  const [freshLink, setFreshLink] = useState<string | null>(null);
  const linkTo = async (annotationId: string) => {
    const from = linkFrom;
    setLinkFrom(null);
    if (!from || from === annotationId) return;
    try {
      const made = await api.linkPassages(project.id, from, annotationId);
      setLinks((await api.listPassageLinks(project.id)) ?? []);
      setFreshLink(made.id);
      window.setTimeout(() => setFreshLink((x) => (x === made.id ? null : x)), ARRIVAL_MS);
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  /** The link whose line was pressed: what it says, to change, and the way to remove it. */
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    if (editing && !links.some((l) => l.id === editing)) setEditing(null);
  }, [editing, links]);
  const noteLink = async (linkId: string, note: string) => {
    try {
      const changed = await api.notePassageLink(project.id, linkId, note);
      setLinks((all) => all.map((l) => (l.id === linkId ? { ...changed, ends: l.ends } : l)));
      return true;
    } catch (err) {
      ctx.notify(errorText(err));
      return false;
    }
  };
  const unlink = (linkId: string) => {
    setEditing(null);
    setLinks((all) => all.filter((l) => l.id !== linkId));
    const reload = () =>
      void api.listPassageLinks(project.id).then(
        (l) => setLinks(l ?? []),
        () => {},
      );
    ctx.removeLater(
      'Link removed.',
      async () => {
        await api.unlinkPassages(project.id, linkId);
        reload();
      },
      reload,
    );
  };
  /** The passage pointed at or tabbed to: its links, and the passages at their other ends, are brought forward. */
  const [near, setNear] = useState<string | null>(null);
  /** While linking: where the pointer is on the board, for the thread to follow it to the other passage. */
  const [aim, setAim] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!linkFrom) setAim(null);
  }, [linkFrom]);
  /** A highlight is being dragged over the board from the list. */
  const [dropping, setDropping] = useState(false);

  // ---------- the list of highlights to bring on ----------
  const [find, setFind] = useState('');
  const q = find.trim().toLowerCase();
  const listed = highlights.filter(
    (h) => !q || `${h.quote} ${h.comment} ${h.fileName} ${(h.tags ?? []).join(' ')}`.toLowerCase().includes(q),
  );
  const drawnPicks = listed.slice(0, LISTED);

  if (!boards) return <Loading label="Loading boards…" />;
  if (!board) {
    return (
      <Empty
        title="Lay out what matters"
        icon="board"
        action={
          !readOnly && (
            <button className="primary" disabled={making} onClick={() => void makeBoard()}>
              {making ? 'Making a board…' : 'Make a board'}
            </button>
          )
        }
      >
        A board holds highlights from any of the project's documents, side by side, with notes of your own written
        beside them and boxes to group them. Each card opens its passage, and passages linked to each other are joined
        by a line.{readOnly ? ' Nobody has made a board in this project yet.' : ''}
      </Empty>
    );
  }

  const centre = (i: BoardItem) => ({ x: i.x + widthOf(i) / 2, y: i.y + (heights[i.id] ?? 120) / 2 });
  /** Where the line from a card's middle toward a point leaves the card. */
  const edgeOf = (i: BoardItem, toward: { x: number; y: number }) => {
    const c = centre(i);
    const dx = toward.x - c.x;
    const dy = toward.y - c.y;
    const hw = widthOf(i) / 2 + 4;
    const hh = (heights[i.id] ?? 120) / 2 + 4;
    const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
    return t >= 1 ? c : { x: c.x + dx * t, y: c.y + dy * t };
  };
  // A link runs from the edge of one card to the edge of the other, so the line and its reason sit in the space
  // between them, whatever their widths; cards that overlap are joined middle to middle.
  const cardOf = new Map(items.flatMap((i) => (i.kind === 'excerpt' ? [[i.annotationId, i] as const] : [])));
  const drawnLinks = links.flatMap((l) => {
    const a = cardOf.get(l.from);
    const b = cardOf.get(l.to);
    if (!a || !b) return [];
    const ea = edgeOf(a, centre(b));
    const eb = edgeOf(b, centre(a));
    return [{ l, a: ea, b: eb }];
  });
  /** The passages linked to one. */
  const linkedTo = (annotationId: string) =>
    new Set(links.flatMap((l) => (l.from === annotationId ? [l.to] : l.to === annotationId ? [l.from] : [])));
  const groups = items.filter((i): i is Group => i.kind === 'group');
  const cards = items.filter((i) => i.kind !== 'group');
  const excerpts = items.filter((i): i is Excerpt => i.kind === 'excerpt');

  return (
    <div className="board-tab">
      <div className="board-bar">
        {naming !== null ? (
          <input
            className="board-name"
            autoFocus
            aria-label="Name of the board"
            value={naming}
            maxLength={120}
            dir="auto"
            onChange={(e) => setNaming(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => void rename(naming)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setNaming(null);
            }}
          />
        ) : boards.length > 1 ? (
          <Picker
            className="fit board-pick-board"
            aria-label="Board shown"
            value={board.id}
            onChange={(v) => setBoardId(v)}
            options={boards.map((b) => ({ value: b.id, label: b.name }))}
          />
        ) : (
          <h2 className="h3 board-title" dir="auto">
            {board.name}
          </h2>
        )}
        {!readOnly && naming === null && (
          <Overflow
            label="More for this board"
            className="ghost"
            items={[
              { label: 'Rename', icon: 'pencil', onSelect: () => setNaming(board.name) },
              {
                label: making ? 'Making a board…' : 'New board',
                icon: 'board',
                disabled: making,
                onSelect: () => void makeBoard(),
              },
              {
                label: 'Delete this board…',
                icon: 'trash',
                danger: true,
                apart: true,
                hint: 'The highlights on it stay in their documents',
                onSelect: () => setDeleting(true),
              },
            ]}
          />
        )}
        <span className="muted small board-count">
          {count(excerpts.length, 'highlight', 'highlights')} ·{' '}
          {count(items.filter((i) => i.kind === 'note').length, 'note', 'notes')}
        </span>
        <span className="grow" />
        {!readOnly && (
          <>
            <button onClick={addNote}>
              <Icon name="plus" size={14} /> Note
            </button>
            <button onClick={addGroup}>
              <Icon name="plus" size={14} /> Group
            </button>
          </>
        )}
        {deleting && (
          <ConfirmDialog
            title={`Delete “${board.name}”?`}
            confirm="Delete the board"
            onClose={() => setDeleting(false)}
            onConfirm={async () => {
              try {
                await api.deleteBoard(project.id, board.id);
                setBoards((all) => all?.filter((b) => b.id !== board.id) ?? all);
                setBoardId('');
              } catch (err) {
                ctx.notify(errorText(err));
              }
            }}
          >
            The board and its notes are deleted for everyone on the project. The highlights on it stay in their
            documents, and the audit log keeps what the notes said.
          </ConfirmDialog>
        )}
      </div>
      {linkFrom && (
        <div className="banner info board-linking" role="status">
          Choose the passage to link it to: press its card, or its link button.{' '}
          <button className="link" onClick={() => setLinkFrom(null)}>
            Cancel
          </button>
        </div>
      )}
      <div className="board-body">
        <aside className="board-side" aria-label="Highlights to put on the board">
          <div className="filter-search">
            <Icon name="search" />
            <input
              type="search"
              aria-label="Find a highlight"
              placeholder="Words, document or tag"
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
          </div>
          {highlights.length === 0 && (
            <p className="muted small">
              Nothing has been highlighted yet. Highlight passages in the documents, then bring them here.{' '}
              <button className="link" onClick={props.goHighlights}>
                Highlights
              </button>
            </p>
          )}
          {highlights.length > 0 && listed.length === 0 && <p className="muted small">No highlight has that in it.</p>}
          <ul className="board-picks">
            {drawnPicks.map((h) => {
              const there = onBoard.get(h.id);
              const end = endOf(h);
              return (
                <li
                  key={h.id}
                  className={`board-pick${there ? ' placed' : ''}`}
                  draggable={!readOnly && !there}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_TYPE, h.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onDragEnd={() => setDropping(false)}
                >
                  <span className="board-pick-text">
                    <span className="board-quote">
                      <Ink h={h} max={140} />
                    </span>
                    <span className="muted small">{passagePlace(end)}</span>
                  </span>
                  {there ? (
                    <button
                      className="icon-btn ghost small-icon"
                      aria-label="Show it on the board"
                      title="On the board: show it"
                      onClick={() => reveal(there)}
                    >
                      <Icon name="eye" size={14} />
                    </button>
                  ) : (
                    !readOnly && (
                      <button
                        className="icon-btn ghost small-icon"
                        aria-label={`Put on the board: ${passageWords(end, 60)}`}
                        title="Put it on the board (or drag it there)"
                        onClick={() => addExcerpt(h.id)}
                      >
                        <Icon name="plus" size={14} />
                      </button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
          {listed.length > LISTED && (
            <p className="muted small">
              Showing {LISTED} of {listed.length}. Type some words to narrow the list.
            </p>
          )}
        </aside>
        <div
          className={`board-scroll${panning ? ' panning' : ''}${dropping ? ' drop-ready' : ''}`}
          ref={scroller}
          // The dots of the board move and scale with it, so moving around is seen even where there are no cards.
          style={{
            backgroundPosition: `${view.x}px ${view.y}px`,
            backgroundSize: `${22 * view.k}px ${22 * view.k}px`,
          }}
          onPointerDown={(e) => {
            // The background, or the inside of a group, moves the board; a card, a control or a handle does not.
            if (e.button !== 0 && e.button !== 1) return;
            if (
              (e.target as Element).closest(
                '.board-card, .board-grip, .board-size, .board-view, .board-link-hit, .board-link-pop, button, input, textarea, a',
              )
            )
              return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            pan.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y, pointer: e.pointerId };
            setPanning(true);
          }}
          onPointerMove={(e) => {
            const p = pan.current;
            if (!p || e.pointerId !== p.pointer) return;
            setView((v) => ({ ...v, x: p.x + e.clientX - p.px, y: p.y + e.clientY - p.py }));
          }}
          onPointerUp={() => {
            pan.current = null;
            setPanning(false);
          }}
          onPointerCancel={() => {
            pan.current = null;
            setPanning(false);
          }}
          onLostPointerCapture={() => {
            pan.current = null;
            setPanning(false);
          }}
        >
          <div
            ref={canvas}
            className={`board-canvas${linkFrom ? ' linking' : ''}${dropping ? ' drop-ready' : ''}${carried ? ' carrying' : ''}`}
            role="region"
            tabIndex={0}
            aria-label={`Board: ${board.name}`}
            aria-describedby="board-keys"
            style={{
              width: extent.w,
              height: extent.h,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === '+' || e.key === '=') zoomAt(ZOOM.step);
              else if (e.key === '-') zoomAt(1 / ZOOM.step);
              else if (e.key === '0') fit();
              else if (e.key === '1') zoomAt(1 / view.k);
              else if (e.key === 'ArrowLeft') setView((v) => ({ ...v, x: v.x + PAN_STEP }));
              else if (e.key === 'ArrowRight') setView((v) => ({ ...v, x: v.x - PAN_STEP }));
              else if (e.key === 'ArrowUp') setView((v) => ({ ...v, y: v.y + PAN_STEP }));
              else if (e.key === 'ArrowDown') setView((v) => ({ ...v, y: v.y - PAN_STEP }));
              else return;
              e.preventDefault();
            }}
            onDragOver={(e) => {
              if (!readOnly && e.dataTransfer.types.includes(DRAG_TYPE)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                if (!dropping) setDropping(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
            }}
            onDrop={(e) => {
              setDropping(false);
              const id = e.dataTransfer.getData(DRAG_TYPE);
              if (!id || readOnly) return;
              e.preventDefault();
              const at = onBoardAt(e.clientX, e.clientY);
              addExcerpt(id, { x: Math.round(at.x - 30), y: Math.round(at.y - 16) });
            }}
            onPointerMove={(e) => {
              onDrag(e);
              if (!linkFrom) return;
              setAim(onBoardAt(e.clientX, e.clientY));
            }}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          >
            {items.length === 0 && (
              <div className="board-hint">
                <Icon name="board" size={20} />
                <p>
                  {readOnly
                    ? 'Nothing has been put on this board yet.'
                    : dropping
                      ? 'Let go to put it here.'
                      : 'Drag a highlight here from the list, or press + beside one.'}
                </p>
              </div>
            )}
            {groups.map((g) => (
              <section
                key={g.id}
                data-card={g.id}
                className={`board-group${lit === g.id ? ' lit' : ''}`}
                style={{ left: g.x, top: g.y, width: widthOf(g), height: g.h }}
                aria-label={g.title ? `Group: ${g.title}` : 'Group'}
              >
                <div
                  className="board-grip"
                  tabIndex={readOnly ? -1 : 0}
                  role={readOnly ? undefined : 'button'}
                  aria-label={
                    readOnly
                      ? undefined
                      : `Move the group${g.title ? ` ${g.title}` : ''} and what is in it. Arrow keys move it; Alt with the arrows sizes it.`
                  }
                  onPointerDown={(e) => startDrag(e, g, 'move')}
                  onKeyDown={(e) => {
                    if (e.key.startsWith('Arrow')) {
                      e.preventDefault();
                      nudge(g, e.key, e.shiftKey, e.altKey);
                    }
                  }}
                >
                  {readOnly ? (
                    <span className="board-group-title" dir="auto">
                      {g.title || 'Group'}
                    </span>
                  ) : (
                    <input
                      key={g.title}
                      dir="auto"
                      className="board-group-title"
                      aria-label="Heading of the group"
                      placeholder="Heading"
                      defaultValue={g.title}
                      autoFocus={focus === g.id}
                      maxLength={200}
                      onPointerDown={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      onBlur={(e) => {
                        if (focus === g.id) setFocus(null);
                        if (e.target.value.trim() !== g.title) patch(g.id, { title: e.target.value.trim() });
                      }}
                    />
                  )}
                  {!readOnly && (
                    <button
                      className="icon-btn ghost small-icon board-tool"
                      aria-label="Remove the group"
                      title="Remove the group (what is in it stays)"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => remove(g.id)}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  )}
                </div>
                {!readOnly && (
                  <div className="board-size" aria-hidden="true" onPointerDown={(e) => startDrag(e, g, 'size')} />
                )}
              </section>
            ))}
            <svg className="board-lines" width={extent.w} height={extent.h} aria-hidden="true">
              {linkFrom &&
                aim &&
                (() => {
                  const from = excerpts.find((x) => x.annotationId === linkFrom);
                  if (!from) return null;
                  const a = centre(from);
                  // Over another passage, the thread goes to its middle, as the link will.
                  const onto = near && near !== linkFrom ? excerpts.find((x) => x.annotationId === near) : undefined;
                  const b = onto ? centre(onto) : aim;
                  return <line className={`aim${onto ? ' onto' : ''}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
                })()}
              {drawnLinks.map(({ l, a, b }) => (
                <g
                  key={l.id}
                  className={`${freshLink === l.id ? 'fresh' : ''}${near && (l.from === near || l.to === near) ? ' near' : ''}`}
                >
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                  {freshLink === l.id && <line className="thread" x1={a.x} y1={a.y} x2={b.x} y2={b.y} pathLength={1} />}
                  {!linkFrom && (
                    <line
                      className="board-link-hit"
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      onClick={() => setEditing(l.id)}
                    />
                  )}
                </g>
              ))}
            </svg>
            {drawnLinks.map(({ l, a, b }) => {
              const [x, y] = l.ends;
              return (
                <button
                  key={l.id}
                  className={`board-link-mid${l.note ? ' said' : ''}${freshLink === l.id ? ' fresh' : ''}${near && (l.from === near || l.to === near) ? ' near' : ''}${editing === l.id ? ' on' : ''}`}
                  style={{ left: (a.x + b.x) / 2, top: (a.y + b.y) / 2 }}
                  disabled={Boolean(linkFrom)}
                  aria-label={`Link between ${passageWords(x, 40)} and ${passageWords(y, 40)}${l.note ? `, because ${l.note}` : ''}. Press to ${readOnly ? 'see it' : 'say why, or remove it'}.`}
                  title={
                    readOnly
                      ? 'See this link'
                      : l.note
                        ? 'Change why, or remove the link'
                        : 'Say why they are linked, or remove the link'
                  }
                  onClick={() => setEditing((e) => (e === l.id ? null : l.id))}
                >
                  {l.note ? clip(l.note, 40) : null}
                </button>
              );
            })}
            {cards.map((i) => {
              const style = { left: i.x, top: i.y, width: widthOf(i) };
              const grip = (label: string) => (
                <>
                  <div
                    className="board-grip"
                    tabIndex={readOnly ? -1 : 0}
                    role={readOnly ? undefined : 'button'}
                    aria-label={
                      readOnly
                        ? undefined
                        : `Move ${label}. Arrow keys move it; Alt with left and right makes it narrower or wider.`
                    }
                    onPointerDown={(e) => startDrag(e, i, 'move')}
                    onKeyDown={(e) => {
                      if (!e.key.startsWith('Arrow')) return;
                      e.preventDefault();
                      const across = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
                      if (e.altKey && !across) return;
                      nudge(i, e.key, e.shiftKey, e.altKey);
                    }}
                  />
                  {!readOnly && (
                    // Its right edge makes a card wider or narrower; its height follows what it holds.
                    <div
                      className="board-width board-tool"
                      aria-hidden="true"
                      title="Drag to make it wider or narrower"
                      onPointerDown={(e) => startDrag(e, i, 'size')}
                    />
                  )}
                </>
              );
              if (i.kind === 'note') {
                return (
                  <div
                    key={i.id}
                    data-card={i.id}
                    className={`board-card board-note${i.color ? ` tint-${i.color}` : ''}${lit === i.id ? ' lit' : ''}${carried === i.id ? ' carried' : ''}`}
                    style={style}
                  >
                    {grip('the note')}
                    {readOnly ? (
                      <p className="board-note-text" dir="auto">
                        {i.text}
                      </p>
                    ) : (
                      <textarea
                        key={i.text}
                        dir="auto"
                        aria-label="Note"
                        placeholder="Write a note"
                        defaultValue={i.text}
                        autoFocus={focus === i.id}
                        rows={3}
                        ref={grow}
                        onInput={(e) => grow(e.currentTarget)}
                        maxLength={10_000}
                        onBlur={(e) => {
                          if (focus === i.id) setFocus(null);
                          if (e.target.value !== i.text) patch(i.id, { text: e.target.value });
                        }}
                      />
                    )}
                    {!readOnly && (
                      <div className="board-card-tools">
                        <NoteColors value={i.color} onPick={(c) => patch(i.id, { color: c })} />
                        <span className="grow" />
                        <button
                          className="icon-btn ghost small-icon"
                          aria-label="Remove the note"
                          title="Remove the note"
                          onClick={() => remove(i.id)}
                        >
                          <Icon name="close" size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              }
              if (i.kind !== 'excerpt') return null;
              const h = byId.get(i.annotationId);
              const linkable = Boolean(linkFrom && h && linkFrom !== h.id);
              const kin = Boolean(near && h && near !== h.id && linkedTo(near).has(h.id));
              return (
                <div
                  key={i.id}
                  data-card={i.id}
                  className={`board-card board-excerpt${h ? '' : ' gone'}${linkFrom === h?.id ? ' linking-from' : ''}${linkable ? ' link-target' : ''}${lit === i.id ? ' lit' : ''}${landed.has(i.id) ? ' landed' : ''}${carried === i.id ? ' carried' : ''}${kin ? ' kin' : ''}`}
                  style={style}
                  onPointerEnter={() => h && setNear(h.id)}
                  onPointerLeave={() => setNear((x) => (x === h?.id ? null : x))}
                  onFocus={() => h && setNear(h.id)}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                      setNear((x) => (x === h?.id ? null : x));
                  }}
                  onClickCapture={(e) => {
                    if (!linkable || !h) return;
                    e.preventDefault();
                    e.stopPropagation();
                    void linkTo(h.id);
                  }}
                >
                  {grip(h ? `the highlight from ${h.fileName}` : 'the card')}
                  {h ? (
                    <>
                      <span className="board-quote">
                        <Ink h={h} max={600} />
                      </span>
                      {h.comment && (
                        <span className="board-comment" dir="auto">
                          {clip(h.comment, 300)}
                        </span>
                      )}
                      {(h.tags ?? []).length > 0 && (
                        <span className="tag-cell hl-tags">
                          {h.tags!.map((t) => (
                            <span key={t} className="chip">
                              {t}
                            </span>
                          ))}
                        </span>
                      )}
                      <div className="board-card-tools">
                        <button
                          className="doc-link small board-place"
                          title={`Open ${passagePlace(endOf(h))}`}
                          onClick={() => props.openDocument(h.evidenceId, h.page, h.quote || undefined)}
                        >
                          {passagePlace(endOf(h))}
                        </button>
                        <span className="grow" />
                        {!readOnly && excerpts.length > 1 && (
                          <button
                            className={`icon-btn ghost small-icon board-tool${linkFrom === h.id ? ' on' : ''}`}
                            aria-label={
                              linkFrom === h.id
                                ? 'Stop linking'
                                : linkable
                                  ? 'Link to this passage'
                                  : 'Link this passage to another on the board'
                            }
                            title={
                              linkFrom === h.id
                                ? 'Stop linking (Esc)'
                                : linkable
                                  ? 'Link to this passage'
                                  : 'Link this passage to another on the board'
                            }
                            onClick={() =>
                              linkFrom === h.id ? setLinkFrom(null) : linkable ? undefined : setLinkFrom(h.id)
                            }
                          >
                            <Icon name="link" size={13} />
                          </button>
                        )}
                        {!readOnly && (
                          <button
                            className="icon-btn ghost small-icon board-tool"
                            aria-label="Take it off the board"
                            title="Take it off the board (the highlight stays)"
                            onClick={() => remove(i.id)}
                          >
                            <Icon name="close" size={13} />
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="board-card-tools">
                      <span className="muted small">This highlight was removed from its document.</span>
                      <span className="grow" />
                      {!readOnly && (
                        <button
                          className="icon-btn ghost small-icon"
                          aria-label="Take it off the board"
                          onClick={() => remove(i.id)}
                        >
                          <Icon name="close" size={13} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {(() => {
            const open = editing ? drawnLinks.find((d) => d.l.id === editing) : undefined;
            if (!open) return null;
            return (
              <BoardLinkEditor
                key={open.l.id}
                link={open.l}
                readOnly={readOnly}
                at={within(
                  {
                    x: view.x + ((open.a.x + open.b.x) / 2) * view.k,
                    y: view.y + ((open.a.y + open.b.y) / 2) * view.k,
                  },
                  scroller.current,
                )}
                onClose={() => setEditing(null)}
                onSave={(note) => noteLink(open.l.id, note)}
                onUnlink={() => unlink(open.l.id)}
                onSideBySide={props.openSideBySide}
              />
            );
          })()}
          <div className="board-view" role="group" aria-label="Zoom">
            {outOfView > 0 && (
              <button className="board-away" onClick={fit} title="Zoom and move so that every card is in view">
                {count(outOfView, 'card', 'cards')} out of view
              </button>
            )}
            <div className="segmented">
              <button
                aria-label="Zoom out"
                title="Zoom out"
                onClick={() => zoomAt(1 / ZOOM.step)}
                disabled={view.k <= ZOOM.min}
              >
                −
              </button>
              <button
                className="board-zoom"
                aria-label={`Zoom ${Math.round(view.k * 100)}%. Press for actual size.`}
                title="Actual size"
                onClick={() => zoomAt(1 / view.k)}
              >
                {Math.round(view.k * 100)}%
              </button>
              <button
                aria-label="Zoom in"
                title="Zoom in"
                onClick={() => zoomAt(ZOOM.step)}
                disabled={view.k >= ZOOM.max}
              >
                +
              </button>
              <button title="Show every card" onClick={fit} disabled={items.length === 0}>
                Fit
              </button>
            </div>
          </div>
          <p id="board-keys" hidden>
            Scroll or drag the background to move around; pinch, or hold {MOD_KEY} and scroll, to zoom. With the board
            itself chosen, plus and minus zoom, zero shows every card, one goes back to actual size, and the arrow keys
            move around.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Where the box of a link opens: under the middle of its line, kept inside the board's window. */
function within(at: { x: number; y: number }, box: HTMLElement | null) {
  // Roughly the box's own size (it is 320 wide); in a test nothing is laid out, and it stays where it was asked.
  const w = box?.clientWidth ?? 0;
  const h = box?.clientHeight ?? 0;
  if (!w || !h) return at;
  return {
    x: Math.min(Math.max(at.x, 172), Math.max(172, w - 172)),
    y: Math.min(Math.max(at.y, 0), Math.max(0, h - 300)),
  };
}

/** A note's box grows with what is written in it, so the card is as tall as its words. */
function grow(el: HTMLTextAreaElement | null) {
  // Not laid out yet (or not at all, as in a test): its rows stand.
  if (!el || !el.scrollHeight) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

/** A highlight's words in its own ink, as the Highlights tab shows them; an area or a point is named instead. */
function Ink({ h, max }: { h: HighlightEntry; max: number }) {
  const words = passageWords(endOf(h), max);
  if (!h.quote) return <em className="board-place-only">{words}</em>;
  return (
    <mark className={`hl-ink mark-${h.color}`} dir="auto">
      {words}
    </mark>
  );
}

/** A note's color: none, or one of the highlight colors. */
function NoteColors(props: { value?: HighlightColor; onPick(c: HighlightColor | undefined): void }) {
  return (
    <span className="board-note-colors" role="group" aria-label="Color of the note">
      {HIGHLIGHT_COLORS.slice(0, 4).map((c) => (
        <button
          key={c}
          className={`swatch small-swatch board-tool mark-${c}${props.value === c ? ' on' : ''}`}
          aria-pressed={props.value === c}
          aria-label={`Make the note ${c}`}
          title={c}
          onClick={() => props.onPick(props.value === c ? undefined : c)}
        />
      ))}
    </span>
  );
}
