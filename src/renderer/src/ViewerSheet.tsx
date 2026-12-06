import { useEffect, useMemo, useRef, useState } from 'react';
import { SHEET_HEADER, sheetRef } from '../../shared/sheet';
import { squash } from '../../shared/text';
import { type Mark, MarkLayer } from './ViewerPages';

// How a workbook's sheet is drawn on the review screen: a grid the width of the pane, its column letters and row
// numbers kept in view, each cell findable by its address.

/** A cell chosen on a sheet: where it is, how a citation would name it, and the formula behind it if it has one. */
export interface PickedCell {
  page: number;
  /** "C14". */
  ref: string;
  /** "'Bank 2023'!C14". */
  label: string;
  formula?: string;
}

/** A place to bring into view: a mark, counted so asking for the same one again goes there again. */
export interface Seek {
  id: string;
  n: number;
}

const NUMBER = /^-?\d[\d,]*(\.\d+)?(e[+-]?\d+)?%?$/i;

interface Sheet {
  /** The heading's start, naming the sheet, and the rest of it: which sheet, which rows, what is hidden. */
  title: string;
  meta: string;
  name: string;
  /** Column letters, or null for a sheet without cells (a chart sheet, an empty one). */
  columns: string[] | null;
  /** Each row as stored: its number, then its cells. */
  rows: string[][];
  formulas: [string, string][];
  comments: [string, string][];
  /**
   * The other lists under the rows (hyperlinks, data validation, text boxes, defined names), each a line with the
   * cells it is on, or none.
   */
  sections: { heading: string; lines: [string | null, string][] }[];
  hiddenRows: Set<number>;
  hiddenColumns: Set<string>;
  /** What follows the heading on a sheet without cells. */
  note: string;
}

/**
 * A sheet as the app stores it: a heading line, a line of column letters, a line per row (its number and its cells,
 * tab-separated), then "Formulas:" and "Comments:", each a line per cell.
 */
function parseSheet(text: string): Sheet {
  const lines = text.split('\n');
  const head = lines[0] ?? '';
  const named = SHEET_HEADER.exec(head);
  const title = named ? named[0] : head;
  const meta = head.slice(title.length);
  const hiddenRows = new Set<number>();
  for (const part of (/hidden rows ([\d, –-]+)/.exec(meta)?.[1] ?? '').split(',')) {
    const [from, to] = part.trim().split(/[–-]/).map(Number);
    if (!from) continue;
    for (let r = from; r <= Math.min(to || from, from + 100_000); r++) hiddenRows.add(r);
  }
  const hiddenColumns = new Set(
    (/hidden columns ([A-Z, ]+)/.exec(meta)?.[1] ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
  );
  const base = { title, meta, name: named ? named[1].replace(/""/g, '"') : '', hiddenRows, hiddenColumns };
  if (!(lines[1] ?? '').startsWith('row\t')) {
    // What the sheet is ("A chart sheet: it has no cells."), then any lists after a blank line.
    const blank = lines.indexOf('', 1);
    return {
      ...base,
      columns: null,
      rows: [],
      formulas: [],
      comments: [],
      sections: blank < 0 ? [] : otherLists(lines.slice(blank)),
      note: lines.slice(1, blank < 0 ? undefined : blank).join('\n'),
    };
  }
  const rows: string[][] = [];
  let i = 2;
  for (; i < lines.length && lines[i] !== '' && lines[i] !== 'Formulas:' && lines[i] !== 'Comments:'; i++)
    rows.push(lines[i].split('\t'));
  const listed = (heading: string) => {
    const at = lines.indexOf(heading, i);
    const out: [string, string][] = [];
    if (at < 0) return out;
    for (const l of lines.slice(at + 1)) {
      const tab = l.indexOf('\t');
      if (tab < 0) break;
      out.push([l.slice(0, tab), l.slice(tab + 1)]);
    }
    return out;
  };
  return {
    ...base,
    columns: lines[1].split('\t').slice(1),
    rows,
    formulas: listed('Formulas:'),
    comments: listed('Comments:'),
    sections: otherLists(lines.slice(i)),
    note: '',
  };
}

/** The lists after a blank line other than the formulas and comments, a line each up to the next blank line. */
function otherLists(lines: string[]): Sheet['sections'] {
  const out: Sheet['sections'] = [];
  for (let k = 0; k + 1 < lines.length; k++) {
    const heading = lines[k + 1];
    if (lines[k] !== '' || !heading.endsWith(':') || heading === 'Formulas:' || heading === 'Comments:') continue;
    const section: Sheet['sections'][number] = { heading, lines: [] };
    for (k += 2; k < lines.length && lines[k] !== ''; k++) {
      const m = /^([A-Z]{1,3}\d+(?::[A-Z]{1,3}\d+)?)\t(.*)$/.exec(lines[k]);
      section.lines.push(m ? [m[1], m[2]] : [null, lines[k]]);
    }
    k -= 1;
    out.push(section);
  }
  return out;
}

/** What a quotation from a list's line is cited as ("Ledger!A3 (hyperlink)"), by the list's heading. */
const CITED_AS: Record<string, string> = { 'Hyperlinks:': 'hyperlink', 'Data validation:': 'data validation' };

/** "C14" as its column (1 for A) and row. */
function cellPlace(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]{1,3})(\d+)$/.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: Number(m[2]) };
}

