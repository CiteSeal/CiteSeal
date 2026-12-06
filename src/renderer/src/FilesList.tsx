import { createPortal } from 'react-dom';
import type { BarSlots } from './TabBar';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { FileIndex, FileNote, Project } from '../../shared/types';
import { api } from './api';
import { derivedKind } from './derived';
import { canDeleteCopy, copyNoun, DeleteCopy } from './DeleteCopy';
import { activeAdvanced, type Either, type Filters, NO_FILTERS, passes, tally, toggle } from './fileFilters';
import type { Ctx } from './App';
import { SEARCH_FROM } from './Picker';
import { count, Icon, fmtSize, Segmented, useSort } from './ui';
import { sayDate, type FilesProps, reveal, FileName } from './filesShared';

// The Files tab's list: every file with its labels, and the filters that narrow it.

function Choice({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: Either;
  options: [Either, string][];
  onChange(v: Either): void;
}) {
  return (
    <Segmented
      label={name === 'dated' ? 'Date' : name === 'labeled' ? 'Labeled' : 'Tags'}
      options={options}
      value={value}
      onChange={onChange}
    />
  );
}

/**
 * A written date to type in. Empty, it shows a quiet dash like the category beside it; the form a date takes shows only
 * while it is pointed at or being typed in, so a column of empty dates does not read as a column of broken ones.
 */
function DateCell({ value, label, onSave }: { value: string; label: string; onSave(value: string): void }) {
  const [hint, setHint] = useState(false);
  return (
    <input
      className="cell date"
      defaultValue={value}
      placeholder={hint ? 'YYYY-MM-DD' : '—'}
      aria-label={label}
      onMouseEnter={() => setHint(true)}
      onMouseLeave={(e) => setHint(document.activeElement === e.currentTarget)}
      onFocus={() => setHint(true)}
      onBlur={(e) => {
        setHint(false);
        if (e.target.value.trim() !== value) onSave(e.target.value);
      }}
    />
  );
}

