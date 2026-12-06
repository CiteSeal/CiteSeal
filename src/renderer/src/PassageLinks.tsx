import { useEffect, useRef, useState } from 'react';
import type { HighlightEntry, PassageEnd, PassageLinkView } from '../../shared/types';
import { clip } from '../../shared/text';
import { FileCombo } from './FileFilter';
import { Field, Icon } from './ui';

/** What a passage is, in a few words: its quoted words, or the area or point it marks. */
export function passageWords(e: Pick<PassageEnd, 'quote' | 'region' | 'point' | 'unit' | 'page'>, max = 120): string {
  if (e.point) return `Point ${e.point} on ${e.unit} ${e.page}`;
  if (e.region) return `An area of ${e.unit} ${e.page}`;
  return `“${clip(e.quote, max)}”`;
}

/** Where a passage is: "statement.pdf, page 4". */
export const passagePlace = (e: Pick<PassageEnd, 'fileName' | 'unit' | 'page'>) => `${e.fileName}, ${e.unit} ${e.page}`;

/** A highlight as one end of a link: the same facts, from the project's list of highlights. */
export const endOf = (h: HighlightEntry): PassageEnd => ({
  annotationId: h.id,
  evidenceId: h.evidenceId,
  fileName: h.fileName,
  unit: h.unit,
  page: h.page,
  quote: h.quote,
  color: h.color,
  ...(h.region ? { region: true } : {}),
  ...(h.point ? { point: h.point.n } : {}),
});

/**
 * Under a highlight: the passages it is linked to, each opening where it is, or beside this one; and, for owners and
 * reviewers, a way to link it to another highlight in the project and to take a link away.
 */
export function PassageLinks(props: {
  annotationId: string;
  links: PassageLinkView[];
  readOnly: boolean;
  /** The project's highlights, to choose the other end from. */
  highlights(): Promise<HighlightEntry[]>;
  onOpen(evidenceId: string, page: number): void;
  /** Shows this passage and the other side by side. Left out where that cannot be done here. */
  onSideBySide?(here: PassageEnd, there: PassageEnd): void;
  onLink(toAnnotationId: string, note: string): Promise<boolean>;
  onUnlink(linkId: string): void;
}) {
  const [linking, setLinking] = useState(false);
  const mine = props.links.filter((l) => l.from === props.annotationId || l.to === props.annotationId);
  // A link that appears since the list was first drawn is washed in the accent as it arrives, then settles.
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const ids = mine.map((l) => l.id).join(',');
  useEffect(() => {
    const now = new Set(ids ? ids.split(',') : []);
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    const added = [...now].filter((id) => !before.has(id));
    if (added.length === 0) return;
    setFresh(new Set(added));
    const settle = window.setTimeout(() => setFresh(new Set()), 1400);
    return () => window.clearTimeout(settle);
  }, [ids]);
  if (props.readOnly && mine.length === 0) return null;
  return (
    <div className="hl-links">
      {mine.length > 0 && (
        <ul className="hl-link-list" aria-label="Linked passages">
          {mine.map((l) => {
            const [a, b] = l.ends;
            const [here, there] = a.annotationId === props.annotationId ? [a, b] : [b, a];
            return (
              <li key={l.id} data-passage-link={l.id} className={fresh.has(l.id) ? 'fresh' : undefined}>
                <Icon name="link" size={13} />
                <div className="hl-link-body">
                  <button
                    className="doc-link hl-link-quote"
                    title={`Open ${passagePlace(there)}`}
                    onClick={() => props.onOpen(there.evidenceId, there.page)}
                  >
                    {passageWords(there, 90)}
                  </button>
                  <span
                    className="muted small hl-link-place"
                    title={`${passagePlace(there)}${l.note ? ` · ${l.note}` : ''}`}
                  >
                    {passagePlace(there)}
                    {l.note ? ` · ${l.note}` : ''}
                  </span>
                </div>
                {props.onSideBySide && (
                  <button
                    className="icon-btn ghost small-icon"
                    aria-label={`Show beside this: ${passagePlace(there)}`}
                    title="Show the two passages side by side"
                    onClick={() => props.onSideBySide!(here, there)}
                  >
                    <Icon name="columns" size={14} />
                  </button>
                )}
                {!props.readOnly && (
                  <button
                    className="icon-btn ghost small-icon"
                    aria-label={`Remove the link to ${passagePlace(there)}`}
                    title="Remove this link"
                    onClick={() => props.onUnlink(l.id)}
                  >
                    <Icon name="close" size={13} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!props.readOnly &&
        (linking ? (
          <PassageLinkForm
            from={props.annotationId}
            linked={new Set(mine.flatMap((l) => [l.from, l.to]))}
            highlights={props.highlights}
            onCancel={() => setLinking(false)}
            onSave={async (to, note) => {
              if (await props.onLink(to, note)) setLinking(false);
            }}
          />
        ) : (
          <button className="link small hl-link-add" onClick={() => setLinking(true)}>
            <Icon name="link" size={13} /> Link to another passage
          </button>
        ))}
    </div>
  );
}

/** The reasons most often given for a link, offered at a press. */
export const REASONS = ['contradicts', 'confirms', 'replies to', 'same event'];

/** Choosing the other passage, by its words, its document, its comment or its tags, and saying why if wished. */
function PassageLinkForm(props: {
  from: string;
  /** Highlights already at the other end of a link from this one, and this one: not offered. */
  linked: Set<string>;
  highlights(): Promise<HighlightEntry[]>;
  onCancel(): void;
  onSave(to: string, note: string): Promise<void>;
}) {
  const [list, setList] = useState<HighlightEntry[] | null>(null);
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useRef(props.highlights);
  useEffect(() => {
    let gone = false;
    void load.current().then(
      (all) => !gone && setList(all),
      () => !gone && setList([]),
    );
    return () => {
      gone = true;
    };
  }, []);
  const offered = (list ?? []).filter((h) => h.id !== props.from && !props.linked.has(h.id));
  const form = useRef<HTMLFormElement>(null);
  // The box to find the other passage has the keyboard as soon as it can be typed in.
  useEffect(() => {
    if (list !== null) form.current?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
  }, [list]);
  return (
    <form
      ref={form}
      className="side-form hl-link-form"
      aria-label="Link this passage to another"
      onKeyDown={(e) => {
        // Esc closes the form, once the list of highlights under the box is closed.
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          props.onCancel();
        }
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!picked) return;
        setBusy(true);
        await props.onSave(picked, note);
        setBusy(false);
      }}
    >
      <Field label="Link to">
        <FileCombo
          id={`passage-to-${props.from}`}
          label="Link to"
          files={offered.map((h) => {
            const end = endOf(h);
            return {
              id: h.id,
              name: passageWords(end, 70),
              words: `${h.fileName} ${h.comment} ${(h.tags ?? []).join(' ')}`,
              detail: passagePlace(end),
            };
          })}
          value={picked}
          onChange={setPicked}
          placeholder={list === null ? 'Listing the highlights…' : 'Words, file or tag'}
          disabled={list === null}
          listLabel="Highlights to link to"
          noMatch="No highlight has that in it."
          none="No other highlight to link to yet."
        />
      </Field>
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
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy || !picked}>
          {busy ? 'Linking…' : 'Link'}
        </button>
      </div>
    </form>
  );
}
