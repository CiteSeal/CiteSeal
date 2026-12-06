export { errorText, shortHash } from '../../shared/text';

/**
 * For calls whose failure the screen can ignore: logs it to DevTools under a name, then
 * returns the fallback, so an empty panel can always be traced to the call that failed.
 */
export function warnFailed<T = undefined>(what: string, fallback?: T): (err: unknown) => T {
  return (err) => {
    console.warn(`[${what}] failed`, err);
    return fallback as T;
  };
}
import { plural } from '../../shared/text';
import { type Access, ACCESS_TEXT } from '../../shared/providers';
import { QUOTE_TAIL, SEAL_PATH } from '../../shared/brand';
import { APP_CITE, appCitations } from '../../shared/citations';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { createPortal } from 'react-dom';
import { forget, recall, remember } from './remembered';
import {
  useCallback,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

const FOCUSABLE =
  'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/**
 * A dialog over the page. While it is open the keyboard stays inside it: focus moves in when it
 * opens, Tab cycles through its controls, Escape closes it, and focus goes back to where it was.
 */
/** `fixed`: the window keeps one size whatever it shows, and its content scrolls inside it. */
export function Modal(props: {
  title: string;
  onClose(): void;
  children: ReactNode;
  wide?: boolean;
  fixed?: boolean;
  /** A class of its own, for a dialog that needs another size. */
  className?: string;
  /** Buttons at the foot of the window, kept in view below whatever scrolls. */
  footer?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // Something inside may have asked for focus already (autoFocus on a field).
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    return () => before?.focus?.();
  }, []);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close.current();
    } else if (e.key === 'Tab' && box.current) {
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) return e.preventDefault();
      const first = items[0],
        last = items[items.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === box.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        ref={box}
        className={`modal${props.wide ? ' wide' : ''}${props.fixed ? ' fixed' : ''}${props.className ? ` ${props.className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        tabIndex={-1}
        onKeyDown={keys}
      >
        <header>
          <h2>{props.title}</h2>
          <button className="ghost icon-btn" onClick={props.onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="modal-body">{props.children}</div>
        {props.footer && <footer className="modal-foot row end">{props.footer}</footer>}
      </div>
    </div>
  );
}

/**
 * Where a finding, a fact or an entry in who's who stands: proposed, confirmed or rejected, in that status's color.
 * Confirmed carries the seal wherever it is shown; `pressed` presses it in once, at the moment of confirming.
 */
export function StatusBadge(props: {
  status: 'proposed' | 'confirmed' | 'rejected';
  label?: string;
  pressed?: boolean;
}) {
  return (
    <span className={`badge status-${props.status}`}>
      {props.status === 'confirmed' && <SealCheck size={14} pressed={props.pressed} />}
      {props.label ?? props.status}
    </span>
  );
}

/**
 * The question asked before an action that cannot simply be taken back: the dialog names the action on its own
 * button, says what follows, and starts on Cancel so Enter does no harm. It stays, with its buttons held, until
 * the action is over. `ConfirmButton` draws it under its own button; a menu item opens it directly.
 */
export function ConfirmDialog(props: {
  /** The question, e.g. "Remove this folder from the project?" */
  title: string;
  /** The confirming button, naming the action again. */
  confirm: string;
  /** What happens, and what can or cannot be undone. */
  children: ReactNode;
  onConfirm(): Promise<unknown> | void;
  onClose(): void;
  /** `go` for a question about going ahead with something that takes nothing away (confirming many at once). */
  tone?: 'danger' | 'go';
}) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await props.onConfirm();
    } finally {
      setBusy(false);
      props.onClose();
    }
  };
  return createPortal(
    <Modal title={props.title} onClose={() => !busy && props.onClose()}>
      <div className="confirm-text">{props.children}</div>
      <div className="row end">
        <button autoFocus disabled={busy} onClick={props.onClose}>
          Cancel
        </button>
        <button className={props.tone === 'go' ? 'primary' : 'danger'} disabled={busy} onClick={() => void go()}>
          <Busy on={busy} label={props.confirm}>
            {props.confirm}
          </Busy>
        </button>
      </div>
    </Modal>,
    document.body,
  );
}

/** A button for an action that cannot simply be taken back. It asks first, with a `ConfirmDialog`. */
export function ConfirmButton(props: {
  /** The trigger, e.g. "Remove folder". */
  label: ReactNode;
  /** The question, e.g. "Remove this folder from the project?" */
  title: string;
  /** The confirming button, naming the action again. */
  confirm: string;
  /** What happens, and what can or cannot be undone. */
  children: ReactNode;
  onConfirm(): Promise<unknown> | void;
  className?: string;
  disabled?: boolean;
  /** For a trigger that is only an icon: its name, and what it does when pointed at. */
  ariaLabel?: string;
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Never a submit: inside a form, a button without a type would send the form instead of asking. */}
      <button
        type="button"
        className={props.className}
        disabled={props.disabled}
        aria-label={props.ariaLabel}
        title={props.hint}
        onClick={() => setOpen(true)}
      >
        {props.label}
      </button>
      {open && (
        <ConfirmDialog
          title={props.title}
          confirm={props.confirm}
          onConfirm={props.onConfirm}
          onClose={() => setOpen(false)}
        >
          {props.children}
        </ConfirmDialog>
      )}
    </>
  );
}

