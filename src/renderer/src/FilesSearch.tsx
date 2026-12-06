import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Finding,
  HighlightEntry,
  Project,
  ReviewCell,
  ReviewTable,
  SearchIndexStatus,
  SearchResult,
} from '../../shared/types';
import { answerLabel } from '../../shared/reviewTable';
import { CLOUD_LABEL } from '../../shared/types';
import { termPattern } from '../../shared/searchTerms';
import { api } from './api';
import type { Ctx } from './App';
import { Busy, ConfirmButton, count, errorText, fmtDate, Icon, fmtSize, StatusBadge, warnFailed } from './ui';
import { type FilesProps, FileName, Marked } from './filesShared';
import { pagesText } from './reviewParts';

// The Files tab's search: words looked for in the documents' text, with each place they were found.

export function FileSearch({
  ctx,
  project,
  readOnly,
  openDocument,
  goReview,
  initial,
  slot,
  files,
  suggestions,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number): void;
  /** Opens the Review tab at a table's cell. */
  goReview?(where: { tableId: string; cell: { columnId: string; rowKey: string } }): void;
  initial?: { query?: string; n: number } | null;
  /** Where on the toolbar line the search box goes. */ slot: HTMLElement | null;
  suggestions: string[];
  /** The labeled files, so a search also finds the files whose tags match. */ files: FilesProps;
}) {
  const [query, setQuery] = useState(initial?.query ?? '');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [status, setStatus] = useState<SearchIndexStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const refreshStatus = useCallback(
    () => void api.searchIndexStatus(project.id).then(setStatus).catch(warnFailed('searchIndexStatus')),
    [project.id],
  );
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
    const patterns = result.terms.map(
      (t) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${termPattern(t)}(?:$|[^\\p{L}\\p{N}])`, 'iu'),
    );
    return files.index.files.filter(
      (f) => f.tags.length > 0 && patterns.every((re) => f.tags.some((tag) => re.test(tag))),
    );
  }, [result, files.index]);

  // Findings and highlights whose words match: what the team has already read and marked.
  const [marked, setMarked] = useState<{
    findings: Finding[];
    highlights: HighlightEntry[];
    /** Answers in the review tables: the answer, its quotations, its question and its document. */
    answers: { table: ReviewTable; cell: ReviewCell; label: string; row: string }[];
  }>({
    findings: [],
    highlights: [],
    answers: [],
  });
  useEffect(() => {
    if (!result) return;
    const patterns = result.terms.map((t) => new RegExp(termPattern(t), 'iu'));
    const matches = (...texts: string[]) => {
      const all = texts.join(' \n ');
      return patterns.every((re) => re.test(all));
    };
    const answers = async () => {
      const tables = await api.listReviewTables(project.id).catch(() => [] as ReviewTable[]);
      const cells = await Promise.all(tables.map((t) => api.listReviewCells(t.id).catch(() => [] as ReviewCell[])));
      return tables.flatMap((table, i) =>
        cells[i].flatMap((cell) => {
          if (cell.status === 'rejected') return [];
          const column = table.columns.find((c) => c.id === cell.columnId);
          const row = table.rows.find((r) => r.key === cell.rowKey);
          if (!column || !row) return [];
          const said = answerLabel(cell);
          return matches(said, column.label, cell.question, row.name, ...cell.citations.map((c) => c.quote))
            ? [{ table, cell, label: column.label, row: row.name }]
            : [];
        }),
      );
    };
    void Promise.all([
      api.listFindings(project.id).catch(() => []),
      api.listHighlights(project.id).catch(() => []),
      answers(),
    ]).then(([fs, hs, as]) =>
      setMarked({
        findings: fs.filter(
          (f) => f.status !== 'rejected' && matches(f.title, f.summary, ...f.citations.map((c) => c.quote)),
        ),
        highlights: hs.filter((h) => matches(h.quote, h.comment, h.fileName)),
        answers: as,
      }),
    );
  }, [result, project.id]);

  // When nothing matches, other searches worth trying, built from the words and the project's own tags.
  const nothing =
    result !== null &&
    tagged.length === 0 &&
    marked.findings.length === 0 &&
    marked.highlights.length === 0 &&
    marked.answers.length === 0 &&
    result.totalPages === 0 &&
    result.files.length === 0 &&
    !result.meaning?.length &&
    result.providers.every((p) => !p.error);
  const alternatives = useMemo(() => {
    if (!result || !nothing) return [];
    const out: string[] = [];
    const plain = result.terms.filter((t) => !t.includes(' '));
    if (result.terms.length > 1) out.push(...result.terms.map((t) => (t.includes(' ') ? `"${t}"` : t)));
    if (hasLocal)
      for (const t of plain)
        if (!t.includes('*') && t.length >= 5) out.push(`${t.slice(0, Math.max(4, t.length - 3))}*`);
    const stems = result.terms.map((t) => t.replace(/\*/g, '').slice(0, 3)).filter((t) => t.length === 3);
    out.push(
      ...suggestions
        .concat(files.index.files.flatMap((f) => f.tags))
        .filter((tag) => stems.some((st) => tag.toLowerCase().includes(st))),
    );
    return [...new Set(out)].filter((q) => q.toLowerCase() !== result.query.trim().toLowerCase()).slice(0, 6);
  }, [result, nothing, hasLocal, suggestions, files.index]);
  const retry = (q: string) => {
    setQuery(q);
    void run(q);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when a handed-over search or the built state changes, not each time run is rebuilt
  }, [initial, built]);

  return (
    <>
      {slot &&
        createPortal(
          <form
            className="search-box"
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <Icon name="search" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                hasLocal
                  ? 'Words on the same page, an "exact phrase", or admi* for any ending'
                  : 'Words in file names and contents'
              }
              aria-label="Search all documents"
              autoFocus
            />
            <button className="primary" disabled={busy || !query.trim()}>
              <Busy on={busy} label={first ? 'Reading every document…' : 'Searching…'}>
                Search
              </Busy>
            </button>
          </form>,
          slot,
        )}
      {!result && (
        <div className="search-empty" aria-busy={busy}>
          <svg className="search-mark" viewBox="0 0 120 96" aria-hidden="true">
            <rect className="sheet back" x="22" y="14" width="50" height="64" rx="4" />
            <rect className="sheet" x="32" y="8" width="50" height="64" rx="4" />
            <path className="lines" d="M41 22h32M41 30h32M41 38h22M41 46h28M41 54h18" />
            <path className="hit-line" d="M41 38h22" />
            <g className="lens">
              <circle cx="78" cy="54" r="15" />
              <path d="M89 65l12 12" />
            </g>
          </svg>
          <h2>
            {busy ? (first ? 'Reading every document…' : 'Searching…') : `Search every document in ${project.name}`}
          </h2>
          <p>
            {first ? (
              'The first search reads each file in the project once, so it can take a few minutes. After that, results are immediate.'
            ) : hasLocal ? (
              <>
                Every page is searched. Put words in quotes for an exact phrase, or end a word with <kbd>*</kbd> for any
                ending:{' '}
                <button
                  className="link"
                  onClick={() => {
                    setQuery('admi*');
                    void run('admi*');
                  }}
                >
                  admi*
                </button>{' '}
                finds admission, admitted and admit.
              </>
            ) : (
              'File names and contents are searched.'
            )}
          </p>
          {suggestions.length > 0 && !busy && (
            <div className="search-try">
              <span className="muted small">Start from a tag</span>
              <div className="row wrap">
                {suggestions.map((t) => (
                  <button
                    key={t}
                    className="chip"
                    onClick={() => {
                      setQuery(t);
                      void run(t);
                    }}
                  >
                    {t}
                  </button>
                ))}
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
            <g className="lens">
              <circle cx="78" cy="54" r="15" />
              <path d="M89 65l12 12" />
              <path className="none" d="M72 54h12" />
            </g>
          </svg>
          <h2>Nothing matches {result.terms.map((t) => `“${t}”`).join(' and ')}</h2>
          <p>
            {[
              hasLocal &&
                `Every page of ${count(result.searched.documents, 'document', 'documents')} on this computer was read`,
              ...result.providers.map((p) => `${CLOUD_LABEL[p.provider]} searched ${p.folder}`),
              tagged.length === 0 && 'no tag matches',
            ]
              .filter(Boolean)
              .join('; ')}
            .
            {result.searched.notSearchable > 0 &&
              ` ${count(result.searched.notSearchable, 'file has', 'files have')} no readable text and could not be searched.`}
          </p>
          {alternatives.length > 0 && (
            <div className="search-try">
              <span className="muted small">Try instead</span>
              <div className="row wrap">
                {alternatives.map((q) => (
                  <button key={q} className="chip" onClick={() => retry(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {result && !nothing && (
        <>
          {marked.findings.length > 0 && (
            <section className="tag-hits">
              <p className="muted">
                {count(marked.findings.length, 'finding mentions', 'findings mention')}{' '}
                {result.terms.map((t) => `“${t}”`).join(' and ')}.
              </p>
              <ol className="hits">
                {marked.findings.slice(0, 12).map((f) => {
                  const c =
                    f.citations.find((x) =>
                      result.terms.every((t) => new RegExp(termPattern(t), 'iu').test(x.quote)),
                    ) ?? f.citations[0];
                  const to = c?.evidenceId ?? f.about?.evidenceId;
                  return (
                    <li key={f.id}>
                      <button className="hit" disabled={!to} onClick={() => to && openDocument(to, c?.page)}>
                        <span className="hit-where">
                          <strong>{f.title}</strong> · <StatusBadge status={f.status} />
                          {c && (
                            <>
                              {' '}
                              · {c.fileName}, {c.unit} {c.page}
                              {c.cells && <>, {c.cells}</>}
                            </>
                          )}
                        </span>
                        <span className="hit-text">
                          <Marked text={c ? `“${c.quote}”` : f.summary} terms={result.terms} />
                        </span>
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
                      <span className="hit-where">
                        <span className={`swatch small-swatch mark-${h.color}`} aria-hidden="true" />
                        <strong>{h.fileName}</strong> · {h.unit} {h.page}
                      </span>
                      <span className="hit-text">
                        <Marked
                          text={
                            h.quote
                              ? `“${h.quote}”`
                              : h.point
                                ? `Point ${h.point.n} on the page`
                                : 'An area of the page'
                          }
                          terms={result.terms}
                        />
                        {h.comment && (
                          <span className="hit-note">
                            <Marked text={h.comment} terms={result.terms} />
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {marked.answers.length > 0 && (
            <section className="tag-hits">
              <p className="muted">
                {count(marked.answers.length, 'answer in a review table matches', 'answers in review tables match')}.
              </p>
              <ol className="hits">
                {marked.answers.slice(0, 12).map(({ table, cell, label, row }) => {
                  const c =
                    cell.citations.find((x) =>
                      result.terms.every((t) => new RegExp(termPattern(t), 'iu').test(x.quote)),
                    ) ?? cell.citations[0];
                  return (
                    <li key={cell.id}>
                      <button
                        className="hit"
                        disabled={!goReview}
                        onClick={() =>
                          goReview?.({ tableId: table.id, cell: { columnId: cell.columnId, rowKey: cell.rowKey } })
                        }
                      >
                        <span className="hit-where">
                          <strong>{table.name}</strong> · {label} · {row} · <StatusBadge status={cell.status} />
                        </span>
                        <span className="hit-text">
                          <Marked text={answerLabel(cell)} terms={result.terms} />
                          {c && (
                            <span className="hit-note">
                              <Marked text={`“${c.quote}”`} terms={result.terms} />
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {tagged.length > 0 && (
            <section className="tag-hits">
              <p className="muted">
                {count(tagged.length, 'file is', 'files are')} tagged {result.terms.map((t) => `“${t}”`).join(' and ')}.
              </p>
              <ul>
                {tagged.slice(0, 24).map((f) => (
                  <li key={f.key}>
                    <FileName f={f} files={files} plain />
                    <span className="row wrap">
                      {f.tags.map((t) => (
                        <span key={t} className="chip">
                          {t}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
              {tagged.length > 24 && (
                <p className="tag-more muted small">
                  And {tagged.length - 24} more. Filter the list by this tag to see them all.
                </p>
              )}
            </section>
          )}
          {hasLocal && (
            <p className="muted">
              {result.totalPages === 0
                ? `Nothing in ${result.searched.documents} documents (${result.searched.pages} pages) has ${result.terms.map((t) => `“${t}”`).join(' and ')} on one page.`
                : `${count(result.totalPages, 'page', 'pages')} in ${count(result.documents.length, 'document', 'documents')} ${result.totalPages === 1 ? 'matches' : 'match'}${result.totalPages > result.hits.length ? `; the ${result.hits.length} strongest are below` : ''}.`}
              {result.searched.notSearchable > 0 &&
                (result.searched.notSearchable === 1
                  ? ' 1 file has no readable text and was not searched.'
                  : ` ${result.searched.notSearchable} files have no readable text and were not searched.`)}
            </p>
          )}
          {result.documents.length > 1 && (
            <div className="row wrap">
              {result.documents.slice(0, 12).map((d) => (
                <button key={d.evidenceId} className="small" title={d.path} onClick={() => openDocument(d.evidenceId)}>
                  {d.name} · {d.pages}
                </button>
              ))}
            </div>
          )}
          {result.hits.length > 0 && (
            <ol className="hits">
              {result.hits.map((h) => (
                <li key={`${h.evidenceId}-${h.page}`}>
                  <button className="hit" onClick={() => openDocument(h.evidenceId, h.page)}>
                    <span className="hit-where">
                      <strong>{h.name}</strong> · {h.unit} {h.page}
                      {h.partOf && (
                        <span className="muted">
                          {' '}
                          · {pagesText(h.partOf.from, h.partOf.to).toLowerCase()} of {h.partOf.name}
                        </span>
                      )}
                      {h.ocr && <span className="badge warn keep-case">read by OCR</span>}
                    </span>
                    <span className="hit-text">
                      <Marked text={h.snippet} terms={result.terms} />
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          {result.meaning && result.meaning.length > 0 && (
            <section className="meaning-hits" aria-label="Near in meaning">
              <h3 className="h3">Near in meaning</h3>
              <p className="muted small">
                Pages that may say this in other words, found by search by meaning; the words you searched for need not
                be on them. Read the page before you rely on it.
                {result.meaningCoverage?.working &&
                  ` Still making documents searchable: ${result.meaningCoverage.documents} of ${result.meaningCoverage.total} so far.`}
              </p>
              <ol className="hits">
                {result.meaning.map((h) => (
                  <li key={`m-${h.evidenceId}-${h.page}`}>
                    <button className="hit" onClick={() => openDocument(h.evidenceId, h.page)}>
                      <span className="hit-where">
                        <strong>{h.name}</strong> · {h.unit} {h.page}
                        {h.partOf && (
                          <span className="muted">
                            {' '}
                            · {pagesText(h.partOf.from, h.partOf.to).toLowerCase()} of {h.partOf.name}
                          </span>
                        )}
                        <span
                          className="badge keep-case meaning-score"
                          title="How near in meaning, from 0 to 100"
                          data-note="How near in meaning, from 0 to 100"
                          tabIndex={0}
                        >
                          {Math.round(h.score * 100)}% near
                        </span>
                      </span>
                      <span className="hit-text">{h.snippet}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {result.providers
            .filter((p) => p.error || p.matches > 0)
            .map((p) => {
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
                  {files.length > 0 && (
                    <ol className="hits">
                      {files.map((f) => (
                        <li key={f.fileRef}>
                          <button
                            className="hit"
                            disabled={opening !== null}
                            onClick={() => void openFile(f.sourceId, f.fileRef)}
                          >
                            <span className="hit-where">
                              <strong>{f.name}</strong>
                              {f.size !== undefined && <> · {fmtSize(f.size)}</>}
                              {f.modifiedAt && <> · changed {fmtDate(f.modifiedAt)}</>}
                            </span>
                            <span className="hit-path">
                              {opening === `${f.sourceId}:${f.fileRef}` ? 'Fetching and fingerprinting…' : f.path}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              );
            })}
          {result.providers.some((p) => !p.error && p.matches === 0) && (
            <ul className="source-receipts" aria-label="Also searched">
              {result.providers
                .filter((p) => !p.error && p.matches === 0)
                .map((p) => (
                  <li key={p.sourceId}>
                    <Icon name="cloud" size={14} />
                    <span>{CLOUD_LABEL[p.provider]}</span>
                    <span className="receipt-folder" title={p.folder}>
                      {p.folder}
                    </span>
                    <span className="receipt-result">
                      <Icon name="check" size={12} /> searched, no file matched
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
      {status?.builtAt && (
        <p className="muted small index-note">
          Search keeps the text of {count(status.searchable, 'document', 'documents')} from folders on this computer (
          {count(status.pages, 'page', 'pages')}, {fmtSize(status.bytes)}), last brought up to date{' '}
          {fmtDate(status.builtAt)}.
          {status.skipped > 0 &&
            (status.skipped === 1
              ? ' 1 file has no readable text.'
              : ` ${status.skipped} files have no readable text.`)}{' '}
          {!readOnly && (
            <ConfirmButton
              className="link"
              label="Delete the search text…"
              title="Delete the search text?"
              confirm="Delete the search text"
              onConfirm={async () => {
                if (await ctx.act(() => api.deleteSearchIndex(project.id))) {
                  setResult(null);
                  refreshStatus();
                }
              }}
            >
              <p>
                The text kept from {count(status.searchable, 'document', 'documents')} on this computer is deleted. The
                documents themselves are not touched.
              </p>
              <p>The next search reads every file again, which can take a few minutes.</p>
            </ConfirmButton>
          )}
        </p>
      )}
    </>
  );
}
