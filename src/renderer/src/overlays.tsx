import { createPortal } from 'react-dom';
import { Icon } from './icons';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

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