/**
 * Enter in a one-line field of a form saves it, as in a dialog's form, for the forms that are a section of a tab
 * with a button of their own. Not in a text area (Enter is a new line there), nor in a box that opens a list
 * (Enter chooses from it), nor while the form cannot be saved.
 */
export function enterSaves(save: () => void, canSave: boolean) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || !canSave) return;
    if (!(t instanceof HTMLInputElement) || t.getAttribute('role') === 'combobox') return;
    if (!['text', 'number', 'search', 'email', 'url', 'date', ''].includes(t.type)) return;
    e.preventDefault();
    save();
  };
}

/**
 * The mark on a button that opens and closes what is under it: a chevron that turns down when open. The button
 * itself says `aria-expanded`, and keeps one name whether open or shut. (A `<details>` draws the same mark in CSS.)
 */
export function FoldMark({ open }: { open: boolean }) {
  return (
    <span className={`fold-mark${open ? ' open' : ''}`} aria-hidden="true">
      <Icon name="chevron" size={14} />
    </span>
  );
}

/**
 * What a button says while its action is under way: the seal tracing, and the words for what is happening
 * ("Searching…", never "Working…"). Otherwise it shows the button's own label.
 */
export function Busy(props: { on: boolean; label: string; children: ReactNode }) {
  if (!props.on) return <>{props.children}</>;
  return (
    <span className="busy-label" role="status">
      <SealTrace size={13} />
      {props.label}
    </span>
  );
}

/**
 * A choice between a few named things, drawn as one joined row of buttons: which view, which grouping, any or all.
 * It is a radio group: the arrow keys move the choice, as they do between radio buttons. A row of buttons that each
 * do something (zoom out, zoom in, fit) is a `.segmented` row without this.
 */
export function Segmented<T extends string>(props: {
  label: string;
  options: readonly (readonly [NoInfer<T>, ReactNode])[];
  value: T;
  onChange: (value: NoInfer<T>) => void;
  /** As wide as what holds it, the choices sharing the width. */
  full?: boolean;
  className?: string;
}) {
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = props.options.findIndex(([v]) => v === props.value);
    const n = props.options.length;
    props.onChange(props.options[(at + step + n) % n][0]);
    (e.currentTarget.children[(at + step + n) % n] as HTMLElement | undefined)?.focus();
  };
  return (
    <span
      className={`segmented${props.full ? ' full' : ''}${props.className ? ` ${props.className}` : ''}`}
      role="radiogroup"
      aria-label={props.label}
      onKeyDown={keys}
    >
      {props.options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={props.value === v}
          tabIndex={props.value === v ? 0 : -1}
          className={props.value === v ? 'active' : ''}
          onClick={() => props.onChange(v)}
        >
          {label}
        </button>
      ))}
    </span>
  );
}

/**
 * A row of tabs that works from the keyboard the way tabs do everywhere else: one stop in the
 * Tab order, and the arrow keys, Home and End move between the tabs.
 */
export function TabList<T extends string>(props: {
  label: string;
  tabs: readonly NoInfer<T>[];
  value: T;
  onChange: (tab: T) => void;
  className: string;
  icons?: Partial<Record<NoInfer<T>, IconName>>;
}) {
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = props.tabs.indexOf(props.value);
    const to =
      e.key === 'ArrowRight'
        ? at + 1
        : e.key === 'ArrowLeft'
          ? at - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? props.tabs.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    const next = props.tabs[(to + props.tabs.length) % props.tabs.length];
    props.onChange(next);
    (e.currentTarget.querySelector(`[data-tab="${CSS.escape(next)}"]`) as HTMLElement | null)?.focus();
  };
  // One underline slides to the chosen tab, so the eye follows the move; it is placed before the first paint, without sliding in.
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!on) return;
      el.style.setProperty('--tab-x', `${on.offsetLeft}px`);
      el.style.setProperty('--tab-w', `${on.offsetWidth}px`);
    };
    place();
    const ready = requestAnimationFrame(() => el.classList.add('tabs-ready'));
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => {
      cancelAnimationFrame(ready);
      watch.disconnect();
    };
  }, [props.value, props.tabs]);
  return (
    <div ref={row} className={props.className} role="tablist" aria-label={props.label} onKeyDown={keys}>
      {props.tabs.map((t) => (
        <button
          key={t}
          role="tab"
          data-tab={t}
          aria-selected={t === props.value}
          tabIndex={t === props.value ? 0 : -1}
          className={t === props.value ? 'active' : ''}
          onClick={() => props.onChange(t)}
          {...(props.icons?.[t] ? { 'aria-label': t, title: t } : {})}
        >
          {props.icons?.[t] ? <Icon name={props.icons[t]!} /> : t}
        </button>
      ))}
    </div>
  );
}

