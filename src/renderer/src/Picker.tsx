// A choice from a list, made by typing a few letters or with the arrow keys: the app's one drop-down. It reads like
// the app's fields when closed and opens onto the list, with a search when the list is long. `Picker` takes the
// <option> and <optgroup> children a <select> takes, so a select becomes a Picker by its name; `PickerPopover` is the
// list alone, for a control that opens it from a button of its own (the session's model menu).
import {
  Children,
  Fragment,
  isValidElement,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './ui';

/** One thing to choose. `label` is what is searched and shown; the rest is drawn around it. */
export interface PickOption {
  value: string;
  label: string;
  /** Searched as the label is, but not shown: the id of a model listed under a name of its own. */
  also?: string;
  /** The heading it is listed under, as an <optgroup> gives. */
  group?: string;
  /** Said small before the label on the closed choice: a model's provider. */
  prefix?: string;
  /** Drawn after the label, in the list and on the closed choice: tags such as "default" or "Vision". */
  after?: ReactNode;
  disabled?: boolean;
  /** A choice that is the absence of one ("None", "Everyone"): drawn quieter, and not offered while searching. */
  quiet?: boolean;
}

/** More options than this, and the list opens on a search. */
export const SEARCH_FROM = 8;

/**
 * Whether the letters of `query` come in order in `text`, and where: "v41f" finds deepseek-v4.1-flash. Null when they
 * do not. A run of letters next to each other, or one at the start of a word, ranks a match higher.
 */
export function lettersIn(query: string, text: string): { at: number[]; score: number } | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return { at: [], score: 0 };
  const t = text.toLowerCase();
  const at: number[] = [];
  let score = 0;
  let from = 0;
  for (const ch of q) {
    const i = t.indexOf(ch, from);
    if (i < 0) return null;
    if (at.length > 0 && i === at[at.length - 1] + 1) score += 3;
    if (i === 0 || /[^a-z0-9]/.test(t[i - 1])) score += 2;
    score -= Math.min(i - from, 4) * 0.25;
    at.push(i);
    from = i + 1;
  }
  return { at, score };
}

/** The text with the letters at `at` drawn as found. */
function Found({ text, at }: { text: string; at: number[] }) {
  if (at.length === 0) return <>{text}</>;
  const hit = new Set(at);
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === hit.has(i)) last.text += text[i];
    else parts.push({ text: text[i], hit: hit.has(i) });
  }
  return <>{parts.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

/** The words of an <option>'s children. */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** The options a <select>'s children describe, with their groups, in order. */
export function optionsOf(children: ReactNode, group?: string): PickOption[] {
  const out: PickOption[] = [];
  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) continue;
    const el = child as ReactElement<{
      children?: ReactNode;
      value?: string | number;
      label?: string;
      disabled?: boolean;
    }>;
    if (el.type === Fragment) out.push(...optionsOf(el.props.children, group));
    else if (el.type === 'optgroup') out.push(...optionsOf(el.props.children, el.props.label));
    else if (el.type === 'option') {
      const label = textOf(el.props.children);
      const value = String(el.props.value ?? label);
      out.push({
        value,
        label,
        ...(group ? { group } : {}),
        ...(el.props.disabled ? { disabled: true } : {}),
        // The option of no value is the absence of a choice ("All people", "Everyone", "None").
        ...(value === '' ? { quiet: true } : {}),
      });
    }
  }
  return out;
}

/** Where the list sits, from the control it opens from: below it, or above when there is no room below. */
export interface PickerPlace {
  top: number;
  left: number;
  width: number;
  up: boolean;
}

export function placeBy(
  el: HTMLElement,
  opts: { minWidth?: number; maxWidth?: number; up?: boolean } = {},
): PickerPlace {
  const r = el.getBoundingClientRect();
  const below = window.innerHeight - r.bottom;
  const up = opts.up ?? (below < 300 && r.top > below);
  // As wide as the control, within reason: a list as wide as the window puts the check far from the name.
  const width = Math.min(Math.max(r.width, opts.minWidth ?? 240), opts.maxWidth ?? 560);
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
  return { top: up ? r.top - 6 : r.bottom + 6, left, width, up };
}

/**
 * The list, opened over everything at `place`: a search when it is long (or `search` says so), the options under their
 * groups, and the keys. Arrow keys move, Enter chooses, Escape clears what was typed and then closes. `below` is drawn
 * under the list (the session's thinking slider); `empty` says what a search that finds nothing means.
 */
