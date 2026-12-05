import {
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './ui';

export interface OverflowItem {
  label: string;
  icon: IconName;
  onSelect(): void;
  danger?: boolean;
  /** Drawn after a separator, apart from the items before it. */
  apart?: boolean;
  /** Shown but not to be chosen now (an export that is under way). */
  disabled?: boolean;
  /** What the item does, when its label alone does not say. */
  hint?: string;
}

/**
 * How every menu answers the keyboard: the arrows move between its items and wrap, Home and End go to the ends,
 * Escape closes it and gives focus back, Tab closes it and moves on. Items not to be chosen now are passed over.
 */
export function menuKeys(e: KeyboardEvent<HTMLElement>, menu: HTMLElement | null, close: (refocus?: boolean) => void) {
  const all = [...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
  const i = all.indexOf(document.activeElement as HTMLElement);
  const to =
    e.key === 'ArrowDown'
      ? i + 1
      : e.key === 'ArrowUp'
        ? i - 1
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? all.length - 1
            : null;
  if (e.key === 'Escape') {
    e.stopPropagation();
    close();
  } else if (e.key === 'Tab') close(false);
  else if (to !== null) {
    e.preventDefault();
    all[(to + all.length) % all.length]?.focus();
  }
}

/**
 * The "…" button at the end of a row, and the menu it opens: the row's less frequent actions, so the row itself
 * carries one. The menu hangs from the button's right edge and works from the keyboard as menus do.
 */
export function Overflow({
  label,
  items,
  compact,
  text,
  icon = 'more',
  className,
  triggerRef,
}: {
  label: string;
  items: OverflowItem[];
  /** The size of the icon buttons beside it in a bar of a pane, instead of the row's. */
  compact?: boolean;
  /** The button says this word, with a mark that it opens, in place of the three dots: for a bar whose actions are all in the menu. */
  text?: string;
  /** The dots stand upright ("⋮") beside a row of the sidebar. */
  icon?: 'more' | 'kebab';
  /** Added to the button's own class, e.g. `ghost` where it sits on a heading with no edge of its own. */
  className?: string;
  /** Where focus is sent back to from elsewhere (a field the menu opened, once it closes). */
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState<{ top: number; above: number; right: number } | null>(null);
  const own = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? own;
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const outside = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(null);
    };
    const away = () => setOpen(null);
    document.addEventListener('mousedown', outside);
    window.addEventListener('resize', away);
    document.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('resize', away);
      document.removeEventListener('scroll', away, true);
    };
  }, [open, trigger]);

  // The menu hangs from the right edge of its button. Beside the sidebar that would run off the left of the
  // window, so it is brought back inside before it is seen; one that would run off the bottom opens above its button.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !el) return;
    const EDGE = 8;
    if (el.offsetLeft < EDGE) {
      el.style.right = 'auto';
      el.style.left = `${EDGE}px`;
    }
    if (el.offsetTop + el.offsetHeight > window.innerHeight - EDGE)
      el.style.top = `${Math.max(EDGE, open.above - el.offsetHeight)}px`;
  }, [open]);

  const toggle = (e: ReactMouseEvent) => {
    e.stopPropagation();
    if (open) return setOpen(null);
    const r = trigger.current!.getBoundingClientRect();
    setOpen({ top: r.bottom + 6, above: r.top - 6, right: Math.max(8, window.innerWidth - r.right) });
  };
  const close = (refocus = true) => {
    setOpen(null);
    if (refocus) trigger.current?.focus();
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => menuKeys(e, menu.current, close);

  return (
    <>
      <button
        ref={trigger}
        className={`${text ? 'small menu-button' : `icon-btn${compact ? ' compact' : ''}`}${className ? ` ${className}` : ''}`}
        aria-label={label}
        title={text ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        onClick={toggle}
      >
        {text ? (
          <>
            {text} <Icon name="down" size={14} />
          </>
        ) : (
          <Icon name={icon} />
        )}
      </button>
      {open &&
        createPortal(
          <div
            className="menu floating"
            role="menu"
            aria-label={label}
            ref={menu}
            onKeyDown={keys}
            style={{ top: open.top, right: open.right }}
          >
            {items.map((it) => (
              <span key={it.label} style={{ display: 'contents' }}>
                {it.apart && <div className="menu-sep" role="separator" />}
                <button
                  role="menuitem"
                  className={it.danger ? 'danger-text' : undefined}
                  disabled={it.disabled}
                  title={it.hint}
                  onClick={() => {
                    close(false);
                    it.onSelect();
                  }}
                >
                  <Icon name={it.icon} /> <span>{it.label}</span>
                </button>
              </span>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