const ICONS = {
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  ai: (
    <>
      <path d="M11 3.5l1.9 5.6 5.6 1.9-5.6 1.9L11 18.5l-1.9-5.6L3.5 11l5.6-1.9z" />
      <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
    </>
  ),
  cloud: <path d="M7 18a4 4 0 01-.6-7.96A5.5 5.5 0 0117 9.5a4.25 4.25 0 01.5 8.5z" />,
  folder: <path d="M3.5 7.5a2 2 0 012-2h3.6l2 2.2h7.4a2 2 0 012 2v7.8a2 2 0 01-2 2h-13a2 2 0 01-2-2z" />,
  file: (
    <>
      <path d="M7 3.5h7l4 4v11a2 2 0 01-2 2H7a2 2 0 01-2-2v-13a2 2 0 012-2z" />
      <path d="M14 3.5v4h4" />
    </>
  ),
  chat: (
    <path d="M5 5.5h14a1.5 1.5 0 011.5 1.5v8a1.5 1.5 0 01-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 013.5 15V7A1.5 1.5 0 015 5.5z" />
  ),
  shield: (
    <>
      <path d="M12 3l7 2.8v5.4c0 4.3-2.9 7.9-7 9.3-4.1-1.4-7-5-7-9.3V5.8z" />
      <path d="M9 12l2.2 2.2L15.2 10" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5v-2a2 2 0 00-2-2h-7a2 2 0 00-2 2v7a2 2 0 002 2h2" />
    </>
  ),
  external: (
    <>
      <path d="M14 4.5h5.5V10" />
      <path d="M19.5 4.5l-8 8" />
      <path d="M18 14v3.5a2 2 0 01-2 2H6.5a2 2 0 01-2-2V8a2 2 0 012-2H10" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="18.5" cy="12" r="1.2" />
    </>
  ),
  kebab: (
    <>
      <circle cx="12" cy="5.5" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="12" cy="18.5" r="1.2" />
    </>
  ),
  pencil: (
    <>
      <path d="M15.5 5l3.5 3.5L8.5 19H5v-3.5z" />
      <path d="M13.5 7l3.5 3.5" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.5h5V7" />
      <path d="M6.5 7l1 12.5h9l1-12.5" />
    </>
  ),
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  /** The return key: what sends a reply. */
  enter: (
    <>
      <path d="M19 5.5v5a3.5 3.5 0 01-3.5 3.5H5.5" />
      <path d="M9 10l-4 4 4 4" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4l9 15.5H3z" />
      <path d="M12 10v4.5" />
      <path d="M12 17.2v.1" />
    </>
  ),
  area: (
    <>
      <path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16" />
      <rect x="8" y="8" width="8" height="8" rx="1" />
    </>
  ),
  panel: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M9.5 5v14" />
    </>
  ),
  home: (
    <>
      <path d="M4 11l8-6.5 8 6.5" />
      <path d="M6 10v9.5h12V10" />
    </>
  ),
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V8a4 4 0 018 0v2.5" />
    </>
  ),
  chevron: <path d="M9 6l6 6-6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  up: <path d="M6 15l6-6 6 6" />,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" />,
  arrowDown: <path d="M12 5v14M6 13l6 6 6-6" />,
  sliders: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  hash: <path d="M9 4L7 20M17 4l-2 16M4.5 9h16M3.5 15h16" />,
  list: <path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />,
  link: <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />,
  columns: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M12 5v14" />
    </>
  ),
  board: (
    <>
      <rect x="3.5" y="4.5" width="7" height="6" rx="1.2" />
      <rect x="13.5" y="4.5" width="7" height="9" rx="1.2" />
      <rect x="3.5" y="13.5" width="7" height="6" rx="1.2" />
      <path d="M10.5 7.5h3M17 13.5v3h-6.5" />
    </>
  ),
  graph: (
    <>
      <circle cx="6" cy="6.5" r="2.2" />
      <circle cx="18" cy="9" r="2.2" />
      <circle cx="9.5" cy="17.5" r="2.2" />
      <path d="M8.1 7l7.8 1.5M7 8.5l1.7 6.9M16.4 10.6l-5.3 5.4" />
    </>
  ),
  grid: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M3.5 9.7h17M3.5 14.3h17M9.5 5v14" />
    </>
  ),
  timeline: (
    <>
      <path d="M3.5 12h17" />
      <path d="M7 12V7.5M12 12v5M17 12V8.5" />
      <circle cx="7" cy="6.5" r="1.3" />
      <circle cx="12" cy="18" r="1.3" />
      <circle cx="17" cy="7.5" r="1.3" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6-5.6-6-10.5a6 6 0 0112 0C18 15.4 12 21 12 21z" />
      <circle cx="12" cy="10.5" r="2.2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  layers: (
    <>
      <path d="M12 4l8 4-8 4-8-4z" />
      <path d="M4 12l8 4 8-4" />
      <path d="M4 16l8 4 8-4" />
    </>
  ),
  tool: (
    <>
      <path d="M14.5 5.5a3.5 3.5 0 004.6 4.6L11 18.2a1.9 1.9 0 01-2.7-2.7L16.4 7.4" />
      <path d="M14.5 5.5l2.3 2.3" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  building: (
    <>
      <path d="M5.5 20.5V5A1.5 1.5 0 017 3.5h6.5A1.5 1.5 0 0115 5v15.5" />
      <path d="M15 9.5h2.5A1.5 1.5 0 0119 11v9.5" />
      <path d="M3.5 20.5h17" />
      <path d="M8.5 7.5h3M8.5 11h3M8.5 14.5h3" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20c.8-3.8 3.8-5.5 7.5-5.5s6.7 1.7 7.5 5.5" />
    </>
  ),
  gear: (
    <>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

/** A button that puts a value on the clipboard and says so for a moment. */
export function CopyButton({
  value,
  label = 'Copy',
  fit,
  title,
}: {
  value: string;
  label?: string;
  fit?: boolean;
  title?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      title={title}
      className={`small${fit ? ' fit' : ''}${copied ? ' copied' : ''}`}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? 'Copied' : label}
    </button>
  );
}

/** A CiteSeal Cloud link to something in a project, for a teammate to open (see openLink). */
export function CopyLink({ href }: { href: string }) {
  return (
    <CopyButton
      value={href}
      label="Copy link"
      title="Copy a link to this for a teammate. On a phone or tablet with the CiteSeal app, it opens there."
    />
  );
}

/** A value the user has to paste somewhere else, with a one-click copy. */
export function CopyValue({ value }: { value: string }) {
  return (
    <span className="copy-value">
      <span className="mono">{value}</span>
      <CopyButton value={value} />
    </span>
  );
}

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span className="hint">{props.hint}</span>}
    </label>
  );
}

