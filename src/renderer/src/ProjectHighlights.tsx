import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { type Project, type HighlightEntry, type HighlightColor, HIGHLIGHT_COLORS } from '../../shared/types';
import { openLink, openLinks } from '../../shared/brand';
import { api } from './api';
import { termPattern } from '../../shared/searchTerms';
import { FilterBox, TabBar } from './TabBar';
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

/** What narrows the list: any of a color, a file, who marked, a tag, and words. */
interface Narrowing {
  color: HighlightColor | null;
  file: string;
  who: Who;
  /** A tag the highlight has; empty for any. */
  tag: string;
  tests: RegExp[];
}
const passes = (h: HighlightEntry, by: Narrowing): boolean => {
  if (by.color && h.color !== by.color) return false;
  if (by.file && h.evidenceId !== by.file) return false;
  const ai = h.by.startsWith('agent:');
  if (by.who === 'ai' ? !ai : by.who === 'people' ? ai : by.who && h.by !== by.who) return false;
  if (by.tag && !(h.tags ?? []).includes(by.tag)) return false;
  return by.tests.every((re) => re.test(h.quote) || re.test(h.comment) || (h.tags ?? []).some((t) => re.test(t)));
};

/**
 * The tab before anything is marked: a line of print with a passage highlighted in it, drawn across once as the tab
 * opens, and the colors to try on it. It shows what the words under it describe.
 */
function FirstHighlights({ goFiles }: { goFiles(): void }) {
  const [color, setColor] = useState<HighlightColor>('yellow');
  return (
    <div className="empty hl-first">
      <p className="hl-specimen" aria-hidden="true">
        Select{' '}
        <mark key={color} className={`hl-ink mark-${color}`}>
          the words that matter
        </mark>{' '}
        and they are kept here, word for word.
      </p>
      <span className="hl-try" role="radiogroup" aria-label="Try a highlight color">
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === color}
            aria-label={c}
            title={`${c[0].toUpperCase()}${c.slice(1)}`}
            className={`swatch mark-${c}${c === color ? ' on' : ''}`}
            onClick={() => setColor(c)}
          />
        ))}
      </span>
      <h2>No highlights yet</h2>
      <p>
        Open a document, select words (or drag a box over a scan or picture) and pick a color. Every highlight in the
        project is listed here.
      </p>
      <button onClick={goFiles}>Browse the files</button>
    </div>
  );
}

/**
 * Copies a highlighted passage with where it is from, as it would be cited: the words in quotation marks, then the
 * file and the page. It says so for a moment where the button is.
 */
function CopyQuote({ h }: { h: HighlightEntry }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className={`hl-copy${copied ? ' copied' : ''}`}>
      {copied && (
        <span className="small hl-copied" role="status">
          Copied with its citation
        </span>
      )}
      <button
        className="icon-btn ghost small-icon"
        aria-label={`Copy the quote with its citation: ${h.fileName}, ${h.unit} ${h.page}`}
        title="Copy the quote with its citation"
        onClick={() => {
          void navigator.clipboard.writeText(`“${h.quote}” (${h.fileName}, ${h.unit} ${h.page})`).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          });
        }}
      >
        <Icon name={copied ? 'check' : 'copy'} size={14} />
      </button>
    </span>
  );
}