/**
 * The cells a citation names ("'Bank 2023'!B3:D3", "Ledger!B3 (comment)", "Ledger!A3:B3 (hyperlink)"): the corners,
 * whether it is a comment, and the line of another list it quotes.
 */
function citedRange(cells: string): { from: string; to: string; comment: boolean; listed?: string } | null {
  const m = /!\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?(?: \((comment|hyperlink|data validation)\))?$/.exec(
    cells,
  );
  if (!m) return null;
  const from = `${m[1]}${m[2]}`;
  const to = m[3] ? `${m[3]}${m[4]}` : from;
  return {
    from,
    to,
    comment: m[5] === 'comment',
    ...(m[5] && m[5] !== 'comment' ? { listed: `${m[5]} ${m[3] ? `${from}:${to}` : from}` } : {}),
  };
}

/** The cells of a range that the grid has, in reading order. */
function cellsOf(body: HTMLElement, from: string, to: string): HTMLElement[] {
  const [a, b] = [cellPlace(from), cellPlace(to)];
  if (!a || !b) return [];
  const out: HTMLElement[] = [];
  for (const td of body.querySelectorAll<HTMLElement>('td[data-cell]')) {
    const at = cellPlace(td.dataset.cell!);
    if (at && at.row >= a.row && at.row <= b.row && at.col >= a.col && at.col <= b.col) out.push(td);
  }
  return out;
}

/** The elements a mark's citation names: its cells, or the comment on its cell. */
function scopeOf(el: HTMLElement, mark: Mark): HTMLElement[] {
  const range = mark.cells ? citedRange(mark.cells) : null;
  if (!range) return [];
  if (range.listed) return [...el.querySelectorAll<HTMLElement>(`[data-listed="${range.listed}"]`)];
  return range.comment
    ? [...el.querySelectorAll<HTMLElement>(`[data-comment="${range.from}"]`)]
    : cellsOf(el, range.from, range.to);
}

/** A run of a quote's characters within one text node. */
interface Piece {
  node: Text;
  from: number;
  to: number;
}

/**
 * Where a quote is in the text under some elements, read in order with all spacing removed (as the check reads it):
 * the first place it occurs, as the run of each text node it covers. Null when it is not there.
 */
function findQuote(roots: Element[], quote: string): Piece[] | null {
  const wanted = squash(quote);
  if (!wanted) return null;
  const from: { node: Text; offset: number }[] = [];
  let flat = '';
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const text = node.data.normalize('NFKC');
      for (let i = 0; i < text.length; i++) {
        if (/\s/.test(text[i])) continue;
        flat += text[i];
        from.push({ node, offset: Math.min(i, node.data.length - 1) });
      }
    }
  }
  const at = flat.indexOf(wanted);
  if (at < 0) return null;
  const pieces: Piece[] = [];
  for (const { node, offset } of from.slice(at, at + wanted.length)) {
    const last = pieces[pieces.length - 1];
    if (last?.node === node) last.to = Math.max(last.to, offset + 1);
    else pieces.push({ node, from: offset, to: offset + 1 });
  }
  return pieces;
}

/** The boxes of a quote's words, relative to the sheet. Only the words: not the cells they run across. */
function rectsOf(pieces: Piece[], origin: DOMRect): DOMRect[] {
  const range = document.createRange();
  return pieces.flatMap(({ node, from, to }) => {
    range.setStart(node, from);
    range.setEnd(node, to);
    return [...range.getClientRects()]
      .filter((r) => r.width > 1 && r.height > 1)
      .map((r) => new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height));
  });
}

/** The box around some cells, relative to the sheet. */
function boxOf(cells: HTMLElement[], origin: DOMRect): DOMRect | null {
  if (cells.length === 0) return null;
  const rects = cells.map((c) => c.getBoundingClientRect());
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return new DOMRect(left - origin.left, top - origin.top, right - left, bottom - top);
}