/**
 * Markdown, formatted. Given `onCite`, the citations in a document the assistant saved are links that
 * open the document cited at its page; a checked quotation's link is marked as checked.
 */
export function Markdown({ text, onCite }: { text: string; onCite?(evidenceId: string, page: number): void }) {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parse(onCite ? appCitations(text) : text, { async: false })),
    [text, onCite],
  );
  const follow = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest('a');
    const cite = link && APP_CITE.exec(link.getAttribute('href') ?? '');
    if (!cite || !onCite) return;
    e.preventDefault();
    onCite(cite[1], Number(cite[2]));
  };
  return <div className="md" onClick={onCite ? follow : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Empty(props: { title: string; icon?: IconName; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {props.icon && (
        <div className="empty-icon">
          <svg className="empty-seal" viewBox="0 0 64 64" aria-hidden="true">
            <path d={SEAL_PATH} />
          </svg>
          <Icon name={props.icon} size={22} />
        </div>
      )}
      <h2>{props.title}</h2>
      {props.children && <p>{props.children}</p>}
      {props.action}
    </div>
  );
}

/** Shown while a screen's data is read from this computer or the workspace server. It fades in after a moment, so a quick load shows nothing at all. */
export function Loading({
  label = 'Loading…',
  compact = false,
  detail,
  progress,
}: {
  label?: string;
  compact?: boolean;
  /** How far the work is, in words, next to the label. Not announced each time it changes: the label is. */
  detail?: string | null;
  /** How far the work is, as a share from 0 to 1. */
  progress?: number | null;
}) {
  return (
    <div className={`loading${compact ? ' compact' : ''}`} role="status" aria-live="polite">
      <SealTrace size={compact ? 16 : 30} />
      <span>{label}</span>
      {detail && (
        <span className="loading-detail small" aria-hidden="true">
          {detail}
        </span>
      )}
      {typeof progress === 'number' && <progress aria-hidden="true" max={1} value={progress} />}
    </div>
  );
}

/** The seal's outline being inked in, round and round: the app's mark for waiting on work. */
export function SealTrace({ size = 30 }: { size?: number }) {
  return (
    <svg className="seal-trace" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path className="seal-trace-base" d={SEAL_PATH} pathLength={100} />
      <path className="seal-trace-ink" d={SEAL_PATH} pathLength={100} />
    </svg>
  );
}

/**
 * One of six quiet colors for a person's initials, always the same for the same person, so two
 * people with the same initial can be told apart wherever they appear.
 */
export function avatarTone(id: string | null | undefined): string {
  let sum = 0;
  for (const ch of id ?? '') sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return `tone-${sum % 6}`;
}

/** Made once: building a formatter is most of the cost of formatting a date, and long lists format thousands. */
const DATE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const at = new Date(iso);
  // As toLocaleString says it; the formatter itself refuses a date that is not one.
  return Number.isNaN(at.getTime()) ? 'Invalid Date' : DATE_TIME.format(at);
};

