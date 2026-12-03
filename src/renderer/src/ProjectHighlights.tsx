import { useEffect, useMemo, useState } from 'react';
import { type Project, type HighlightEntry, type HighlightColor, HIGHLIGHT_COLORS } from '../../shared/types';
import { api } from './api';
import { useDrawMore, useLoader } from './useLoader';
import type { Ctx } from './App';
import { count, Empty, fmtDate, Icon, Loading } from './ui';

// The Highlights tab: every passage marked in the project's documents.

/** Highlight rows drawn at first, and added each time the end of the list is scrolled to. */
const ROWS_AT_ONCE = 150;
const NONE: HighlightEntry[] = [];
type Order = 'found' | 'name' | 'most';

/** A file name with the words the filter matched laid over in highlighter ink, as the passages below are. */
function NameMatch({ name, pattern }: { name: string; pattern: string }) {
  if (!pattern) return <>{name}</>;
  const parts = name.split(new RegExp(`(${pattern})`, 'iu'));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="hl-ink mark-yellow">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** Every highlight in the project, by document, each opening its document at the place it marks. */
export function HighlightsTab({
  ctx,
  project,
  openDocument,
  changed,
  goFiles,
}: {
  ctx: Ctx;
  project: Project;
  openDocument(evidenceId: string, page?: number, quote?: string): void;
  changed: number;
  goFiles(): void;
}) {
  const [failed, setFailed] = useState(false);
  const [highlights, reload] = useLoader<HighlightEntry[]>(
    project.id,
    () =>
      api.listHighlights(project.id).then(
        (list) => {
          setFailed(false);
          return list;
        },
        (err: unknown) => {
          setFailed(true);
          throw err;
        },
      ),
    ctx.notify,
  );
  // Highlights made or removed in the document screen show as soon as it closes.
  useEffect(() => {
    if (changed > 0) reload();
  }, [changed, reload]);
  const [color, setColor] = useState<HighlightColor | null>(null);
  const [refiltered, setRefiltered] = useState(false);
  const [find, setFind] = useState('');
  const [order, setOrder] = useState<Order>('found');
  /** A hand-made order of the documents, by id; kept until an order is chosen from the menu. */
  const [manual, setManual] = useState<string[] | null>(null);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(ROWS_AT_ONCE);

  const all = highlights ?? NONE;
  const members = ctx.state.workspace.members;
  const by = useMemo(() => {
    const names = new Map(members.map((m) => [m.id, m.name]));
    return (id: string) => {
      const member = names.get(id.replace(/^agent:/, '')) ?? 'someone';
      return id.startsWith('agent:') ? `the AI assistant (for ${member})` : member;
    };
  }, [members]);
  /** What is typed, as a pattern that matches it literally. */
  const pattern = useMemo(() => find.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), [find]);
  const colorCounts = useMemo(() => {
    const counts = new Map<HighlightColor, number>();
    for (const h of all) counts.set(h.color, (counts.get(h.color) ?? 0) + 1);
    return counts;
  }, [all]);
  const fileCount = useMemo(() => new Set(all.map((h) => h.evidenceId)).size, [all]);
  // The documents shown, each with its highlights in page order: worked out when the choice changes, not on every fold.
  const groups = useMemo(() => {
    const test = pattern ? new RegExp(pattern, 'iu') : null;
    const docs = new Map<string, HighlightEntry[]>();
    for (const h of all) {
      if ((color && h.color !== color) || (test && !test.test(h.fileName))) continue;
      const list = docs.get(h.evidenceId);
      if (list) list.push(h);
      else docs.set(h.evidenceId, [h]);
    }
    const lists = [...docs.values()];
    for (const list of lists) list.sort((a, b) => a.page - b.page || a.at.localeCompare(b.at));
    if (manual) {
      const at = (l: HighlightEntry[]) => {
        const i = manual.indexOf(l[0].evidenceId);
        return i < 0 ? manual.length : i;
      };
      lists.sort((a, b) => at(a) - at(b));
    } else if (order === 'name') {
      lists.sort((a, b) =>
        a[0].fileName.localeCompare(b[0].fileName, undefined, { numeric: true, sensitivity: 'base' }),
      );
    } else if (order === 'most') {
      lists.sort((a, b) => b.length - a.length);
    }
    return lists;
  }, [all, color, pattern, order, manual]);
  const ids = groups.map((l) => l[0].evidenceId);
  const allFolded = ids.length > 0 && ids.every((id) => folded.has(id));
  // Rows are drawn as they are scrolled to: a project with thousands of highlights opens at once.
  let budget = limit;
  let cut = false;
  const drawn = groups.map((list) => {
    if (folded.has(list[0].evidenceId)) return { list, rows: NONE };
    const rows = list.slice(0, budget);
    budget -= rows.length;
    if (rows.length < list.length) cut = true;
    return { list, rows };
  });
  const { scroller, more } = useDrawMore(
    cut,
    limit - budget,
    () => setLimit((n) => n + ROWS_AT_ONCE),
    highlights !== null,
  );

  const narrow = (next: { color?: HighlightColor | null; find?: string }) => {
    setLimit(ROWS_AT_ONCE);
    if ('color' in next) {
      // Choosing a color draws the marks again, left to right, like a highlighter: only after a choice, never on arrival.
      setRefiltered(true);
      setColor(next.color ?? null);
    }
    if (next.find !== undefined) setFind(next.find);
  };
  /** Move a document one place, among the documents now shown. */
  const move = (i: number, by: -1 | 1) => {
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setManual([...next, ...(manual ?? []).filter((id) => !next.includes(id))]);
  };
  const toggleFold = (id: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  if (!highlights) {
    return failed ? (
      <Empty
        icon="alert"
        title="Highlights could not be loaded"
        action={<button onClick={() => void reload()}>Try again</button>}
      >
        The project's highlights could not be read just now. Nothing was changed.
      </Empty>
    ) : (
      <Loading label="Loading highlights…" />
    );
  }
  if (highlights.length === 0) {
    return (
      <Empty icon="pencil" title="No highlights yet" action={<button onClick={goFiles}>Browse the files</button>}>
        Open a document, select words (or drag a box over a scan or picture) and pick a color. Every highlight in the
        project is listed here.
      </Empty>
    );
  }
  const narrowed = color !== null || pattern !== '';
  return (
    <div className="scroll pad-lg stack" ref={scroller}>
      <div className="row hl-bar">
        <div className="row hl-colors" role="group" aria-label="Show highlights of one color">
          <button
            className={`small${color === null ? ' on' : ''}`}
            aria-pressed={color === null}
            onClick={() => narrow({ color: null })}
          >
            All {highlights.length}
          </button>
          {HIGHLIGHT_COLORS.filter((c) => colorCounts.has(c)).map((c) => (
            <button
              key={c}
              className={`small hl-color${color === c ? ' on' : ''}`}
              aria-pressed={color === c}
              aria-label={`${c}, ${count(colorCounts.get(c) ?? 0, 'highlight', 'highlights')}`}
              title={`${c[0].toUpperCase()}${c.slice(1)} · ${colorCounts.get(c)}`}
              onClick={() => narrow({ color: color === c ? null : c })}
            >
              <span className={`swatch mark-${c}`} aria-hidden="true" />
            </button>
          ))}
        </div>
        <button
          className="small"
          disabled={ids.length === 0}
          onClick={() => setFolded(allFolded ? new Set() : new Set([...folded, ...ids]))}
        >
          {allFolded ? 'Expand all' : 'Collapse all'}
        </button>
        <div className="filter-search">
          <Icon name="search" />
          <input
            value={find}
            onChange={(e) => narrow({ find: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && find) {
                e.stopPropagation();
                narrow({ find: '' });
              }
            }}
            placeholder="Filter by file name"
            aria-label="Filter highlights by file name"
          />
        </div>
        <label className="row small hl-order">
          <span className="muted">Order</span>
          <select
            value={manual ? 'manual' : order}
            onChange={(e) => {
              if (e.target.value === 'manual') return;
              setManual(null);
              setOrder(e.target.value as Order);
            }}
          >
            <option value="found">As found</option>
            <option value="name">File name</option>
            <option value="most">Most highlights</option>
            {manual && <option value="manual">My order</option>}
          </select>
        </label>
        <span className="muted small hl-tally" aria-live="polite">
          {narrowed ? `${groups.length} of ${count(fileCount, 'file', 'files')}` : count(fileCount, 'file', 'files')}
          {narrowed && (
            <>
              {' '}
              ·{' '}
              <button className="link" onClick={() => narrow({ color: null, find: '' })}>
                Clear filters
              </button>
            </>
          )}
        </span>
      </div>
      {groups.length === 0 && (
        <p className="muted">
          {pattern
            ? `No file with highlights${color ? ` in ${color}` : ''} has “${find.trim()}” in its name.`
            : `No highlights in ${color}.`}
        </p>
      )}
      <div key={color ?? 'all'} className={`stack hl-list${refiltered ? ' refiltered' : ''}`}>
        {drawn.map(({ list, rows }, i) => {
          const id = list[0].evidenceId;
          const shut = folded.has(id);
          return (
            <section key={id} className="card stack tight hl-doc" aria-label={list[0].fileName}>
              <h2 className="h3 hl-doc-head">
                <button
                  className="icon-btn ghost"
                  aria-expanded={!shut}
                  aria-controls={`hl-${id}`}
                  aria-label={`${shut ? 'Expand' : 'Collapse'} ${list[0].fileName}`}
                  onClick={() => toggleFold(id)}
                >
                  <span className={`fold-mark${shut ? '' : ' open'}`}>
                    <Icon name="chevron" size={14} />
                  </span>
                </button>
                <button
                  className="doc-link hl-doc-name"
                  title={`Open ${list[0].fileName}`}
                  onClick={() => openDocument(id)}
                >
                  <NameMatch name={list[0].fileName} pattern={pattern} />
                </button>
                <span className="muted small hl-doc-count">{count(list.length, 'highlight', 'highlights')}</span>
                <span className="hl-doc-move" role="group" aria-label={`Move ${list[0].fileName}`}>
                  <button
                    className="icon-btn ghost"
                    disabled={i === 0}
                    aria-label={`Move ${list[0].fileName} up`}
                    title="Move up"
                    onClick={() => move(i, -1)}
                  >
                    <Icon name="up" size={14} />
                  </button>
                  <button
                    className="icon-btn ghost"
                    disabled={i === drawn.length - 1}
                    aria-label={`Move ${list[0].fileName} down`}
                    title="Move down"
                    onClick={() => move(i, 1)}
                  >
                    <Icon name="down" size={14} />
                  </button>
                </span>
              </h2>
              <div id={`hl-${id}`} className="stack tight" hidden={shut}>
                {rows.map((h) => (
                  <button
                    key={h.id}
                    className="highlight-row"
                    title={`Open ${h.fileName} at ${h.unit} ${h.page}`}
                    onClick={() => openDocument(h.evidenceId, h.page, h.quote || undefined)}
                  >
                    <span className="highlight-quote">
                      {h.quote ? (
                        <mark className={`hl-ink mark-${h.color}`}>“{h.quote}”</mark>
                      ) : h.point ? (
                        <em>
                          Point {h.point.n} on the {h.unit}
                        </em>
                      ) : (
                        <em>An area of the {h.unit}</em>
                      )}
                    </span>
                    {h.comment && <span className="highlight-comment">{h.comment}</span>}
                    <span className="muted small">
                      <span className="highlight-color">
                        <span className={`swatch small-swatch mark-${h.color}`} aria-hidden="true" />
                        {h.color}
                      </span>{' '}
                      · {h.unit} {h.page} · {by(h.by)} · {fmtDate(h.updatedAt ?? h.at)}
                      {h.origin && <> · on a copy of {h.origin.name}</>}
                      {h.replies > 0 && <> · {h.replies === 1 ? '1 reply' : `${h.replies} replies`}</>}
                      {h.resolved && <> · resolved</>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
        <div ref={more} aria-hidden="true" />
      </div>
    </div>
  );
}
