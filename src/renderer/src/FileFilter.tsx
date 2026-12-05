import { useId, useRef, useState } from 'react';
import { count, Icon } from './ui';

// A box to type part of a file's name and choose one file from a list: the Audit and Highlights tabs share it.

/** A name with the letters typed into the filter marked where they occur. */
export function Marked({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

/** How many suggestions the file filter lists before asking for more letters. */
const OFFERED = 8;

/**
 * The file filter: type part of a name and choose from the documents this log names, each with how many entries
 * name it. Arrow keys move, Enter chooses, Escape closes the list or, with it closed, clears the filter.
 */
export function FileFilter(props: {
  files: { id: string; name: string; n: number }[];
  value: string;
  onChange(id: string): void;
  /** What each file is counted in, as "entry" and "entries". */
  unit: [one: string, many: string];
  /** The name of the suggestion list, for screen readers. */
  listLabel: string;
  /** Said when what is typed matches no file. */
  noMatch: string;
}) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const chosen = props.files.find((f) => f.id === props.value);
  const q = query.trim().toLowerCase();
  const matching = q ? props.files.filter((f) => f.name.toLowerCase().includes(q)) : props.files;
  // The busiest files first while nothing is typed; once typed, names that start with it lead.
  const ranked = q
    ? [...matching].sort(
        (a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)),
      )
    : [...matching].sort((a, b) => b.n - a.n);
  const offered = open && !chosen ? ranked.slice(0, OFFERED) : [];
  const choose = (id: string) => {
    props.onChange(id);
    setQuery('');
    setOpen(false);
  };
  const clear = () => {
    props.onChange('');
    setQuery('');
    setAt(0);
    box.current?.focus();
  };
  return (
    <div className={`mention-box audit-file${chosen ? ' set' : ''}`}>
      <Icon name="file" size={14} />
      <input
        ref={box}
        type="text"
        value={chosen ? chosen.name : query}
        placeholder={props.files.length ? 'Every file' : 'No file named yet'}
        disabled={props.files.length === 0 && !chosen}
        autoComplete="off"
        spellCheck={false}
        aria-label="File"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={offered.length > 0}
        aria-controls={listId}
        aria-activedescendant={offered[at] ? `${listId}-${at}` : undefined}
        onChange={(ev) => {
          if (chosen) props.onChange('');
          setQuery(ev.target.value);
          setOpen(true);
          setAt(0);
        }}
        onFocus={(ev) => {
          setOpen(true);
          if (chosen) ev.target.select();
        }}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            if (offered.length) setOpen(false);
            else if (chosen || query) clear();
            else return;
          } else if (ev.key === 'ArrowDown' && !offered.length) setOpen(true);
          else if (!offered.length) return;
          else if (ev.key === 'ArrowDown') setAt((i) => (i + 1) % offered.length);
          else if (ev.key === 'ArrowUp') setAt((i) => (i - 1 + offered.length) % offered.length);
          else if (ev.key === 'Enter') choose(offered[at].id);
          else return;
          ev.preventDefault();
          ev.stopPropagation();
        }}
      />
      {(chosen || query) && (
        <button className="ghost icon-btn audit-file-clear" aria-label="Clear the file filter" onClick={clear}>
          <Icon name="close" size={12} />
        </button>
      )}
      {offered.length > 0 && (
        <ul className="mention-list" id={listId} role="listbox" aria-label={props.listLabel}>
          {offered.map((f, i) => (
            // Chosen on mouse-down so the box keeps the keyboard and is not treated as left.
            <li
              key={f.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : ''}
              onMouseDown={(ev) => {
                ev.preventDefault();
                choose(f.id);
              }}
              onMouseEnter={() => setAt(i)}
            >
              <span>
                <Marked text={f.name} query={query.trim()} />
              </span>
              <span className="muted small">{count(f.n, props.unit[0], props.unit[1])}</span>
            </li>
          ))}
          {matching.length > offered.length && (
            <li className="muted small list-more" role="presentation">
              {matching.length - offered.length} more. Type more of the name to narrow them.
            </li>
          )}
        </ul>
      )}
      {open && !chosen && q !== '' && matching.length === 0 && (
        <div className="mention-list muted small" role="status">
          {props.noMatch}
        </div>
      )}
    </div>
  );
}
