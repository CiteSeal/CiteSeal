import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileIndex, FileLink, FileNote, Project, SearchIndexStatus, SearchResult } from '../../shared/types';
import { CLOUD_LABEL } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { Empty, errorText, fmtDate, fmtSize, TabList } from './ui';

/**
 * The project's files as the reviewers have labelled them: a list to sort and edit, a graph of
 * which files relate to which, and a timeline by the date each document was written.
 */

const VIEWS = ['Search', 'List', 'Graph', 'Timeline'] as const;
type View = (typeof VIEWS)[number];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2024-03-14" -> "14 March 2024"; "2024-03" -> "March 2024"; "2024" -> "2024". */
const sayDate = (d: string) => {
  const [y, m, day] = d.split('-');
  return [day && String(Number(day)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
};

export function FilesTab({ ctx, project, readOnly, openDocument, search }: {
  ctx: Ctx; project: Project; readOnly: boolean; openDocument(evidenceId: string, page?: number): void;
  /** Words to search the documents for, from the app-wide search. */
  search?: { query?: string; n: number } | null;
}) {
  const [index, setIndex] = useState<FileIndex | null>(null);
  const [view, setView] = useState<View | null>(search?.query ? 'Search' : null);
  useEffect(() => { if (search?.query) setView('Search'); }, [search]);
  const load = useCallback(() => void api.listFileIndex(project.id).then(setIndex).catch((err) => ctx.notify(errorText(err))), [project.id, ctx]);
  useEffect(load, [load]);
  if (!index) return null;
  // With nothing labelled yet, searching is the useful place to start.
  const shown = view ?? (index.files.length === 0 ? 'Search' : 'List');
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          {index.files.length === 0
            ? 'Search every document in the project, or ask the assistant to label and link the files.'
            : `${index.files.length} file${index.files.length === 1 ? '' : 's'} labelled, ${index.links.length} link${index.links.length === 1 ? '' : 's'}. Labels are kept with the project; nothing is written to the files or where they are stored.`}
        </p>
        <TabList label="View" className="segmented" tabs={VIEWS} value={shown} onChange={setView} />
      </div>
      {shown === 'Search' && <FileSearch ctx={ctx} project={project} readOnly={readOnly} openDocument={openDocument} initial={search} />}
      {shown !== 'Search' && index.files.length === 0 && (
        <Empty icon="file" title="No files labelled yet">
          Ask the assistant to organise the files, for example: “Label every file with a category, its language and the
          date it was written, and link the files that belong together.” The labels appear here as a list, a graph and a timeline.
        </Empty>
      )}
      {shown === 'List' && index.files.length > 0 && <FileList ctx={ctx} project={project} index={index} readOnly={readOnly} reload={load} />}
      {shown === 'Graph' && index.files.length > 0 && <FileGraph ctx={ctx} project={project} index={index} readOnly={readOnly} reload={load} />}
      {shown === 'Timeline' && index.files.length > 0 && <FileTimeline index={index} />}
    </div>
  );
}

// ---------- Search ----------

/** The snippet with the words that were searched for picked out. */
function Marked({ text, terms }: { text: string; terms: string[] }) {
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (escaped.length === 0) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
  return <>{parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part))}</>;
}

