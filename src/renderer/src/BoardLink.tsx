import { useEffect, useRef, useState } from 'react';
import type { PassageEnd, PassageLinkView } from '../../shared/types';
import { passagePlace, passageWords, REASONS } from './PassageLinks';
import { Field, Icon } from './ui';

/**
 * A link between two passages on the board, opened from its line: the two passages, why they are linked (to say or
 * change), and the two side by side. Owners and reviewers can also remove it.
 */
export function BoardLinkEditor(props: {
  link: PassageLinkView;
  readOnly: boolean;
  /** Where it opens, in the board's window: the middle of the line. */
  at: { x: number; y: number };
  onClose(): void;
  onSave(note: string): Promise<boolean>;
  onUnlink(): void;
  onSideBySide?(a: PassageEnd, b: PassageEnd): void;
}) {
  const { link } = props;
  const [note, setNote] = useState(link.note ?? '');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  // The reason has the keyboard as it opens; Esc, or a press anywhere else, closes it.
  useEffect(() => {
    const el = box.current;
    el?.querySelector<HTMLElement>('input, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close.current();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (el && t && !el.contains(t) && !t.closest('.board-link-mid, .board-link-hit')) close.current();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, []);
  const [a, b] = link.ends;
  const unchanged = note.replace(/\s+/g, ' ').trim() === (link.note ?? '');
  const end = (e: PassageEnd) => (
    <li>
      <span className="board-link-words">{passageWords(e, 90)}</span>
      <span className="muted small">{passagePlace(e)}</span>
    </li>
  );
  return (
    <div
      ref={box}
      className="board-link-pop"
      role="dialog"
      aria-label="Link between two passages"
      style={{ left: props.at.x, top: props.at.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <ul className="board-link-ends">
        {end(a)}
        {end(b)}
      </ul>
      {props.readOnly ? (
        link.note && <p className="board-link-why">{link.note}</p>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (unchanged) return props.onClose();
            setBusy(true);
            const ok = await props.onSave(note);
            setBusy(false);
            if (ok) props.onClose();
          }}
        >
          <Field label="Why">
            <input value={note} maxLength={500} placeholder="Optional" onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="chips hl-link-why" role="group" aria-label="Common reasons">
            {REASONS.map((r) => (
              <button
                key={r}
                type="button"
                className={note === r ? 'on' : undefined}
                aria-pressed={note === r}
                onClick={() => setNote(note === r ? '' : r)}
              >
                {r}
              </button>
            ))}
          </div>
          <div className="row end">
            <button type="submit" className="primary" disabled={busy || unchanged}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}
      <div className="board-link-actions">
        {props.onSideBySide && (
          <button className="link small" onClick={() => props.onSideBySide!(a, b)}>
            <Icon name="columns" size={13} /> Show side by side
          </button>
        )}
        <span className="grow" />
        {!props.readOnly && (
          <button className="link small board-link-remove" onClick={props.onUnlink}>
            Remove link
          </button>
        )}
      </div>
    </div>
  );
}
