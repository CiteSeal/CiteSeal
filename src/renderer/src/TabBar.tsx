import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from 'react';
import { Overflow, type OverflowItem } from './Overflow';
import { count, Icon } from './ui';

/**
 * The bar at the top of a project tab, the same on every tab. Its first line holds, in this order: what the tab is
 * showing (`lead`: a view switch, a table's name), the filter by words, the other filters, the tab's own tools, then
 * at the right its one action and a "⋯" menu for the rest. Its second line says how much is listed, always at the
 * left, with the way to clear the filters; anything that arranges the list sits at the right of that line. Under them
 * goes an open filter panel. When the first line does not fit (the filter by words already at its narrowest), the other
 * filters move to a line of their own; a tab that leads with a view switch keeps the switch and the action on the first
 * line and puts the filters under them. The bar measures itself for this, so it breaks only when it has to. A bar with
 * nothing to filter by (Sources) has room on its first line, so its count goes there, at the left, beside the action.
 */
export function TabBar({
  lead,
  search,
  facets,
  tools,
  action,
  menu,
  menuLabel = 'More for this tab',
  count: tally,
  arrange,
  panel,
}: {
  lead?: ReactNode;
  search?: ReactNode;
  facets?: ReactNode;
  tools?: ReactNode;
  action?: ReactNode;
  /** Actions taken less often, and those that decide many things at once, kept off the bar itself. */
  menu?: (OverflowItem | false | null | undefined)[];
  menuLabel?: string;
  count?: ReactNode;
  arrange?: ReactNode;
  panel?: ReactNode;
}) {
  const items = (menu ?? []).filter((m): m is OverflowItem => Boolean(m));
  /** Nothing at the left of the first line: the count takes that place instead of a line of its own. */
  const countFirst = Boolean(tally) && !lead && !search && !facets && !tools && !arrange;
  const row = useRef<HTMLDivElement>(null);
  /** The width the first line needs on one line, once it was found not to fit; null while it fits. */
  const [needs, setNeeds] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => {
      if (needs === null) {
        if (el.scrollWidth > el.clientWidth + 1) setNeeds(el.scrollWidth);
      } else if (el.clientWidth >= needs) setNeeds(null);
    };
    check();
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [needs]);
  return (
    <div className="tab-bar">
      <div ref={row} className={`tab-bar-row${lead ? ' led' : ''}${needs !== null ? ' stacked' : ''}`}>
        {lead && <div className="tab-bar-lead">{lead}</div>}
        {countFirst && (
          <div className="tab-bar-count" aria-live="polite">
            {tally}
          </div>
        )}
        {search && <div className="tab-bar-search">{search}</div>}
        {facets && <div className="tab-bar-facets">{facets}</div>}
        <span className="tab-bar-gap" />
        {tools && <div className="tab-bar-tools">{tools}</div>}
        {(action || items.length > 0) && (
          <div className="tab-bar-actions">
            {action}
            {items.length > 0 && <Overflow label={menuLabel} items={items} />}
          </div>
        )}
      </div>
      {((tally && !countFirst) || arrange) && (
        <div className="tab-bar-line">
          <div className="tab-bar-count" aria-live="polite">
            {tally}
          </div>
          {arrange && <div className="tab-bar-arrange">{arrange}</div>}
        </div>
      )}
      {panel}
    </div>
  );
}

/** The filter by words, as every tab draws it. */
export function FilterBox({
  label,
  placeholder,
  value,
  onChange,
  inputRef,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange(value: string): void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <div className="filter-search">
      <Icon name="search" />
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/**
 * How much a tab lists, said the same way everywhere: "120 files", or while a filter narrows it "7 of 120 files ·
 * Clear filters". `more` follows the count ("51 wait for a decision").
 */
export function Tally({
  shown,
  total,
  unit,
  filtered,
  onClear,
  more,
}: {
  shown: number;
  total: number;
  unit: [string, string];
  filtered: boolean;
  onClear?(): void;
  more?: ReactNode;
}) {
  return (
    <>
      {filtered ? `${shown.toLocaleString()} of ${count(total, ...unit)}` : count(total, ...unit)}
      {more && <> · {more}</>}
      {filtered && onClear && (
        <>
          {' · '}
          <button className="link" onClick={onClear}>
            Clear filters
          </button>
        </>
      )}
    </>
  );
}

/** Places on a tab's bar that a view drawn under it fills with its own controls (the Files tab's views). */
export interface BarSlots {
  search?: HTMLElement | null;
  facets?: HTMLElement | null;
  count?: HTMLElement | null;
  panel?: HTMLElement | null;
}
