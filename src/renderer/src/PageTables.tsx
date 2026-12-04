import { useEffect, useState } from 'react';
import type { PageTable } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { errorText } from './ui';

/**
 * The tables text recognition found on the page being viewed, each as a small grid with a way to copy it as CSV or
 * save it as an Excel workbook. Shown only for a page that has tables. The grids were worked out from where the words
 * sit, so the panel says that once and asks the reader to check them against the page.
 */
export function PageTables(props: {
  ctx: Ctx;
  projectId: string;
  evidenceId: string;
  page: number;
  /** Changes when the document is read again, so the grids are fetched again. */
  readKey: number;
}) {
  const { ctx, projectId, evidenceId, page, readKey } = props;
  const [tables, setTables] = useState<PageTable[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setTables([]);
    api.pageTables(projectId, evidenceId, page).then(
      (found) => current && setTables(found),
      (err) => current && ctx.notify(errorText(err)),
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, evidenceId, page, readKey]);

  if (tables.length === 0) return null;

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

  return (
    <>
      <h2>{tables.length === 1 ? 'Table on this page' : 'Tables on this page'}</h2>
      <p className="muted small">
        {tables.length === 1 ? 'This grid was' : 'These grids were'} worked out from where the words sit on the page.
        Check {tables.length === 1 ? 'it' : 'them'} against the page before relying on a cell.
      </p>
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
          </div>
        </div>
      ))}
    </>
  );
}
