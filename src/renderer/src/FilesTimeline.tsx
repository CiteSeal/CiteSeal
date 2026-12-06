import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { BarSlots } from './TabBar';
import { count, Empty, Icon } from './ui';
import { sayDate, type FilesProps, FileName } from './filesShared';

// The Files tab's timeline: files by the date they were written, drawn as the chronology is, on one line of time
// with each year a heading that stays at the top while its documents scroll under it.

export function FileTimeline({ files, slots }: { files: FilesProps; slots?: BarSlots }) {
  const { index } = files;
  const [words, setWords] = useState('');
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
  // Every word typed must be in the file's name, in any order and any case.
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = wanted.length > 0 ? dated.filter((f) => wanted.every((w) => f.name.toLowerCase().includes(w))) : dated;
  const years = [...new Set(shown.map((f) => f.authoredAt!.slice(0, 4)))];
  const last = shown.at(-1);
  return (
    <>
      {/* The filter and the count sit on the Files tab's one bar, beside the view buttons, as the list's do. */}
      {slots?.search &&
        createPortal(
          <>
            <div className="filter-search">
              <Icon name="search" />
              <input
                type="search"
                aria-label="Filter the timeline by file name"
                placeholder="Filter by file name"
                value={words}
                onChange={(e) => setWords(e.target.value)}
              />
            </div>
          </>,
          slots.search,
        )}
      {slots?.count &&
        createPortal(
          <>
            <span
              aria-live="polite"
              title="Ordered by when each document was written, taken from the document itself. Hover a date for where it came from."
            >
              {wanted.length > 0 ? `${shown.length} of ` : ''}
              {count(dated.length, 'dated document', 'dated documents')}
              {undated > 0 && ` · ${undated} without a date`}
            </span>
          </>,
          slots.count,
        )}
      {shown.length === 0 && (
        <div className="filter-none">
          No file matches these filters.{' '}
          <button className="link" onClick={() => setWords('')}>
            Clear filters
          </button>
        </div>
      )}
      {shown.length > 0 && (
        <ol className="chron-list card file-timeline">
          {years.map((year) => {
            const rows = shown.filter((f) => f.authoredAt!.startsWith(year));
            return [
              <li key={year} className="chron-row chron-year-row">
                <h2 className="fact-when chron-year-label">{year}</h2>
                <span className="fact-spine" aria-hidden="true">
                  <span className="year-station" />
                </span>
                <span className="fact-body chron-year-count">{count(rows.length, 'document', 'documents')}</span>
                <span className="year-shade" aria-hidden="true" />
              </li>,
              ...rows.map((f, i) => (
                <li key={f.key} className={`chron-row${f === last ? ' spine-end' : ''}`}>
                  <div className="fact-when">
                    {/* A day is said once: the documents after the first of the same day stand under it. */}
                    {rows[i - 1]?.authoredAt !== f.authoredAt && (
                      <time
                        className="fact-date"
                        dateTime={f.authoredAt}
                        title={f.authoredBasis ? `From: ${f.authoredBasis}` : undefined}
                      >
                        {f.authoredAt!.length > 4
                          ? sayDate(f.authoredAt!).replace(new RegExp(`,? ${year}$`), '')
                          : 'sometime in the year'}
                      </time>
                    )}
                  </div>
                  <span className="fact-spine" aria-hidden="true">
                    <span className="fact-node" />
                  </span>
                  <div className="fact-body">
                    <div>
                      <FileName f={f} files={files} plain />
                      {f.category && (
                        <span className="muted">
                          {'\u00a0· '}
                          {f.category}
                        </span>
                      )}
                    </div>
                    {f.title && <p className="fact-statement">{f.title}</p>}
                    <div className="muted small">
                      {f.path}
                      {/* The dot is held to the path, so a wrapped line starts with what the date came from. */}
                      {f.authoredBasis && `\u00a0· date from: ${f.authoredBasis}`}
                    </div>
                    {f.tags.length > 0 && (
                      <div className="row wrap">
                        {f.tags.map((t) => (
                          <span key={t} className="chip">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              )),
            ];
          })}
        </ol>
      )}
    </>
  );
}