/** Copies a CiteSeal Cloud link to a highlight, which a teammate's phone or tablet opens at the passage. */
function CopyHighlightLink({ href, where }: { href: string; where: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className={`hl-copy${copied ? ' copied' : ''}`}>
      {copied && (
        <span className="small hl-copied" role="status">
          Link copied
        </span>
      )}
      <button
        className="icon-btn ghost small-icon"
        aria-label={`Copy a link to the highlight on ${where}`}
        title="Copy a link to this highlight for a teammate. On a phone or tablet with the CiteSeal app, it opens there."
        onClick={() => {
          void navigator.clipboard.writeText(href).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          });
        }}
      >
        <Icon name={copied ? 'check' : 'link'} size={14} />
      </button>
    </span>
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
  /** In a CiteSeal Cloud workspace, each highlight has a link a teammate can open. */
  const links = openLinks(ctx.state.sync);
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
  // A highlight made since the tab was last looked at is laid down in its ink once, where it now is in the list.
  const known = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!highlights) return;
    const before = known.current;
    known.current = new Set(highlights.map((h) => h.id));
    if (!before) return;
    const made = highlights.filter((h) => !before.has(h.id));
    if (made.length === 0) return;
    setFresh(new Set(made.map((h) => h.id)));
    // Their documents are opened if they were folded, and the first is brought into view.
    const theirs = new Set(made.map((h) => h.evidenceId));
    setFolded((f) => ([...f].some((id) => theirs.has(id)) ? new Set([...f].filter((id) => !theirs.has(id))) : f));
    const settle = setTimeout(() => setFresh(new Set()), 2400);
    return () => clearTimeout(settle);
  }, [highlights]);
  useEffect(() => {
    if (fresh.size === 0) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document
      .querySelector<HTMLElement>('.hl-row.fresh')
      ?.scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [fresh]);
  const [color, setColor] = useState<HighlightColor | null>(null);
  const [refiltered, setRefiltered] = useState(false);
  /** The one document chosen to show, by evidence id; empty for every document. */
  const [file, setFile] = useState('');
  const [order, setOrder] = useState<Order>(() => orderStore.read(project.id).order);
  /** A hand-made order of the documents, by id; kept while another order is shown, so My order can be chosen again. */
  const [manual, setManual] = useState<string[] | null>(() => orderStore.read(project.id).manual);
  useEffect(() => orderStore.write(project.id, order, manual), [project.id, order, manual]);
  const [who, setWho] = useState<Who>('');
  const [tag, setTag] = useState('');
  /** How many passages each highlight is linked to. */
  const [linkCounts, setLinkCounts] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!highlights) return;
    let gone = false;
    void api.listPassageLinks(project.id).then(
      (links) => {
        if (gone) return;
        const n = new Map<string, number>();
        for (const l of links ?? []) for (const id of [l.from, l.to]) n.set(id, (n.get(id) ?? 0) + 1);
        setLinkCounts(n);
      },
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [project.id, highlights]);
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
  const tests = useMemo(() => terms.map((t) => new RegExp(termPattern(t), 'iu')), [terms]);
  const scoped = useMemo(
    () => all.filter((h) => passes(h, { color: null, file, who, tag, tests })),
    [all, file, who, tag, tests],
  );
  /** Each tag given to a highlight, with how many have it, most used first, for the Tag menu. */
  const tagChoices = useMemo(() => {
    const n = new Map<string, number>();
    for (const h of all) for (const t of h.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [all]);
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

  const narrow = (next: { color?: HighlightColor | null; file?: string; who?: Who; tag?: string; words?: string }) => {
    setLimit(ROWS_AT_ONCE);
    if ('color' in next) {
      // Choosing a color draws the marks again, left to right, like a highlighter: only after a choice, never on arrival.
      setRefiltered(true);
      setColor(next.color ?? null);
    }
    if (next.file !== undefined) setFile(next.file);
    if (next.who !== undefined) setWho(next.who);
    if (next.tag !== undefined) setTag(next.tag);
    if (next.words !== undefined) setWords(next.words);
  };
  /** Every highlight again, with the place to type in ready: the button that did it is gone, so focus cannot stay on it. */
  const clear = () => {
    narrow({ color: null, file: '', who: '', tag: '', words: '' });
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
    return <FirstHighlights goFiles={goFiles} />;
  }
  const narrowed = color !== null || file !== '' || who !== '' || tag !== '' || terms.length > 0;
  // With nothing to show: what was asked for, in words, and each single choice that, let go, would show something.
  const nothing = groups.length === 0;
  const asked = { color, file, who, tag, tests };
  const without = (drop: Partial<Narrowing>) => all.filter((h) => passes(h, { ...asked, ...drop })).length;
  const ways = !nothing
    ? []
    : [
        color && { n: without({ color: null }), label: 'in any color', go: () => narrow({ color: null }) },
        terms.length > 0 && { n: without({ tests: [] }), label: 'with any words', go: () => narrow({ words: '' }) },
        who && { n: without({ who: '' }), label: 'marked by anyone', go: () => narrow({ who: '' }) },
        tag && { n: without({ tag: '' }), label: 'with any tag', go: () => narrow({ tag: '' }) },
        file && { n: without({ file: '' }), label: 'in every file', go: () => narrow({ file: '' }) },
      ].filter((w): w is { n: number; label: string; go(): void } => Boolean(w) && (w as { n: number }).n > 0);
  const askedFor = [
    who === 'ai' ? 'by the AI assistant' : who === 'people' ? 'by people' : who ? `by ${by(who)}` : '',
    file ? `in ${fileChoices.find((f) => f.id === file)?.name ?? 'that file'}` : '',
    tag ? `tagged “${tag}”` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="tab-frame">
      <TabBar
        search={
          <FilterBox
            inputRef={wordsBox}
            label="Filter the highlights by their words"
            placeholder="Filter by words in a quote, comment or tag"
            value={words}
            onChange={(v) => narrow({ words: v })}
          />
        }
        facets={
          <div className="hl-bar tab-bar-facets-inner">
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
            {tagChoices.length > 0 && (
              <Picker
                className={`fit${tag ? ' set' : ''}`}
                aria-label="Tag"
                value={tag}
                onChange={(v) => narrow({ tag: v })}
                options={[
                  { value: '', label: 'Any tag', quiet: true },
                  ...tagChoices.map(([t, n]) => ({ value: t, label: `${t} (${n})` })),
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
        }
        count={
          <>
            {narrowed
              ? `${shown} of ${count(all.length, 'highlight', 'highlights')}${shown ? ` in ${count(groups.length, 'file', 'files')}` : ''}`
              : `${count(all.length, 'highlight', 'highlights')} in ${count(fileCount, 'file', 'files')}`}
            {narrowed && (
              <>
                {' · '}
                <button className="link" onClick={clear}>
                  Clear filters
                </button>
              </>
            )}
          </>
        }
        arrange={
          <>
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
          </>
        }
      />
      <div className="scroll tab-scroll stack" ref={scroller}>
        {nothing && (
          <div className="hl-none" role="status">
            <p>
              No {color ? `${color} ` : ''}highlights{askedFor && ` ${askedFor}`}
              {terms.length > 0 && (
                <>
                  {' '}
                  with <q className="hl-sought">{typed.trim()}</q>
                </>
              )}
              .
            </p>
            {ways.length > 0 && (
              <div className="row hl-ways">
                <span className="muted small">Show instead</span>
                {ways.map((w) => (
                  <button key={w.label} className="small" onClick={w.go}>
                    {w.n} {w.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <div
          key={color ?? 'all'}
          className={`stack hl-list${refiltered ? ' refiltered' : ''}`}
          // Up and down go from one highlight to the next, across documents, once the keyboard is on one.
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            if (!(e.target instanceof HTMLElement) || !e.target.classList.contains('highlight-row')) return;
            const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.highlight-row')];
            const next = all[all.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)];
            if (!next) return;
            e.preventDefault();
            next.focus();
          }}
        >
          {drawn.map(({ list, rows }, i) => {
            const id = list[0].evidenceId;
            const shut = folded.has(id);
            return (
              <section
                key={id}
                className={`card stack tight hl-doc${shut ? ' shut' : ''}`}
                aria-label={list[0].fileName}
              >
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
                  {shut && (
                    // Folded, a document still shows which colors are in it.
                    <span
                      className="hl-ticks"
                      title={HIGHLIGHT_COLORS.filter((c) => list.some((h) => h.color === c))
                        .map((c) => `${list.filter((h) => h.color === c).length} ${c}`)
                        .join(', ')}
                    >
                      {HIGHLIGHT_COLORS.filter((c) => list.some((h) => h.color === c)).map((c) => (
                        <span key={c} className={`swatch small-swatch mark-${c}`} aria-hidden="true" />
                      ))}
                    </span>
                  )}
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
                    <div key={h.id} className={`hl-row${fresh.has(h.id) ? ' fresh' : ''}`}>
                      <button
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
                        {(h.tags ?? []).length > 0 && (
                          <span className="tag-cell hl-tags" aria-label="Tags">
                            {h.tags!.map((t) => (
                              <span key={t} className={`chip${t === tag ? ' on' : ''}`}>
                                <Marked text={t} terms={terms} />
                              </span>
                            ))}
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
                          {(linkCounts.get(h.id) ?? 0) > 0 && (
                            <> · linked to {count(linkCounts.get(h.id)!, 'passage', 'passages')}</>
                          )}
                          {h.resolved && <> · resolved</>}
                        </span>
                      </button>
                      {h.quote && <CopyQuote h={h} />}
                      {links && (
                        <CopyHighlightLink
                          href={openLink(project.id, { kind: 'highlight', id: h.id })}
                          where={`${h.fileName}, ${h.unit} ${h.page}`}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
          <div ref={more} aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