function FileSearch({ ctx, project, readOnly, openDocument, initial }: {
  ctx: Ctx; project: Project; readOnly: boolean; openDocument(evidenceId: string, page?: number): void; initial?: { query?: string; n: number } | null;
}) {
  const [query, setQuery] = useState(initial?.query ?? '');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [status, setStatus] = useState<SearchIndexStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const refreshStatus = useCallback(() => void api.searchIndexStatus(project.id).then(setStatus).catch(() => {}), [project.id]);
  useEffect(refreshStatus, [refreshStatus]);
  const hasLocal = project.sources.some((s) => s.provider === 'local');
  const cloud = [...new Set(project.sources.filter((s) => s.provider !== 'local').map((s) => CLOUD_LABEL[s.provider]))];
  const first = hasLocal && status !== null && status.builtAt === null;
  const [opening, setOpening] = useState<string | null>(null);
  const openFile = async (sourceId: string, fileRef: string) => {
    if (opening) return;
    setOpening(`${sourceId}:${fileRef}`);
    try {
      openDocument(await api.openSourceFile(project.id, sourceId, fileRef));
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setOpening(null);
  };

  const run = async (words = query) => {
    if (!words.trim() || busy) return;
    setBusy(true);
    try {
      setResult(await api.searchProject(project.id, words));
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
    refreshStatus();
  };

  // Words handed over from the app-wide search are run straight away, but only once the documents
  // have been read before: the first search reads them all, and that is for the person to start.
  const ran = useRef<number | null>(null);
  const built = Boolean(status?.builtAt) || (status !== null && !hasLocal);
  useEffect(() => {
    if (!initial?.query) return;
    setQuery(initial.query);
    if (!built || ran.current === initial.n) return;
    ran.current = initial.n;
    void run(initial.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, built]);

  return (
    <>
      <form className="search-row" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={hasLocal ? 'Words that must be on the same page, or an "exact phrase"' : 'Words to look for in file names and contents'} aria-label="Search all documents" autoFocus />
        <button className="primary" disabled={busy || !query.trim()}>{busy ? (first ? 'Reading every document…' : 'Searching…') : 'Search'}</button>
      </form>
      {first && !busy && (
        <p className="muted small">
          The first search reads every file in the project's folders on this computer, which records each one as
          evidence and can take a few minutes if there are scans to read by OCR. After that, searching is immediate.
        </p>
      )}
      {cloud.length > 0 && !result && !busy && (
        <p className="muted small">
          Files in {cloud.join(', ')} are searched by {cloud.length === 1 ? 'that service' : 'those services'}, inside the project's
          folder. The words you type are sent there; no file is downloaded until you open one.
        </p>
      )}
      {result && (
        <>
          {hasLocal && <p className="muted">
            {result.totalPages === 0
              ? `Nothing in ${result.searched.documents} documents (${result.searched.pages} pages) has ${result.terms.map((t) => `“${t}”`).join(' and ')} on one page.`
              : `${result.totalPages} page${result.totalPages === 1 ? '' : 's'} in ${result.documents.length} document${result.documents.length === 1 ? '' : 's'} match${result.totalPages === 1 ? 'es' : ''}${result.totalPages > result.hits.length ? `; the ${result.hits.length} strongest are below` : ''}.`}
            {result.searched.notSearchable > 0 && ` ${result.searched.notSearchable} file${result.searched.notSearchable === 1 ? ' has' : 's have'} no readable text and were not searched.`}
          </p>}
          {result.documents.length > 1 && (
            <div className="row wrap">
              {result.documents.slice(0, 12).map((d) => (
                <button key={d.evidenceId} className="small" title={d.path} onClick={() => openDocument(d.evidenceId)}>{d.name} · {d.pages}</button>
              ))}
            </div>
          )}
          <ol className="hits">
            {result.hits.map((h) => (
              <li key={`${h.evidenceId}-${h.page}`}>
                <button className="hit" onClick={() => openDocument(h.evidenceId, h.page)}>
                  <span className="hit-where"><strong>{h.name}</strong> · {h.unit} {h.page}{h.ocr && <span className="badge status-proposed keep-case">read by OCR</span>}</span>
                  <span className="hit-text"><Marked text={h.snippet} terms={result.terms} /></span>
                </button>
              </li>
            ))}
          </ol>
          {result.providers.map((p) => {
            const files = result.files.filter((f) => f.sourceId === p.sourceId);
            const name = CLOUD_LABEL[p.provider];
            return (
              <section key={p.sourceId} className="provider-hits">
                <p className="muted">
                  {p.error
                    ? `${name} could not be searched: ${p.error}`
                    : p.matches === 0
                      ? `${name} found no file in ${p.folder} for these words.`
                      : `${name} found ${p.capped ? `at least ${p.matches}` : p.matches} file${p.matches === 1 ? '' : 's'} in ${p.folder}${p.capped ? '; narrow the words to see the rest' : ''}. Nothing has been downloaded: open a file to read it.`}
                </p>
                <ol className="hits">
                  {files.map((f) => (
                    <li key={f.fileRef}>
                      <button className="hit" disabled={opening !== null} onClick={() => void openFile(f.sourceId, f.fileRef)}>
                        <span className="hit-where"><strong>{f.name}</strong>{f.size !== undefined && <> · {fmtSize(f.size)}</>}{f.modifiedAt && <> · changed {fmtDate(f.modifiedAt)}</>}</span>
                        <span className="hit-path">{opening === `${f.sourceId}:${f.fileRef}` ? 'Fetching and fingerprinting…' : f.path}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
        </>
      )}
      {status?.builtAt && (
        <p className="muted small index-note">
          Search keeps the text of {status.searchable} document{status.searchable === 1 ? '' : 's'} from folders on this computer ({status.pages} pages, {fmtSize(status.bytes)}), last brought up to date {fmtDate(status.builtAt)}.
          {status.skipped > 0 && ` ${status.skipped} file${status.skipped === 1 ? ' has' : 's have'} no readable text.`}{' '}
          {!readOnly && (
            <button className="link" onClick={async () => { if (await ctx.act(() => api.deleteSearchIndex(project.id))) { setResult(null); refreshStatus(); } }}>Delete that text</button>
          )}
        </p>
      )}
    </>
  );
}

// ---------- List ----------

function FileList({ ctx, project, index, readOnly, reload }: { ctx: Ctx; project: Project; index: FileIndex; readOnly: boolean; reload(): void }) {
  const [filter, setFilter] = useState('');
  const save = async (note: FileNote, patch: Parameters<typeof api.saveFileNote>[2]) => {
    if (await ctx.act(() => api.saveFileNote(project.id, note.key, patch))) reload();
  };
  const tags = useMemo(() => [...new Set(index.files.flatMap((f) => f.tags))].sort(), [index]);
  const categories = useMemo(() => [...new Set(index.files.map((f) => f.category).filter(Boolean) as string[])].sort(), [index]);
  const needle = filter.trim().toLowerCase();
  const shown = index.files.filter((f) => !needle || f.path.toLowerCase().includes(needle) || f.category === needle || f.tags.includes(needle));
  return (
    <>
      <div className="row filter-row">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name, category or tag" aria-label="Filter files" />
        <div className="row wrap">
          {[...categories, ...tags].slice(0, 14).map((t) => (
            <button key={t} className={`small${needle === t ? ' on' : ''}`} onClick={() => setFilter(needle === t ? '' : t)}>{t}</button>
          ))}
        </div>
      </div>
      <table className="files-table">
        <thead><tr><th>File</th><th>Category</th><th>Tags</th><th>Written</th></tr></thead>
        <tbody>
          {shown.map((f) => (
            <tr key={f.key}>
              <td><div>{f.name}</div><div className="muted small">{f.path}</div></td>
              <td>
                {readOnly ? (f.category ?? '—') : (
                  <input className="cell" defaultValue={f.category ?? ''} placeholder="—" list="file-categories" aria-label={`Category of ${f.name}`}
                    onBlur={(e) => e.target.value.trim().toLowerCase() !== (f.category ?? '') && void save(f, { category: e.target.value })} />
                )}
              </td>
              <td>
                <div className="row wrap">
                  {f.tags.map((t) => (
                    <span key={t} className="chip">
                      {t}
                      {!readOnly && <button className="chip-x" aria-label={`Remove tag ${t} from ${f.name}`} onClick={() => void save(f, { tags: f.tags.filter((x) => x !== t) })}>×</button>}
                    </span>
                  ))}
                  {!readOnly && (
                    <input className="cell tag-add" placeholder="add tag" aria-label={`Add a tag to ${f.name}`}
                      onKeyDown={(e) => {
                        const value = e.currentTarget.value.trim();
                        if (e.key === 'Enter' && value) {
                          void save(f, { tags: [...f.tags, value] });
                          e.currentTarget.value = '';
                        }
                      }} />
                  )}
                </div>
              </td>
              <td title={f.authoredBasis ? `From: ${f.authoredBasis}` : undefined}>
                {readOnly ? (f.authoredAt ? sayDate(f.authoredAt) : '—') : (
                  <input className="cell date" defaultValue={f.authoredAt ?? ''} placeholder="YYYY-MM-DD" aria-label={`Date ${f.name} was written`}
                    onBlur={(e) => e.target.value.trim() !== (f.authoredAt ?? '') && void save(f, { authoredAt: e.target.value, authoredBasis: e.target.value.trim() ? 'entered by a reviewer' : '' })} />
                )}
                {f.authoredBasis && <div className="muted small">{f.authoredBasis}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id="file-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
    </>
  );
}

// ---------- Graph ----------

interface Placed { note: FileNote; x: number; y: number }

/** A small force layout, run to rest once: linked files pull together, all files push apart. */
function layout(files: FileNote[], links: FileLink[], width: number, height: number): Placed[] {
  const n = files.length;
  const at = files.map((note, i) => {
    const a = (2 * Math.PI * i) / n;
    return { note, x: width / 2 + (width / 3) * Math.cos(a), y: height / 2 + (height / 3) * Math.sin(a) };
  });
  const indexOf = new Map(files.map((f, i) => [f.key, i]));
  const pairs = links.map((l) => [indexOf.get(l.from), indexOf.get(l.to)] as const).filter((p): p is readonly [number, number] => p[0] !== undefined && p[1] !== undefined);
  const ideal = Math.max(110, Math.min(210, Math.sqrt((width * height) / Math.max(1, n)) * 0.8));
  for (let step = 0; step < 260; step++) {
    const cool = 1 - step / 260;
    const move = at.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = at[i].x - at[j].x || 0.01;
        const dy = at[i].y - at[j].y || 0.01;
        const d2 = dx * dx + dy * dy;
        const push = (ideal * ideal) / d2;
        move[i].x += dx * push; move[i].y += dy * push;
        move[j].x -= dx * push; move[j].y -= dy * push;
      }
    }
    for (const [i, j] of pairs) {
      const dx = at[j].x - at[i].x;
      const dy = at[j].y - at[i].y;
      const d = Math.hypot(dx, dy) || 1;
      const pull = (d - ideal) / d * 0.5;
      move[i].x += dx * pull; move[i].y += dy * pull;
      move[j].x -= dx * pull; move[j].y -= dy * pull;
    }
    at.forEach((p, i) => {
      // A gentle pull to the middle keeps unlinked groups on the page.
      const mx = move[i].x + (width / 2 - p.x) * 0.02;
      const my = move[i].y + (height / 2 - p.y) * 0.02;
      const len = Math.hypot(mx, my) || 1;
      const cap = Math.min(len, 24 * cool + 1);
      p.x = Math.min(width - 90, Math.max(90, p.x + (mx / len) * cap));
      p.y = Math.min(height - 34, Math.max(34, p.y + (my / len) * cap));
    });
  }
  return at;
}

function FileGraph({ ctx, project, index, readOnly, reload }: { ctx: Ctx; project: Project; index: FileIndex; readOnly: boolean; reload(): void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const linked = useMemo(() => new Set(index.links.flatMap((l) => [l.from, l.to])), [index]);
  const files = useMemo(() => index.files.filter((f) => linked.has(f.key)), [index, linked]);
  const W = 980;
  const H = Math.max(420, Math.min(760, 150 + files.length * 34));
  const placed = useMemo(() => layout(files, index.links, W, H), [files, index.links, H]);
  const pos = new Map(placed.map((p) => [p.note.key, p]));
  const name = (key: string) => index.files.find((f) => f.key === key)?.name ?? 'a file no longer listed';
  if (index.links.length === 0) {
    return (
      <Empty icon="file" title="No links between files yet">
        Ask the assistant how the documents relate, for example: “Link each attachment to the email it came with, and
        each later version of a contract to the one before it.”
      </Empty>
    );
  }
  const touches = (l: FileLink) => picked === null || l.from === picked || l.to === picked;
  return (
    <>
      <div className="graph" role="img" aria-label={`Graph of ${files.length} files joined by ${index.links.length} links`}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%">
          <defs>
            <marker id="arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0L10 5L0 10z" fill="context-stroke" />
            </marker>
          </defs>
          {index.links.map((l) => {
            const a = pos.get(l.from);
            const b = pos.get(l.to);
            if (!a || !b) return null;
            // Stop the line short of the node so the arrowhead is not hidden under it.
            const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            const [ex, ey] = [b.x - ((b.x - a.x) / d) * 12, b.y - ((b.y - a.y) / d) * 12];
            return (
              <g key={l.id} className={`edge${touches(l) ? '' : ' dim'}`}>
                <line x1={a.x} y1={a.y} x2={ex} y2={ey} markerEnd="url(#arrowhead)"><title>{`${name(l.from)} ${l.relation} ${name(l.to)}`}</title></line>
                <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 5} textAnchor="middle">{l.relation}</text>
              </g>
            );
          })}
          {placed.map((p) => (
            <g key={p.note.key} className={`node${picked === p.note.key ? ' picked' : ''}${picked && picked !== p.note.key && !index.links.some((l) => touches(l) && (l.from === p.note.key || l.to === p.note.key)) ? ' dim' : ''}`}
              transform={`translate(${p.x} ${p.y})`} onClick={() => setPicked(picked === p.note.key ? null : p.note.key)} tabIndex={0} role="button"
              aria-label={`${p.note.name}${p.note.category ? `, ${p.note.category}` : ''}`} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(picked === p.note.key ? null : p.note.key); } }}>
              <circle r="8" />
              <text y="23" textAnchor="middle">{p.note.name.length > 30 ? `${p.note.name.slice(0, 28)}…` : p.note.name}</text>
              <title>{`${p.note.path}${p.note.category ? `\n${p.note.category}` : ''}${p.note.tags.length ? `\n${p.note.tags.join(', ')}` : ''}`}</title>
            </g>
          ))}
        </svg>
      </div>
      <p className="muted small">Select a file to see only its links. {index.files.length - files.length > 0 && `${index.files.length - files.length} labelled file${index.files.length - files.length === 1 ? ' has no links and is' : 's have no links and are'} not drawn.`}</p>
      <table>
        <thead><tr><th>File</th><th>Relation</th><th>File</th><th>Grounds</th>{!readOnly && <th />}</tr></thead>
        <tbody>
          {index.links.filter(touches).map((l) => (
            <tr key={l.id}>
              <td>{name(l.from)}</td><td className="muted">{l.relation}</td><td>{name(l.to)}</td><td className="small">{l.note ?? '—'}</td>
              {!readOnly && <td><button className="small" onClick={async () => { if (await ctx.act(() => api.removeFileLink(project.id, l.id))) reload(); }}>Remove</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// ---------- Timeline ----------

function FileTimeline({ index }: { index: FileIndex }) {
  const dated = index.files.filter((f) => f.authoredAt).sort((a, b) => a.authoredAt!.localeCompare(b.authoredAt!));
  const undated = index.files.length - dated.length;
  if (dated.length === 0) {
    return (
      <Empty icon="file" title="No document has a date yet">
        Ask the assistant: “Work out when each document was written and label it with that date.” The timeline uses the
        date on or in each document, not when its file was created.
      </Empty>
    );
  }
  const years = [...new Set(dated.map((f) => f.authoredAt!.slice(0, 4)))];
  return (
    <>
      <p className="muted small">
        Ordered by when each document was written, taken from the document itself. Hover a date for where it came from.
        {undated > 0 && ` ${undated} labelled file${undated === 1 ? ' has' : 's have'} no date yet.`}
      </p>
      <div className="timeline">
        {years.map((year) => (
          <section key={year}>
            <h2 className="display">{year}</h2>
            <ol>
              {dated.filter((f) => f.authoredAt!.startsWith(year)).map((f) => (
                <li key={f.key}>
                  <time dateTime={f.authoredAt} title={f.authoredBasis ? `From: ${f.authoredBasis}` : undefined}>
                    {f.authoredAt!.length > 4 ? sayDate(f.authoredAt!).replace(` ${year}`, '') : 'sometime in the year'}
                  </time>
                  <div>
                    <div><strong>{f.name}</strong>{f.category && <span className="muted"> · {f.category}</span>}</div>
                    <div className="muted small">{f.path}{f.authoredBasis && ` · date from: ${f.authoredBasis}`}</div>
                    {f.tags.length > 0 && <div className="row wrap">{f.tags.map((t) => <span key={t} className="chip">{t}</span>)}</div>}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}
