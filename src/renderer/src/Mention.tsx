import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { mentionNames, shownMentions, splitMentions, storedMentions } from '../../shared/mentions';
import { Icon } from './ui';

/** A document that can be mentioned. */
export interface MentionDoc {
  id: string;
  name: string;
  title?: string;
}

/** A person who can be mentioned: a member of the project. */
export interface MentionPerson {
  id: string;
  name: string;
  /** What they are, where known ("Investigator, Calumet County"), shown beside the name in the list. */
  title?: string;
}

/** Text with its mentions of other documents as links that open them, and of people as their names. */
export function Mentions({ text, onOpen }: { text: string; onOpen(evidenceId: string): void }): ReactNode {
  return splitMentions(text).map((part, i) =>
    'text' in part ? (
      <span key={i}>{part.text}</span>
    ) : 'memberId' in part || 'personId' in part ? (
      <span key={i} className="mention person">
        {part.name}
      </span>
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
 * A text box in which typing @ offers the project's people (where given) and documents; choosing one writes a
 * mention of it. Arrow keys move through the list, Enter or Tab chooses, Escape closes it. Given `onSubmit`, the
 * box carries its own send button: Enter sends, Shift+Enter starts a new line, Escape calls `onCancel`.
 */
export function MentionArea(props: {
  id?: string;
  value: string;
  rows?: number;
  placeholder?: string;
  docs: MentionDoc[];
  people?: MentionPerson[];
  ariaLabel?: string;
  autoFocus?: boolean;
  onChange(text: string): void;
  onBlur?(): void;
  boxRef?: React.RefObject<HTMLTextAreaElement | null>;
  /** Sends what is written, from the button in the box or Enter. */
  onSubmit?(): void;
  /** What the button in the box says to a screen reader: "Send reply". */
  submitLabel?: string;
  /** False while what is written cannot be sent yet. */
  canSubmit?: boolean;
  onCancel?(): void;
  /**
   * The box's own keys while no list is open, for a box whose sending is done by its caller (the session's message
   * box): called before anything else, and may prevent the default.
   */
  onKeys?(e: React.KeyboardEvent<HTMLTextAreaElement>): void;
  /** What the people offered are called in the list ("Person", "In who's who"). */
  personLabel?: string;
  /** Said when nothing has the letters typed in its name. */
  noneFound?: string;
  /** Classes for the box (the session's message box opens its list above it). */
  className?: string;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const box = props.boxRef ?? own;
  /** The "@…" being typed: where it starts in the text, and the letters after the @. */
  const [asking, setAsking] = useState<{ from: number; query: string } | null>(null);
  const [at, setAt] = useState(0);
  type Offer = { kind: 'person' | 'doc'; id: string; name: string; title?: string };
  const offered: Offer[] = asking
    ? [
        ...(props.people ?? [])
          .filter((p) => p.name.toLowerCase().includes(asking.query.toLowerCase()))
          .slice(0, 4)
          .map((p) => ({ kind: 'person' as const, id: p.id, name: p.name, title: p.title })),
        ...props.docs
          .filter((d) => `${d.name} ${d.title ?? ''}`.toLowerCase().includes(asking.query.toLowerCase()))
          .slice(0, 7)
          .map((d) => ({ kind: 'doc' as const, ...d })),
      ]
    : [];

  // The box shows each mention as "@name"; what is saved keeps what it names. Names chosen here, and those
  // already in the text, are remembered so the typed form can be turned back.
  const names = useRef(new Map<string, string>());
  for (const [n, id] of mentionNames(props.value)) names.current.set(n, id);
  const shown = shownMentions(props.value);
  const store = (text: string) => props.onChange(storedMentions(text, names.current));

  /** Where the caret goes once a chosen name is in the text. */
  const caretAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (caretAt.current === null || !el) return;
    const next = caretAt.current;
    caretAt.current = null;
    el.focus();
    el.setSelectionRange(next, next);
  }, [shown, box]);

  // A box that sends grows with what is written, up to a point, instead of scrolling inside two lines.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !props.onSubmit) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [shown, props.onSubmit, box]);

  const look = (text: string, caret: number) => {
    const m = /(^|\s)@([^\s@[\]]*)$/.exec(text.slice(0, caret));
    setAsking(m ? { from: caret - m[2].length - 1, query: m[2] } : null);
    setAt(0);
  };
  const choose = (picked: Offer) => {
    if (!asking) return;
    const el = box.current;
    const caret = el?.selectionStart ?? shown.length;
    const name = picked.name.replace(/[[\]\n]/g, ' ').trim();
    names.current.set(name, picked.id);
    const inserted = `@${name} `;
    store(shown.slice(0, asking.from) + inserted + shown.slice(caret));
    setAsking(null);
    // The caret goes after the name as the new text is drawn, before the next key can land: a frame later, a key
    // typed at once would go to the end of the text instead.
    caretAt.current = asking.from + inserted.length;
  };
  const listId = `${props.id ?? 'mention'}-list`;
  const ready = props.canSubmit ?? props.value.trim() !== '';
  return (
    <div className={`mention-box${props.onSubmit ? ' sends' : ''}${props.className ? ` ${props.className}` : ''}`}>
      <textarea
        ref={box}
        id={props.id}
        rows={props.rows ?? 3}
        value={shown}
        placeholder={props.placeholder}
        aria-label={props.ariaLabel}
        autoFocus={props.autoFocus}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={offered.length > 0}
        aria-controls={listId}
        aria-activedescendant={offered[at] ? `${listId}-${at}` : undefined}
        onChange={(e) => {
          store(e.target.value);
          look(e.target.value, e.target.selectionStart);
        }}
        onClick={(e) => look(e.currentTarget.value, e.currentTarget.selectionStart)}
        onBlur={() => {
          setAsking(null);
          props.onBlur?.();
        }}
        onKeyDown={(e) => {
          if (offered.length === 0) {
            props.onKeys?.(e);
            if (e.defaultPrevented) return;
            if (props.onSubmit && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (ready) props.onSubmit();
            } else if (props.onCancel && e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              props.onCancel();
            }
            return;
          }
          if (e.key === 'ArrowDown') setAt((i) => (i + 1) % offered.length);
          else if (e.key === 'ArrowUp') setAt((i) => (i - 1 + offered.length) % offered.length);
          else if (e.key === 'Enter' || e.key === 'Tab') choose(offered[at]);
          else if (e.key === 'Escape') setAsking(null);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {props.onSubmit && (
        <div className="mention-foot">
          {props.onCancel && (
            <button type="button" className="mention-cancel" onClick={props.onCancel} title="Cancel (Esc)">
              Cancel
            </button>
          )}
          <button
            type="button"
            className="mention-send"
            aria-label={props.submitLabel ?? 'Send'}
            title={`${props.submitLabel ?? 'Send'} (Enter)`}
            disabled={!ready}
            onClick={props.onSubmit}
          >
            <Icon name="enter" size={16} />
          </button>
        </div>
      )}
      {offered.length > 0 && (
        <ul
          className="mention-list"
          id={listId}
          role="listbox"
          aria-label={props.people ? 'People and documents to mention' : 'Documents to mention'}
        >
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
              <span className={d.kind === 'person' ? 'mention-person' : undefined}>{d.name}</span>
              {d.kind === 'person' ? (
                <span className="muted small">
                  {d.title ? `${props.personLabel ?? 'Person'} · ${d.title}` : (props.personLabel ?? 'Person')}
                </span>
              ) : (
                d.title && <span className="muted small">{d.title}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {asking && offered.length === 0 && asking.query !== '' && (
        <div className="mention-list muted small" role="status">
          {props.noneFound ??
            (props.people
              ? 'No one on this project, and no document opened in it, has that in its name.'
              : 'No document opened in this project has that in its name.')}
        </div>
      )}
    </div>
  );
}
