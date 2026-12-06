import { forget, recall, remember } from './remembered';
import {
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

/** The time now, moved on every second while `live`, for the clocks. */
export function useNow(live: boolean): number {
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setAt(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [live]);
  return at;
}

// ---------- Sortable tables ----------

type SortValue = string | number | null | undefined;

function compareValues(a: SortValue, b: SortValue): number {
  const blankA = a === null || a === undefined || a === '';
  const blankB = b === null || b === undefined || b === '';
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return NATURAL.compare(String(a), String(b));
}
/** "File 2" before "File 10", whatever the capitals: made once, not for each comparison of a long sort. */
const NATURAL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const MIN_COLUMN = 48;

/**
 * Drag a column's edge to resize it. On the first drag every column but the last is fixed at the
 * width it has, so only the one being dragged changes. The table keeps filling its box: the last
 * column takes up whatever the window adds or removes. When the fixed columns no longer fit, the
 * table scrolls sideways. Widths last until the table is shown again, unless the table keeps them (see
 * useSort's `widthsKey`).
 */
function columnSizer(handle: HTMLElement): ((width: number) => void) | null {
  const th = handle.parentElement as HTMLTableCellElement;
  const table = th.closest('table');
  if (!table) return null;
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('thead th')];
  const last = cells[cells.length - 1];
  if (table.style.tableLayout !== 'fixed') {
    const widths = cells.map((c) => c.offsetWidth);
    cells.forEach((c, i) => {
      if (c !== last) c.style.width = `${widths[i]}px`;
    });
    table.style.tableLayout = 'fixed';
  }
  // The last column stays flexible; resizing it sets how narrow it may get.
  return (width) => {
    const w = Math.max(MIN_COLUMN, width);
    if (th === last) last.dataset.minWidth = String(w);
    else th.style.width = `${w}px`;
    const fixed = cells
      .filter((c) => c !== last)
      .reduce((sum, c) => sum + (parseFloat(c.style.width) || c.offsetWidth), 0);
    table.style.minWidth = `${fixed + Math.max(MIN_COLUMN, parseFloat(last.dataset.minWidth ?? '') || MIN_COLUMN)}px`;
  };
}

/** The widths a table's columns were given, by column: for the last one, how narrow it may get. */
type ColumnWidths = Record<string, number>;

/** Keeps the widths the table's columns have now, where the table says under which name (its data-widths-key). */
function keepColumns(table: HTMLTableElement | null) {
  const key = table?.dataset.widthsKey;
  if (!table || !key) return;
  if (table.style.tableLayout !== 'fixed') return forget(key);
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('thead th')];
  const widths: ColumnWidths = {};
  cells.forEach((c, i) => {
    const w = parseFloat(i === cells.length - 1 ? (c.dataset.minWidth ?? '') : c.style.width);
    if (c.dataset.col && w > 0) widths[c.dataset.col] = w;
  });
  remember(key, JSON.stringify(widths));
}

/** Gives the table's columns the widths kept for them, or its own when none are, or when its columns have changed since. */
function restoreColumns(table: HTMLTableElement, key: string) {
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('thead th')];
  const last = cells[cells.length - 1];
  let kept: ColumnWidths = {};
  try {
    const read: unknown = JSON.parse(recall(key) ?? '{}');
    if (read && typeof read === 'object') kept = read as ColumnWidths;
  } catch {
    /* kept in a form no longer read: the table's own widths */
  }
  const width = (c: HTMLTableCellElement) => {
    const w = kept[c.dataset.col ?? ''];
    return typeof w === 'number' && w >= MIN_COLUMN ? w : null;
  };
  table.style.tableLayout = '';
  table.style.minWidth = '';
  cells.forEach((c) => {
    c.style.width = '';
    delete c.dataset.minWidth;
  });
  const fixed = cells.filter((c) => c !== last);
  if (fixed.length === 0 || fixed.some((c) => width(c) === null)) return;
  fixed.forEach((c) => (c.style.width = `${width(c)}px`));
  const least = width(last) ?? MIN_COLUMN;
  if (width(last)) last.dataset.minWidth = String(least);
  table.style.tableLayout = 'fixed';
  table.style.minWidth = `${fixed.reduce((sum, c) => sum + width(c)!, 0) + least}px`;
}