/** "1 file", "3 files": both forms are written out in full so each can be translated. */
export const count: (n: number, one: string, many: string) => string = plural;

/**
 * A file's size in the largest unit that keeps it under four figures: 1,025,229 bytes is "1.0 MB", not "1001.2 KB".
 * Units are of 1024, as the operating system's own file lists count them.
 */
export function fmtSize(bytes: number | undefined): string {
  if (bytes === undefined) return '';
  if (bytes < 1000) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  // Rolled on once the figure shown would be 1000 or more.
  while (Number(value.toFixed(1)) >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** The time now, moved on every second while `live`, for the clocks. */
export function useNow(live: boolean): number {
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setAt(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [live]);
  return at;
}

/** A small "i" that shows a note on hover or focus. */
export function InfoTip({ text, inert, align }: { text: string; inert?: boolean; align?: 'end' }) {
  const [open, setOpen] = useState(false);
  // Escape puts the note away without moving the pointer or the focus, and before it closes a dialog around it.
  useEffect(() => {
    if (!open) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [open]);
  return (
    <span
      className={`tip${open ? ' open' : ''}${align === 'end' ? ' end' : ''}`}
      role="note"
      aria-label={text}
      tabIndex={inert ? undefined : 0}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      i<span className="tip-body">{text}</span>
    </span>
  );
}

/**
 * A small "i" that opens a panel of facts: more than a sentence, and some of it to be copied. It opens as InfoTip does,
 * on hover or focus, and also stays open when pressed, so the words in it can be selected and its Copy button reached.
 * Escape, or a press anywhere else, puts it away. The panel hangs from the "i" at the window, so no pane clips it, and
 * is kept inside the window.
 */
export function InfoPop({ label, children }: { label: string; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  /** Escape put it away; the next hover or focus brings it back. */
  const [dismissed, setDismissed] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();
  const open = !dismissed && (hover || focus || pinned);

  useLayoutEffect(() => {
    const button = trigger.current;
    const box = pop.current;
    if (!open || !button || !box) return setAt(null);
    const r = button.getBoundingClientRect();
    const EDGE = 8;
    const left = Math.min(Math.max(EDGE, r.left - 12), window.innerWidth - box.offsetWidth - EDGE);
    const below = r.bottom + 8;
    const top =
      below + box.offsetHeight > window.innerHeight - EDGE ? Math.max(EDGE, r.top - box.offsetHeight - 8) : below;
    setAt({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setDismissed(true);
      setPinned(false);
    };
    const away = (e: Event) => {
      if (pop.current?.contains(e.target as Node)) return;
      setPinned(false);
      setHover(false);
    };
    const press = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setPinned(false);
    };
    window.addEventListener('keydown', esc, true);
    document.addEventListener('mousedown', press);
    document.addEventListener('wheel', away, true);
    window.addEventListener('resize', away);
    return () => {
      window.removeEventListener('keydown', esc, true);
      document.removeEventListener('mousedown', press);
      document.removeEventListener('wheel', away, true);
      window.removeEventListener('resize', away);
    };
  }, [open]);

  const enter = () => {
    setDismissed(false);
    setHover(true);
  };
  const stillInside = (e: { relatedTarget: EventTarget | null }) =>
    e.relatedTarget instanceof Node &&
    (trigger.current?.contains(e.relatedTarget) || pop.current?.contains(e.relatedTarget));
  return (
    <span className="tip-wrap" onMouseEnter={enter} onMouseLeave={() => setHover(false)}>
      <button
        ref={trigger}
        type="button"
        className={`tip tip-button${open ? ' open' : ''}`}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onFocus={() => {
          setDismissed(false);
          setFocus(true);
        }}
        onBlur={(e) => {
          if (!stillInside(e)) setFocus(false);
        }}
        onClick={() => {
          setDismissed(false);
          setPinned((on) => !on);
        }}
      >
        i
      </button>
      {open &&
        createPortal(
          <div
            ref={pop}
            id={id}
            role="group"
            aria-label={label}
            className="tip-pop"
            style={at ? { top: at.top, left: at.left } : { top: 0, left: 0, visibility: 'hidden' }}
            onMouseEnter={enter}
            onMouseLeave={() => setHover(false)}
            onBlur={(e) => {
              if (!stillInside(e)) setFocus(false);
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </span>
  );
}

const FLAGS: Record<string, ReactNode> = {
  US: (
    <>
      <rect width="18" height="12" fill="#fff" />
      {[0, 2, 4, 6, 8, 10].map((y) => (
        <rect key={y} y={(y * 12) / 11.5} width="18" height="1.05" fill="#b22234" />
      ))}
      <rect width="8" height="6.3" fill="#3c3b6e" />
    </>
  ),
  EU: (
    <>
      <rect width="18" height="12" fill="#003399" />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        return <circle key={i} cx={9 + Math.sin(a) * 3.6} cy={6 - Math.cos(a) * 3.6} r=".62" fill="#ffcc00" />;
      })}
    </>
  ),
  SG: (
    <>
      <rect width="18" height="12" fill="#fff" />
      <rect width="18" height="6" fill="#ed2939" />
      <circle cx="4.4" cy="3" r="1.9" fill="#fff" />
      <circle cx="5.2" cy="3" r="1.7" fill="#ed2939" />
      {[
        [6.3, 1.7],
        [5.4, 2.6],
        [7.2, 2.6],
        [5.8, 3.8],
        [6.8, 3.8],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r=".42" fill="#fff" />
      ))}
    </>
  ),
  CN: (
    <>
      <rect width="18" height="12" fill="#de2910" />
      <path d="M3.6 1.5l.62 1.9h2l-1.62 1.18.62 1.9L3.6 5.3 1.98 6.48l.62-1.9L.98 3.4h2z" fill="#ffde00" />
      {[
        [6.8, 1.3],
        [8, 2.6],
        [8, 4.4],
        [6.8, 5.7],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r=".5" fill="#ffde00" />
      ))}
    </>
  ),
};

/** A small flag for where a provider processes requests. */
export function Flag({ region, label }: { region: 'US' | 'EU' | 'SG' | 'CN'; label: string }) {
  return (
    <svg className="flag" viewBox="0 0 18 12" width="18" height="12" role="img" aria-label={label}>
      <title>{label}</title>
      {FLAGS[region]}
    </svg>
  );
}

const QUOTE = (
  <>
    <circle cx="5" cy="11" r="5" />
    <path d={QUOTE_TAIL} />
  </>
);

/** The CiteSeal mark: quotation marks pressed into a seal. Takes its colors from the theme. */
export function Logo() {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="CiteSeal">
      <path d={SEAL_PATH} fill="var(--accent)" />
      <circle cx="32" cy="32" r="22.5" fill="none" stroke="var(--side)" strokeWidth="1.6" opacity=".55" />
      <g fill="var(--side)">
        <g transform="translate(15.95 20.5) scale(1.5)">{QUOTE}</g>
        <g transform="translate(33.95 20.5) scale(1.5)">{QUOTE}</g>
      </g>
    </svg>
  );
}

/**
 * The seal with a check in it: the mark for something that has actually been verified. With
 * `pressed` it comes down onto the page once, the way the mark does when the app opens.
 */
export function SealCheck({ size = 16, pressed = false }: { size?: number; pressed?: boolean }) {
  return (
    <svg
      className={`seal-check${pressed ? ' pressed' : ''}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      <path d={SEAL_PATH} fill="currentColor" />
      <path
        d="M19.5 33.5l8.4 8.4 16.6-18.6"
        fill="none"
        stroke="var(--seal-cut, var(--panel))"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const ACCESS_NAME: Record<Access, string> = {
  private: 'Private provider',
  public: 'Public provider',
  unknown: 'Provider not classified',
};

/**
 * Whether a model runs on hardware the person controls, as a small mark: a green circle for a
 * private provider, a yellow warning triangle for a public or unrecognized one. The words are in
 * its tooltip and are what a screen reader says. It takes focus, so the same words show from the keyboard.
 */
export function AccessMark({ access }: { access: Access }) {
  const tip = `${ACCESS_NAME[access]}. ${ACCESS_TEXT[access]}`;
  return (
    <span className={`access-mark ${access}`} role="img" aria-label={tip} title={tip} data-tip={tip} tabIndex={0}>
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
        {access === 'private' ? (
          <circle cx="8" cy="8" r="5.5" />
        ) : (
          <>
            <path className="shape" d="M8 1.9l6.6 11.7H1.4z" />
            <path className="bang" d="M8 6.2v3.6M8 11.6v.2" />
          </>
        )}
      </svg>
    </span>
  );
}

// ---------- Sortable tables ----------

type SortValue = string | number | null | undefined;

function compareValues(a: SortValue, b: SortValue): number {
  const blankA = a === null || a === undefined || a === '';
  const blankB = b === null || b === undefined || b === '';
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return NATURAL.compare(String(a), String(b));
}
/** "File 2" before "File 10", whatever the capitals: made once, not for each comparison of a long sort. */
const NATURAL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const MIN_COLUMN = 48;

/**
 * Drag a column's edge to resize it. On the first drag every column but the last is fixed at the
 * width it has, so only the one being dragged changes. The table keeps filling its box: the last
 * column takes up whatever the window adds or removes. When the fixed columns no longer fit, the
 * table scrolls sideways. Widths last until the table is shown again, unless the table keeps them (see
 * useSort's `widthsKey`).
 */
function columnSizer(handle: HTMLElement): ((width: number) => void) | null {
  const th = handle.parentElement as HTMLTableCellElement;
  const table = th.closest('table');
  if (!table) return null;
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('thead th')];
  const last = cells[cells.length - 1];
  if (table.style.tableLayout !== 'fixed') {
    const widths = cells.map((c) => c.offsetWidth);
    cells.forEach((c, i) => {
      if (c !== last) c.style.width = `${widths[i]}px`;
    });
    table.style.tableLayout = 'fixed';
  }
  // The last column stays flexible; resizing it sets how narrow it may get.
  return (width) => {
    const w = Math.max(MIN_COLUMN, width);
    if (th === last) last.dataset.minWidth = String(w);
    else th.style.width = `${w}px`;
    const fixed = cells
      .filter((c) => c !== last)
      .reduce((sum, c) => sum + (parseFloat(c.style.width) || c.offsetWidth), 0);
    table.style.minWidth = `${fixed + Math.max(MIN_COLUMN, parseFloat(last.dataset.minWidth ?? '') || MIN_COLUMN)}px`;
  };
}

/** The widths a table's columns were given, by column: for the last one, how narrow it may get. */
type ColumnWidths = Record<string, number>;

/** Keeps the widths the table's columns have now, where the table says under which name (its data-widths-key). */
function keepColumns(table: HTMLTableElement | null) {
  const key = table?.dataset.widthsKey;
  if (!table || !key) return;
  if (table.style.tableLayout !== 'fixed') return forget(key);
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('thead th')];
  const widths: ColumnWidths = {};
  cells.forEach((c, i) => {
    const w = parseFloat(i === cells.length - 1 ? (c.dataset.minWidth ?? '') : c.style.width);
    if (c.dataset.col && w > 0) widths[c.dataset.col] = w;
  });
  remember(key, JSON.stringify(widths));
}

/** Gives the table's columns the widths kept for them, or its own when none are, or when its columns have changed since. */
function restoreColumns(table: HTMLTableElement, key: string) {
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('thead th')];
  const last = cells[cells.length - 1];
  let kept: ColumnWidths = {};
  try {
    const read: unknown = JSON.parse(recall(key) ?? '{}');
    if (read && typeof read === 'object') kept = read as ColumnWidths;
  } catch {
    /* kept in a form no longer read: the table's own widths */
  }
  const width = (c: HTMLTableCellElement) => {
    const w = kept[c.dataset.col ?? ''];
    return typeof w === 'number' && w >= MIN_COLUMN ? w : null;
  };
  table.style.tableLayout = '';
  table.style.minWidth = '';
  cells.forEach((c) => {
    c.style.width = '';
    delete c.dataset.minWidth;
  });
  const fixed = cells.filter((c) => c !== last);
  if (fixed.length === 0 || fixed.some((c) => width(c) === null)) return;
  fixed.forEach((c) => (c.style.width = `${width(c)}px`));
  const least = width(last) ?? MIN_COLUMN;
  if (width(last)) last.dataset.minWidth = String(least);
  table.style.tableLayout = 'fixed';
  table.style.minWidth = `${fixed.reduce((sum, c) => sum + width(c)!, 0) + least}px`;
}

function startResize(e: ReactPointerEvent<HTMLSpanElement>) {
  e.preventDefault();
  e.stopPropagation();
  const handle = e.currentTarget;
  const startW = (handle.parentElement as HTMLElement).offsetWidth;
  const size = columnSizer(handle);
  if (!size) return;
  const startX = e.clientX;
  handle.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing-column');
  const move = (ev: PointerEvent) => size(startW + ev.clientX - startX);
  const up = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', up);
    document.body.classList.remove('resizing-column');
    keepColumns(handle.closest('table'));
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', up);
}

/** The same from the keyboard: the arrow keys move a column's edge (further with Shift), Home resets every column. */
function resizeByKey(e: KeyboardEvent<HTMLSpanElement>) {
  if (e.key === 'Home') {
    e.preventDefault();
    return resetColumns(e);
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  e.stopPropagation();
  const width = (e.currentTarget.parentElement as HTMLElement).offsetWidth;
  columnSizer(e.currentTarget)?.(width + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 48 : 16));
  keepColumns(e.currentTarget.closest('table'));
}

function resetColumns(e: { stopPropagation(): void; currentTarget: HTMLElement }) {
  e.stopPropagation();
  const table = e.currentTarget.closest('table');
  if (!table) return;
  table.style.tableLayout = '';
  table.style.minWidth = '';
  table.querySelectorAll<HTMLTableCellElement>('thead th').forEach((c) => {
    c.style.width = '';
    delete c.dataset.minWidth;
  });
  keepColumns(table);
}

/**
 * Sorting for a table. A header press sorts by that column, a second press reverses it, a third
 * goes back to the table's own order. Blank values always go last.
 *
 * With `widthsKey`, and `table` given to the <table> as its ref, the widths its columns are dragged to are kept on
 * this computer under that name and given back when the table is next shown.
 */
export function useSort<T>(columns: Record<string, (row: T) => SortValue>, widthsKey?: string) {
  const table = useCallback(
    (el: HTMLTableElement | null) => {
      if (!el || !widthsKey) return;
      el.dataset.widthsKey = widthsKey;
      restoreColumns(el, widthsKey);
    },
    [widthsKey],
  );
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null);
  const sorted = (rows: T[]): T[] => {
    if (!sort || !columns[sort.col]) return rows;
    const key = columns[sort.col];
    return [...rows].sort((a, b) => {
      const va = key(a),
        vb = key(b);
      const blank = (v: SortValue) => v === null || v === undefined || v === '';
      if (blank(va) || blank(vb)) return compareValues(va, vb);
      return compareValues(va, vb) * sort.dir;
    });
  };
  const th = (col: string, label: ReactNode) => {
    const on = sort?.col === col ? sort.dir : 0;
    const press = () => setSort(on === 0 ? { col, dir: 1 } : on === 1 ? { col, dir: -1 } : null);
    return (
      <th data-col={col} aria-sort={on === 1 ? 'ascending' : on === -1 ? 'descending' : 'none'}>
        <button className={`sort-head${on ? ' on' : ''}`} onClick={press}>
          {label}
          <svg
            className={`sort-mark${on === 1 ? ' up' : on === -1 ? ' down' : ''}`}
            width="8"
            height="12"
            viewBox="0 0 8 12"
            aria-hidden="true"
          >
            <path className="to-up" d="M1 4.5l3-3 3 3" />
            <path className="to-down" d="M1 7.5l3 3 3-3" />
          </svg>
        </button>
        <span
          className="col-resize"
          role="separator"
          aria-orientation="vertical"
          tabIndex={0}
          aria-label={`Width of the ${typeof label === 'string' && label !== '#' ? label : 'number'} column. Arrow keys resize it; Home resets every column.`}
          title="Drag, or use the arrow keys, to resize. Double-click, or press Home, to reset every column."
          onPointerDown={startResize}
          onDoubleClick={resetColumns}
          onKeyDown={resizeByKey}
          onClick={(e) => e.stopPropagation()}
        />
      </th>
    );
  };
  return { sorted, th, table };
}

/** A notice the app shows for a moment: a confirmation, or a problem to act on. */
export interface Notice {
  id: number;
  message: string;
  kind: 'error' | 'info';
  /** How many times in a row it was said. */ times: number;
  /** For something just taken away: puts it back. The notice then carries an Undo button. */
  undo?: () => void;
}

/** How long a confirmation stays, unless the pointer or focus is on it. Problems stay until dismissed. */
const CONFIRM_MS = 6000;

/**
 * The one place a notice is drawn. A confirmation lands with the seal and lets itself go, its remaining time
 * shown by a hairline that pauses while you read; a problem stays, says so plainly, and can be copied whole
 * for whoever helps fix it. The same message again is counted instead of shown twice.
 */
export function Toast({ notice, onDismiss }: { notice: Notice; onDismiss(): void }) {
  const [held, setHeld] = useState(false);
  const [copied, setCopied] = useState(false);
  const left = useRef(CONFIRM_MS);
  const info = notice.kind === 'info';
  // A repeat restarts the clock.
  useEffect(() => {
    left.current = CONFIRM_MS;
    setCopied(false);
  }, [notice.id, notice.times]);
  useEffect(() => {
    if (!info || held) return;
    const start = Date.now();
    const t = setTimeout(onDismiss, left.current);
    return () => {
      clearTimeout(t);
      left.current -= Date.now() - start;
    };
  }, [info, held, notice.id, notice.times, onDismiss]);
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) onDismiss();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onDismiss]);
  return (
    <div
      key={notice.id}
      className={`toast ${notice.kind}${held ? ' held' : ''}`}
      role={info ? 'status' : 'alert'}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className="toast-mark">{info ? <SealCheck size={20} pressed /> : <Icon name="alert" size={18} />}</span>
      <div className="toast-body">
        <span className="toast-text">{notice.message}</span>
        {notice.times > 1 && (
          <span key={notice.times} className="toast-again">
            {notice.times} times
          </span>
        )}
        {!info && (
          <button
            className="toast-copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(notice.message);
                setCopied(true);
              } catch {
                /* nothing to copy to */
              }
            }}
          >
            {copied ? (
              <>
                <Icon name="check" size={13} />
                Copied
              </>
            ) : (
              <>
                <Icon name="copy" size={13} />
                Copy the message
              </>
            )}
          </button>
        )}
      </div>
      <span className="toast-end">
        {notice.undo && (
          <button className="small" onClick={notice.undo}>
            Undo
          </button>
        )}
        <button className="icon-btn ghost small-icon toast-close" aria-label="Dismiss" onClick={onDismiss}>
          <Icon name="close" size={14} />
        </button>
      </span>
      {info && (
        <span
          key={`${notice.id}:${notice.times}`}
          className="toast-time"
          style={{ animationDuration: `${CONFIRM_MS}ms` }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