/** Bring an element into the middle of the pane, unless it is already clear of the edges and the headings kept in view. */
function reveal(el: Element) {
  const pane = el.closest('.viewer-pages');
  if (!pane) return el.scrollIntoView({ block: 'center', inline: 'center' });
  const [r, p] = [el.getBoundingClientRect(), pane.getBoundingClientRect()];
  const clear = r.top >= p.top + 72 && r.bottom <= p.bottom - 24 && r.left >= p.left + 64 && r.right <= p.right - 24;
  if (!clear) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
}

/**
 * One sheet of a workbook (or one part of a long sheet), as the app stores and checks it. Every word stays a text
 * node in the stored order, so a selection reads as the stored text does. A passage a finding quotes is looked for
 * in the cells its citation names, so a value that occurs more than once is marked where it was quoted.
 */
export function SheetSection(props: {
  n: number;
  text: string;
  marks: Mark[];
  active: string | null;
  /** Cells are shown in full, on as many lines as they take. Otherwise on one line, cut short where they are long. */
  wrap: boolean;
  /** The cell chosen on this sheet, if the chosen cell is on it. */
  current: string | null;
  /** A mark to bring into view, when it is on this sheet. */
  seek: Seek | null;
  onPick(id: string): void;
  onCell(cell: PickedCell): void;
  onSelect(page: number, quote: string, at: { x: number; y: number }): void;
}) {
  const { marks, active, current, wrap, text } = props;
  const body = useRef<HTMLDivElement>(null);
  const sheet = useMemo(() => parseSheet(text), [text]);
  const formulaOf = useMemo(() => new Map(sheet.formulas), [sheet]);
  const commentOf = useMemo(() => {
    const out = new Map<string, string>();
    for (const [ref, words] of sheet.comments) out.set(ref, out.has(ref) ? `${out.get(ref)}\n${words}` : words);
    return out;
  }, [sheet]);
  const [rects, setRects] = useState<{ mark: Mark; rect: DOMRect }[]>([]);
  /** The outline around the chosen cell, or around the cells of the citation being looked at. */
  const [focus, setFocus] = useState<DOMRect | null>(null);

  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const place = () => {
      const found = marks.map((mark) => {
        const scope = scopeOf(el, mark);
        const pieces =
          (mark.quote && ((scope.length > 0 && findQuote(scope, mark.quote)) || findQuote([el], mark.quote))) || [];
        return { mark, pieces };
      });
      // A cell with marked words in it is shown in full, so the words are there to be marked.
      const open = new Set<Element>();
      for (const { pieces } of found)
        for (const { node } of pieces) {
          const td = node.parentElement?.closest('td');
          if (td) open.add(td);
        }
      for (const td of el.querySelectorAll('td[data-open]')) if (!open.has(td)) td.removeAttribute('data-open');
      for (const td of open) td.setAttribute('data-open', '');
      const origin = el.getBoundingClientRect();
      setRects(found.flatMap(({ mark, pieces }) => rectsOf(pieces, origin).map((rect) => ({ mark, rect }))));
      const cited = marks.find((m) => m.id === active);
      const range = cited?.cells ? citedRange(cited.cells) : null;
      const cells = current
        ? cellsOf(el, current, current)
        : range
          ? cellsOf(el, range.from, range.comment || range.listed ? range.from : range.to)
          : [];
      setFocus(boxOf(cells, origin));
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [marks, text, active, current, wrap]);

  // A highlight or citation chosen in the panel is brought into view: its cells, or else its words.
  const seek = props.seek;
  useEffect(() => {
    const el = body.current;
    const mark = seek && marks.find((m) => m.id === seek.id);
    if (!el || !mark) return;
    const scope = scopeOf(el, mark);
    const words = mark.quote ? (findQuote(scope, mark.quote) ?? findQuote([el], mark.quote)) : null;
    const target = scope[0] ?? words?.[0]?.node.parentElement;
    if (target) reveal(target);
    else el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    // Only when a place is asked for, not each time the marks are loaded again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- goes to a place only when one is asked for, not each time the marks load again
  }, [seek]);

  const pick = (ref: string) =>
    props.onCell({
      page: props.n,
      ref,
      label: `${sheetRef(sheet.name)}!${ref}`,
      formula: formulaOf.get(ref),
    });

  const onMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !body.current) return;
    const quote = sel.toString().trim();
    if (!quote || !body.current.contains(sel.anchorNode) || !body.current.contains(sel.focusNode)) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    props.onSelect(props.n, quote, { x: r.left + r.width / 2, y: r.top });
  };
  const onClick = (e: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed || !body.current) return;
    const o = body.current.getBoundingClientRect();
    const [x, y] = [e.clientX - o.left, e.clientY - o.top];
    const hit = rects.find(({ rect }) => x >= rect.x && x <= rect.right && y >= rect.y && y <= rect.bottom)?.mark;
    if (hit) return props.onPick(hit.id);
    const target = e.target as Element;
    // A reference in the lists under the grid goes to its cell.
    const listed = target.closest<HTMLElement>('button[data-goto]')?.dataset.goto;
    const cell = listed ?? target.closest<HTMLElement>('td[data-cell]')?.dataset.cell;
    if (!cell) return;
    pick(cell);
    if (listed) {
      const td = body.current.querySelector(`td[data-cell="${listed}"]`);
      if (td) reveal(td);
    }
  };

  const { columns } = sheet;
  return (
    <section className="sheet-section" data-page={props.n} onMouseUp={onMouseUp} onClick={onClick}>
      <div className="sheet-inner">
        <div className="marks" aria-hidden="true">
          {focus && (
            <span
              className="cell-focus"
              style={{ left: focus.x - 1, top: focus.y - 1, width: focus.width + 1, height: focus.height + 1 }}
            />
          )}
        </div>
        <MarkLayer rects={rects} active={active} />
        <div ref={body} className={`sheet-body${wrap ? ' wrap' : ''}`}>
          <div className="sheet-bar">
            <div className="sheet-title">
              <span className="sheet-name">{sheet.title}</span>
              <span className="sheet-meta">{sheet.meta}</span>
            </div>
          </div>
          {columns ? (
            <table className="sheet-grid" aria-label={sheet.name || undefined}>
              <thead>
                <tr>
                  <th aria-label="Row" />
                  {columns.map((c) => (
                    <th
                      key={c}
                      scope="col"
                      className={sheet.hiddenColumns.has(c) ? 'kept-hidden' : undefined}
                      title={sheet.hiddenColumns.has(c) ? 'Hidden in the workbook' : undefined}
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r) => {
                  const hidden = sheet.hiddenRows.has(Number(r[0]));
                  return (
                    <tr key={r[0]}>
                      <th
                        scope="row"
                        className={hidden ? 'kept-hidden' : undefined}
                        title={hidden ? 'Hidden in the workbook' : undefined}
                      >
                        {r[0]}
                      </th>
                      {columns.map((c, j) => {
                        const ref = `${c}${r[0]}`;
                        const value = r[j + 1] ?? '';
                        const [formula, comment] = [formulaOf.get(ref), commentOf.get(ref)];
                        const classes = [
                          NUMBER.test(value) ? 'num' : '',
                          formula !== undefined ? 'has-formula' : '',
                          comment !== undefined ? 'has-comment' : '',
                          current === ref ? 'current' : '',
                        ].filter(Boolean);
                        const title = [
                          formula !== undefined ? `Formula: ${formula}` : '',
                          comment !== undefined ? `Comment: ${comment}` : '',
                        ].filter(Boolean);
                        return (
                          <td
                            key={c}
                            data-cell={ref}
                            className={classes.length ? classes.join(' ') : undefined}
                            title={title.length ? title.join('\n') : undefined}
                          >
                            {value}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="sheet-note">{sheet.note}</div>
          )}
          {sheet.formulas.length > 0 && (
            <div className="sheet-list">
              <div className="sheet-list-head">Formulas:</div>
              {sheet.formulas.map(([ref, formula]) => (
                <div key={ref} className="sheet-list-line">
                  <button className="sheet-ref" data-goto={ref} title={`Go to ${ref}`}>
                    {ref}
                  </button>
                  <code>{formula}</code>
                </div>
              ))}
            </div>
          )}
          {sheet.comments.length > 0 && (
            <div className="sheet-list">
              <div className="sheet-list-head">Comments:</div>
              {sheet.comments.map(([ref, words], k) => (
                <div key={`${ref}-${k}`} className="sheet-list-line" data-comment={ref}>
                  <button className="sheet-ref" data-goto={ref} title={`Go to ${ref}`}>
                    {ref}
                  </button>
                  <span>{words}</span>
                </div>
              ))}
            </div>
          )}
          {sheet.sections.map((section) => (
            <div key={section.heading} className="sheet-list">
              <div className="sheet-list-head">{section.heading}</div>
              {section.lines.map(([ref, words], k) => {
                const cell = ref?.split(':')[0];
                const as = CITED_AS[section.heading];
                return (
                  <div
                    key={`${ref ?? ''}-${k}`}
                    className="sheet-list-line"
                    data-listed={ref && as ? `${as} ${ref}` : undefined}
                  >
                    {ref && (
                      <button className="sheet-ref" data-goto={cell} title={`Go to ${cell}`}>
                        {ref}
                      </button>
                    )}
                    <span>{words}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="page-number">sheet {props.n}</div>
    </section>
  );
}