function startResize(e: ReactPointerEvent<HTMLSpanElement>) {
  e.preventDefault();
  e.stopPropagation();
  const handle = e.currentTarget;
  const startW = (handle.parentElement as HTMLElement).offsetWidth;
  const size = columnSizer(handle);
  if (!size) return;
  const startX = e.clientX;
  handle.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing-column');
  const move = (ev: PointerEvent) => size(startW + ev.clientX - startX);
  const up = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', up);
    document.body.classList.remove('resizing-column');
    keepColumns(handle.closest('table'));
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', up);
}

/** The same from the keyboard: the arrow keys move a column's edge (further with Shift), Home resets every column. */
function resizeByKey(e: KeyboardEvent<HTMLSpanElement>) {
  if (e.key === 'Home') {
    e.preventDefault();
    return resetColumns(e);
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  e.stopPropagation();
  const width = (e.currentTarget.parentElement as HTMLElement).offsetWidth;
  columnSizer(e.currentTarget)?.(width + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 48 : 16));
  keepColumns(e.currentTarget.closest('table'));
}

function resetColumns(e: { stopPropagation(): void; currentTarget: HTMLElement }) {
  e.stopPropagation();
  const table = e.currentTarget.closest('table');
  if (!table) return;
  table.style.tableLayout = '';
  table.style.minWidth = '';
  table.querySelectorAll<HTMLTableCellElement>('thead th').forEach((c) => {
    c.style.width = '';
    delete c.dataset.minWidth;
  });
  keepColumns(table);
}

/**
 * Sorting for a table. A header press sorts by that column, a second press reverses it, a third
 * goes back to the table's own order. Blank values always go last.
 *
 * With `widthsKey`, and `table` given to the <table> as its ref, the widths its columns are dragged to are kept on
 * this computer under that name and given back when the table is next shown.
 */
export function useSort<T>(columns: Record<string, (row: T) => SortValue>, widthsKey?: string) {
  const table = useCallback(
    (el: HTMLTableElement | null) => {
      if (!el || !widthsKey) return;
      el.dataset.widthsKey = widthsKey;
      restoreColumns(el, widthsKey);
    },
    [widthsKey],
  );
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null);
  const sorted = (rows: T[]): T[] => {
    if (!sort || !columns[sort.col]) return rows;
    const key = columns[sort.col];
    return [...rows].sort((a, b) => {
      const va = key(a),
        vb = key(b);
      const blank = (v: SortValue) => v === null || v === undefined || v === '';
      if (blank(va) || blank(vb)) return compareValues(va, vb);
      return compareValues(va, vb) * sort.dir;
    });
  };
  const th = (col: string, label: ReactNode) => {
    const on = sort?.col === col ? sort.dir : 0;
    const press = () => setSort(on === 0 ? { col, dir: 1 } : on === 1 ? { col, dir: -1 } : null);
    return (
      <th data-col={col} aria-sort={on === 1 ? 'ascending' : on === -1 ? 'descending' : 'none'}>
        <button className={`sort-head${on ? ' on' : ''}`} onClick={press}>
          {label}
          <svg
            className={`sort-mark${on === 1 ? ' up' : on === -1 ? ' down' : ''}`}
            width="8"
            height="12"
            viewBox="0 0 8 12"
            aria-hidden="true"
          >
            <path className="to-up" d="M1 4.5l3-3 3 3" />
            <path className="to-down" d="M1 7.5l3 3 3-3" />
          </svg>
        </button>
        <span
          className="col-resize"
          role="separator"
          aria-orientation="vertical"
          tabIndex={0}
          aria-label={`Width of the ${typeof label === 'string' && label !== '#' ? label : 'number'} column. Arrow keys resize it; Home resets every column.`}
          title="Drag, or use the arrow keys, to resize. Double-click, or press Home, to reset every column."
          onPointerDown={startResize}
          onDoubleClick={resetColumns}
          onKeyDown={resizeByKey}
          onClick={(e) => e.stopPropagation()}
        />
      </th>
    );
  };
  return { sorted, th, table };
}
