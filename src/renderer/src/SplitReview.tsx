// A file that holds several documents (an exhibit volume): where each seems to start and end, for a person to check,
// correct and confirm before the file is split into documents of their own.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { DocumentPartsFound, EvidenceRecord, PageLabelsRead, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import {
  addReadings,
  attachedText,
  canMerge,
  canSplitAt,
  changed,
  firstPages,
  mergeWithNext,
  pagesOf,
  pagesText,
  problem,
  rename,
  setIncluded,
  splitAt,
  splitWithLabel,
  startReview,
  stickerSplits,
  suggestionFor,
  tally,
  toSend,
  unread,
  unsure,
  usable,
  takeAllLabels,
  takeLabel,
  type ReviewPart,
  type Readings,
} from './reviewParts';
import { ReadLabelsDialog } from './ReadLabels';
import { PagePicture } from './PagePicture';
import { ocrCount, useOcrJob } from './useOcrJob';
import { Busy, count, errorText, Modal } from './ui';
import type { Pdf } from './ViewerPages';

export function SplitReview({
  ctx,
  project,
  record,
  pdf,
  onClose,
  onOpen,
  onDone,
}: {
  ctx: Ctx;
  project: Project;
  record: EvidenceRecord;
  /** The file as the document screen has it open, to show the first page of each part from. */
  pdf?: Pdf | null;
  onClose(): void;
  /** Opens a document that was split earlier. */
  onOpen(evidenceId: string): void;
  /** The parts just made, in the order sent. */
  onDone(made: EvidenceRecord[]): void;
}) {
  const [found, setFound] = useState<DocumentPartsFound | null>(null);
  /** The search itself failed (not that the file cannot be split): the reason, in a sentence. */
  const [failed, setFailed] = useState<string | null>(null);
  const [parts, setParts] = useState<ReviewPart[]>([]);
  /** The part being split at a page, and the page typed so far. */
  const [splitting, setSplitting] = useState<{ key: string; page: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The part whose title takes focus once it is drawn (the new half of a split). */
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const titles = useRef(new Map<string, HTMLInputElement>());
  /** The part whose first page is shown large, to read a stamp on it. */
  const [enlarged, setEnlarged] = useState<string | null>(null);
  // Finding the parts needs the file's text: when it is not read yet, say how far the reading is.
  const reading = useOcrJob(record.id);
  /** What a model read as the exhibit label on pages, by page: suggestions, until a person uses one. */
  const [readings, setReadings] = useState<Readings>({});
  /** The model that read them, as "Profile · model", for the record of a split that uses a title it read. */
  const [readBy, setReadBy] = useState('');
  /** The pictures about to be sent to a model, with what they are for; set while its dialog is open. */
  const [asking, setAsking] = useState<{ title: string; about: string; pages: number[] } | null>(null);
  /** What came back from the last reading, in a sentence. */
  const [readNote, setReadNote] = useState('');

  useEffect(() => {
    let current = true;
    api.findDocumentParts(project.id, record.id).then(
      (result) => {
        if (!current) return;
        setFound(result);
        const start = result.unavailable ? [] : startReview(result);
        setParts(start);
        // The first title to check is where the keyboard starts; with nothing in doubt it starts on the dialog.
        setFocusKey(start.find((p) => !p.done && p.included && unsure(p))?.key ?? null);
      },
      (err) => current && setFailed(errorText(err)),
    );
    return () => {
      current = false;
    };
  }, [project.id, record.id]);

  // A part's page shown large is longer than the window is tall: the part starts at the top, under the count.
  useEffect(() => {
    if (enlarged) document.getElementById(`split-part-${enlarged}`)?.scrollIntoView?.({ block: 'start' });
  }, [enlarged]);

  useEffect(() => {
    const title = focusKey ? titles.current.get(focusKey) : undefined;
    if (title) {
      title.focus();
      // A title is mostly finished by adding to it (the number on a stamp), so the caret waits at its end.
      title.setSelectionRange(title.value.length, title.value.length);
      title.scrollIntoView?.({ block: 'nearest' });
    }
    if (title || !focusKey) setFocusKey(null);
  }, [focusKey, parts]);

  const close = () => !busy && onClose();

  if (failed || found?.unavailable) {
    return (
      <Modal title={`Split ${record.name} into documents`} onClose={onClose} wide>
        <div className="stack">
          <div className="banner" role="status">
            {failed ?? found?.unavailable}
          </div>
          <div className="row end">
            <button className="primary" autoFocus onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </Modal>
    );
  }
  if (!found) {
    return (
      <Modal title={`Split ${record.name} into documents`} onClose={onClose} wide>
        <div className="progress-box" role="status" aria-live="polite">
          <div className="progress-line">
            <span>
              {reading
                ? `Reading the pages of ${record.name} with text recognition…`
                : `Looking for the documents in ${record.name}…`}
            </span>
            {reading && ocrCount(reading) && <span className="muted">{ocrCount(reading)}</span>}
          </div>
          <progress {...(reading && reading.total > 1 ? { max: reading.total, value: reading.done } : {})} />
          {reading && (
            <p className="muted small">The documents are found from the text, so this waits for the reading.</p>
          )}
        </div>
      </Modal>
    );
  }

  const totals = tally(parts);
  const blocked = problem(parts);
  const edit = (next: ReviewPart[]) => {
    setError(null);
    setParts(next);
  };

  const startSplit = (p: ReviewPart) =>
    setSplitting({ key: p.key, page: String(Math.min(p.to, p.from + Math.ceil((p.to - p.from + 1) / 2))) });
  const stopSplit = (key: string) => {
    setSplitting(null);
    // The button that opened the question is where focus goes back to.
    window.setTimeout(() => document.getElementById(`split-at-${key}`)?.focus(), 0);
  };
  const submitSplit = (e: FormEvent, key: string) => {
    e.preventDefault();
    const page = Number(splitting?.page);
    if (!canSplitAt(parts, key, page)) return;
    const before = new Set(parts.map((p) => p.key));
    const next = splitAt(parts, key, page);
    edit(next);
    setSplitting(null);
    setFocusKey(next.find((p) => !before.has(p.key))?.key ?? null);
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await api.splitDocument(project.id, record.id, toSend(parts)));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const gotReadings = (result: PageLabelsRead) => {
    setAsking(null);
    setReadings((had) => addReadings(had, result.labels));
    setReadBy(result.by);
    const read = result.labels.filter((l) => !l.failed);
    const failedPages = result.labels.filter((l) => l.failed);
    setReadNote(
      `${result.by} read ${count(read.length, 'page', 'pages')} of ${result.labels.length}${result.canceled ? ' before it was stopped' : ''}.` +
        (failedPages.length > 0
          ? ` ${failedPages.length === 1 ? `Page ${failedPages[0].page} could not be read` : `${failedPages.length} pages could not be read`}: ${failedPages[0].failed}`
          : ''),
    );
  };
  const readTitles = () => {
    const pages = unread(readings, firstPages(parts));
    if (pages.length === 0)
      return setReadNote('The model has read the first page of every document that is in already.');
    setAsking({
      title: 'Have a model read the titles',
      about: 'The first page of each document that is in is sent as a picture.',
      pages,
    });
  };
  const checkPages = (p: ReviewPart) =>
    setAsking({
      title: `Check each page of ${pagesText(p.from, p.to).toLowerCase()} for a sticker`,
      about: 'Every page of this document is sent as a picture, to find a page that has an exhibit sticker of its own.',
      pages: unread(readings, pagesOf(p)),
    });
  const accept = (key: string, label: string) => edit(takeLabel(parts, key, label, readBy));
  const stickers = stickerSplits(parts, readings);
  const offered = usable(parts, readings);

  const row = (p: ReviewPart) => {
    const pages = pagesText(p.from, p.to);
    const said = suggestionFor(readings, p);
    const found = stickers.filter((x) => x.key === p.key);
    if (p.done)
      return (
        <li key={p.key} className="split-part done">
          <div className="row between">
            <strong>{pages}</strong>
            <span className="badge good">already split</span>
          </div>
          <div className="row between">
            <span>
              Made earlier as <strong>{p.done.name}</strong>.
            </span>
            <button className="small" onClick={() => onOpen(p.done!.evidenceId)}>
              Open
            </button>
          </div>
        </li>
      );
    return (
      <li key={p.key} id={`split-part-${p.key}`} className={`split-part${p.included ? '' : ' left-out'}`}>
        <div className={`split-body${pdf ? ' with-picture' : ''}`}>
          {pdf && (
            <button
              className="split-thumb"
              aria-label={`${enlarged === p.key ? 'Make smaller' : 'Enlarge'} the first page of ${pages.toLowerCase()}`}
              aria-expanded={enlarged === p.key}
              title="The first page of this part. Press to read it larger, to check a stamp."
              onClick={() => setEnlarged(enlarged === p.key ? null : p.key)}
            >
              <PagePicture pdf={pdf} page={p.from} width={112} alt={`First page of ${pages.toLowerCase()}`} />
            </button>
          )}
          <div className="split-main">
            <div className="row between">
              <span className="row">
                <strong>{pages}</strong>
                {unsure(p) && p.included && !changed(p) && <span className="badge warn">not sure</span>}
                {changed(p) && <span className="badge">changed</span>}
                {!p.included && <span className="badge">left out</span>}
              </span>
              <span className="row">
                <button
                  className="small"
                  aria-label={`${p.included ? 'Leave out' : p.placeholder ? 'Include' : 'Put back'} ${pages.toLowerCase()}`}
                  onClick={() => edit(setIncluded(parts, p.key, !p.included))}
                >
                  {p.included ? 'Leave out' : p.placeholder ? 'Include' : 'Put back'}
                </button>
              </span>
            </div>
            {p.placeholder && !p.included ? (
              <div className="muted">No document found on these pages</div>
            ) : (
              <input
                ref={(el) => {
                  if (el) titles.current.set(p.key, el);
                  else titles.current.delete(p.key);
                }}
                aria-label={`Title of ${pages.toLowerCase()}`}
                placeholder="Title"
                value={p.title}
                disabled={!p.included || busy}
                aria-invalid={p.included && p.title.trim() === ''}
                onChange={(e) => edit(rename(parts, p.key, e.target.value))}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  // Enter moves on to the next title to check, as a form of titles would; after the last, to the button.
                  e.preventDefault();
                  const all = [...titles.current.values()].filter((t) => !t.disabled);
                  const next = all[all.indexOf(e.currentTarget) + 1];
                  if (next) {
                    next.focus();
                    next.setSelectionRange(next.value.length, next.value.length);
                    next.scrollIntoView?.({ block: 'nearest' });
                  } else document.getElementById('split-go')?.focus();
                }}
              />
            )}
            {said.kind === 'offer' && (
              <div className="row split-read">
                <span>
                  The model reads: <strong>{said.label}</strong>
                </span>
                <button className="small" disabled={busy} onClick={() => accept(p.key, said.label)}>
                  Use
                </button>
              </div>
            )}
            {said.kind === 'same' && <div className="muted small">The model reads the same: {said.label}</div>}
            {said.kind === 'blank' && (
              <div className="muted small">The model sees no exhibit label on the first page.</div>
            )}
            {said.kind === 'failed' && (
              <div className="muted small">The model could not read the first page: {said.why}</div>
            )}
            {p.placeholder && p.included && <div className="muted small">No document was found on these pages.</div>}
            {p.firstWords ? (
              <div className="muted small split-words" title={p.firstWords}>
                Starts: “{p.firstWords}”
              </div>
            ) : !p.reasons.length ? (
              <div className="muted small">Starts where you said, at page {p.from}.</div>
            ) : null}
            {p.reasons.length > 0 && (
              <ul className="split-reasons muted small">
                {p.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
            {found.map((x) => (
              <div key={x.page} className="row split-read">
                <span>
                  Page {x.page} looks like the start of <strong>{x.label}</strong>.
                </span>
                <button
                  className="small"
                  disabled={busy}
                  onClick={() => {
                    const before = new Set(parts.map((q) => q.key));
                    const next = splitWithLabel(parts, p.key, x.page, x.label, readBy);
                    edit(next);
                    setFocusKey(next.find((q) => !before.has(q.key))?.key ?? null);
                  }}
                >
                  Split here
                </button>
              </div>
            ))}
            {splitting?.key === p.key ? (
              <form className="row split-ask" onSubmit={(e) => submitSplit(e, p.key)}>
                <label htmlFor={`split-page-${p.key}`} className="small">
                  New document starts at page
                </label>
                <input
                  id={`split-page-${p.key}`}
                  autoFocus
                  inputMode="numeric"
                  value={splitting.page}
                  onChange={(e) => setSplitting({ key: p.key, page: e.target.value.replace(/\D/g, '') })}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      stopSplit(p.key);
                    }
                  }}
                />
                <span className="muted small nowrap">
                  ({p.from + 1} to {p.to})
                </span>
                <button
                  type="submit"
                  className="small primary"
                  disabled={!canSplitAt(parts, p.key, Number(splitting.page))}
                >
                  Split here
                </button>
                <button type="button" className="small" onClick={() => stopSplit(p.key)}>
                  Cancel
                </button>
              </form>
            ) : (
              <div className="row">
                <button
                  id={`split-at-${p.key}`}
                  className="small"
                  disabled={p.to === p.from || busy}
                  title={
                    p.to === p.from ? 'This part is one page' : 'Start a second document partway through these pages'
                  }
                  onClick={() => startSplit(p)}
                >
                  Split at a page…
                </button>
                <button
                  className="small"
                  disabled={!canMerge(parts, p.key) || busy}
                  title="Make this part and the next one a single document"
                  onClick={() => edit(mergeWithNext(parts, p.key))}
                >
                  Merge with next
                </button>
                {p.included && p.to > p.from && unread(readings, pagesOf(p)).length > 0 && (
                  <button
                    className="small"
                    disabled={busy}
                    title="Have a model look at the picture of every page of this document for an exhibit sticker that starts another"
                    onClick={() => checkPages(p)}
                  >
                    Check each page for a sticker ({count(unread(readings, pagesOf(p)).length, 'picture', 'pictures')})
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {pdf && enlarged === p.key && (
          <div className="split-enlarged">
            <PagePicture pdf={pdf} page={p.from} width={640} alt={`First page of ${pages.toLowerCase()}, larger`} />
          </div>
        )}
      </li>
    );
  };

  return (
    <Modal title={`Split ${record.name} into documents`} onClose={close} wide>
      <div className="stack">
        <p className="muted">
          These are the documents CiteSeal thinks {record.name} holds, found from the text that was read, not from how
          the pages look.
          {found.bookmarks ? ' The file’s bookmarks were used.' : ''} Stamp numbers are often misread or missing, so
          check each title and its pages against the file. Nothing is split until you press the Split button below.
        </p>
        <p className="muted small split-summary" aria-live="polite">
          {count(found.pages, 'page', 'pages')}. {count(totals.in, 'document', 'documents')} to split
          {totals.out > 0 ? `, ${totals.out} left out` : ''}
          {totals.done > 0 ? `, ${totals.done} already split` : ''}. {attachedText(found.attachments)}
        </p>
        <div className="row split-read-bar">
          <button disabled={busy || totals.in === 0} onClick={readTitles}>
            Have a model read the titles
          </button>
          {offered.length > 0 && (
            <button
              disabled={busy}
              title="Use what the model read for every title you have not typed yourself"
              onClick={() => edit(takeAllLabels(parts, readings, readBy))}
            >
              Use all ({offered.length})
            </button>
          )}
          <span className="muted small">
            {readNote ||
              'Sends a picture of the first page of each document that is in to a model that reads pictures. Nothing is sent until you choose a model.'}
          </span>
        </div>
        {found.parts.length === 0 && (
          <div className="banner info">
            Nothing in the text shows where one document ends and the next begins. The whole file is one document below.
            Use Split at a page… where you know the pages divide.
          </div>
        )}
        <ol className="split-parts" aria-label="Documents in this file, in page order">
          {parts.map(row)}
        </ol>
        {busy && (
          <div className="progress-box" role="status" aria-live="polite">
            <div className="progress-line">
              <span>Making {count(totals.in, 'document', 'documents')}…</span>
            </div>
            <progress />
          </div>
        )}
        {error && (
          <div className="banner bad" role="alert">
            {error}
          </div>
        )}
        {asking && (
          <ReadLabelsDialog
            ctx={ctx}
            project={project}
            evidenceId={record.id}
            title={asking.title}
            about={asking.about}
            pages={asking.pages}
            onClose={() => setAsking(null)}
            onRead={gotReadings}
          />
        )}
        <div className="row end split-foot">
          {blocked && !busy && <span className="muted small">{blocked}</span>}
          <button disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button id="split-go" className="primary" disabled={busy || blocked !== null} onClick={() => void run()}>
            <Busy on={busy} label="Splitting…">
              {`Split into ${count(totals.in, 'document', 'documents')}`}
            </Busy>
          </button>
        </div>
      </div>
    </Modal>
  );
}
