import { useEffect, useState } from 'react';
import { type Project, type HighlightEntry, type HighlightColor, HIGHLIGHT_COLORS } from '../../shared/types';
import { api } from './api';
import { useLoader } from './useLoader';
import type { Ctx } from './App';
import { count, Empty, fmtDate, Loading } from './ui';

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
  const shown = highlights.filter((h) => !color || h.color === color);
  const docs = new Map<string, HighlightEntry[]>();
  for (const h of shown) docs.set(h.evidenceId, [...(docs.get(h.evidenceId) ?? []), h]);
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
      <div key={color ?? 'all'} className={`stack hl-list${filtered ? ' refiltered' : ''}`}>
        {[...docs.values()].map((list) => (
          <section key={list[0].evidenceId} className="card stack tight">
            <h2 className="h3">
              <button className="doc-link" title="Open the document" onClick={() => openDocument(list[0].evidenceId)}>
                {list[0].fileName}
              </button>{' '}
              <span className="muted small">{count(list.length, 'highlight', 'highlights')}</span>
            </h2>
            {[...list]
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
