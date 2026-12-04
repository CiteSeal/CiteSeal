// A file that holds several documents (an exhibit volume): where each seems to start and end, for a person to check,
// correct and confirm before the file is split into documents of their own.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { DocumentPartsFound, EvidenceRecord, Project } from '../../shared/types';
import { api } from './api';
import {
  canMerge,
  canSplitAt,
  changed,
  mergeWithNext,
  pagesText,
  problem,
  rename,
  setIncluded,
  splitAt,
  startReview,
  tally,
  toSend,
  unsure,
  type ReviewPart,
} from './reviewParts';
import { count, errorText, Modal } from './ui';

export function SplitReview({
  project,
  record,
  onClose,
  onOpen,
  onDone,
}: {
  project: Project;
  record: EvidenceRecord;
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

  useEffect(() => {
    let current = true;
    api.findDocumentParts(project.id, record.id).then(
      (result) => {
        if (!current) return;
        setFound(result);
        setParts(result.unavailable ? [] : startReview(result));
      },
      (err) => current && setFailed(errorText(err)),
    );
    return () => {
      current = false;
    };
  }, [project.id, record.id]);

  useEffect(() => {
    if (focusKey) titles.current.get(focusKey)?.focus();
    setFocusKey(null);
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
            <span>Looking for the documents in {record.name}…</span>
          </div>
          <progress />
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

  const row = (p: ReviewPart) => {
    const pages = pagesText(p.from, p.to);
    if (p.done)
      return (
        <li key={p.key} className="split-part done">
          <div className="row between">
            <strong>{pages}</strong>
            <span className="badge status-confirmed">already split</span>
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
    const asking = splitting?.key === p.key;
    return (
      <li key={p.key} className={`split-part${p.included ? '' : ' left-out'}`}>
        <div className="row between">
          <span className="row">
            <strong>{pages}</strong>
            {unsure(p) && p.included && !changed(p) && <span className="badge sev-medium">not sure</span>}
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
          />
        )}
        {p.placeholder && p.included && <div className="muted small">No document was found on these pages.</div>}
        {p.firstWords ? (
          <div className="muted small split-words">Starts: “{p.firstWords}”</div>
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
        {asking ? (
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
              title={p.to === p.from ? 'This part is one page' : 'Start a second document partway through these pages'}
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
          check each title and its pages against the file. Nothing is split until you press Split into documents.
        </p>
        <p className="muted small">
          {count(found.pages, 'page', 'pages')}. {count(totals.in, 'document', 'documents')} to split
          {totals.out > 0 ? `, ${totals.out} left out` : ''}
          {totals.done > 0 ? `, ${totals.done} already split` : ''}. Files attached inside a PDF are not looked for.
        </p>
        {found.parts.length === 0 && (
          <div className="banner">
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
        <div className="row end">
          {blocked && !busy && <span className="muted small">{blocked}</span>}
          <button disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy || blocked !== null} onClick={() => void run()}>
            {busy ? 'Working…' : 'Split into documents'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