/** The tags as a list of checkboxes behind one button, so a project with many tags keeps a short filter row. */
function TagPicker({
  tags,
  chosen,
  every,
  onChange,
}: {
  tags: [string, number][];
  chosen: string[];
  every: boolean;
  onChange(chosen: string[], every: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('.tag-pop input')?.focus();
    const outside = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  const q = find.trim().toLowerCase();
  const listed = tags.filter(([t]) => !q || t.toLowerCase().includes(q));
  const label = chosen.length === 0 ? 'Tags' : chosen.length === 1 ? chosen[0] : `${chosen.length} tags`;
  return (
    <div
      className="tag-picker"
      ref={wrap}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        className={`filter-toggle${chosen.length ? ' set' : ''}${open ? ' open' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        disabled={tags.length === 0}
        title={tags.length === 0 ? 'No file has a tag yet' : undefined}
      >
        <Icon name="hash" /> <span className="tag-picker-label">{label}</span> <Icon name="down" size={14} />
      </button>
      {open && (
        <div className="tag-pop" role="dialog" aria-label="Filter by tag">
          {tags.length > SEARCH_FROM && (
            <input
              type="search"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="Find a tag"
              aria-label="Find a tag"
            />
          )}
          <Segmented
            full
            label="Show files with"
            options={[
              ['any', 'Any of these'],
              ['all', 'All of these'],
            ]}
            value={every ? 'all' : 'any'}
            onChange={(v) => onChange(chosen, v === 'all')}
          />
          <div className="tag-list">
            {listed.length === 0 && <div className="muted small tag-none">No tag has that in its name.</div>}
            {listed.map(([t, n]) => (
              <label key={t} className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(t)}
                  onChange={() => onChange(toggle(chosen, t), every)}
                />
                <span title={t}>{t}</span>
                <span className="check-n">{n}</span>
              </label>
            ))}
          </div>
          <div className="tag-foot">
            <span className="muted small">{chosen.length ? `${chosen.length} chosen` : 'None chosen'}</span>
            {chosen.length > 0 && (
              <button className="link" onClick={() => onChange([], every)}>
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** A path that may break after each slash, so a narrow column breaks it between folders, not inside a name. */
function PathText({ path }: { path: string }) {
  return path.split('/').map((part, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          /<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));
}

export function FileList({
  ctx,
  project,
  files,
  readOnly,
  reload,
  slots,
}: {
  ctx: Ctx;
  project: Project;
  files: FilesProps;
  readOnly: boolean;
  reload(): void;
  /** The places on the Files tab's bar where the list's filter, count and filter panel go. */
  slots: BarSlots;
}) {
  const { index } = files;
  const [filter, setFilter] = useState('');
  const save = async (note: FileNote, patch: Parameters<typeof api.saveFileNote>[2]) => {
    if (await ctx.act(() => api.saveFileNote(project.id, note.key, patch))) reload();
  };
  const [more, setMore] = useState<Filters>(NO_FILTERS);
  const [advanced, setAdvanced] = useState(false);
  /** The tag just pressed onto a file, or the one it already had, shown for a moment: "<file key>|<tag>". */
  const [stamped, setStamped] = useState<string | null>(null);
  const stamp = (key: string) => {
    setStamped(null);
    requestAnimationFrame(() => setStamped(key));
    setTimeout(() => setStamped((k) => (k === key ? null : k)), 900);
  };
  /** Add what was typed: several tags at once when separated by commas; one the file already has is pointed out, not repeated. */
  const addTags = (f: FileNote, typed: string) => {
    const wanted = typed
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const have = new Map(f.tags.map((t) => [t.toLowerCase(), t]));
    const added = [...new Set(wanted.filter((t) => !have.has(t.toLowerCase())))];
    const already = wanted.map((t) => have.get(t.toLowerCase())).find(Boolean);
    if (added.length) {
      void save(f, { tags: [...f.tags, ...added] });
      stamp(`${f.key}|${added.at(-1)}`);
    } else if (already) {
      stamp(`${f.key}|${already}`);
    }
  };
  const tags = useMemo(() => tally(index.files.flatMap((f) => f.tags)), [index]);
  const categoryCounts = useMemo(() => tally(index.files.map((f) => f.category).filter(Boolean) as string[]), [index]);
  const categories = categoryCounts.map(([c]) => c);
  const needle = filter.trim().toLowerCase();
  const advancedOn = activeAdvanced(more);
  const narrowed = more.tags.length > 0 || advancedOn > 0;
  // Arriving from the graph: show that file's line.
  const rows = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (files.target)
      reveal([...(rows.current?.children ?? [])].find((r) => (r as HTMLElement).dataset.key === files.target));
  }, [files.target]);
  const sort = useSort<FileNote>(
    {
      file: (f) => f.title || f.name,
      category: (f) => f.category,
      tags: (f) => [...f.tags].sort().join(' '),
      written: (f) => f.authoredAt,
      size: (f) => f.size,
    },
    // The widths the columns are dragged to are kept for this project, on this computer.
    `citeseal:columns:files:${project.id}`,
  );
  const all = useMemo(() => [...index.files, ...index.others], [index]);
  const matches = (f: FileNote) =>
    !needle ||
    f.path.toLowerCase().includes(needle) ||
    (f.title ?? '').toLowerCase().includes(needle) ||
    f.category === needle ||
    f.tags.includes(needle);
  const shown = sort.sorted(
    all.filter(
      (f) =>
        passes(f, more) &&
        (matches(f) ||
          index.derived.some((d) => d.parentKey === f.key && d.record.name.toLowerCase().includes(needle))),
    ),
  );
  const clearAll = () => {
    setFilter('');
    setMore(NO_FILTERS);
  };
  /** What the app made from each file, listed under it as on the Evidence tab. */
  const madeFrom = useMemo(() => {
    const map = new Map<string, FileIndex['derived']>();
    for (const d of index.derived) if (d.parentKey) map.set(d.parentKey, [...(map.get(d.parentKey) ?? []), d]);
    return map;
  }, [index]);
  const listedKeys = new Set(all.map((f) => f.key));
  /**
   * Plain-text copies the app found of other listed files (same name, words that agree): each is listed under its
   * original rather than as a file of its own, and counted apart. A copy whose original is filtered out stays listed.
   */
  const copyOf = useMemo(() => {
    const keys = new Set([...index.files, ...index.others].map((f) => f.key));
    return new Map(
      (index.textCopies ?? []).filter((c) => keys.has(c.copy) && keys.has(c.of)).map((c) => [c.copy, c] as const),
    );
  }, [index]);
  const shownKeys = new Set(shown.map((f) => f.key));
  const copiesUnder = useMemo(() => {
    const map = new Map<string, FileNote[]>();
    for (const f of all) {
      const c = copyOf.get(f.key);
      if (c) map.set(c.of, [...(map.get(c.of) ?? []), f]);
    }
    return map;
  }, [all, copyOf]);
  const nameOf = (key: string) => all.find((f) => f.key === key)?.name ?? 'another file';
  const topLevel = shown.filter((f) => !shownKeys.has(copyOf.get(f.key)?.of ?? ''));
  /** "117 files · 119 text copies", or "236 files" when no copy was found. */
  const tallied = copyOf.size
    ? `${count(all.length - copyOf.size, 'file', 'files')} · ${count(copyOf.size, 'text copy', 'text copies')}`
    : count(all.length, 'file', 'files');
  const loose = narrowed
    ? []
    : index.derived.filter(
        (d) =>
          (!d.parentKey || !listedKeys.has(d.parentKey)) &&
          (!needle || d.record.name.toLowerCase().includes(needle) || d.parentName.toLowerCase().includes(needle)),
      );
  const derivedRow = (d: FileIndex['derived'][number]) => (
    <tr key={d.record.id} className="derived-row">
      <td className="derived">
        <div>
          {d.parentKey && listedKeys.has(d.parentKey) && '↳ '}
          <button className="doc-link" title="Open" onClick={() => files.openRecord(d.record.id)}>
            {d.record.name}
          </button>
          {!readOnly && canDeleteCopy(d.record) && (
            <DeleteCopy
              ctx={ctx}
              project={project}
              record={d.record}
              className="icon-btn ghost small-icon row-delete"
              label={<Icon name="trash" size={14} />}
              ariaLabel={`Delete ${d.record.name}`}
              hint={`Delete this ${copyNoun(d.record)}`}
              onDeleted={reload}
            />
          )}
        </div>
        <div className="muted small">
          {derivedKind(d.record)} · {fmtSize(d.record.size)}
          {d.basedOn
            ? ` · based on ${d.basedOn.slice(0, 5).join(', ')}${d.basedOn.length > 5 ? ` and ${d.basedOn.length - 5} more` : ''}`
            : !d.parentKey || !listedKeys.has(d.parentKey)
              ? ` · made from ${d.parentName}`
              : ''}
        </div>
      </td>
      <td className="muted small" colSpan={4}>
        {d.basedOn
          ? 'Written by the assistant and saved by the app.'
          : d.record.derivedFrom?.method === 'split-pdf'
            ? 'A document of its own, split from the file. It has its own labels and links.'
            : d.record.derivedFrom?.method === 'archive-entry'
              ? 'A document of its own, unpacked from the archive. It has its own labels and links.'
              : 'Made by the app. Labels belong to the file it was made from.'}
        <div className="row derived-actions">
          {d.record.savedTo && (
            <button
              className="small"
              title={d.record.savedTo}
              onClick={() => void ctx.act(() => api.showSavedFile(d.record.id))}
            >
              Show in folder
            </button>
          )}
          <button
            className="small"
            title="Save a copy of this file where you choose"
            onClick={() =>
              void ctx.act(async () => {
                const file = await api.saveCopyOf(project.id, d.record.id);
                if (file) ctx.notify(`Saved a copy as ${file.split(/[\\/]/).pop()}.`, 'info');
              })
            }
          >
            Save a copy…
          </button>
        </div>
      </td>
    </tr>
  );
  /** A file's line, with what the app made from it under it; a text copy's line says what it is a copy of. */
  const fileRow = (f: FileNote) => {
    const copy = copyOf.get(f.key);
    const nested = copy !== undefined && shownKeys.has(copy.of);
    return [
      <tr
        key={f.key}
        data-key={f.key}
        className={[f.updatedAt ? '' : 'unlabelled', nested ? 'derived-row' : ''].filter(Boolean).join(' ')}
      >
        <td className={nested ? 'derived' : undefined}>
          {nested && '↳ '}
          <FileName f={f} files={files} />
          <div className="muted small file-path">
            {copy &&
              `Text copy of ${nameOf(copy.of)} · same name; its text matches (${Math.round(copy.alike * 100)}% alike) · `}
            <PathText path={f.path} />
          </div>
        </td>
        <td>
          {readOnly ? (
            (f.category ?? '—')
          ) : (
            <input
              className="cell"
              defaultValue={f.category ?? ''}
              placeholder="—"
              list="file-categories"
              aria-label={`Category of ${f.name}`}
              onBlur={(e) =>
                e.target.value.trim().toLowerCase() !== (f.category ?? '') && void save(f, { category: e.target.value })
              }
            />
          )}
        </td>
        <td>
          <div className="tag-cell">
            {f.tags.map((t) => (
              <span key={t} className={`chip${stamped === `${f.key}|${t}` ? ' stamped' : ''}`}>
                {t}
                {!readOnly && (
                  <button
                    className="chip-x"
                    aria-label={`Remove tag ${t} from ${f.name}`}
                    onClick={() => void save(f, { tags: f.tags.filter((x) => x !== t) })}
                  >
                    <Icon name="close" size={11} />
                  </button>
                )}
              </span>
            ))}
            {!readOnly && (
              <label className="tag-add">
                <Icon name="plus" size={11} />
                <input
                  placeholder="tag"
                  list="file-tags"
                  aria-label={`Add a tag to ${f.name}`}
                  title="Type a tag and press Enter. Separate several with commas."
                  onKeyDown={(e) => {
                    const value = e.currentTarget.value.trim();
                    if ((e.key === 'Enter' || e.key === ',') && value) {
                      e.preventDefault();
                      addTags(f, value);
                      e.currentTarget.value = '';
                    } else if (e.key === 'Escape') {
                      e.currentTarget.value = '';
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    const value = e.currentTarget.value.trim();
                    if (value) {
                      addTags(f, value);
                      e.currentTarget.value = '';
                    }
                  }}
                />
              </label>
            )}
          </div>
        </td>
        <td title={f.authoredBasis ? `From: ${f.authoredBasis}` : undefined}>
          {readOnly ? (
            f.authoredAt ? (
              sayDate(f.authoredAt)
            ) : (
              '—'
            )
          ) : (
            <DateCell
              value={f.authoredAt ?? ''}
              label={`Date ${f.name} was written, as YYYY-MM-DD`}
              onSave={(value) =>
                void save(f, {
                  authoredAt: value,
                  authoredBasis: value.trim() ? 'entered by a reviewer' : '',
                })
              }
            />
          )}
          {f.authoredBasis && <div className="muted small">{f.authoredBasis}</div>}
        </td>
        <td className="file-size" title={f.size === undefined ? undefined : `${f.size.toLocaleString()} bytes`}>
          {f.size === undefined ? '—' : fmtSize(f.size)}
        </td>
      </tr>,
      ...(madeFrom.get(f.key) ?? []).map(derivedRow),
    ];
  };
  return (
    <>
      {(index.unreachable.length > 0 || index.truncated) && (
        <div className="banner">
          {index.unreachable.length > 0 &&
            `Not listed: the files in ${index.unreachable.join(', ')}, which this computer cannot read. Connect an account with access to them under Settings › Cloud storage. `}
          {index.truncated && 'Only the first 5,000 files are listed. Use the filter, or Search, to find others.'}
        </div>
      )}
      {slots.search &&
        createPortal(
          <>
            <div className="filter-search">
              <Icon name="search" />
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter by name, title, category or tag"
                aria-label="Filter files"
              />
            </div>
          </>,
          slots.search,
        )}
      {slots.facets &&
        createPortal(
          <>
            <TagPicker
              tags={tags}
              chosen={more.tags}
              every={more.everyTag}
              onChange={(chosen, everyTag) => setMore((m) => ({ ...m, tags: chosen, everyTag }))}
            />
            <button
              className={`filter-toggle${advanced ? ' open' : ''}${advancedOn ? ' set' : ''}`}
              aria-expanded={advanced}
              aria-controls="file-filters"
              onClick={() => setAdvanced((a) => !a)}
            >
              <Icon name="sliders" /> Filters{advancedOn > 0 && <span className="filter-count">{advancedOn}</span>}
            </button>
          </>,
          slots.facets,
        )}
      {slots.count &&
        createPortal(
          <>
            {needle || narrowed ? `${shown.length.toLocaleString()} of ${count(all.length, 'file', 'files')}` : tallied}
            {(needle || narrowed) && (
              <>
                {' · '}
                <button className="link" onClick={clearAll}>
                  Clear filters
                </button>
              </>
            )}
          </>,
          slots.count,
        )}
      {slots.panel &&
        createPortal(
          <>
            {advanced && (
              <div className="filter-panel" id="file-filters" role="group" aria-label="More filters">
                <fieldset>
                  <legend>Category</legend>
                  {categoryCounts.length === 0 ? (
                    <span className="muted small">No file has a category yet.</span>
                  ) : (
                    <div className="check-grid">
                      {categoryCounts.map(([c, n]) => (
                        <label key={c} className="check">
                          <input
                            type="checkbox"
                            checked={more.categories.includes(c)}
                            onChange={() => setMore((m) => ({ ...m, categories: toggle(m.categories, c) }))}
                          />
                          <span title={c}>{c}</span>
                          <span className="check-n">{n}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                <fieldset>
                  <legend>Written</legend>
                  <div className="row date-range">
                    <label>
                      <span className="muted small">From</span>
                      <input
                        type="date"
                        value={more.from}
                        max={more.to || undefined}
                        onChange={(e) => setMore((m) => ({ ...m, from: e.target.value }))}
                      />
                    </label>
                    <label>
                      <span className="muted small">To</span>
                      <input
                        type="date"
                        value={more.to}
                        min={more.from || undefined}
                        onChange={(e) => setMore((m) => ({ ...m, to: e.target.value }))}
                      />
                    </label>
                  </div>
                  <Choice
                    name="dated"
                    value={more.dated}
                    onChange={(dated) => setMore((m) => ({ ...m, dated }))}
                    options={[
                      ['any', 'Any'],
                      ['yes', 'Has a date'],
                      ['no', 'No date'],
                    ]}
                  />
                  {(more.from || more.to) && (
                    <span className="muted small">Files with no date are left out while a range is set.</span>
                  )}
                </fieldset>
                <fieldset>
                  <legend>Labels</legend>
                  <Choice
                    name="labeled"
                    value={more.labeled}
                    onChange={(labeled) => setMore((m) => ({ ...m, labeled }))}
                    options={[
                      ['any', 'Any'],
                      ['yes', 'Labeled'],
                      ['no', 'Not labeled yet'],
                    ]}
                  />
                  <Choice
                    name="tagged"
                    value={more.tagged}
                    onChange={(tagged) => setMore((m) => ({ ...m, tagged }))}
                    options={[
                      ['any', 'Any'],
                      ['yes', 'Has tags'],
                      ['no', 'No tags'],
                    ]}
                  />
                </fieldset>
                {advancedOn > 0 && (
                  <button
                    className="small filter-reset"
                    onClick={() => setMore((m) => ({ ...NO_FILTERS, tags: m.tags, everyTag: m.everyTag }))}
                  >
                    Reset these filters
                  </button>
                )}
              </div>
            )}
          </>,
          slots.panel,
        )}
      <div className="table-scroll files-table-box">
        <table className="files-table" ref={sort.table}>
          <thead>
            <tr>
              {sort.th('file', 'File')}
              {sort.th('category', 'Category')}
              {sort.th('tags', 'Tags')}
              {sort.th('written', 'Written')}
              {sort.th('size', 'Size')}
            </tr>
          </thead>
          <tbody ref={rows}>
            {topLevel.flatMap((f) => [fileRow(f), ...(copiesUnder.get(f.key) ?? []).map(fileRow)])}
            {loose.length > 0 && (
              <tr className="group-row">
                <td colSpan={5} className="muted small">
                  Made by the app from files not listed here
                </td>
              </tr>
            )}
            {loose.map(derivedRow)}
            {shown.length === 0 && loose.length === 0 && (needle || narrowed) && (
              <tr>
                <td colSpan={5} className="filter-none">
                  No file matches these filters.{' '}
                  <button className="link" onClick={clearAll}>
                    Clear filters
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <datalist id="file-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <datalist id="file-tags">
        {tags.map(([t]) => (
          <option key={t} value={t} />
        ))}
      </datalist>
    </>
  );
}
