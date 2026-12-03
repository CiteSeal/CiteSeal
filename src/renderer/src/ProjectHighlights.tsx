import { useEffect, useState } from 'react';
import { type Project, type HighlightEntry, type HighlightColor, HIGHLIGHT_COLORS } from '../../shared/types';
import { api } from './api';
import { useLoader } from './useLoader';
import type { Ctx } from './App';
import { count, Empty, fmtDate, Icon, Loading } from './ui';

// The Highlights tab: every passage marked in the project's documents.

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
  const [highlights, reload] = useLoader<HighlightEntry[]>(
    project.id,
    () => api.listHighlights(project.id),
    ctx.notify,
  );
  // Highlights made or removed in the document screen show as soon as it closes.
  useEffect(() => {
    if (changed > 0) reload();
  }, [changed, reload]);
  const [color, setColor] = useState<HighlightColor | null>(null);
  const [filtered, setFiltered] = useState(false);
  const [find, setFind] = useState('');
  const [sortBy, setSortBy] = useState<'found' | 'name' | 'most'>('found');
  /** A hand-made order of the documents, by id; kept until a sort is chosen. */
  const [manual, setManual] = useState<string[] | null>(null);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  if (!highlights) return <Loading label="Loading highlights…" />;
  if (highlights.length === 0) {
    return (
      <Empty icon="pencil" title="No highlights yet" action={<button onClick={goFiles}>Browse the files</button>}>
        Open a document, select words (or drag a box over a scan or picture) and pick a color. Every highlight in the
        project is listed here.
      </Empty>
    );
  }
  const by = (id: string) => {
    const member = ctx.state.workspace.members.find((m) => m.id === id.replace(/^agent:/, ''))?.name ?? 'someone';
    return id.startsWith('agent:') ? `the AI assistant (for ${member})` : member;
  };
  // Choosing a color draws the marks again, left to right, like a highlighter: only after a choice, never on arrival.
  const pick = (c: typeof color) => {
    setFiltered(true);
    setColor(c);
  };
  const needle = find.trim().toLowerCase();
  const shown = highlights.filter(
    (h) => (!color || h.color === color) && (!needle || h.fileName.toLowerCase().includes(needle)),
  );
  const docs = new Map<string, HighlightEntry[]>();
  for (const h of shown) docs.set(h.evidenceId, [...(docs.get(h.evidenceId) ?? []), h]);
  const lists = [...docs.values()];
  if (manual) {
    const at = (l: HighlightEntry[]) => {
      const i = manual.indexOf(l[0].evidenceId);
      return i < 0 ? manual.length : i;
    };
    lists.sort((a, b) => at(a) - at(b));
  } else if (sortBy === 'name') {
    lists.sort((a, b) => a[0].fileName.localeCompare(b[0].fileName, undefined, { numeric: true, sensitivity: 'base' }));
  } else if (sortBy === 'most') {
    lists.sort((a, b) => b.length - a.length);
  }
  const ids = lists.map((l) => l[0].evidenceId);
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
  const allFolded = ids.length > 0 && ids.every((id) => folded.has(id));
  return (
    <div className="scroll pad-lg stack">
      <div className="row" role="group" aria-label="Show highlights of one color">
        <button
          className={`small${color === null ? ' on' : ''}`}
          aria-pressed={color === null}
          onClick={() => pick(null)}
        >
          All {highlights.length}
        </button>
        {HIGHLIGHT_COLORS.filter((c) => highlights.some((h) => h.color === c)).map((c) => (
          <button
            key={c}
            className={`small${color === c ? ' on' : ''}`}
            aria-pressed={color === c}
            onClick={() => pick(color === c ? null : c)}
          >
            <span className={`swatch small-swatch mark-${c}`} aria-hidden="true" />{' '}
            <span className="highlight-color">{c}</span> {highlights.filter((h) => h.color === c).length}
          </button>
        ))}
      </div>
      <div className="row">
        <div className="filter-search">
          <Icon name="search" />
          <input
            value={find}
            onChange={(e) => setFind(e.target.value)}
            placeholder="Filter by file name"
            aria-label="Filter highlights by file name"
          />
        </div>
        <label className="row small">
          <span className="muted">Order</span>
          <select
            value={manual ? 'manual' : sortBy}
            aria-label="Order of the documents"
            onChange={(e) => {
              if (e.target.value === 'manual') return;
              setManual(null);
              setSortBy(e.target.value as typeof sortBy);
            }}
          >
            <option value="found">As found</option>
            <option value="name">File name</option>
            <option value="most">Most highlights</option>
            {manual && <option value="manual">My order</option>}
          </select>
        </label>
        <button
          className="small"
          disabled={ids.length === 0}
          onClick={() => setFolded(allFolded ? new Set() : new Set([...folded, ...ids]))}
        >
          {allFolded ? 'Expand all' : 'Collapse all'}
        </button>
        {needle && (
          <span className="muted small" aria-live="polite">
            {count(lists.length, 'file', 'files')} ·{' '}
            <button className="link" onClick={() => setFind('')}>
              Clear filter
            </button>
          </span>
        )}
      </div>
      {lists.length === 0 && <p className="muted">No highlights match these filters.</p>}
      <div key={color ?? 'all'} className={`stack hl-list${filtered ? ' refiltered' : ''}`}>
        {lists.map((list, i) => (
          <section key={list[0].evidenceId} className="card stack tight">
            <h2 className="h3 row">
              <button
                className="icon-btn ghost"
                aria-expanded={!folded.has(list[0].evidenceId)}
                aria-label={`${folded.has(list[0].evidenceId) ? 'Expand' : 'Collapse'} ${list[0].fileName}`}
                onClick={() => toggleFold(list[0].evidenceId)}
              >
                <span className={`fold-mark${folded.has(list[0].evidenceId) ? '' : ' open'}`}>
                  <Icon name="chevron" size={14} />
                </span>
              </button>
              <button className="doc-link" title="Open the document" onClick={() => openDocument(list[0].evidenceId)}>
                {list[0].fileName}
              </button>{' '}
              <span className="muted small">{count(list.length, 'highlight', 'highlights')}</span>
              <span className="fold-move">
                <button
                  className="icon-btn ghost"
                  disabled={i === 0}
                  aria-label={`Move ${list[0].fileName} up`}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </button>
                <button
                  className="icon-btn ghost"
                  disabled={i === lists.length - 1}
                  aria-label={`Move ${list[0].fileName} down`}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
              </span>
            </h2>
            {!folded.has(list[0].evidenceId) &&
              [...list]
                .sort((a, b) => a.page - b.page || a.at.localeCompare(b.at))
                .map((h) => (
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
          </section>
        ))}
      </div>
    </div>
  );
}
