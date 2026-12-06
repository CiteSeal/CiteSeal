import { FilterBox, TabBar } from './TabBar';
import { type CSSProperties, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FACT_DATE_HINT } from '../../shared/chronology';
import {
  answerLabel,
  cellIndex,
  cellKey,
  cellState,
  type CellState,
  KIND_LABEL,
  openToAnswer,
  TABLE_STARTERS,
  type TableStarter,
  tableProgress,
} from '../../shared/reviewTable';
import type {
  EvidenceRecord,
  FileIndex,
  Project,
  ReviewAnswerKind,
  ReviewCell,
  ReviewColumn,
  ReviewColumnInput,
  ReviewRow,
  ReviewTable,
} from '../../shared/types';
import { api, onProjectChanged } from './api';
import type { Ctx } from './App';
import { CitationQuote } from './ProjectFindings';
import { ExportChoices } from './ProjectMenu';
import { useDrawMore, useLiveEffect, useLoader } from './useLoader';
import { memberName } from './derived';
import { standsAlone } from '../../shared/parts';
import {
  ConfirmDialog,
  Busy,
  ConfirmButton,
  count,
  Empty,
  errorText,
  Field,
  fmtDate,
  Icon,
  Loading,
  Modal,
  SealCheck,
} from './ui';
import { Picker } from './Picker';

// The Review tab (review tables): documents as rows, questions as columns, and in each cell one document's answer with the
// passage that gives it. The assistant proposes answers; a person confirms or rejects each one.

const STATE_WORD: Record<CellState, string> = {
  empty: 'Not answered',
  changed: 'Answers an earlier question',
  proposed: 'Proposed',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
};

/** Where a cell is: a question of a table, asked of one file (by the row's key). */
interface At {
  columnId: string;
  rowKey: string;
}

