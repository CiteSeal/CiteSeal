import { Empty } from './ui';
import { sayDate, type FilesProps, FileName } from './filesShared';

// The Files tab's timeline: files by the date they were written.

export function FileTimeline({ files }: { files: FilesProps }) {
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
        {undated > 0 &&
          (undated === 1 ? ' 1 labeled file has no date yet.' : ` ${undated} labeled files have no date yet.`)}
      </p>
      <div className="timeline">
        {years.map((year) => (
          <section key={year}>
            <h2 className="display">{year}</h2>
            <ol>
              {dated
                .filter((f) => f.authoredAt!.startsWith(year))
                .map((f) => (
                  <li key={f.key}>
                    <time dateTime={f.authoredAt} title={f.authoredBasis ? `From: ${f.authoredBasis}` : undefined}>
                      {f.authoredAt!.length > 4
                        ? sayDate(f.authoredAt!).replace(` ${year}`, '')
                        : 'sometime in the year'}
                    </time>
                    <div>
                      <div>
                        <FileName f={f} files={files} plain />
                        {f.category && <span className="muted"> · {f.category}</span>}
                      </div>
                      {f.title && <div className="file-title">{f.title}</div>}
                      <div className="muted small">
                        {f.path}
                        {f.authoredBasis && ` · date from: ${f.authoredBasis}`}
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
                ))}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}
