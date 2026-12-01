import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Finding, HighlightEntry, FileIndex, FileLink, FileNote, Project, SearchIndexStatus, SearchResult } from '../../shared/types';
import { CLOUD_LABEL } from '../../shared/types';
import { termPattern } from '../../shared/searchTerms';
import { api, onProjectChanged } from './api';
import { derivedKind } from './derived';
import type { Ctx } from './App';
import { BatchList } from './Transcribe';
import { ConfirmButton, count, Empty, errorText, fmtDate, Icon, Loading, fmtSize, SealTrace, TabList, useSort, warnFailed } from './ui';

/**
 * The project's files as the reviewers have labeled them: a list to sort and edit, a graph of
 * which files relate to which, and a timeline by the date each document was written.
 */

const VIEWS = ['Search', 'List', 'Graph', 'Timeline'] as const;
const SHOWN = ['List', 'Graph', 'Timeline'] as const;
const VIEW_ICONS = { List: 'list', Graph: 'graph', Timeline: 'timeline' } as const;
const MOD_KEY = /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl';
type View = (typeof VIEWS)[number];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2024-03-14" -> "14 March 2024"; "2024-03" -> "March 2024"; "2024" -> "2024". */
const sayDate = (d: string) => {
  const [y, m, day] = d.split('-');
  return [day && String(Number(day)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
};

/** What the graph and timeline's empty state suggests asking. */
const LABEL_PROMPT = 'Label every file with a category, its language and the date it was written, and link the files that belong together.';

export function FilesTab({ ctx, project, readOnly, openDocument, search, ask }: {
  ctx: Ctx; project: Project; readOnly: boolean; openDocument(evidenceId: string, page?: number): void;
  /** Words to search the documents for, from the app-wide search. */
  search?: { query?: string; n: number } | null; ask?(draft: string): void;
}) {
  const [index, setIndex] = useState<FileIndex | null>(null);
  const [view, setView] = useState<View | null>(search?.query ? 'Search' : null);
  useEffect(() => { if (search?.query) setView('Search'); }, [search]);
  const load = useCallback(() => void api.listFileIndex(project.id).then(setIndex).catch((err) => ctx.notify(errorText(err))), [project.id, ctx]);
  useEffect(load, [load]);
  // A teammate's or the assistant's new labels show without leaving the tab.
  useEffect(() => onProjectChanged(project.id, ['project', 'files'], load), [project.id, load]);
  /** Open a labeled file on the review screen. It is acquired first if nobody has opened it yet. */
  const [opening, setOpening] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [tallySlot, setTallySlot] = useState<HTMLElement | null>(null);
  const openFile = useCallback(async (f: FileNote, newWindow?: boolean) => {
    setOpening(f.key);
    try {
      const id = await api.openSourceFile(project.id, f.sourceId, f.fileRef);
      if (newWindow) await api.openDocumentWindow(project.id, id);
      else openDocument(id);
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setOpening(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);
  if (!index) return <Loading label="Loading files…" />;
  const files: FilesProps = { index, openFile, openRecord: openDocument, opening, target, showInList: (key) => { setTarget(key); setView('List'); } };
  const listed = index.files.length + index.others.length + index.derived.length;
  // With no files found at all, searching is the useful place to start.
  const shown = view ?? (listed === 0 ? 'Search' : 'List');
  return (
    <div className="scroll pad-lg stack">
      <div className="row files-bar">
        {listed === 0
          ? <p className="muted">Search every document in the project, or ask the assistant to label and link the files.</p>
          : <div ref={setTallySlot} className="files-bar-slot">{shown !== 'List' && shown !== 'Search' && <span className="filter-tally muted small">{count(listed, 'file', 'files')}</span>}</div>}
        <button className={`icon-btn${shown === 'Search' ? ' active' : ''}`} aria-pressed={shown === 'Search'} aria-label="Search" title="Search every document" onClick={() => setView('Search')}><Icon name="search" /></button>
        <TabList label="View" className="segmented icons" tabs={SHOWN} value={shown === 'Search' ? 'List' : shown} icons={VIEW_ICONS} onChange={setView} />
      </div>
      {/* Transcripts sent as a batch: shown only while one is waiting or has ended without being put away. */}
      <BatchList ctx={ctx} project={project} onSaved={load} openDocument={openDocument} />
      {shown === 'Search' && <FileSearch ctx={ctx} project={project} readOnly={readOnly} openDocument={openDocument} initial={search} slot={tallySlot} files={files} suggestions={tally(index.files.flatMap((f) => f.tags)).slice(0, 6).map(([t]) => t)} />}
      {shown === 'List' && listed === 0 && (
        <Empty icon="folder" title="No files found">
          {project.sources.length === 0 ? 'Add a folder under Sources first.' : 'The project\'s folders are empty, or could not be read from this computer.'}
        </Empty>
      )}
      {(shown === 'Graph' || shown === 'Timeline') && index.files.length === 0 && (
        <Empty
          icon="area" title="No files labeled yet"
          action={ask && <button className="primary" onClick={() => ask(LABEL_PROMPT)}>Ask the assistant to label them</button>}
        >
          Once the assistant has labeled the files with a category, a language and the date each was written, they appear
          here as a graph and a timeline.
        </Empty>
      )}
      {shown === 'List' && listed > 0 && <FileList ctx={ctx} project={project} files={files} readOnly={readOnly} reload={load} tallySlot={tallySlot} />}
      {shown === 'Graph' && index.files.length > 0 && <FileGraph ctx={ctx} project={project} files={files} readOnly={readOnly} reload={load} />}
      {shown === 'Timeline' && index.files.length > 0 && <FileTimeline files={files} />}
    </div>
  );
}

// ---------- Search ----------

/** The snippet with the words that were searched for picked out. */
/** What every view of the labeled files is given. */
interface FilesProps {
  index: FileIndex; openFile(f: FileNote, newWindow?: boolean): Promise<void>; opening: string | null;
  /** Open a document already on record, such as one the app made. */
  openRecord(evidenceId: string): void;
  /** The file whose line in the list should be brought into view, and a way to ask for that from another view. */
  target: string | null; showInList(key: string): void;
}

/** Bring a line into view and mark it for a moment, so the eye lands on it. */
function reveal(el: Element | null | undefined): void {
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  el.classList.add('target');
  setTimeout(() => el.classList.remove('target'), 2600);
}

/** A file's name, which opens it on the review screen, with its title when it has one. */
function FileName({ f, files, plain }: { f: FileNote | undefined; files: FilesProps; plain?: boolean }) {
  if (!f) return <span className="muted">a file no longer listed</span>;
  return (
    <>
      <button className="doc-link" disabled={files.opening !== null} title={`Open ${f.path}`} onClick={() => void files.openFile(f)}>
        {files.opening === f.key ? 'Opening…' : f.name}
      </button>
      {!plain && (
        <button
          className="icon-btn ghost open-window" disabled={files.opening !== null} aria-label={`Open ${f.name} in a new window`}
          title="Open in a new window" onClick={() => void files.openFile(f, true)}
        ><Icon name="external" size={13} /></button>
      )}
      {!plain && f.title && <div className="file-title">{f.title}</div>}
    </>
  );
}

function Marked({ text, terms }: { text: string; terms: string[] }) {
  const patterns = terms.map(termPattern).filter(Boolean);
  if (patterns.length === 0) return <>{text}</>;
  const parts = text.split(new RegExp(`(${patterns.join('|')})`, 'giu'));
  return <>{parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part))}</>;
}

function FileSearch({ ctx, project, readOnly, openDocument, initial, slot, files, suggestions }: {
  ctx: Ctx; project: Project; readOnly: boolean; openDocument(evidenceId: string, page?: number): void; initial?: { query?: string; n: number } | null;
  /** Where on the toolbar line the search box goes. */ slot: HTMLElement | null; suggestions: string[];
  /** The labeled files, so a search also finds the files whose tags match. */ files: FilesProps;
}) {
  const [query, setQuery] = useState(initial?.query ?? '');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [status, setStatus] = useState<SearchIndexStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const refreshStatus = useCallback(() => void api.searchIndexStatus(project.id).then(setStatus).catch(warnFailed('searchIndexStatus')), [project.id]);
  useEffect(refreshStatus, [refreshStatus]);
  const hasLocal = project.sources.some((s) => s.provider === 'local');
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

  // Files whose tags carry every word searched for, found in the labels already kept with the project.
  const tagged = useMemo(() => {
    if (!result) return [];
    const patterns = result.terms.map((t) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${termPattern(t)}(?:$|[^\\p{L}\\p{N}])`, 'iu'));
    return files.index.files.filter((f) => f.tags.length > 0 && patterns.every((re) => f.tags.some((tag) => re.test(tag))));
  }, [result, files.index]);

  // Findings and highlights whose words match: what the team has already read and marked.
  const [marked, setMarked] = useState<{ findings: Finding[]; highlights: HighlightEntry[] }>({ findings: [], highlights: [] });
  useEffect(() => {
    if (!result) return;
    const patterns = result.terms.map((t) => new RegExp(termPattern(t), 'iu'));
    const matches = (...texts: string[]) => { const all = texts.join(' \n '); return patterns.every((re) => re.test(all)); };
    void Promise.all([api.listFindings(project.id).catch(() => []), api.listHighlights(project.id).catch(() => [])]).then(([fs, hs]) => setMarked({
      findings: fs.filter((f) => f.status !== 'rejected' && matches(f.title, f.summary, ...f.citations.map((c) => c.quote))),
      highlights: hs.filter((h) => matches(h.quote, h.comment, h.fileName)),
    }));
  }, [result, project.id]);

  // When nothing matches, other searches worth trying, built from the words and the project's own tags.
  const nothing = result !== null && tagged.length === 0 && marked.findings.length === 0 && marked.highlights.length === 0 && result.totalPages === 0 && result.files.length === 0 && result.providers.every((p) => !p.error);
  const alternatives = useMemo(() => {
    if (!result || !nothing) return [];
    const out: string[] = [];
    const plain = result.terms.filter((t) => !t.includes(' '));
    if (result.terms.length > 1) out.push(...result.terms.map((t) => (t.includes(' ') ? `"${t}"` : t)));
    if (hasLocal) for (const t of plain) if (!t.includes('*') && t.length >= 5) out.push(`${t.slice(0, Math.max(4, t.length - 3))}*`);
    const stems = result.terms.map((t) => t.replace(/\*/g, '').slice(0, 3)).filter((t) => t.length === 3);
    out.push(...suggestions.concat(files.index.files.flatMap((f) => f.tags)).filter((tag) => stems.some((st) => tag.toLowerCase().includes(st))));
    return [...new Set(out)].filter((q) => q.toLowerCase() !== result.query.trim().toLowerCase()).slice(0, 6);
  }, [result, nothing, hasLocal, suggestions, files.index]);
  const retry = (q: string) => { setQuery(q); void run(q); };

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
      {slot && createPortal(
        <form className="search-box" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <Icon name="search" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={hasLocal ? 'Words on the same page, an "exact phrase", or admi* for any ending' : 'Words in file names and contents'} aria-label="Search all documents" autoFocus />
          <button className="primary" aria-busy={busy} disabled={busy || !query.trim()}>{busy && <SealTrace size={13} />}{busy ? (first ? 'Reading every document…' : 'Searching…') : 'Search'}</button>
        </form>, slot)}
      {!result && (
        <div className="search-empty" aria-busy={busy}>
          <svg className="search-mark" viewBox="0 0 120 96" aria-hidden="true">
            <rect className="sheet back" x="22" y="14" width="50" height="64" rx="4" />
            <rect className="sheet" x="32" y="8" width="50" height="64" rx="4" />
            <path className="lines" d="M41 22h32M41 30h32M41 38h22M41 46h28M41 54h18" />
            <path className="hit-line" d="M41 38h22" />
            <g className="lens"><circle cx="78" cy="54" r="15" /><path d="M89 65l12 12" /></g>
          </svg>
          <h2>{busy ? (first ? 'Reading every document…' : 'Searching…') : `Search every document in ${project.name}`}</h2>
          <p>
            {first
              ? 'The first search reads each file in the project once, so it can take a few minutes. After that, results are immediate.'
              : hasLocal
                ? <>Every page is searched. Put words in quotes for an exact phrase, or end a word with <kbd>*</kbd> for any ending: <button className="link" onClick={() => { setQuery('admi*'); void run('admi*'); }}>admi*</button> finds admission, admitted and admit.</>
                : 'File names and contents are searched.'}
          </p>
          {suggestions.length > 0 && !busy && (
            <div className="search-try">
              <span className="muted small">Start from a tag</span>
              <div className="row wrap">
                {suggestions.map((t) => <button key={t} className="chip" onClick={() => { setQuery(t); void run(t); }}>{t}</button>)}
              </div>
            </div>
          )}
        </div>
      )}
      {result && nothing && (
        <div className="search-empty search-none" role="status">
          <svg className="search-mark" viewBox="0 0 120 96" aria-hidden="true">
            <rect className="sheet back" x="22" y="14" width="50" height="64" rx="4" />
            <rect className="sheet" x="32" y="8" width="50" height="64" rx="4" />
            <path className="lines" d="M41 22h32M41 30h32M41 38h22M41 46h28M41 54h18" />
            <g className="lens"><circle cx="78" cy="54" r="15" /><path d="M89 65l12 12" /><path className="none" d="M72 54h12" /></g>
          </svg>
          <h2>Nothing matches {result.terms.map((t) => `“${t}”`).join(' and ')}</h2>
          <p>
            {[
              hasLocal && `Every page of ${count(result.searched.documents, 'document', 'documents')} on this computer was read`,
              ...result.providers.map((p) => `${CLOUD_LABEL[p.provider]} searched ${p.folder}`),
              tagged.length === 0 && 'no tag matches',
            ].filter(Boolean).join('; ')}.
            {result.searched.notSearchable > 0 && ` ${count(result.searched.notSearchable, 'file has', 'files have')} no readable text and could not be searched.`}
          </p>
          {alternatives.length > 0 && (
            <div className="search-try">
              <span className="muted small">Try instead</span>
              <div className="row wrap">
                {alternatives.map((q) => <button key={q} className="chip" onClick={() => retry(q)}>{q}</button>)}
              </div>
            </div>
          )}
        </div>
      )}
      {result && !nothing && (
        <>
          {marked.findings.length > 0 && (
            <section className="tag-hits">
              <p className="muted">{count(marked.findings.length, 'finding mentions', 'findings mention')} {result.terms.map((t) => `“${t}”`).join(' and ')}.</p>
              <ol className="hits">
                {marked.findings.slice(0, 12).map((f) => {
                  const c = f.citations.find((x) => result.terms.every((t) => new RegExp(termPattern(t), 'iu').test(x.quote))) ?? f.citations[0];
                  const to = c?.evidenceId ?? f.about?.evidenceId;
                  return (
                    <li key={f.id}>
                      <button className="hit" disabled={!to} onClick={() => to && openDocument(to, c?.page)}>
                        <span className="hit-where"><strong>{f.title}</strong> · <span className={`badge status-${f.status}`}>{f.status}</span>{c && <> · {c.fileName}, {c.unit} {c.page}</>}</span>
                        <span className="hit-text"><Marked text={c ? `“${c.quote}”` : f.summary} terms={result.terms} /></span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {marked.highlights.length > 0 && (
            <section className="tag-hits">
              <p className="muted">{count(marked.highlights.length, 'highlight matches', 'highlights match')}.</p>
              <ol className="hits">
                {marked.highlights.slice(0, 12).map((h) => (
                  <li key={h.id}>
                    <button className="hit" onClick={() => openDocument(h.evidenceId, h.page)}>
                      <span className="hit-where"><span className={`swatch small-swatch mark-${h.color}`} aria-hidden="true" /><strong>{h.fileName}</strong> · {h.unit} {h.page}</span>
                      <span className="hit-text"><Marked text={h.quote ? `“${h.quote}”` : h.point ? `Point ${h.point.n} on the page` : 'An area of the page'} terms={result.terms} />{h.comment && <span className="hit-note"><Marked text={h.comment} terms={result.terms} /></span>}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {tagged.length > 0 && (
            <section className="tag-hits">
              <p className="muted">{count(tagged.length, 'file is', 'files are')} tagged {result.terms.map((t) => `“${t}”`).join(' and ')}.</p>
              <ul>
                {tagged.slice(0, 24).map((f) => (
                  <li key={f.key}>
                    <FileName f={f} files={files} plain />
                    <span className="row wrap">{f.tags.map((t) => <span key={t} className="chip">{t}</span>)}</span>
                  </li>
                ))}
              </ul>
              {tagged.length > 24 && <p className="tag-more muted small">And {tagged.length - 24} more. Filter the list by this tag to see them all.</p>}
            </section>
          )}
          {hasLocal && <p className="muted">
            {result.totalPages === 0
              ? `Nothing in ${result.searched.documents} documents (${result.searched.pages} pages) has ${result.terms.map((t) => `“${t}”`).join(' and ')} on one page.`
              : `${count(result.totalPages, 'page', 'pages')} in ${count(result.documents.length, 'document', 'documents')} ${result.totalPages === 1 ? 'matches' : 'match'}${result.totalPages > result.hits.length ? `; the ${result.hits.length} strongest are below` : ''}.`}
            {result.searched.notSearchable > 0 && (result.searched.notSearchable === 1 ? ' 1 file has no readable text and was not searched.' : ` ${result.searched.notSearchable} files have no readable text and were not searched.`)}
          </p>}
          {result.documents.length > 1 && (
            <div className="row wrap">
              {result.documents.slice(0, 12).map((d) => (
                <button key={d.evidenceId} className="small" title={d.path} onClick={() => openDocument(d.evidenceId)}>{d.name} · {d.pages}</button>
              ))}
            </div>
          )}
          {result.hits.length > 0 && <ol className="hits">
            {result.hits.map((h) => (
              <li key={`${h.evidenceId}-${h.page}`}>
                <button className="hit" onClick={() => openDocument(h.evidenceId, h.page)}>
                  <span className="hit-where"><strong>{h.name}</strong> · {h.unit} {h.page}{h.ocr && <span className="badge status-proposed keep-case">read by OCR</span>}</span>
                  <span className="hit-text"><Marked text={h.snippet} terms={result.terms} /></span>
                </button>
              </li>
            ))}
          </ol>}
          {result.providers.filter((p) => p.error || p.matches > 0).map((p) => {
            const files = result.files.filter((f) => f.sourceId === p.sourceId);
            const name = CLOUD_LABEL[p.provider];
            return (
              <section key={p.sourceId} className="provider-hits">
                <p className="muted">
                  {p.error
                    ? `${name} could not be searched: ${p.error}`
                    : p.matches === 0
                      ? `${name} found no file in ${p.folder} for these words.`
                      : `${name} found ${p.capped ? `at least ${p.matches}` : p.matches} ${p.matches === 1 ? 'file' : 'files'} in ${p.folder}${p.capped ? '; narrow the words to see the rest' : ''}. Nothing has been downloaded: open a file to read it.`}
                </p>
                {files.length > 0 && <ol className="hits">
                  {files.map((f) => (
                    <li key={f.fileRef}>
                      <button className="hit" disabled={opening !== null} onClick={() => void openFile(f.sourceId, f.fileRef)}>
                        <span className="hit-where"><strong>{f.name}</strong>{f.size !== undefined && <> · {fmtSize(f.size)}</>}{f.modifiedAt && <> · changed {fmtDate(f.modifiedAt)}</>}</span>
                        <span className="hit-path">{opening === `${f.sourceId}:${f.fileRef}` ? 'Fetching and fingerprinting…' : f.path}</span>
                      </button>
                    </li>
                  ))}
                </ol>}
              </section>
            );
          })}
          {result.providers.some((p) => !p.error && p.matches === 0) && (
            <ul className="source-receipts" aria-label="Also searched">
              {result.providers.filter((p) => !p.error && p.matches === 0).map((p) => (
                <li key={p.sourceId}>
                  <Icon name="cloud" size={14} />
                  <span>{CLOUD_LABEL[p.provider]}</span>
                  <span className="receipt-folder" title={p.folder}>{p.folder}</span>
                  <span className="receipt-result"><Icon name="check" size={12} /> searched, no file matched</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {status?.builtAt && (
        <p className="muted small index-note">
          Search keeps the text of {count(status.searchable, 'document', 'documents')} from folders on this computer ({count(status.pages, 'page', 'pages')}, {fmtSize(status.bytes)}), last brought up to date {fmtDate(status.builtAt)}.
          {status.skipped > 0 && (status.skipped === 1 ? ' 1 file has no readable text.' : ` ${status.skipped} files have no readable text.`)}{' '}
          {!readOnly && (
            <ConfirmButton className="link" label="Delete the search text" title="Delete the search text?" confirm="Delete the search text" onConfirm={async () => { if (await ctx.act(() => api.deleteSearchIndex(project.id))) { setResult(null); refreshStatus(); } }}>
              <p>The text kept from {count(status.searchable, 'document', 'documents')} on this computer is deleted. The documents themselves are not touched.</p>
              <p>The next search reads every file again, which can take a few minutes.</p>
            </ConfirmButton>
          )}
        </p>
      )}
    </>
  );
}

// ---------- List ----------

type Either = 'any' | 'yes' | 'no';
interface Filters {
  tags: string[];
  /** Whether a file must carry every chosen tag, rather than any one of them. */
  everyTag: boolean;
  categories: string[];
  /** YYYY-MM-DD, or empty. */
  from: string;
  to: string;
  dated: Either;
  labeled: Either;
  tagged: Either;
}
const NO_FILTERS: Filters = { tags: [], everyTag: false, categories: [], from: '', to: '', dated: 'any', labeled: 'any', tagged: 'any' };

/** How many of the panel's filters are set; the tags have their own control. */
const activeAdvanced = (m: Filters) =>
  (m.categories.length > 0 ? 1 : 0) + (m.from || m.to ? 1 : 0) + (m.dated !== 'any' ? 1 : 0) + (m.labeled !== 'any' ? 1 : 0) + (m.tagged !== 'any' ? 1 : 0);

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Each value with how often it occurs, most used first. */
function tally(values: string[]): [string, number][] {
  const n = new Map<string, number>();
  for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** The first and last day a partial date ("2024", "2024-03", "2024-03-14") can stand for. */
function firstDay(date: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(date.trim());
  return m ? `${m[1]}-${m[2] ?? '01'}-${m[3] ?? '01'}` : '';
}
function lastDay(date: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(date.trim());
  if (!m) return '';
  if (m[3]) return `${m[1]}-${m[2]}-${m[3]}`;
  if (m[2]) return `${m[1]}-${m[2]}-${String(new Date(Number(m[1]), Number(m[2]), 0).getDate()).padStart(2, '0')}`;
  return `${m[1]}-12-31`;
}

function passes(f: FileNote, m: Filters): boolean {
  if (m.tags.length && !(m.everyTag ? m.tags.every((t) => f.tags.includes(t)) : m.tags.some((t) => f.tags.includes(t)))) return false;
  if (m.categories.length && !(f.category && m.categories.includes(f.category))) return false;
  if (m.labeled !== 'any' && (m.labeled === 'yes') !== Boolean(f.updatedAt)) return false;
  if (m.tagged !== 'any' && (m.tagged === 'yes') !== f.tags.length > 0) return false;
  const first = f.authoredAt ? firstDay(f.authoredAt) : '';
  if (m.dated !== 'any' && (m.dated === 'yes') !== Boolean(first)) return false;
  if (m.from || m.to) {
    // A file dated only "2024" is within a range that touches any day of 2024.
    if (!first || !f.authoredAt) return false;
    if (m.from && lastDay(f.authoredAt) < m.from) return false;
    if (m.to && first > m.to) return false;
  }
  return true;
}

function Choice({ name, value, options, onChange }: { name: string; value: Either; options: [Either, string][]; onChange(v: Either): void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={name === 'dated' ? 'Date' : name === 'labeled' ? 'Labeled' : 'Tags'}>
      {options.map(([v, label]) => (
        <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  );
}

/** The tags as a list of checkboxes behind one button, so a project with many tags keeps a short filter row. */
function TagPicker({ tags, chosen, every, onChange }: { tags: [string, number][]; chosen: string[]; every: boolean; onChange(chosen: string[], every: boolean): void }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('.tag-pop input')?.focus();
    const outside = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  const q = find.trim().toLowerCase();
  const listed = tags.filter(([t]) => !q || t.toLowerCase().includes(q));
  const label = chosen.length === 0 ? 'Tags' : chosen.length === 1 ? chosen[0] : `${chosen.length} tags`;
  return (
    <div className="tag-picker" ref={wrap} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); button.current?.focus(); } }}>
      <button ref={button} className={`filter-toggle${chosen.length ? ' set' : ''}${open ? ' open' : ''}`} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen((o) => !o)} disabled={tags.length === 0} title={tags.length === 0 ? 'No file has a tag yet' : undefined}>
        <Icon name="hash" /> <span className="tag-picker-label">{label}</span> <Icon name="down" size={14} />
      </button>
      {open && (
        <div className="tag-pop" role="dialog" aria-label="Filter by tag">
          {tags.length > 6 && <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a tag" aria-label="Find a tag" />}
          <div className="seg seg-full" role="radiogroup" aria-label="Show files with">
            <button role="radio" aria-checked={!every} className={!every ? 'on' : ''} onClick={() => onChange(chosen, false)}>Any of these</button>
            <button role="radio" aria-checked={every} className={every ? 'on' : ''} onClick={() => onChange(chosen, true)}>All of these</button>
          </div>
          <div className="tag-list">
            {listed.length === 0 && <div className="muted small tag-none">No tag matches “{find.trim()}”.</div>}
            {listed.map(([t, n]) => (
              <label key={t} className="check">
                <input type="checkbox" checked={chosen.includes(t)} onChange={() => onChange(toggle(chosen, t), every)} />
                <span title={t}>{t}</span><span className="check-n">{n}</span>
              </label>
            ))}
          </div>
          <div className="tag-foot">
            <span className="muted small">{chosen.length ? `${chosen.length} chosen` : 'None chosen'}</span>
            {chosen.length > 0 && <button className="link" onClick={() => onChange([], every)}>Clear</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function FileList({ ctx, project, files, readOnly, reload, tallySlot }: { ctx: Ctx; project: Project; files: FilesProps; readOnly: boolean; reload(): void; tallySlot: HTMLElement | null }) {
  const { index } = files;
  const [filter, setFilter] = useState('');
  const save = async (note: FileNote, patch: Parameters<typeof api.saveFileNote>[2]) => {
    if (await ctx.act(() => api.saveFileNote(project.id, note.key, patch))) reload();
  };
  const [more, setMore] = useState<Filters>(NO_FILTERS);
  const [advanced, setAdvanced] = useState(false);
  const tags = useMemo(() => tally(index.files.flatMap((f) => f.tags)), [index]);
  const categoryCounts = useMemo(() => tally(index.files.map((f) => f.category).filter(Boolean) as string[]), [index]);
  const categories = categoryCounts.map(([c]) => c);
  const needle = filter.trim().toLowerCase();
  const advancedOn = activeAdvanced(more);
  const narrowed = more.tags.length > 0 || advancedOn > 0;
  // Arriving from the graph: show that file's line.
  const rows = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (files.target) reveal([...(rows.current?.children ?? [])].find((r) => (r as HTMLElement).dataset.key === files.target));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files.target]);
  const sort = useSort<FileNote>({ file: (f) => f.title || f.name, category: (f) => f.category, tags: (f) => [...f.tags].sort().join(' '), written: (f) => f.authoredAt });
  const all = useMemo(() => [...index.files, ...index.others], [index]);
  const matches = (f: FileNote) => !needle || f.path.toLowerCase().includes(needle) || (f.title ?? '').toLowerCase().includes(needle) || f.category === needle || f.tags.includes(needle);
  const shown = sort.sorted(all.filter((f) => passes(f, more) && (matches(f) || index.derived.some((d) => d.parentKey === f.key && d.record.name.toLowerCase().includes(needle)))));
  const clearAll = () => { setFilter(''); setMore(NO_FILTERS); };
  /** What the app made from each file, listed under it as on the Evidence tab. */
  const madeFrom = useMemo(() => {
    const map = new Map<string, FileIndex['derived']>();
    for (const d of index.derived) if (d.parentKey) map.set(d.parentKey, [...(map.get(d.parentKey) ?? []), d]);
    return map;
  }, [index]);
  const listedKeys = new Set(all.map((f) => f.key));
  const loose = narrowed ? [] : index.derived.filter((d) => (!d.parentKey || !listedKeys.has(d.parentKey)) && (!needle || d.record.name.toLowerCase().includes(needle) || d.parentName.toLowerCase().includes(needle)));
  const derivedRow = (d: FileIndex['derived'][number]) => (
    <tr key={d.record.id} className="derived-row">
      <td className="derived">
        <div>{d.parentKey && '↳ '}<button className="doc-link" title="Open" onClick={() => files.openRecord(d.record.id)}>{d.record.name}</button></div>
        <div className="muted small">
          {derivedKind(d.record)} · {fmtSize(d.record.size)}
          {d.basedOn ? ` · based on ${d.basedOn.slice(0, 5).join(', ')}${d.basedOn.length > 5 ? ` and ${d.basedOn.length - 5} more` : ''}` : !d.parentKey || !listedKeys.has(d.parentKey) ? ` · made from ${d.parentName}` : ''}
        </div>
      </td>
      <td className="muted small" colSpan={3}>
        {d.basedOn ? 'Written by the assistant and saved by the app.' : 'Made by the app. Labels belong to the file it was made from.'}
        <div className="row derived-actions">
          {d.record.savedTo && <button className="small" title={d.record.savedTo} onClick={() => void ctx.act(() => api.showSavedFile(d.record.id))}>Show in folder</button>}
          <button className="small" title="Save a copy of this file where you choose" onClick={() => void ctx.act(async () => {
            const file = await api.saveCopyOf(project.id, d.record.id);
            if (file) ctx.notify(`Saved a copy as ${file.split(/[\\/]/).pop()}.`, 'info');
          })}>Save a copy…</button>
        </div>
      </td>
    </tr>
  );
  return (
    <>
      {(index.unreachable.length > 0 || index.truncated) && (
        <div className="banner">
          {index.unreachable.length > 0 && `Not listed: the files in ${index.unreachable.join(', ')}, which this computer cannot read. Connect an account with access to them under Settings › Cloud storage. `}
          {index.truncated && 'Only the first 5,000 files are listed. Use the filter, or Search, to find others.'}
        </div>
      )}
      {tallySlot && createPortal(<>
        <div className="filter-search">
          <Icon name="search" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name, title, category or tag" aria-label="Filter files" />
        </div>
        <TagPicker tags={tags} chosen={more.tags} every={more.everyTag}
          onChange={(chosen, everyTag) => setMore((m) => ({ ...m, tags: chosen, everyTag }))} />
        <button className={`filter-toggle${advanced ? ' open' : ''}${advancedOn ? ' set' : ''}`} aria-expanded={advanced} aria-controls="file-filters" onClick={() => setAdvanced((a) => !a)}>
          <Icon name="sliders" /> Filters{advancedOn > 0 && <span className="filter-count">{advancedOn}</span>}
        </button>
        <span className="filter-tally muted small" aria-live="polite">
          {needle || narrowed ? `${shown.length.toLocaleString()} of ${count(all.length, 'file', 'files')}` : count(all.length, 'file', 'files')}
          {(needle || narrowed) && <> · <button className="link" onClick={clearAll}>Clear filters</button></>}
        </span>
      </>, tallySlot)}
      {advanced && (
        <div className="filter-panel" id="file-filters" role="group" aria-label="More filters">
          <fieldset>
            <legend>Category</legend>
            {categoryCounts.length === 0 ? <span className="muted small">No file has a category yet.</span> : (
              <div className="check-grid">
                {categoryCounts.map(([c, n]) => (
                  <label key={c} className="check">
                    <input type="checkbox" checked={more.categories.includes(c)}
                      onChange={() => setMore((m) => ({ ...m, categories: toggle(m.categories, c) }))} />
                    <span title={c}>{c}</span><span className="check-n">{n}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <fieldset>
            <legend>Written</legend>
            <div className="row date-range">
              <label><span className="muted small">From</span><input type="date" value={more.from} max={more.to || undefined} onChange={(e) => setMore((m) => ({ ...m, from: e.target.value }))} /></label>
              <label><span className="muted small">To</span><input type="date" value={more.to} min={more.from || undefined} onChange={(e) => setMore((m) => ({ ...m, to: e.target.value }))} /></label>
            </div>
            <Choice name="dated" value={more.dated} onChange={(dated) => setMore((m) => ({ ...m, dated }))}
              options={[['any', 'Any'], ['yes', 'Has a date'], ['no', 'No date']]} />
            {(more.from || more.to) && <span className="muted small">Files with no date are left out while a range is set.</span>}
          </fieldset>
          <fieldset>
            <legend>Labels</legend>
            <Choice name="labeled" value={more.labeled} onChange={(labeled) => setMore((m) => ({ ...m, labeled }))}
              options={[['any', 'Any'], ['yes', 'Labeled'], ['no', 'Not labeled yet']]} />
            <Choice name="tagged" value={more.tagged} onChange={(tagged) => setMore((m) => ({ ...m, tagged }))}
              options={[['any', 'Any'], ['yes', 'Has tags'], ['no', 'No tags']]} />
          </fieldset>
          {advancedOn > 0 && <button className="small filter-reset" onClick={() => setMore((m) => ({ ...NO_FILTERS, tags: m.tags, everyTag: m.everyTag }))}>Reset these filters</button>}
        </div>
      )}
      <div className="table-scroll">
      <table className="files-table">
        <thead><tr>{sort.th('file', 'File')}{sort.th('category', 'Category')}{sort.th('tags', 'Tags')}{sort.th('written', 'Written')}</tr></thead>
        <tbody ref={rows}>
          {shown.flatMap((f) => [(
            <tr key={f.key} data-key={f.key} className={f.updatedAt ? '' : 'unlabelled'}>
              <td><FileName f={f} files={files} /><div className="muted small">{f.path}</div></td>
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
          ), ...(madeFrom.get(f.key) ?? []).map(derivedRow)])}
          {loose.map(derivedRow)}
          {shown.length === 0 && loose.length === 0 && (needle || narrowed) && (
            <tr><td colSpan={4} className="filter-none">No file matches these filters. <button className="link" onClick={clearAll}>Clear filters</button></td></tr>
          )}
        </tbody>
      </table>
      </div>
      <datalist id="file-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
    </>
  );
}

// ---------- Graph ----------
// A map of the links: it can be zoomed and moved about, files settle where their links pull them,
// and a file or a link can be dragged to where it reads best. Where things are put is remembered
// on this computer only; it is a way of looking, not part of the project's record.

interface GNode { key: string; x: number; y: number; vx: number; vy: number; pinned: boolean }
interface MapView { k: number; x: number; y: number }

const IDEAL = 170;
const ZOOM = { min: 0.15, max: 3 };
const clampZoom = (k: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, k));
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One step of the layout: linked files pull together, all files push apart. Returns how much moved. */
function tick(nodes: GNode[], pairs: (readonly [number, number])[], alpha: number, held: Set<number>): number {
  const n = nodes.length;
  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // Names are written under each file, so files need more room side by side than one above another.
      const dx = (nodes[i].x - nodes[j].x) * 0.62 || 0.01;
      const dy = nodes[i].y - nodes[j].y || 0.01;
      const d2 = Math.max(dx * dx + dy * dy, 60);
      const push = (IDEAL * IDEAL) / d2 / Math.sqrt(d2) * 3;
      fx[i] += dx * push; fy[i] += dy * push;
      fx[j] -= dx * push; fy[j] -= dy * push;
    }
  }
  for (const [i, j] of pairs) {
    const dx = nodes[j].x - nodes[i].x;
    const dy = nodes[j].y - nodes[i].y;
    const d = Math.hypot(dx, dy) || 1;
    const pull = ((d - IDEAL) / d) * 0.09;
    fx[i] += dx * pull; fy[i] += dy * pull;
    fx[j] -= dx * pull; fy[j] -= dy * pull;
  }
  let moved = 0;
  nodes.forEach((p, i) => {
    if (p.pinned || held.has(i)) {
      p.vx = 0; p.vy = 0;
      return;
    }
    // A gentle pull to the middle keeps unlinked groups from drifting off.
    p.vx = (p.vx + (fx[i] - p.x * 0.012) * alpha) * 0.72;
    // Pulled harder up and down than sideways: the space it is drawn in is wider than it is tall.
    p.vy = (p.vy + (fy[i] - p.y * 0.035) * alpha) * 0.72;
    const speed = Math.hypot(p.vx, p.vy);
    const cap = speed > 40 ? 40 / speed : 1;
    p.x += p.vx * cap; p.y += p.vy * cap;
    moved += speed * cap;
  });
  return moved;
}

function settle(nodes: GNode[], pairs: (readonly [number, number])[], steps: number): void {
  for (let s = 0; s < steps; s++) tick(nodes, pairs, Math.max(0.05, 1 - s / steps), new Set());
}

const graphStore = {
  read(projectId: string): Record<string, [number, number, number]> {
    try {
      return JSON.parse(localStorage.getItem(`citeseal:graph:${projectId}`) ?? '{}') as Record<string, [number, number, number]>;
    } catch {
      return {};
    }
  },
  write(projectId: string, nodes: GNode[]): void {
    try {
      localStorage.setItem(`citeseal:graph:${projectId}`, JSON.stringify(Object.fromEntries(nodes.map((p) => [p.key, [Math.round(p.x), Math.round(p.y), p.pinned ? 1 : 0]]))));
    } catch { /* no storage: the arrangement lasts until the tab is left */ }
  },
};

function FileGraph({ ctx, project, files: given, readOnly, reload }: { ctx: Ctx; project: Project; files: FilesProps; readOnly: boolean; reload(): void }) {
  const { index } = given;
  const [picked, setPicked] = useState<string | null>(null);
  const linked = useMemo(() => new Set(index.links.flatMap((l) => [l.from, l.to])), [index]);
  const files = useMemo(() => index.files.filter((f) => linked.has(f.key)), [index, linked]);
  const noteOf = useMemo(() => new Map(files.map((f) => [f.key, f])), [files]);
  const name = (key: string) => index.files.find((f) => f.key === key)?.name ?? 'a file no longer listed';

  const nodes = useRef<GNode[]>([]);
  const pairs = useRef<(readonly [number, number])[]>([]);
  const [, redraw] = useState(0);
  const [view, setView] = useState<MapView>({ k: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const fitted = useRef(false);
  const measured = useRef(false);

  /** Show everything, with room for the names. */
  const fit = useCallback(() => {
    const ns = nodes.current;
    if (ns.length === 0) return;
    const { w, h } = sizeRef.current;
    const x0 = Math.min(...ns.map((p) => p.x)) - 110;
    const x1 = Math.max(...ns.map((p) => p.x)) + 110;
    const y0 = Math.min(...ns.map((p) => p.y)) - 40;
    const y1 = Math.max(...ns.map((p) => p.y)) + 60;
    const k = clampZoom(Math.min(w / (x1 - x0), h / (y1 - y0), 1.25));
    setView({ k, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k });
  }, []);

  // The moving layout: runs while anything is still drifting or being dragged, then stops.
  const alpha = useRef(0);
  const held = useRef(new Set<number>());
  const frame = useRef<number | null>(null);
  const run = useCallback(() => {
    if (frame.current !== null) return;
    const step = () => {
      frame.current = null;
      const moved = tick(nodes.current, pairs.current, alpha.current, held.current);
      alpha.current *= 0.965;
      redraw((v) => v + 1);
      if (held.current.size > 0 || (alpha.current > 0.03 && moved > 0.05 * nodes.current.length)) frame.current = requestAnimationFrame(step);
      else graphStore.write(project.id, nodes.current);
    };
    frame.current = requestAnimationFrame(step);
  }, [project.id]);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  // Files keep their place when the list changes; a new one starts beside a file it is linked to.
  useEffect(() => {
    const saved = graphStore.read(project.id);
    const before = new Map(nodes.current.map((p) => [p.key, p]));
    const fresh: GNode[] = [];
    const next = files.map((f, i): GNode => {
      const was = before.get(f.key);
      if (was) return was;
      const s = saved[f.key];
      if (s) return { key: f.key, x: s[0], y: s[1], vx: 0, vy: 0, pinned: s[2] === 1 };
      const a = (2 * Math.PI * i) / Math.max(1, files.length);
      const r = IDEAL * 0.5 * Math.sqrt(files.length);
      const node = { key: f.key, x: r * Math.cos(a), y: r * Math.sin(a) * 0.7, vx: 0, vy: 0, pinned: false };
      fresh.push(node);
      return node;
    });
    const at = new Map(next.map((p, i) => [p.key, i]));
    pairs.current = index.links.map((l) => [at.get(l.from), at.get(l.to)] as const).filter((p): p is readonly [number, number] => p[0] !== undefined && p[1] !== undefined);
    if (fresh.length > 0 && fresh.length < next.length) {
      for (const node of fresh) {
        const i = at.get(node.key)!;
        const pair = pairs.current.find((p) => p[0] === i || p[1] === i);
        const near = pair && next[pair[0] === i ? pair[1] : pair[0]];
        if (near && !fresh.includes(near)) { node.x = near.x + 60; node.y = near.y + 50; }
      }
    }
    nodes.current = next;
    if (fresh.length === next.length) {
      // Nothing remembered: lay it out from scratch, at rest before it is first shown.
      settle(next, pairs.current, 320);
      fitted.current = false;
    } else if (fresh.length > 0) {
      if (calm()) settle(next, pairs.current, 120);
      else { alpha.current = 0.5; run(); }
    }
    if (!fitted.current) { fitted.current = true; fit(); }
    redraw((v) => v + 1);
  }, [files, index.links, project.id, fit, run]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const next = { w: el.clientWidth, h: el.clientHeight };
      sizeRef.current = next;
      setSize(next);
      // Fitted to the room once; after that the view is the person's own and a resized window leaves it alone.
      if (!measured.current) { measured.current = true; fit(); }
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [fit, index.links.length === 0]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    setView((v) => {
      const k = clampZoom(v.k * factor);
      const px = cx ?? sizeRef.current.w / 2;
      const py = cy ?? sizeRef.current.h / 2;
      return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    });
  }, []);

  // Pinch, or the wheel with Cmd or Ctrl held, zooms about the pointer. Registered by hand because it must be able to stop the page scrolling.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // A plain scroll belongs to the page, or the table under the map could never be reached with the
      // pointer over it. Pinching on a trackpad (which arrives with ctrlKey set) or holding Cmd or Ctrl zooms.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, index.links.length === 0]);

  const drag = useRef<{ kind: 'pan' | 'nodes'; ids: number[]; lastX: number; lastY: number; moved: number; key?: string; edge?: string } | null>(null);
  // A double-click is told here, from two presses on the same thing close together. The map holds the
  // pointer while a button is down (so a drag keeps going outside it), and the browser then reports
  // clicks as being on the map, not on the file or link, so its own double-click never reaches them.
  const lastPress = useRef<{ on: string; at: number } | null>(null);
  const showLinkRef = useRef<(linkId: string) => void>(() => {});
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    const nodeKey = target.closest('[data-node]')?.getAttribute('data-node');
    const edgeId = target.closest('[data-edge]')?.getAttribute('data-edge');
    const at = new Map(nodes.current.map((p, i) => [p.key, i]));
    let ids: number[] = [];
    if (nodeKey) ids = [at.get(nodeKey)!];
    else if (edgeId) {
      // A link is moved by moving the two files it joins.
      const l = index.links.find((x) => x.id === edgeId);
      ids = l ? [at.get(l.from), at.get(l.to)].filter((i): i is number => i !== undefined) : [];
    }
    drag.current = { kind: ids.length > 0 ? 'nodes' : 'pan', ids, lastX: e.clientX, lastY: e.clientY, moved: 0, key: nodeKey ?? undefined, edge: nodeKey ? undefined : edgeId ?? undefined };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still drags while it stays over the map */ }
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.lastX;
    const dy = e.clientY - d.lastY;
    d.lastX = e.clientX; d.lastY = e.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    if (d.moved < 4) return;
    if (d.kind === 'pan') {
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      return;
    }
    const k = viewRef.current.k;
    for (const i of d.ids) {
      const p = nodes.current[i];
      p.x += dx / k; p.y += dy / k;
      held.current.add(i);
    }
    if (calm()) redraw((v) => v + 1);
    else { alpha.current = Math.max(alpha.current, 0.35); run(); }
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved < 4) {
      const on = d.key ? `file ${d.key}` : d.edge ? `link ${d.edge}` : null;
      const again = on !== null && lastPress.current?.on === on && performance.now() - lastPress.current.at < 450;
      lastPress.current = on && !again ? { on, at: performance.now() } : null;
      if (again) {
        // The second press: go to its line. (The first one selected the file; that is left as it is.)
        if (d.key) given.showInList(d.key);
        else showLinkRef.current(d.edge!);
        return;
      }
      if (d.key) setPicked((cur) => (cur === d.key ? null : d.key!));
      else if (d.kind === 'pan') setPicked(null);
      return;
    }
    lastPress.current = null;
    // What was put somewhere stays there.
    for (const i of d.ids) nodes.current[i].pinned = true;
    held.current.clear();
    graphStore.write(project.id, nodes.current);
    redraw((v) => v + 1);
  };

  const tidy = () => {
    for (const p of nodes.current) p.pinned = false;
    if (calm()) { settle(nodes.current, pairs.current, 320); graphStore.write(project.id, nodes.current); fit(); }
    else { alpha.current = 1; run(); setTimeout(fit, 900); }
    redraw((v) => v + 1);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const step = 60;
    if (e.key === '+' || e.key === '=') zoomAt(1.25);
    else if (e.key === '-') zoomAt(0.8);
    else if (e.key === '0') fit();
    else if (e.key === 'ArrowLeft') setView((v) => ({ ...v, x: v.x + step }));
    else if (e.key === 'ArrowRight') setView((v) => ({ ...v, x: v.x - step }));
    else if (e.key === 'ArrowUp') setView((v) => ({ ...v, y: v.y + step }));
    else if (e.key === 'ArrowDown') setView((v) => ({ ...v, y: v.y - step }));
    else return;
    e.preventDefault();
  };

  const nameOf = (key: string) => { const f = index.files.find((x) => x.key === key); return f ? f.title || f.name : ''; };
  const linkSort = useSort<FileLink>({ from: (l) => nameOf(l.from), relation: (l) => l.relation, to: (l) => nameOf(l.to), note: (l) => l.note });
  if (index.links.length === 0) {
    return (
      <Empty icon="file" title="No links between files yet">
        Ask the assistant how the documents relate, for example: “Link each attachment to the email it came with, and
        each later version of a contract to the one before it.”
      </Empty>
    );
  }
  const pos = new Map(nodes.current.map((p) => [p.key, p]));
  const touches = (l: FileLink) => picked === null || l.from === picked || l.to === picked;
  // Two files may be joined more than once; each link then takes its own curve.
  const lanes = new Map<string, string[]>();
  for (const l of index.links) {
    const pair = [l.from, l.to].sort().join('\n');
    lanes.set(pair, [...(lanes.get(pair) ?? []), l.id]);
  }
  const linkRows = useRef<HTMLTableSectionElement>(null);
  /** Go to a link's line in the table of grounds below the map. */
  const showLink = (l: FileLink) => {
    // The table lists only the picked file's links; make sure this one is among them.
    if (!touches(l)) setPicked(null);
    setTimeout(() => reveal([...(linkRows.current?.children ?? [])].find((r) => (r as HTMLElement).dataset.link === l.id)), 60);
  };
  showLinkRef.current = (linkId) => { const l = index.links.find((x) => x.id === linkId); if (l) showLink(l); };
  const far = view.k < 0.7;
  const unpinned = nodes.current.every((p) => !p.pinned);
  return (
    <>
      <div className="graph" ref={box} role="group" tabIndex={0} onKeyDown={onKeyDown}
        aria-label={`Map of ${files.length} files joined by ${index.links.length} links. Plus and minus zoom, the arrow keys move, zero shows everything.`}>
        <svg width={size.w} height={size.h} className={drag.current ? 'dragging' : ''}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <defs>
            <marker id="arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0L10 5L0 10z" fill="context-stroke" />
            </marker>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {index.links.map((l) => {
              const a = pos.get(l.from);
              const b = pos.get(l.to);
              if (!a || !b) return null;
              const lane = lanes.get([l.from, l.to].sort().join('\n'))!;
              // Bend away from the straight line, to the same side whichever way the link points.
              const flip = l.from < l.to ? 1 : -1;
              const bend = (lane.indexOf(l.id) - (lane.length - 1) / 2) * 46 * flip;
              const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
              const [nx, ny] = [-(b.y - a.y) / d, (b.x - a.x) / d];
              const [cx, cy] = [(a.x + b.x) / 2 + nx * bend * 2, (a.y + b.y) / 2 + ny * bend * 2];
              // Stop short of the file so the arrowhead is not hidden under it.
              const ed = Math.hypot(b.x - cx, b.y - cy) || 1;
              const [ex, ey] = [b.x - ((b.x - cx) / ed) * 12, b.y - ((b.y - cy) / ed) * 12];
              const path = `M${a.x} ${a.y}Q${cx} ${cy} ${ex} ${ey}`;
              const lit = picked !== null && touches(l);
              return (
                <g key={l.id} data-edge={l.id} className={`edge${touches(l) ? '' : ' dim'}`}>
                  <path className="grab" d={path} />
                  <path d={path} markerEnd="url(#arrowhead)"><title>{`${name(l.from)} ${l.relation} ${name(l.to)}`}</title></path>
                  {(!far || lit) && <text x={(a.x + b.x) / 2 + nx * bend} y={(a.y + b.y) / 2 + ny * bend - 5} textAnchor="middle">{l.relation}</text>}
                </g>
              );
            })}
            {nodes.current.map((p) => {
              const note = noteOf.get(p.key);
              if (!note) return null;
              const isPicked = picked === p.key;
              const dim = picked !== null && !isPicked && !index.links.some((l) => touches(l) && (l.from === p.key || l.to === p.key));
              return (
                <g key={p.key} data-node={p.key} className={`node${isPicked ? ' picked' : ''}${p.pinned ? ' pinned' : ''}${dim ? ' dim' : ''}`}
                  transform={`translate(${p.x} ${p.y})`} tabIndex={0} role="button" aria-pressed={isPicked}
                  aria-label={`${note.name}${note.category ? `, ${note.category}` : ''}`}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(isPicked ? null : p.key); } else if (e.key === 'l') given.showInList(p.key); }}>
                  <circle r="8" />
                  <text y="23" textAnchor="middle">{note.name.length > 30 ? `${note.name.slice(0, 28)}…` : note.name}</text>
                  {note.title && (!far || isPicked) && <text y="37" textAnchor="middle" className="sub">{note.title.length > 36 ? `${note.title.slice(0, 34)}…` : note.title}</text>}
                  <title>{`${note.title ? `${note.title}\n` : ''}${note.path}${note.category ? `\n${note.category}` : ''}${note.tags.length ? `\n${note.tags.join(', ')}` : ''}`}</title>
                </g>
              );
            })}
          </g>
        </svg>
        <div className="graph-tools">
          <div className="segmented">
            <button id="graph-zoom-out" aria-label="Zoom out" title="Zoom out" onClick={() => zoomAt(0.8)}>−</button>
            <button id="graph-zoom-in" aria-label="Zoom in" title="Zoom in" onClick={() => zoomAt(1.25)}>+</button>
            <button id="graph-fit" title="Show every file" onClick={fit}>Fit</button>
          </div>
          <button id="graph-tidy" className="small" disabled={unpinned} title="Let every file go back to where its links pull it" onClick={tidy}>Tidy up</button>
        </div>
      </div>
      <p className="muted small">
        Pinch, or hold {MOD_KEY} and scroll, to zoom; drag the background to move around. Drag a file or a link to put it where it reads best; it
        stays there, on this computer. Select a file to see only its links. Double-click a file to go to its line in
        the list, or a link to go to its line below.
        {index.files.length - files.length > 0 && ` ${index.files.length - files.length} labeled file${index.files.length - files.length === 1 ? ' has no links and is' : 's have no links and are'} not drawn.`}
      </p>
      <div className="table-scroll">
      <table>
        <thead><tr>{linkSort.th('from', 'File')}{linkSort.th('relation', 'Relation')}{linkSort.th('to', 'File')}{linkSort.th('note', 'Grounds')}{!readOnly && <th />}</tr></thead>
        <tbody ref={linkRows}>
          {linkSort.sorted(index.links.filter(touches)).map((l) => (
            <tr key={l.id} data-link={l.id}>
              <td><FileName f={index.files.find((f) => f.key === l.from)} files={given} /></td><td className="muted">{l.relation}</td><td><FileName f={index.files.find((f) => f.key === l.to)} files={given} /></td><td className="small">{l.note ?? '—'}</td>
              {!readOnly && <td><button className="small" onClick={async () => { if (await ctx.act(() => api.removeFileLink(project.id, l.id))) reload(); }}>Remove link</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

// ---------- Timeline ----------

function FileTimeline({ files }: { files: FilesProps }) {
  const { index } = files;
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
        {undated > 0 && (undated === 1 ? ' 1 labeled file has no date yet.' : ` ${undated} labeled files have no date yet.`)}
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
                    <div><FileName f={f} files={files} plain />{f.category && <span className="muted"> · {f.category}</span>}</div>
                    {f.title && <div className="file-title">{f.title}</div>}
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