export function ReviewTablesTab({
  ctx,
  project,
  readOnly,
  openDocument,
  ask,
  focus,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number, quote?: string): void;
  ask?: (draft: string) => void;
  /** A table, and a cell of it, to open: from the search box. */
  focus?: { tableId?: string; cell?: { columnId: string; rowKey: string }; n: number } | null;
}) {
  const [tables, reloadTables] = useLoader<ReviewTable[]>(
    project.id,
    () => api.listReviewTables(project.id),
    ctx.notify,
  );
  const [evidence, reloadEvidence] = useLoader<EvidenceRecord[]>(
    project.id,
    () => api.listEvidence(project.id),
    ctx.notify,
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const table = tables?.find((t) => t.id === chosen) ?? tables?.[0] ?? null;
  const [cells, setCells] = useState<ReviewCell[] | null>(null);
  const tableId = table?.id;
  const loadCells = useCallback(async () => {
    if (!tableId) return setCells([]);
    try {
      setCells(await api.listReviewCells(tableId));
    } catch (err) {
      // The table was deleted, here or by a teammate: the list of tables is read again instead of telling of it.
      const still = await api.listReviewTables(project.id).catch(() => null);
      if (still && !still.some((t) => t.id === tableId)) return void reloadTables();
      ctx.notify(errorText(err));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloadTables and project.id do not change what a table's cells are
  }, [tableId]);
  useEffect(() => {
    setCells(null);
    void loadCells();
  }, [loadCells]);
  // A teammate answered or decided a cell and this computer has fetched it: show it without a click.
  useEffect(() => onProjectChanged(project.id, ['project'], () => void loadCells()), [project.id, loadCells]);

  const [setup, setSetup] = useState<'new' | 'edit' | null>(null);
  /** The questions a new table starts from, chosen on the empty tab. */
  const [starter, setStarter] = useState<TableStarter | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** Answers just confirmed: the seal comes down on each, one after another when several were confirmed at once. */
  const [sealed, setSealed] = useState<string[]>([]);
  useEffect(() => {
    if (sealed.length === 0) return;
    const done = setTimeout(() => setSealed([]), SEAL_MS + Math.min(sealed.length, SEAL_CASCADE_MAX) * SEAL_STAGGER_MS);
    return () => clearTimeout(done);
  }, [sealed]);
  const [open, setOpen] = useState<At | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [words, setWords] = useState('');
  const needle = useDeferredValue(words.trim().toLowerCase());
  const [openOnly, setOpenOnly] = useState(false);
  /** Whose rows to show: everyone's (""), the person's own ("me"), nobody's ("none"), or one member's. */
  const [who, setWho] = useState('');
  const meId = ctx.state.workspace.currentMemberId;
  const team = ctx.state.workspace.members.filter((m) => project.memberIds.includes(m.id));
  const memberLabel = (id: string) =>
    id === meId ? 'you' : (team.find((m) => m.id === id)?.name ?? 'a former member');
  /** The answers just confirmed together, for their Undo. */
  const [batch, setBatch] = useState<string[]>([]);
  useEffect(() => {
    setOpen(null);
    setPicked(new Set());
    setBatch([]);
  }, [tableId]);
  // A cell asked for from the search box: its table chosen, nothing hiding its row, and the cell open and in view.
  const sought = useRef<{ tableId?: string; cell?: { columnId: string; rowKey: string } } | null>(null);
  useEffect(() => {
    if (!focus?.tableId) return;
    sought.current = focus;
    setChosen(focus.tableId);
    setWords('');
    setOpenOnly(false);
    setWho('');
  }, [focus]);
  useEffect(() => {
    const s = sought.current;
    if (!s || !table || table.id !== s.tableId) return;
    sought.current = null;
    if (!s.cell) return;
    setOpen(s.cell);
    requestAnimationFrame(() =>
      document
        .querySelector(`tr[data-row="${CSS.escape(s.cell!.rowKey)}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
    );
  }, [table, focus]);

  /** Each file opened so far, by its row key: the newest version opened, which is what clicking its name shows. */
  const opened = useMemo(() => {
    const out = new Map<string, EvidenceRecord>();
    for (const e of evidence ?? []) {
      // A file from an archive is a row of its own; the app's other copies are read through their file.
      if (!standsAlone(e)) continue;
      const key = `${e.sourceId}:${e.fileRef}`;
      const had = out.get(key);
      if (!had || had.acquiredAt < e.acquiredAt) out.set(key, e);
    }
    return out;
  }, [evidence]);
  const openedNow = useRef(opened);
  openedNow.current = opened;
  /** Shows a row's file: the copy on record, or the file itself, opened now (and so put on record) if no one has yet. */
  const openRow = useCallback(
    async (row: ReviewRow) => {
      const rec = openedNow.current.get(row.key);
      if (rec) return openDocument(rec.id);
      try {
        const id = await api.openSourceFile(project.id, row.sourceId, row.fileRef);
        openDocument(id);
        void reloadEvidence();
      } catch (err) {
        ctx.notify(errorText(err));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloadEvidence and notify are not reasons to rebuild the opener
    [project.id],
  );
  const index = useMemo(() => cellIndex(cells ?? []), [cells]);
  const reload = async () => {
    await Promise.all([reloadTables(), loadCells()]);
  };

  // Worked out once per load or filter, not on every click: a large table is thousands of cells.
  const progress = useMemo(() => (table && cells ? tableProgress(table, cells) : null), [table, cells]);
  const rows = useMemo(() => {
    if (!table) return [];
    return table.rows.filter((row) => {
      if (needle && !`${row.name} ${row.path}`.toLowerCase().includes(needle)) return false;
      if (openOnly && !table.columns.some((c) => openToAnswer(cellState(index.get(cellKey(c.id, row.key)), c))))
        return false;
      const given = table.assignments?.[row.key];
      if (who === 'me' && given !== meId) return false;
      if (who === 'none' && given) return false;
      if (who && who !== 'me' && who !== 'none' && given !== who) return false;
      return true;
    });
  }, [table, index, needle, openOnly, who, meId]);
  const proposedShown = useMemo(() => {
    if (!table) return [];
    const out: string[] = [];
    for (const row of rows)
      for (const c of table.columns) {
        const cell = index.get(cellKey(c.id, row.key));
        if (cell && cellState(cell, c) === 'proposed') out.push(cell.id);
      }
    return out;
  }, [table, rows, index]);
  const confirmedIn = useMemo(() => {
    const out = new Map<string, number>();
    if (!table) return out;
    for (const c of table.columns)
      out.set(c.id, table.rows.filter((row) => cellState(index.get(cellKey(c.id, row.key)), c) === 'confirmed').length);
    return out;
  }, [table, index]);

  // Escape puts the open cell away, unless a dialog or a field inside the panel has the key.
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('.modal, .rt-answer-form')) return;
      setOpen(null);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  // A question whose every answer is confirmed carries the seal; one that has just become so has it pressed on.
  const sealedColumns = useMemo(
    () =>
      new Set(
        (table?.columns ?? [])
          .filter((c) => table!.rows.length > 0 && confirmedIn.get(c.id) === table!.rows.length)
          .map((c) => c.id),
      ),
    [table, confirmedIn],
  );
  const columnsBefore = useRef<{ table: string | undefined; ids: Set<string> } | null>(null);
  const [pressedColumns, setPressedColumns] = useState<string[]>([]);
  useEffect(() => {
    if (!cells) return;
    const before = columnsBefore.current;
    columnsBefore.current = { table: tableId, ids: sealedColumns };
    // Columns sealed when the table opens are simply there.
    if (!before || before.table !== tableId) return;
    const fresh = [...sealedColumns].filter((id) => !before.ids.has(id));
    if (fresh.length === 0) return;
    setPressedColumns(fresh);
    const done = setTimeout(() => setPressedColumns([]), 1200);
    return () => clearTimeout(done);
  }, [sealedColumns, tableId, cells]);

  // A long table is drawn as it is scrolled: the first rows at once, more as the end of those drawn comes near.
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  useEffect(() => setLimit(ROWS_AT_ONCE), [tableId, needle, openOnly]);
  const openAt = open ? rows.findIndex((r) => r.key === open.rowKey) : -1;
  const drawn = Math.max(limit, openAt + 1);
  const hasMore = drawn < rows.length;
  // The table is drawn only once its answers are in: its end is watched again then, when it first exists.
  const { scroller, more } = useDrawMore(hasMore, drawn, () => setLimit((n) => n + ROWS_AT_ONCE), cells !== null);

  // Handed to every row; kept the same between renders, so a row is drawn again only when its own cells change.
  const toggleOpen = useCallback(
    (at: At) => setOpen((now) => (now?.columnId === at.columnId && now.rowKey === at.rowKey ? null : at)),
    [],
  );
  const togglePick = useCallback(
    (rowKey: string) =>
      setPicked((now) => {
        const next = new Set(now);
        if (next.has(rowKey)) next.delete(rowKey);
        else next.add(rowKey);
        return next;
      }),
    [],
  );

  if (!tables || !evidence) return <Loading label="Loading the review tables…" />;

  const form = setup && (
    <TableForm
      ctx={ctx}
      project={project}
      table={setup === 'edit' ? table : null}
      cells={setup === 'edit' ? (cells ?? []) : []}
      starter={setup === 'new' ? starter : null}
      onClose={() => setSetup(null)}
      onSaved={(t) => {
        setSetup(null);
        setChosen(t?.id ?? null);
        void reload();
      }}
    />
  );

  if (!table) {
    return (
      <div className="scroll">
        {form}
        <Empty icon="grid" title="Ask the same questions of many documents">
          Each document is a row and each question a column. The assistant answers every cell from that one document,
          quoting the passage, and you confirm each answer.
        </Empty>
        {!readOnly && (
          <div className="rt-starters">
            <p className="rt-starters-head">Start from</p>
            <div className="choices">
              {TABLE_STARTERS.map((st) => (
                <button
                  key={st.id}
                  className="choice"
                  onClick={() => {
                    setStarter(st);
                    setSetup('new');
                  }}
                >
                  <span className="choice-title">{st.name}</span>
                  <span className="choice-text">{st.columns.map((c) => c.label).join(' · ')}</span>
                </button>
              ))}
              <button
                className="choice"
                onClick={() => {
                  setStarter(null);
                  setSetup('new');
                }}
              >
                <span className="choice-title">Your own questions</span>
                <span className="choice-text">A blank table to write the questions for.</span>
              </button>
            </div>
            <p className="muted small">Every question can be changed before the table is made, and after.</p>
          </div>
        )}
      </div>
    );
  }

  if (!cells || !progress) return <Loading label="Loading the answers…" />;
  const filtered = Boolean(needle || openOnly);

  const fill = (only?: ReviewRow[]) => {
    if (!ask) return;
    const chosenRows = only ?? table.rows.filter((r) => picked.has(r.key));
    const named = (list: ReviewRow[]) =>
      list.map((r) => `${r.name} (source_id ${r.sourceId}, file_id ${r.fileRef})`).join('; ');
    ask(
      chosenRows.length > 0
        ? `Fill the review table "${table.name}" (${table.id}) for these documents only: ${named(chosenRows)}. Answer each of its questions from each document, quoting the passage that gives the answer, and mark a question not stated where the document does not answer it.`
        : `Fill the review table "${table.name}" (${table.id}): answer every open cell from its own document, quoting the passage that gives the answer, and mark a question not stated where the document does not answer it. There are ${count(table.rows.length, 'document', 'documents')}; if there are many, hand batches of rows to helpers.`,
    );
  };

  const confirmShown = async () => {
    try {
      await api.setCellsStatus(table.id, proposedShown, 'confirmed');
      setBatch(proposedShown);
      setSealed(proposedShown);
      await loadCells();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };

  const openCell = open ? index.get(cellKey(open.columnId, open.rowKey)) : undefined;
  const openColumn = open ? table.columns.find((c) => c.id === open.columnId) : undefined;
  /** After a decision, the next answer still waiting for one, reading across and then down. */
  const nextProposed = (from: At, among: Map<string, ReviewCell>): At | null => {
    const order = rows.flatMap((row) => table.columns.map((c) => ({ columnId: c.id, rowKey: row.key })));
    const at = order.findIndex((p) => p.columnId === from.columnId && p.rowKey === from.rowKey);
    for (const p of [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))]) {
      const c = among.get(cellKey(p.columnId, p.rowKey));
      if (c && cellState(c, columnById(table, p.columnId)) === 'proposed') return p;
    }
    return null;
  };
  const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.key));
  /** Nothing answered yet: the line above the table says what to do next, so the header's Fill steps back. */
  const allSealed = progress.total > 0 && progress.confirmed === progress.total;
  const firstRun = !readOnly && Boolean(ask) && table.rows.length > 0 && progress.empty === progress.total;
  const sealOrder = new Map(sealed.map((id, i) => [id, i]));

  return (
    <div className={`rt${open ? ' with-panel' : ''}`}>
      {form}
      {exporting && <ExportTable ctx={ctx} table={table} onClose={() => setExporting(false)} />}
      <div className="tab-frame rt-main">
        <TabBar
          lead={
            <>
              <div className="rt-title">
                {tables.length > 1 ? (
                  <Picker
                    className="fit rt-pick"
                    aria-label="Review table"
                    value={table.id}
                    onChange={(v) => setChosen(v)}
                  >
                    {tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Picker>
                ) : (
                  <h2 className="rt-name">{table.name}</h2>
                )}
                {!readOnly && (
                  <button onClick={() => setSetup('edit')}>
                    <Icon name="pencil" size={14} /> Edit…
                  </button>
                )}
              </div>
            </>
          }
          search={
            <FilterBox
              label="Filter the documents"
              placeholder="Filter by document name"
              value={words}
              onChange={setWords}
            />
          }
          facets={
            <>
              <label className="row rt-open-only">
                <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
                <span>Only rows not yet confirmed</span>
              </label>
              {(team.length > 1 || Object.keys(table.assignments ?? {}).length > 0) && (
                <label className="row rt-who">
                  <span className="muted small">Rows</span>
                  <Picker aria-label="Whose rows to show" value={who} onChange={(v) => setWho(v)}>
                    <option value="">Everyone&rsquo;s</option>
                    <option value="me">Given to me</option>
                    <option value="none">Given to nobody</option>
                    {team
                      .filter((m) => m.id !== meId)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          Given to {m.name}
                        </option>
                      ))}
                  </Picker>
                </label>
              )}
            </>
          }
          action={
            !readOnly &&
            ask &&
            (firstRun ? (
              // Nothing answered yet: the next step is to try the questions on a few documents before running them all.
              <>
                {table.rows.length > 3 && (
                  <button
                    className="primary"
                    onClick={() => fill(table.rows.slice(0, 3))}
                    title="Try the questions on a few documents first. Check those answers, change a question if it misses, then fill the rest."
                  >
                    <Icon name="ai" size={14} /> Try on the first 3…
                  </button>
                )}
                <button className={table.rows.length > 3 ? undefined : 'primary'} onClick={() => fill([])}>
                  {table.rows.length > 3 ? `Fill all ${table.rows.length}…` : 'Fill the table…'}
                </button>
              </>
            ) : (
              <button onClick={() => fill()} title="Opens a new session with the request written in, for you to send">
                <Icon name="ai" size={14} />{' '}
                {picked.size > 0 ? `Fill ${count(picked.size, 'row', 'rows')}…` : 'Fill with the assistant…'}
              </button>
            ))
          }
          menuLabel="More for this table"
          menu={[
            !readOnly &&
              proposedShown.length > 0 && {
                label: `Confirm ${count(proposedShown.length, 'proposed answer', 'proposed answers')}…`,
                icon: 'check',
                hint: filtered ? 'The proposed answers the filters show' : 'Every proposed answer in the table',
                onSelect: () => setConfirming(true),
              },
            !readOnly && {
              label: 'New table…',
              icon: 'plus',
              apart: proposedShown.length > 0,
              onSelect: () => {
                setStarter(null);
                setSetup('new');
              },
            },
            { label: 'Export…', icon: 'file', onSelect: () => setExporting(true) },
          ]}
          count={
            <span className={`rt-count${allSealed ? ' rt-all-sealed' : ''}`}>
              {allSealed ? (
                <>
                  <SealCheck size={16} pressed={sealed.length > 0} /> Every answer confirmed:{' '}
                  {count(table.rows.length, 'document', 'documents')},{' '}
                  {count(table.columns.length, 'question', 'questions')}
                </>
              ) : (
                <>
                  {count(table.rows.length, 'document', 'documents')},{' '}
                  {count(table.columns.length, 'question', 'questions')}:{' '}
                  {[
                    progress.confirmed && `${progress.confirmed} confirmed`,
                    progress.proposed && `${progress.proposed} proposed`,
                    progress.rejected && `${progress.rejected} rejected`,
                    progress.changed && `${progress.changed} answering an earlier question`,
                    progress.empty && `${progress.empty} not answered`,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </>
              )}
              {batch.length > 0 && (
                <>
                  {' '}
                  {count(batch.length, 'answer', 'answers')} confirmed just now.{' '}
                  <button
                    className="link"
                    onClick={async () => {
                      if (await ctx.act(() => api.setCellsStatus(table.id, batch, 'proposed'))) {
                        setBatch([]);
                        setSealed([]);
                        void loadCells();
                      }
                    }}
                  >
                    Undo
                  </button>
                </>
              )}
              {picked.size > 0 && (
                <>
                  {' '}
                  {count(picked.size, 'row', 'rows')} chosen.{' '}
                  {!readOnly && (
                    <label className="rt-assign">
                      <span className="sr-only">Give the chosen rows to</span>
                      <Picker
                        value=""
                        onChange={async (v) => {
                          const to = v;
                          if (!to) return;
                          const ok = await ctx.act(() =>
                            api.assignRows(table.id, [...picked], to === 'nobody' ? null : to),
                          );
                          if (ok) {
                            ctx.notify(
                              to === 'nobody'
                                ? `${count(picked.size, 'row', 'rows')} given back to nobody.`
                                : `${count(picked.size, 'row', 'rows')} given to ${memberLabel(to)}.`,
                              'info',
                            );
                            setPicked(new Set());
                            reloadTables();
                          }
                        }}
                      >
                        <option value="">Give to…</option>
                        {team.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id === meId ? `Me (${m.name})` : m.name}
                          </option>
                        ))}
                        <option value="nobody">Nobody</option>
                      </Picker>
                    </label>
                  )}{' '}
                  <button className="link" onClick={() => setPicked(new Set())}>
                    Clear
                  </button>
                </>
              )}
              {(words || openOnly) && (
                <>
                  {' · '}
                  <button
                    className="link"
                    onClick={() => {
                      setWords('');
                      setOpenOnly(false);
                    }}
                  >
                    Clear filters
                  </button>
                </>
              )}
            </span>
          }
          arrange={
            <>
              {progress.empty < progress.total && (
                // Only the marks this table shows are explained.
                <span className="rt-legends muted small">
                  {progress.proposed > 0 && (
                    <span className="rt-legend">
                      <span className="rt-dot proposed" /> proposed
                    </span>
                  )}
                  {progress.confirmed > 0 && (
                    <span className="rt-legend">
                      <SealCheck size={12} /> confirmed
                    </span>
                  )}
                  {progress.rejected > 0 && (
                    <span className="rt-legend">
                      <span className="rt-dot rejected" /> rejected
                    </span>
                  )}
                  {progress.changed > 0 && (
                    <span className="rt-legend">
                      <span className="rt-dot changed" /> answers an earlier wording of the question
                    </span>
                  )}
                </span>
              )}
            </>
          }
        />
        <div className="rt-body">
          {confirming && (
            <ConfirmDialog
              tone="go"
              title={`Confirm ${count(proposedShown.length, 'proposed answer', 'proposed answers')}?`}
              confirm={`Confirm ${count(proposedShown.length, 'answer', 'answers')}`}
              onConfirm={confirmShown}
              onClose={() => setConfirming(false)}
            >
              <p>
                {filtered
                  ? `Every proposed answer the filters show (${proposedShown.length})`
                  : `Every proposed answer in the table (${proposedShown.length})`}{' '}
                will be recorded as confirmed by you, now. The audit log names each one and notes they were confirmed
                together.
              </p>
              <p className="muted">
                Confirm them only if you have read the passages they quote. You can undo this straight afterwards, or
                put any answer back to proposed later on its own.
              </p>
            </ConfirmDialog>
          )}
          {table.rows.length === 0 ? (
            <p className="muted">
              This table has no documents yet. Use Edit… to choose them, or ask the assistant to open the documents and
              add them.
            </p>
          ) : rows.length === 0 ? (
            <div className="filter-none">
              No document matches these filters.{' '}
              <button
                className="link"
                onClick={() => {
                  setWords('');
                  setOpenOnly(false);
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div ref={scroller} className="table-scroll rt-scroll">
              <table className="rt-grid">
                <thead>
                  <tr>
                    <th className="rt-doc-head" scope="col">
                      {!readOnly && (
                        <input
                          type="checkbox"
                          aria-label={allPicked ? 'Choose no rows' : 'Choose every row shown'}
                          checked={allPicked}
                          onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.key)))}
                        />
                      )}
                      Document
                    </th>
                    {table.columns.map((c) => (
                      <th
                        key={c.id}
                        scope="col"
                        title={c.question}
                        className={sealedColumns.has(c.id) ? 'rt-col-sealed' : undefined}
                      >
                        <span className="rt-col-label">
                          {sealedColumns.has(c.id) && <SealCheck size={13} pressed={pressedColumns.includes(c.id)} />}
                          {c.label}
                        </span>
                        <span className="rt-col-meta">
                          {KIND_LABEL[c.kind]}
                          {sealedColumns.has(c.id)
                            ? table.rows.length === 1
                              ? ' · confirmed'
                              : ` · all ${table.rows.length} confirmed`
                            : (confirmedIn.get(c.id) ?? 0) > 0
                              ? ` · ${confirmedIn.get(c.id)} of ${table.rows.length} confirmed`
                              : ''}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, drawn).map((row) => {
                    const rowCells = table.columns.map((c) => index.get(cellKey(c.id, row.key)));
                    // Each cell just confirmed, by when its seal comes down: one after another, across and then down.
                    const delays = rowCells.map((c) => {
                      const at = c ? sealOrder.get(c.id) : undefined;
                      return at === undefined ? null : Math.min(at, SEAL_CASCADE_MAX) * SEAL_STAGGER_MS;
                    });
                    return (
                      <GridRow
                        key={row.key}
                        row={row}
                        columns={table.columns}
                        cells={rowCells}
                        sig={rowSignature(rowCells)}
                        delays={delays}
                        sealKey={delays.join(',')}
                        openColumnId={open?.rowKey === row.key ? open.columnId : null}
                        picked={picked.has(row.key)}
                        assignee={table.assignments?.[row.key] ? memberLabel(table.assignments[row.key]) : undefined}
                        readOnly={readOnly}
                        onOpen={toggleOpen}
                        onPick={togglePick}
                        openFile={openRow}
                      />
                    );
                  })}
                </tbody>
              </table>
              {hasMore && (
                <div ref={more} className="rt-more muted small">
                  {drawn} of {count(rows.length, 'document', 'documents')} shown; more appear as you scroll.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {open && openColumn && (
        <CellPanel
          key={`${open.columnId}|${open.rowKey}`}
          ctx={ctx}
          table={table}
          column={openColumn}
          cell={openCell}
          row={table.rows.find((r) => r.key === open.rowKey)!}
          openFile={openRow}
          readOnly={readOnly}
          openDocument={openDocument}
          onClose={() => setOpen(null)}
          onChanged={async (decided, confirmedId) => {
            if (confirmedId) setSealed([confirmedId]);
            const fresh = await api.listReviewCells(table.id).catch((err: unknown) => {
              ctx.notify(errorText(err));
              return null;
            });
            if (!fresh) return;
            setCells(fresh);
            if (decided) {
              const next = nextProposed(open, cellIndex(fresh));
              if (next) setOpen(next);
            }
          }}
        />
      )}
    </div>
  );
}

/**
 * How long the seal's coming down on a confirmed answer takes, and the stagger between answers confirmed together
 * (the first `SEAL_CASCADE_MAX` of them): the seal's animation and its per-answer delay, which the clean-up must outlast.
 */
const SEAL_MS = 1400;
const SEAL_STAGGER_MS = 45;
const SEAL_CASCADE_MAX = 24;

/** How many rows are drawn at first, and how many more each time the table is scrolled near its end. */
const ROWS_AT_ONCE = 100;

/** What a row shows of its cells, as one string: a row is drawn again only when this, its choice or its open cell changes. */
function rowSignature(cells: (ReviewCell | undefined)[]): string {
  return cells
    .map((c) => (c ? `${c.id}|${c.status}|${c.answer}|${c.notStated ? 1 : 0}|${c.question}|${c.kind}` : ''))
    .join('\u0000');
}

interface GridRowProps {
  row: ReviewRow;
  columns: ReviewColumn[];
  cells: (ReviewCell | undefined)[];
  sig: string;
  /** For each cell just confirmed, when its seal comes down (ms); null for the rest. */
  delays: (number | null)[];
  sealKey: string;
  openColumnId: string | null;
  picked: boolean;
  /** Who the row is given to, as the screen names them ("you", "Ana Diaz"). */
  assignee?: string;
  readOnly: boolean;
  onOpen(at: At): void;
  onPick(rowKey: string): void;
  openFile(row: ReviewRow): void;
}

/** One file's row: its name, and its answer to each question. */
const GridRow = memo(
  function GridRow({
    row,
    columns,
    cells,
    delays,
    openColumnId,
    picked,
    assignee,
    readOnly,
    onOpen,
    onPick,
    openFile,
  }: GridRowProps) {
    return (
      <tr className={picked ? 'picked' : undefined} data-row={row.key}>
        <th scope="row" className="rt-doc">
          {!readOnly && (
            <input
              type="checkbox"
              aria-label={`Choose ${row.name}`}
              checked={picked}
              onChange={() => onPick(row.key)}
            />
          )}
          <span className="rt-doc-text">
            <button className="doc-link" onClick={() => openFile(row)} title={row.path}>
              {row.name}
            </button>
            {folderOf(row.path) !== '/' && <span className="rt-doc-path">{folderOf(row.path)}</span>}
            {assignee && (
              <span className="rt-assignee" title={`Given to ${assignee} to answer and check`}>
                Given to {assignee}
              </span>
            )}
          </span>
        </th>
        {columns.map((c, i) => {
          const cell = cells[i];
          const state = cellState(cell, c);
          const here = openColumnId === c.id;
          const said = cell ? answerLabel(cell) : null;
          const delay = delays[i];
          return (
            <td
              key={c.id}
              className={`rt-cell is-${state}${here ? ' is-open' : ''}${delay !== null && state === 'confirmed' ? ' just-sealed' : ''}`}
              style={delay ? ({ '--seal-delay': `${delay}ms` } as CSSProperties) : undefined}
            >
              <button
                className="rt-answer"
                aria-label={`${c.label}, ${row.name}: ${said ?? 'no answer'}. ${STATE_WORD[state]}.`}
                aria-pressed={here}
                onClick={() => onOpen({ columnId: c.id, rowKey: row.key })}
              >
                <span className="rt-mark" aria-hidden="true">
                  {state === 'confirmed' ? (
                    <SealCheck size={14} pressed={delay !== null} />
                  ) : (
                    <span className={`rt-dot ${state}`} />
                  )}
                </span>
                <span className={`rt-text${cell?.notStated ? ' not-stated' : ''}`}>{said ?? '—'}</span>
              </button>
            </td>
          );
        })}
      </tr>
    );
  },
  (a, b) =>
    a.sig === b.sig &&
    a.sealKey === b.sealKey &&
    a.openColumnId === b.openColumnId &&
    a.picked === b.picked &&
    a.assignee === b.assignee &&
    a.row === b.row &&
    a.columns === b.columns &&
    a.readOnly === b.readOnly &&
    a.openFile === b.openFile,
);

/** The folder a file is in, within the project's folder: "/" at its top. */
function folderOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), 0)) || '/';
}

function columnById(table: ReviewTable, id: string): ReviewColumn {
  return table.columns.find((c) => c.id === id)!;
}

/** One cell open beside the table: the question, the answer, the passages behind it, and the decision. */
function CellPanel({
  ctx,
  table,
  column,
  cell,
  row,
  openFile,
  readOnly,
  openDocument,
  onClose,
  onChanged,
}: {
  ctx: Ctx;
  table: ReviewTable;
  column: ReviewColumn;
  cell: ReviewCell | undefined;
  row: ReviewRow;
  openFile(row: ReviewRow): void;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number, quote?: string): void;
  onClose(): void;
  /** `decided`: a status was set, so the next proposed answer can be opened; `confirmedId` when it was confirmed. */
  onChanged(decided: boolean, confirmedId?: string): Promise<void>;
}) {
  const state = cellState(cell, column);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = memberName(ctx.state.workspace);
  const decide = async (status: ReviewCell['status']) => {
    if (!cell) return;
    setBusy(true);
    try {
      await api.setCellsStatus(table.id, [cell.id], status);
      await onChanged(status !== 'proposed', status === 'confirmed' ? cell.id : undefined);
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <aside className="rt-panel" aria-label={`${column.label}: ${row.name}`}>
      <header className="rt-panel-head">
        <div>
          <h3>{column.label}</h3>
          <p className="muted small">{column.question}</p>
        </div>
        <button className="ghost icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="rt-panel-body stack">
        <div className="row">
          <button className="doc-link" onClick={() => openFile(row)} title={row.path}>
            {row.name}
          </button>
          <span className="grow" />
          <span className={`badge status-${state === 'changed' || state === 'empty' ? 'none' : state}`}>
            {STATE_WORD[state].toLowerCase()}
          </span>
        </div>
        {state === 'changed' && cell && (
          <div className="banner">
            This answers the question as it was asked before: “{cell.question}”. Ask the assistant again, or write the
            answer yourself.
          </div>
        )}
        {cell && !writing && (
          <>
            <div className={`rt-panel-answer${cell.notStated ? ' not-stated' : ''}`}>
              {cell.notStated ? 'The document does not say.' : answerLabel(cell)}
            </div>
            {cell.citations.map((c, i) => (
              <CitationQuote key={i} c={c} openDocument={openDocument} />
            ))}
            {cell.citations.length === 0 && !cell.notStated && (
              <p className="muted small">No passage is quoted for this answer.</p>
            )}
            <p className="muted small">
              {cell.author ? `Written by ${name(cell.author)}` : `Proposed by ${cell.proposedBy}`} on{' '}
              {fmtDate(cell.createdAt)}
              {cell.edited &&
                cell.edited.at !== cell.createdAt &&
                `, changed by ${name(cell.edited.by)} on ${fmtDate(cell.edited.at)}`}
              {cell.reviewedBy && `; ${cell.status} by ${name(cell.reviewedBy)} on ${fmtDate(cell.reviewedAt)}`}.
            </p>
          </>
        )}
        {!cell && !writing && (
          <p className="muted">
            No answer yet. Fill the table with the assistant, or write the answer yourself from the document.
          </p>
        )}
        {writing ? (
          <AnswerForm
            ctx={ctx}
            table={table}
            column={column}
            rowKey={row.key}
            cell={state === 'changed' ? undefined : cell}
            onClose={() => setWriting(false)}
            onSaved={async () => {
              setWriting(false);
              await onChanged(false);
            }}
          />
        ) : (
          !readOnly && (
            <div className="row wrap">
              {/* In the order a fact's and a person's buttons take: change it, reopen, reject, confirm. */}
              <button disabled={busy} onClick={() => setWriting(true)}>
                <Icon name="pencil" size={14} /> {cell ? 'Write the answer' : 'Answer it yourself'}
              </button>
              {cell && (state === 'confirmed' || state === 'rejected') && (
                <button disabled={busy} onClick={() => void decide('proposed')}>
                  Reopen
                </button>
              )}
              {cell && state !== 'rejected' && (
                <button disabled={busy} onClick={() => void decide('rejected')}>
                  Reject
                </button>
              )}
              {cell && state !== 'changed' && state !== 'confirmed' && (
                <button className="primary" disabled={busy} onClick={() => void decide('confirmed')}>
                  <Icon name="check" size={14} /> Confirm
                </button>
              )}
            </div>
          )
        )}
      </div>
    </aside>
  );
}

/** A person's own answer: in the question's form, with a passage of the document that is checked before it is kept. */
function AnswerForm({
  ctx,
  table,
  column,
  rowKey,
  cell,
  onClose,
  onSaved,
}: {
  ctx: Ctx;
  table: ReviewTable;
  column: ReviewColumn;
  rowKey: string;
  /** The answer there now, to the question as it is asked now. */
  cell: ReviewCell | undefined;
  onClose(): void;
  onSaved(): Promise<void>;
}) {
  const [answer, setAnswer] = useState(cell && !cell.notStated ? cell.answer : column.kind === 'yes-no' ? 'Yes' : '');
  const [notStated, setNotStated] = useState(Boolean(cell?.notStated));
  const [page, setPage] = useState('1');
  const [quote, setQuote] = useState('');
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.answerCell(table.id, column.id, rowKey, {
        answer,
        notStated,
        citations: quote.trim() ? [{ page: Math.max(1, Number(page) || 1), quote: quote.trim() }] : [],
        dropQuotes: !keep,
      });
      await onSaved();
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="stack rt-answer-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="check">
        <input type="checkbox" checked={notStated} onChange={(e) => setNotStated(e.target.checked)} />
        <span>
          <span>The document does not say</span>
        </span>
      </label>
      {!notStated && (
        <Field
          label="Answer"
          hint={
            column.kind === 'date'
              ? FACT_DATE_HINT
              : column.kind === 'number'
                ? 'Digits alone, such as 125000 or 2.5.'
                : undefined
          }
        >
          {column.kind === 'yes-no' ? (
            <Picker value={answer} onChange={(v) => setAnswer(v)}>
              <option>Yes</option>
              <option>No</option>
            </Picker>
          ) : column.kind === 'text' ? (
            <textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} autoFocus />
          ) : (
            <input
              value={answer}
              inputMode={column.kind === 'number' ? 'decimal' : undefined}
              onChange={(e) => setAnswer(e.target.value)}
              autoFocus
            />
          )}
        </Field>
      )}
      <Field
        label="Passage that gives the answer"
        hint="Copy the words exactly as they are in this document. They are checked against the page before the answer is kept."
      >
        <div className="row rt-quote-row">
          <input
            className="rt-page"
            aria-label="Page"
            inputMode="numeric"
            value={page}
            onChange={(e) => setPage(e.target.value.replace(/\D/g, ''))}
          />
          <textarea rows={3} aria-label="Quoted words" value={quote} onChange={(e) => setQuote(e.target.value)} />
        </div>
      </Field>
      {cell && cell.citations.length > 0 && (
        <label className="check">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <span>
            <span>Keep the {count(cell.citations.length, 'passage', 'passages')} already quoted</span>
          </span>
        </label>
      )}
      <p className="muted small">Your answer is kept as confirmed in your name.</p>
      <div className="row end">
        <button type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button className="primary" type="submit" disabled={busy}>
          <Busy on={busy} label="Checking…">
            Save answer
          </Busy>
        </button>
      </div>
    </form>
  );
}

interface ColumnDraft extends ReviewColumnInput {
  /** Kept on screen only, so a new question has a key before it has an id. */
  key: string;
}

let drafted = 0;
const blankColumn = (): ColumnDraft => ({ key: `new-${++drafted}`, label: '', question: '', kind: 'text' });

/** Setting up a table, or changing one: its name, its questions, and the documents to ask them of. */
function TableForm({
  ctx,
  project,
  table,
  cells,
  starter,
  onClose,
  onSaved,
}: {
  ctx: Ctx;
  project: Project;
  table: ReviewTable | null;
  cells: ReviewCell[];
  /** For a new table: the questions it starts from. */
  starter?: TableStarter | null;
  onClose(): void;
  /** The table saved, or null when it was deleted. */
  onSaved(table: ReviewTable | null): void;
}) {
  const [name, setName] = useState(table?.name ?? starter?.name ?? '');
  const [columns, setColumns] = useState<ColumnDraft[]>(
    table
      ? table.columns.map((c) => ({ ...c, key: c.id }))
      : starter
        ? starter.columns.map((c) => ({ ...blankColumn(), ...c }))
        : [blankColumn()],
  );
  const [rows, setRows] = useState<Set<string>>(new Set(table?.rows.map((r) => r.key) ?? []));
  const [filter, setFilter] = useState('');
  const needle = useDeferredValue(filter.trim().toLowerCase());
  const [busy, setBusy] = useState(false);
  // Every file in the project's folders, as the Files tab lists them, listed again when a folder is added or taken out.
  const [index, setIndex] = useState<FileIndex | null>(null);
  useLiveEffect(
    (live) => {
      const load = () =>
        api
          .listFileIndex(project.id)
          .then((found) => live() && setIndex(found))
          .catch((err: unknown) => live() && ctx.notify(errorText(err)));
      void load();
      const stop = onProjectChanged(project.id, ['files', 'project'], () => void load());
      return stop;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per project; the notifier is not a reason to load again
    [project.id],
  );
  /** The files to choose from, by folder and name; and the table's rows that are no longer in the folders. */
  const listed = useMemo(() => {
    const out = new Map<string, ReviewRow & { gone?: boolean }>();
    for (const f of [...(index?.files ?? []), ...(index?.others ?? [])]) {
      // The app's own copies (OCR text, transcripts) are read through the file they were made from.
      if (/(^|\/)_CiteSeal\//.test(f.path)) continue;
      out.set(f.key, { key: f.key, sourceId: f.sourceId, fileRef: f.fileRef, name: f.name, path: f.path });
    }
    // The files unpacked from the archives read so far, each a row of its own, listed under its archive as a folder.
    for (const d of index?.derived ?? []) {
      const r = d.record;
      if (r.derivedFrom?.method !== 'archive-entry') continue;
      const key = `${r.sourceId}:${r.fileRef}`;
      out.set(key, { key, sourceId: r.sourceId, fileRef: r.fileRef, name: r.name, path: r.path });
    }
    if (index) for (const r of table?.rows ?? []) if (!out.has(r.key)) out.set(r.key, { ...r, gone: true });
    // In the order the list shows them, which is the order the table's rows take: the files at the top of the
    // project's folder first, then each folder inside it.
    const place = (r: ReviewRow) => (folderOf(r.path) === '/' ? '' : folderOf(r.path));
    return [...out.values()].sort((a, b) => place(a).localeCompare(place(b)) || a.name.localeCompare(b.name));
  }, [index, table]);
  const shown = useMemo(
    () => listed.filter((r) => !needle || `${r.name} ${r.path}`.toLowerCase().includes(needle)),
    [listed, needle],
  );
  /** A group that is an archive's files, not a folder's: named as the archive is, without the folder's slash. */
  const isArchive = (folder: string) => /\.zip$/i.test(folder);
  /** The files shown, under the folder each is in. */
  const folders = useMemo(() => {
    const out = new Map<string, (ReviewRow & { gone?: boolean })[]>();
    for (const r of shown) {
      const folder = folderOf(r.path);
      out.set(folder, [...(out.get(folder) ?? []), r]);
    }
    // Files at the top of a folder first, then each folder in it, in order.
    return [...out].sort(([a], [b]) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
  }, [shown]);
  const toggleAll = (keys: string[], on: boolean) => {
    const next = new Set(rows);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    setRows(next);
  };
  const change = (key: string, patch: Partial<ColumnDraft>) =>
    setColumns(columns.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const move = (at: number, by: -1 | 1) => {
    const next = [...columns];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    setColumns(next);
  };

  // What saving would take away: answers to questions taken out, and answers of documents taken out.
  const keptColumns = new Set(columns.map((c) => c.id).filter(Boolean));
  const lost = cells.filter((c) => !keptColumns.has(c.columnId) || !rows.has(c.rowKey)).length;
  const reworded = table
    ? columns.filter((c) => {
        const was = table.columns.find((x) => x.id === c.id);
        return was && (was.question !== c.question.replace(/[ \t]+/g, ' ').trim() || was.kind !== c.kind);
      }).length
    : 0;

  const save = async () => {
    setBusy(true);
    const input = {
      name,
      columns: columns.map(({ key: _key, ...c }) => c),
      // The order the files are listed in here.
      rows: listed.filter((r) => rows.has(r.key)).map((r) => r.key),
    };
    try {
      const saved = table
        ? await api.editReviewTable(table.id, {
            ...input,
            // Rows already in the table keep their place; new ones go at the end.
            rows: [
              ...table.rows.filter((r) => rows.has(r.key)).map((r) => r.key),
              ...input.rows.filter((k) => !table.rows.some((r) => r.key === k)),
            ],
          })
        : await api.createReviewTable(project.id, input);
      onSaved(saved);
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={table ? 'Edit the review table' : 'New review table'} onClose={() => !busy && onClose()} wide>
      <form
        className="stack rt-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Leases" />
        </Field>
        <fieldset className="rt-questions">
          <legend>Questions</legend>
          <p className="muted small">Each question becomes a column. Ask it as you would ask a colleague.</p>
          {columns.map((c, i) => (
            <div key={c.key} className="rt-question card">
              <div className="row">
                <input
                  aria-label={`Heading of question ${i + 1}`}
                  placeholder="Heading, such as Term"
                  value={c.label}
                  onChange={(e) => change(c.key, { label: e.target.value })}
                />
                <Picker
                  className="fit"
                  aria-label={`Form of the answer to question ${i + 1}`}
                  value={c.kind}
                  onChange={(v) => change(c.key, { kind: v as ReviewAnswerKind })}
                >
                  {(Object.keys(KIND_LABEL) as ReviewAnswerKind[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </Picker>
                <button
                  type="button"
                  className="ghost icon-btn"
                  aria-label={`Move question ${i + 1} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="ghost icon-btn"
                  aria-label={`Move question ${i + 1} down`}
                  disabled={i === columns.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="ghost icon-btn"
                  aria-label={`Take out question ${i + 1}`}
                  disabled={columns.length === 1}
                  onClick={() => setColumns(columns.filter((x) => x.key !== c.key))}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
              <input
                aria-label={`Question ${i + 1}`}
                placeholder="The question, such as: When does the lease end?"
                value={c.question}
                onChange={(e) => change(c.key, { question: e.target.value })}
              />
            </div>
          ))}
          <div>
            <button type="button" onClick={() => setColumns([...columns, blankColumn()])}>
              <Icon name="plus" size={14} /> Add a question
            </button>
          </div>
        </fieldset>
        <fieldset className="rt-docs">
          <legend>Documents ({rows.size} chosen)</legend>
          <p className="muted small">
            Every file in the project's folders. Tick a folder to choose all of its files; nothing is opened until it is
            answered.
          </p>
          <div className="row">
            <div className="filter-search">
              <Icon name="search" />
              <input
                type="search"
                aria-label="Filter the documents"
                placeholder="Filter by name or folder"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
            <button
              type="button"
              disabled={shown.length === 0}
              onClick={() =>
                toggleAll(
                  shown.filter((r) => !r.gone).map((r) => r.key),
                  true,
                )
              }
            >
              Choose all shown
            </button>
            <button
              type="button"
              disabled={!shown.some((r) => rows.has(r.key))}
              onClick={() =>
                toggleAll(
                  shown.map((r) => r.key),
                  false,
                )
              }
            >
              Clear shown
            </button>
          </div>
          {!index ? (
            <Loading compact label="Listing the files in the project's folders…" />
          ) : (
            <ul className="rt-doc-list">
              {folders.map(([folder, files]) => {
                const keys = files.filter((r) => !r.gone).map((r) => r.key);
                const on = keys.filter((k) => rows.has(k)).length;
                return (
                  <li key={folder} className="rt-folder">
                    <label className="row rt-folder-head">
                      <input
                        type="checkbox"
                        aria-label={
                          isArchive(folder)
                            ? `Choose every file in the archive ${folder.replace(/^\//, '')}`
                            : `Choose every file in ${folder}`
                        }
                        checked={keys.length > 0 && on === keys.length}
                        ref={(el) => {
                          if (el) el.indeterminate = on > 0 && on < keys.length;
                        }}
                        disabled={keys.length === 0}
                        onChange={() => toggleAll(keys, on < keys.length)}
                      />
                      <Icon name="folder" size={14} />
                      <span className="rt-folder-name">
                        {folder === '/' ? 'Top of the folder' : isArchive(folder) ? folder.replace(/^\//, '') : folder}
                      </span>
                      <span className="muted small">
                        {isArchive(folder) && 'ZIP archive · '}
                        {on > 0 ? `${on} of ${files.length}` : count(files.length, 'file', 'files')}
                      </span>
                    </label>
                    <ul>
                      {files.map((r) => (
                        <li key={r.key}>
                          <label className="row">
                            <input
                              type="checkbox"
                              checked={rows.has(r.key)}
                              onChange={() => toggleAll([r.key], !rows.has(r.key))}
                            />
                            <span className="rt-doc-text">
                              <span>{r.name}</span>
                              {r.gone && (
                                <span className="rt-doc-path">
                                  No longer in the project's folders. Its answers stay until you take it out.
                                </span>
                              )}
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
              {listed.length === 0 && (
                <li className="muted">The project's folders have no files yet. Add a folder on the Sources tab.</li>
              )}
              {listed.length > 0 && shown.length === 0 && <li className="muted">No file matches.</li>}
            </ul>
          )}
          {index && index.unreachable.length > 0 && (
            <p className="muted small">
              Not listed, because this computer cannot reach them now: {index.unreachable.join(', ')}.
            </p>
          )}
          {index?.truncated && (
            <p className="muted small">
              The folders hold more files than can be listed at once; only the first 5,000 are shown.
            </p>
          )}
        </fieldset>
        {(lost > 0 || reworded > 0) && (
          <div className="banner" role="status">
            {lost > 0 &&
              `${count(lost, 'answer', 'answers')} of the questions or documents taken out will be deleted. `}
            {reworded > 0 &&
              `${count(reworded, 'question is', 'questions are')} asked differently: their answers stay, marked as answers to the earlier question, until answered again.`}
          </div>
        )}
        <div className="row">
          {table && (
            <ConfirmButton
              className="danger-text"
              label="Delete table…"
              title={`Delete “${table.name}”?`}
              confirm="Delete table"
              onConfirm={async () => {
                if (await ctx.act(() => api.deleteReviewTable(table.id))) onSaved(null);
              }}
            >
              The table and its {count(cells.length, 'answer', 'answers')} are deleted for everyone on the project. The
              audit log keeps every answer that was given. The documents are not touched.
            </ConfirmButton>
          )}
          <span className="grow" />
          <button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={busy}>
            {table ? 'Save changes' : 'Create table'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ExportTable({ ctx, table, onClose }: { ctx: Ctx; table: ReviewTable; onClose(): void }) {
  return (
    <ExportChoices<'xlsx' | 'csv'>
      ctx={ctx}
      title="Export the review table"
      choices={[
        {
          format: 'xlsx',
          title: 'Excel workbook',
          busyTitle: 'Saving…',
          text:
            "The table as it is shown, with each answer's status; every quotation with its page, fingerprint and " +
            'who answered and confirmed it; and the questions as they were asked.',
          saved: 'Workbook saved',
        },
        {
          format: 'csv',
          title: 'CSV',
          busyTitle: 'Saving…',
          text: 'The table alone: one document a row, each answer beside its status.',
          saved: 'Spreadsheet saved',
        },
      ]}
      save={(format) => api.exportReviewTable(table.id, format)}
      note="Neither file includes the documents. Each export is noted in the audit log with its fingerprint."
      onClose={onClose}
    />
  );
}
