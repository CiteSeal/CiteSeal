import { type ReactNode, useRef, useState } from 'react';
import { mentionOf, splitMentions } from '../../shared/mentions';

/** A document that can be mentioned. */
export interface MentionDoc {
  id: string;
  name: string;
  title?: string;
}

/** Text with its mentions of other documents as links that open them. */
export function Mentions({ text, onOpen }: { text: string; onOpen(evidenceId: string): void }): ReactNode {
  return splitMentions(text).map((part, i) =>
    'text' in part ? (
      <span key={i}>{part.text}</span>
    ) : (
      <button
        key={i}
        type="button"
        className="doc-link mention"
        title="Open the document"
        onClick={() => onOpen(part.evidenceId)}
      >
        {part.name}
      </button>
    ),
  );
}

/**
 * A text box in which typing @ offers the project's documents; choosing one writes a mention of it.
 * Arrow keys move through the list, Enter or Tab chooses, Escape closes it.
 */
export function MentionArea(props: {
  id?: string;
  value: string;
  rows?: number;
  placeholder?: string;
  docs: MentionDoc[];
  ariaLabel?: string;
  autoFocus?: boolean;
  onChange(text: string): void;
  onBlur?(): void;
  boxRef?: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const box = props.boxRef ?? own;
  /** The "@…" being typed: where it starts in the text, and the letters after the @. */
  const [asking, setAsking] = useState<{ from: number; query: string } | null>(null);
  const [at, setAt] = useState(0);
  const offered = asking
    ? props.docs
        .filter((d) => `${d.name} ${d.title ?? ''}`.toLowerCase().includes(asking.query.toLowerCase()))
        .slice(0, 7)
    : [];

  const look = (text: string, caret: number) => {
    const m = /(^|\s)@([^\s@[\]]*)$/.exec(text.slice(0, caret));
    setAsking(m ? { from: caret - m[2].length - 1, query: m[2] } : null);
    setAt(0);
  };
  const choose = (doc: MentionDoc) => {
    if (!asking) return;
    const el = box.current;
    const caret = el?.selectionStart ?? props.value.length;
    const inserted = `${mentionOf(doc)} `;
    props.onChange(props.value.slice(0, asking.from) + inserted + props.value.slice(caret));
    setAsking(null);
    const next = asking.from + inserted.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next, next);
    });
  };
  const listId = `${props.id ?? 'mention'}-list`;
  return (
    <div className="mention-box">
      <textarea
        ref={box}
        id={props.id}
        rows={props.rows ?? 3}
        value={props.value}
        placeholder={props.placeholder}
        aria-label={props.ariaLabel}
        autoFocus={props.autoFocus}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={offered.length > 0}
        aria-controls={listId}
        aria-activedescendant={offered[at] ? `${listId}-${at}` : undefined}
        onChange={(e) => {
          props.onChange(e.target.value);
          look(e.target.value, e.target.selectionStart);
        }}
        onClick={(e) => look(e.currentTarget.value, e.currentTarget.selectionStart)}
        onBlur={() => {
          setAsking(null);
          props.onBlur?.();
        }}
        onKeyDown={(e) => {
          if (offered.length === 0) return;
          if (e.key === 'ArrowDown') setAt((i) => (i + 1) % offered.length);
          else if (e.key === 'ArrowUp') setAt((i) => (i - 1 + offered.length) % offered.length);
          else if (e.key === 'Enter' || e.key === 'Tab') choose(offered[at]);
          else if (e.key === 'Escape') setAsking(null);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {offered.length > 0 && (
        <ul className="mention-list" id={listId} role="listbox" aria-label="Documents to mention">
          {offered.map((d, i) => (
            // Chosen on mouse-down so the box keeps the keyboard and is not treated as left.
            <li
              key={d.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(d);
              }}
              onMouseEnter={() => setAt(i)}
            >
              <span>{d.name}</span>
              {d.title && <span className="muted small">{d.title}</span>}
            </li>
          ))}
        </ul>
      )}
      {asking && offered.length === 0 && asking.query !== '' && (
        <div className="mention-list muted small" role="status">
          No document opened in this project has that in its name.
        </div>
      )}
    </div>
  );
}
