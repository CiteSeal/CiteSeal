export { errorText, shortHash } from '../../shared/text';
export * from './icons';
export * from './format';
export * from './hooks';
export * from './brand';
export * from './overlays';
import { Icon, type IconName } from './icons';
import { SealCheck, SealTrace } from './brand';
import { Modal } from './overlays';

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
import { type Access, ACCESS_TEXT } from '../../shared/providers';
import { SEAL_PATH } from '../../shared/brand';
import { APP_CITE, appCitations } from '../../shared/citations';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { createPortal } from 'react-dom';
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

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
