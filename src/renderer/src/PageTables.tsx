import { useEffect, useRef, useState } from 'react';
import type { DismissedTable, PageTable } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { errorText } from './ui';

/**
 * The tables text recognition found on the page being viewed, each as a small grid with a way to copy it as CSV or
 * save it as an Excel workbook, and a way to say it is not a table at all. Shown only for a page that has tables, or
 * had one that a person dismissed, which can be shown as a table again. The grids were worked out from where the words
 * sit, so the panel says that once and asks the reader to check them against the page.
 */
export function PageTables(props: {
  ctx: Ctx;
  projectId: string;
  evidenceId: string;
  page: number;
  /** Changes when the document is read again, so the grids are fetched again. */
  readKey: number;
  /** An owner or a reviewer, who can say a table is not one and show it again; a viewer sees what was decided. */
  canChange: boolean;
  /** A table was dismissed or shown again: the screen's counts of tables on its pages are asked for again. */
  onChanged: () => void;
}) {
  const { ctx, projectId, evidenceId, page, readKey, canChange, onChanged } = props;
  const [tables, setTables] = useState<PageTable[]>([]);
  const [dismissed, setDismissed] = useState<DismissedTable[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  // After a table is dismissed the way back is where focus goes; after it is shown again, the panel's heading.
  const focusNext = useRef<'restore' | 'heading' | null>(null);
  const restoreRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const fetchAgain = (still: () => boolean) =>
    Promise.all([api.pageTables(projectId, evidenceId, page), api.dismissedTables(projectId, evidenceId, page)]).then(
      ([found, gone]) => {
        if (!still()) return;
        setTables(found);
        setDismissed(gone);
      },
      (err) => still() && ctx.notify(errorText(err)),
    );
  useEffect(() => {
    let current = true;
    setTables([]);
    setDismissed([]);
    void fetchAgain(() => current);
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, evidenceId, page, readKey]);
  useEffect(() => {
    // The buttons are off while a change is under way, and a button that is off cannot be given focus.
    if (busy !== null) return;
    if (focusNext.current === 'restore') restoreRef.current?.focus();
    else if (focusNext.current === 'heading') headingRef.current?.focus();
    focusNext.current = null;
  }, [busy, tables, dismissed]);

  if (tables.length === 0 && dismissed.length === 0) return null;

  const change = async (what: string, run: () => Promise<void>, focus: 'restore' | 'heading') => {
    setBusy(what);
    try {
      await run();
      focusNext.current = focus;
      await fetchAgain(() => true);
      onChanged();
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(null);
  };
  const dismiss = (index: number) =>
    change(`dismiss ${index}`, () => api.dismissTable(projectId, evidenceId, page, index), 'restore');
  const restore = (id: string) => change(`restore ${id}`, () => api.restoreTable(projectId, evidenceId, id), 'heading');

  const copy = async (index: number) => {
    setBusy(`copy ${index}`);
    try {
      // The byte-order mark that opens a CSV file for a spreadsheet is no part of what is pasted.
      const text = (await api.pageTableCsv(projectId, evidenceId, page, index)).replace(/^\uFEFF/, '');
      await navigator.clipboard.writeText(text);
      ctx.notify(`Table ${index + 1} copied as CSV.`, 'info');
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(null);
  };
  const save = async (index: number) => {
    setBusy(`save ${index}`);
    try {
      const saved = await api.exportPageTable(projectId, evidenceId, page, index);
      if (saved) ctx.notify(`Table ${index + 1} saved to ${saved.file}.`, 'info');
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(null);
  };

  const applied = dismissed.filter((d) => d.applied);
  const waiting = dismissed.length - applied.length;
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1}>
        {tables.length === 1 ? 'Table on this page' : 'Tables on this page'}
      </h2>
      {tables.length > 0 && (
        <p className="muted small">
          {tables.length === 1 ? 'This grid was' : 'These grids were'} worked out from where the words sit on the page.
          Check {tables.length === 1 ? 'it' : 'them'} against the page before relying on a cell.
        </p>
      )}
      {tables.map((table, index) => (
        <div className="page-table" key={index}>
          {tables.length > 1 && (
            <div className="muted small">
              Table {index + 1} of {tables.length}
            </div>
          )}
          <div
            className="page-table-scroll"
            tabIndex={0}
            role="region"
            aria-label={`Table ${index + 1} of ${tables.length}, scrolls sideways`}
          >
            <table>
              <thead>
                <tr>
                  {table.rows[0].map((cell, c) => (
                    <th key={c}>{cell}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.slice(1).map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button
              className="small"
              disabled={busy !== null}
              title="Put this table on the clipboard as comma-separated values"
              onClick={() => void copy(index)}
            >
              {busy === `copy ${index}` ? 'Copying…' : 'Copy as CSV'}
            </button>
            <button
              className="small"
              disabled={busy !== null}
              title="Save this table as an Excel workbook where you choose"
              onClick={() => void save(index)}
            >
              {busy === `save ${index}` ? 'Saving…' : 'Save as Excel'}
            </button>
            {canChange && (
              <button
                className="small"
                disabled={busy !== null}
                title="This was read as a table but is not one: the page then reads these words as lines. You can show it as a table again."
                onClick={() => void dismiss(index)}
              >
                {busy === `dismiss ${index}` ? 'Dismissing…' : 'Not a table'}
              </button>
            )}
          </div>
        </div>
      ))}
      {applied.length > 0 && (
        <div className="page-table-dismissed">
          <p className="muted small">
            {applied.length === 1
              ? '1 table found on this page was dismissed as not a table.'
              : `${applied.length} tables found on this page were dismissed as not tables.`}{' '}
            The page reads those words as plain lines, in the order they sit on the page; a cell that ran over more than
            one line may come in another order than it did in the table. The plain-text version made when the document
            was read is as it was.
          </p>
          {applied.map((d, i) => (
            <div className="row between" key={d.id}>
              {applied.length > 1 && (
                <span className="muted small">
                  Table of {d.rows} {d.rows === 1 ? 'row' : 'rows'} and {d.columns}{' '}
                  {d.columns === 1 ? 'column' : 'columns'}
                  {d.heading ? `: ${d.heading}` : ''}
                </span>
              )}
              {canChange && (
                <button
                  className="small"
                  ref={i === 0 ? restoreRef : undefined}
                  disabled={busy !== null}
                  aria-label={
                    applied.length > 1
                      ? `Show the table of ${d.rows} rows and ${d.columns} columns${d.heading ? ` (${d.heading})` : ''} as a table again`
                      : undefined
                  }
                  onClick={() => void restore(d.id)}
                >
                  {busy === `restore ${d.id}` ? 'Showing…' : 'Show it as a table again'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {waiting > 0 && (
        <p className="muted small">
          {waiting === 1
            ? '1 table dismissed on this page is left out of its text once the document is read again.'
            : `${waiting} tables dismissed on this page are left out of its text once the document is read again.`}
        </p>
      )}
    </>
  );
}