export function PickerPopover({
  place,
  options,
  value,
  label,
  typed = '',
  search,
  empty,
  below,
  className,
  groupNotes,
  tabToBelow,
  noun = 'options',
  onPick,
  onClose,
}: {
  place: PickerPlace;
  options: PickOption[];
  value: string;
  label: string;
  typed?: string;
  search?: boolean;
  empty?(query: string): ReactNode;
  below?: ReactNode;
  className?: string;
  /** A line under a group's heading, by group: what is known about a provider. */
  groupNotes?: Record<string, string>;
  /** Tab moves on to what is drawn below the list (`below`) instead of closing it. */
  tabToBelow?: boolean;
  /** What the options are, for the search's hint: "models". */
  noun?: string;
  onPick(value: string): void;
  onClose(refocus: boolean): void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searching = search ?? options.length > SEARCH_FROM;
  const [query, setQuery] = useState(typed);
  const q = searching ? query.trim() : '';

  // What the search finds: best first within each group, a group whose name matches keeping all its options.
  const groups: { name: string | undefined; total: number; items: (PickOption & { at: number[]; score: number })[] }[] =
    [];
  for (const o of options) {
    let g = groups.find((x) => x.name === o.group);
    if (!g) groups.push((g = { name: o.group, total: 0, items: [] }));
    g.total++;
    if (q && o.quiet) continue;
    const hit =
      lettersIn(q, o.label) ??
      (q && o.also && lettersIn(q, o.also) ? { at: [], score: -0.5 } : null) ??
      (q && o.group && lettersIn(q, o.group) ? { at: [], score: -1 } : null);
    if (hit) g.items.push({ ...o, at: hit.at, score: hit.score });
  }
  if (q) for (const g of groups) g.items.sort((a, b) => b.score - a.score);
  const shown = groups.filter((g) => g.items.length > 0);
  const flat = shown.flatMap((g) => g.items);
  const choosable = flat.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      flat.findIndex((o) => o.value === value),
    ),
  );
  const optionId = (i: number) => `${id}-o${i}`;

  // As the search changes, the best match is the active one.
  useLayoutEffect(() => {
    if (q) setActive(choosable[0] ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the search text only; the choosable list is derived from it
  }, [q]);
  useLayoutEffect(() => {
    list.current?.querySelector(`#${CSS.escape(optionId(active))}`)?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scrolls when the active option changes, not when optionId is rebuilt
  }, [active]);
  useLayoutEffect(() => {
    // Without a search, the list itself takes the keys.
    if (!searching) list.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focuses the list once, when the picker opens
  }, []);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) closeRef.current(false);
    };
    const away = () => closeRef.current(false);
    // Opened by a click: the same click is not taken for one outside.
    const t = setTimeout(() => document.addEventListener('mousedown', outside));
    window.addEventListener('resize', away);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('resize', away);
    };
  }, []);

  const move = (by: number) => {
    if (choosable.length === 0) return;
    const at = choosable.indexOf(active);
    const next = at < 0 ? 0 : Math.min(choosable.length - 1, Math.max(0, at + by));
    setActive(choosable[next]);
  };
  const keys = (e: KeyboardEvent) => {
    const step: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 };
    if (e.key in step) {
      e.preventDefault();
      move(step[e.key]);
    } else if (e.key === 'Home' && !searching) {
      e.preventDefault();
      setActive(choosable[0] ?? 0);
    } else if (e.key === 'End' && !searching) {
      e.preventDefault();
      setActive(choosable[choosable.length - 1] ?? 0);
    } else if (e.key === 'Enter' || (e.key === ' ' && !searching)) {
      e.preventDefault();
      const o = flat[active];
      if (o && !o.disabled) onPick(o.value);
    } else if (e.key === 'Escape') {
      // Closes the list, not the window it is in.
      e.preventDefault();
      e.stopPropagation();
      if (query) setQuery('');
      else onClose(true);
    } else if (e.key === 'Tab' && !tabToBelow) onClose(false);
    else if (!searching && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      // A short list: a letter goes to the next option that starts with it.
      const from = active + 1;
      const order = [...flat.slice(from), ...flat.slice(0, from)];
      const next = order.find((o) => !o.disabled && o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (next) setActive(flat.indexOf(next));
    }
  };

  let n = 0;
  return createPortal(
    <div
      ref={box}
      onKeyDown={(e) => {
        // Escape anywhere in it, the slider below the list included, closes it.
        if (e.key === 'Escape' && e.target === e.currentTarget.querySelector('input[type=range]')) {
          e.stopPropagation();
          onClose(true);
        }
      }}
      className={`picker-pop${place.up ? ' up' : ''}${className ? ` ${className}` : ''}`}
      style={{ top: place.top, left: place.left, width: place.width }}
    >
      {searching && (
        <div className="mm-search">
          <Icon name="search" size={14} />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={flat.length > 0 ? optionId(active) : undefined}
            aria-label={`Find ${label.toLowerCase()}`}
            placeholder={`Search ${options.filter((o) => !o.quiet).length} ${noun}…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={keys}
          />
        </div>
      )}
      <div
        className="ms-list"
        role="listbox"
        id={`${id}-list`}
        ref={list}
        aria-label={label}
        tabIndex={searching ? -1 : 0}
        aria-activedescendant={!searching && flat.length > 0 ? optionId(active) : undefined}
        onKeyDown={searching ? undefined : keys}
      >
        {shown.map((g) => {
          const rows = g.items.map((o) => {
            const i = n++;
            const chosen = o.value === value;
            return (
              <div
                key={`${o.group ?? ''}\n${o.value}`}
                id={optionId(i)}
                role="option"
                data-value={o.value}
                aria-selected={chosen}
                aria-disabled={o.disabled || undefined}
                className={`ms-option${active === i ? ' active' : ''}${o.quiet ? ' ms-none-option' : ''}${o.disabled ? ' disabled' : ''}`}
                onMouseMove={() => !o.disabled && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => !o.disabled && onPick(o.value)}
              >
                <span className="ms-option-name">
                  <Found text={o.label} at={o.at} />
                </span>
                {o.after}
                {chosen && (
                  <span className="mm-check">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </div>
            );
          });
          return g.name ? (
            <div key={g.name} role="group" aria-label={g.name}>
              <div className="ms-group" aria-hidden="true">
                <span>
                  {g.name}
                  {groupNotes?.[g.name] && <span className="ms-group-note">{groupNotes[g.name]}</span>}
                </span>
                {searching && (
                  <span className="ms-count">
                    {g.items.length === g.total ? g.total : `${g.items.length} of ${g.total}`}
                  </span>
                )}
              </div>
              {rows}
            </div>
          ) : (
            <Fragment key="">{rows}</Fragment>
          );
        })}
        {flat.length === 0 && q && (
          <div className="mm-empty">{empty?.(q) ?? `Nothing has the letters “${q}” in that order.`}</div>
        )}
      </div>
      {below}
      {searching && (
        <div className="ms-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move · <kbd>Enter</kbd> to choose · <kbd>Esc</kbd> to close
          </span>
          {q && <span>{flat.length === 1 ? '1 found' : `${flat.length} found`}</span>}
        </div>
      )}
    </div>,
    document.body,
  );
}

/**
 * The app's drop-down: closed, it shows what is chosen; open, the list. Takes <option> and <optgroup> children as a
 * <select> does, or `options`; `onChange` is given the value chosen. `label` names it for a screen reader when no
 * <label> does; `id` lets a <label htmlFor> name it.
 */
export function Picker({
  value,
  onChange,
  children,
  options,
  label,
  id,
  className,
  disabled,
  search,
  empty,
  showValue,
  noun,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange(value: string): void;
  children?: ReactNode;
  options?: PickOption[];
  label?: string;
  id?: string;
  className?: string;
  disabled?: boolean;
  search?: boolean;
  empty?(query: string): ReactNode;
  /** How the chosen option is drawn on the closed choice, when its label alone is not enough. */
  showValue?(option: PickOption | undefined): ReactNode;
  /** What the options are, for the search's hint: "models". */
  noun?: string;
  'aria-label'?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<{ place: PickerPlace; typed: string } | null>(null);
  const all = options ?? optionsOf(children);
  const chosen = all.find((o) => o.value === value);
  const name = ariaLabel ?? label;
  const show = (typed = '') => {
    if (disabled || !trigger.current) return;
    setOpen({ place: placeBy(trigger.current), typed });
  };
  const close = (refocus: boolean) => {
    setOpen(null);
    if (refocus) trigger.current?.focus();
  };
  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        className={`model-select picker${className ? ` ${className}` : ''}`}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open !== null}
        aria-label={name ? `${name}: ${chosen?.label ?? ''}` : undefined}
        onClick={() => (open ? close(true) : show())}
        onKeyDown={(e) => {
          if (open) return;
          // Typing on the closed choice opens it, and a long list starts its search with what was typed.
          if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            show(all.length > SEARCH_FROM || search ? e.key : '');
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            show();
          }
        }}
      >
        {showValue ? (
          showValue(chosen)
        ) : (
          <span className={`ms-value${chosen?.quiet ? ' ms-none' : ''}`}>
            <span className="ms-label">{chosen?.label ?? ''}</span>
            {chosen?.after}
          </span>
        )}
        <span className="ms-chevron" aria-hidden="true">
          <Icon name="chevron" size={14} />
        </span>
      </button>
      {open && (
        <PickerPopover
          place={open.place}
          options={all}
          value={value}
          label={name ?? 'Options'}
          typed={open.typed}
          search={search}
          empty={empty}
          noun={noun}
          onPick={(v) => {
            close(true);
            if (v !== value) onChange(v);
          }}
          onClose={close}
        />
      )}
    </>
  );
}
