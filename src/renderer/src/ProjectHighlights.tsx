import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { type Project, type HighlightEntry, type HighlightColor, HIGHLIGHT_COLORS } from '../../shared/types';
import { api } from './api';
import { termPattern } from '../../shared/searchTerms';
import { FileFilter } from './FileFilter';
import { Marked } from './filesShared';
import { useDrawMore, useLoader } from './useLoader';
import type { Ctx } from './App';
import { FoldMark, count, Empty, fmtDate, Icon, Loading } from './ui';
import { Picker } from './Picker';

// The Highlights tab: every passage marked in the project's documents.

/** Highlight rows drawn at first, and added each time the end of the list is scrolled to. */
const ROWS_AT_ONCE = 150;
const NONE: HighlightEntry[] = [];
/** 'found' is the order the highlights come in, newest first: the document with the latest highlight leads. */
type Order = 'found' | 'name' | 'most' | 'manual';
const ORDERS: readonly Order[] = ['found', 'name', 'most', 'manual'];
/** Whose highlights are shown: everyone's, people's, the assistant's, or one member's own (a member id). */
type Who = '' | 'people' | 'ai' | (string & {});

/** The order of the documents, kept for each project on this computer: the one chosen, and the one made by hand. */
const orderStore = {
  read(projectId: string): { order: Order; manual: string[] | null } {
    try {
      const kept = JSON.parse(localStorage.getItem(`citeseal:hl-order:${projectId}`) ?? '{}') as {
        order?: Order;
        manual?: unknown;
      };
      const manual =
        Array.isArray(kept.manual) && kept.manual.every((id) => typeof id === 'string')
          ? (kept.manual as string[])
          : null;
      const order = kept.order && ORDERS.includes(kept.order) ? kept.order : 'found';
      return { order: order === 'manual' && !manual ? 'found' : order, manual };
    } catch {
      return { order: 'found', manual: null };
    }
  },
  write(projectId: string, order: Order, manual: string[] | null): void {
    try {
      localStorage.setItem(`citeseal:hl-order:${projectId}`, JSON.stringify({ order, manual }));
    } catch {
      /* no storage: the order lasts until the tab is left */
    }
  },
};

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
  /** The one document chosen to show, by evidence id; empty for every document. */
  const [file, setFile] = useState('');
  const [order, setOrder] = useState<Order>(() => orderStore.read(project.id).order);
  /** A hand-made order of the documents, by id; kept while another order is shown, so My order can be chosen again. */
  const [manual, setManual] = useState<string[] | null>(() => orderStore.read(project.id).manual);
  useEffect(() => orderStore.write(project.id, order, manual), [project.id, order, manual]);
  const [who, setWho] = useState<Who>('');
  const [words, setWords] = useState('');
  const wordsBox = useRef<HTMLInputElement>(null);
  const typed = useDeferredValue(words);
  /** The words typed, each a pattern: a highlight is shown when every one is in its quote or its comment. */
  const terms = useMemo(() => typed.split(/\s+/).filter((t) => t.replace(/\*/g, '')), [typed]);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(ROWS_AT_ONCE);

  const all = highlights ?? NONE;
  const members = ctx.state.workspace.members;
  const by = useMemo(() => {
    const names = new Map(members.map((m) => [m.id, m.name]));
    return (id: string) => {
      const member = names.get(id.replace(/^agent:/, '')) ?? 'someone';
      return id.startsWith('agent:') ? `for ${member}` : member;
    };
  }, [members]);
  /** The members who made highlights themselves, for the Marked by menu. */
  const markers = useMemo(() => {
    const ids = new Set(all.filter((h) => !h.by.startsWith('agent:')).map((h) => h.by));
    return members.filter((m) => ids.has(m.id));
  }, [all, members]);
  const anyByAi = useMemo(() => all.some((h) => h.by.startsWith('agent:')), [all]);
  // The highlights every choice but the color leaves: what the colors are counted in, so a color's count is what
  // choosing it would show.
  const scoped = useMemo(() => {
    const tests = terms.map((t) => new RegExp(termPattern(t), 'iu'));
    return all.filter((h) => {
      if (file && h.evidenceId !== file) return false;
      const ai = h.by.startsWith('agent:');
      if (who === 'ai' ? !ai : who === 'people' ? ai : who && h.by !== who) return false;
      return tests.every((re) => re.test(h.quote) || re.test(h.comment));
    });
  }, [all, file, who, terms]);
  const colorCounts = useMemo(() => {
    const counts = new Map<HighlightColor, number>();
    for (const h of scoped) counts.set(h.color, (counts.get(h.color) ?? 0) + 1);
    return counts;
  }, [scoped]);
  const colorsUsed = useMemo(() => new Set(all.map((h) => h.color)), [all]);
  /** Each document with highlights, with how many it has, for the file picker. */
  const fileChoices = useMemo(() => {
    const files = new Map<string, { id: string; name: string; n: number }>();
    for (const h of all) {
      const f = files.get(h.evidenceId);
      if (f) f.n++;
      else files.set(h.evidenceId, { id: h.evidenceId, name: h.fileName, n: 1 });
    }
    return [...files.values()];
  }, [all]);
  const fileCount = fileChoices.length;
  // The documents shown, each with its highlights in page order: worked out when the choice changes, not on every fold.
  const groups = useMemo(() => {
    const docs = new Map<string, HighlightEntry[]>();
    for (const h of scoped) {
      if (color && h.color !== color) continue;
      const list = docs.get(h.evidenceId);
      if (list) list.push(h);
      else docs.set(h.evidenceId, [h]);
    }
    const lists = [...docs.values()];
    for (const list of lists) list.sort((a, b) => a.page - b.page || a.at.localeCompare(b.at));
    if (order === 'manual' && manual) {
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
  }, [scoped, color, order, manual]);
  const shown = groups.reduce((n, l) => n + l.length, 0);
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

  const narrow = (next: { color?: HighlightColor | null; file?: string; who?: Who; words?: string }) => {
    setLimit(ROWS_AT_ONCE);
    if ('color' in next) {
      // Choosing a color draws the marks again, left to right, like a highlighter: only after a choice, never on arrival.
      setRefiltered(true);
      setColor(next.color ?? null);
    }
    if (next.file !== undefined) setFile(next.file);
    if (next.who !== undefined) setWho(next.who);
    if (next.words !== undefined) setWords(next.words);
  };
  /** Every highlight again, with the place to type in ready: the button that did it is gone, so focus cannot stay on it. */
  const clear = () => {
    narrow({ color: null, file: '', who: '', words: '' });
    wordsBox.current?.focus();
  };
  /**
   * Move a document one place among the documents now shown. The two trade places in the order of every document,
   * so documents a filter is hiding stay where they were.
   */
  const move = (i: number, by: -1 | 1) => {
    const every = [...new Set(all.map((h) => h.evidenceId))];
    const rank = (id: string) => {
      if (order === 'manual' && manual) {
        const at = manual.indexOf(id);
        return at < 0 ? manual.length : at;
      }
      return 0;
    };
    // The order every document is in now: the one shown, with the hidden documents where that order puts them.
    const full =
      order === 'manual' && manual
        ? [...every].sort((a, b) => rank(a) - rank(b))
        : (() => {
            const size = new Map<string, number>();
            const name = new Map<string, string>();
            for (const h of all) {
              size.set(h.evidenceId, (size.get(h.evidenceId) ?? 0) + 1);
              name.set(h.evidenceId, h.fileName);
            }
            if (order === 'name')
              return [...every].sort((a, b) =>
                name.get(a)!.localeCompare(name.get(b)!, undefined, { numeric: true, sensitivity: 'base' }),
              );
            if (order === 'most') return [...every].sort((a, b) => size.get(b)! - size.get(a)!);
            return every;
          })();
    const a = full.indexOf(ids[i]);
    const b = full.indexOf(ids[i + by]);
    [full[a], full[b]] = [full[b], full[a]];
    setManual(full);
    setOrder('manual');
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
  const narrowed = color !== null || file !== '' || who !== '' || terms.length > 0;
  return (
    <div className="scroll pad-lg stack" ref={scroller}>
      <div className="filter-bar hl-bar">
        <div className="filter-search">
          <Icon name="search" />
          <input
            ref={wordsBox}
            type="search"
            aria-label="Filter the highlights by their words"
            placeholder="Filter by words in a quote or comment"
            value={words}
            onChange={(e) => narrow({ words: e.target.value })}
          />
        </div>
        <FileFilter
          files={fileChoices}
          value={file}
          onChange={(id) => narrow({ file: id })}
          unit={['highlight', 'highlights']}
          listLabel="Files with highlights"
          noMatch="No file with highlights has that in its name."
        />
        {(anyByAi || markers.length > 1) && (
          <Picker
            className={`fit${who ? ' set' : ''}`}
            aria-label="Marked by"
            value={who}
            onChange={(v) => narrow({ who: v })}
            options={[
              { value: '', label: 'Marked by anyone', quiet: true },
              ...(anyByAi
                ? [
                    { value: 'people', label: 'People' },
                    { value: 'ai', label: 'The AI assistant' },
                  ]
                : []),
              ...(markers.length > 1 ? markers.map((m) => ({ value: m.id, label: m.name })) : []),
            ]}
          />
        )}
        <div className="row hl-colors" role="group" aria-label="Show highlights of one color">
          <button
            className={color === null ? 'on' : ''}
            aria-pressed={color === null}
            onClick={() => narrow({ color: null })}
          >
            All <span className="hl-n">{scoped.length}</span>
          </button>
          {HIGHLIGHT_COLORS.filter((c) => colorsUsed.has(c)).map((c) => (
            <button
              key={c}
              className={`hl-color${color === c ? ' on' : ''}`}
              aria-pressed={color === c}
              disabled={!colorCounts.has(c) && color !== c}
              aria-label={`${c}, ${count(colorCounts.get(c) ?? 0, 'highlight', 'highlights')}`}
              title={`${c[0].toUpperCase()}${c.slice(1)}`}
              onClick={() => narrow({ color: color === c ? null : c })}
            >
              <span className={`swatch mark-${c}`} aria-hidden="true" />
              <span className="hl-n" aria-hidden="true">
                {colorCounts.get(c) ?? 0}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="hl-arrange">
        <span className="filter-tally muted small" aria-live="polite">
          {narrowed
            ? `${shown} of ${count(all.length, 'highlight', 'highlights')}${shown ? ` in ${count(groups.length, 'file', 'files')}` : ''}`
            : `${count(all.length, 'highlight', 'highlights')} in ${count(fileCount, 'file', 'files')}`}
          {narrowed && (
            <>
              {' '}
              ·{' '}
              <button className="link" onClick={clear}>
                Clear filters
              </button>
            </>
          )}
        </span>
        <label className="row small hl-pick">
          <span className="muted">Order</span>
          <Picker aria-label="Order" value={order} onChange={(v) => setOrder(v as Order)}>
            <option value="found">Newest highlight</option>
            <option value="name">File name</option>
            <option value="most">Most highlights</option>
            {manual && <option value="manual">My order</option>}
          </Picker>
        </label>
        <button
          className="hl-fold-all"
          disabled={ids.length === 0}
          onClick={() => setFolded(allFolded ? new Set() : new Set([...folded, ...ids]))}
        >
          {allFolded ? 'Expand all' : 'Collapse all'}
        </button>
      </div>
      {groups.length === 0 && (
        <p className="muted">
          {terms.length > 0 || who
            ? 'No highlights match these filters.'
            : file && color
              ? `This file has no ${color} highlights.`
              : `No highlights in ${color}.`}
        </p>
      )}
      <div key={color ?? 'all'} className={`stack hl-list${refiltered ? ' refiltered' : ''}`}>
        {drawn.map(({ list, rows }, i) => {
          const id = list[0].evidenceId;
          const shut = folded.has(id);
          return (
            <section key={id} className={`card stack tight hl-doc${shut ? ' shut' : ''}`} aria-label={list[0].fileName}>
              <h2 className="h3 hl-doc-head">
                <button
                  className="icon-btn ghost"
                  aria-expanded={!shut}
                  aria-controls={`hl-${id}`}
                  aria-label={`Highlights in ${list[0].fileName}`}
                  onClick={() => toggleFold(id)}
                >
                  <FoldMark open={!shut} />
                </button>
                <button
                  className="doc-link hl-doc-name"
                  title={`Open ${list[0].fileName}`}
                  onClick={() => openDocument(id)}
                >
                  {list[0].fileName}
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
                    <Icon name="arrowUp" size={14} />
                  </button>
                  <button
                    className="icon-btn ghost"
                    disabled={i === drawn.length - 1}
                    aria-label={`Move ${list[0].fileName} down`}
                    title="Move down"
                    onClick={() => move(i, 1)}
                  >
                    <Icon name="arrowDown" size={14} />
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
                    <span className={`highlight-quote${terms.length ? '' : ' clamped'}`}>
                      {h.quote ? (
                        <mark className={`hl-ink mark-${h.color}`}>
                          “<Marked text={h.quote} terms={terms} />”
                        </mark>
                      ) : h.point ? (
                        <em>
                          Point {h.point.n} on the {h.unit}
                        </em>
                      ) : (
                        <em>An area of the {h.unit}</em>
                      )}
                    </span>
                    {h.comment && (
                      <span className="highlight-comment">
                        <Marked text={h.comment} terms={terms} />
                      </span>
                    )}
                    <span className="muted small">
                      {h.by.startsWith('agent:') && (
                        <>
                          <span className="hl-ai">
                            <Icon name="ai" size={12} /> AI assistant
                          </span>{' '}
                          ·{' '}
                        </>
                      )}
                      <span className="highlight-color">
                        <span className={`swatch small-swatch mark-${h.color}`} aria-hidden="true" />
                        {h.color}
                      </span>{' '}
                      · {h.unit} {h.page} · {by(h.by)} · {fmtDate(h.updatedAt ?? h.at)}
                      {h.origin && <> · on a copy of {h.origin.name}</>}
                      {h.replies > 0 && <> · {count(h.replies, 'reply', 'replies')}</>}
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
