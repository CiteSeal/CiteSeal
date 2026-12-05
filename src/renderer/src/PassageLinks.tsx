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
  if (props.readOnly && mine.length === 0) return null;
  return (
    <div className="hl-links">
      {mine.length > 0 && (
        <ul className="hl-link-list" aria-label="Linked passages">
          {mine.map((l) => {
            const [a, b] = l.ends;
            const [here, there] = a.annotationId === props.annotationId ? [a, b] : [b, a];
            return (
              <li key={l.id} data-passage-link={l.id}>
                <Icon name="link" size={13} />
                <div className="hl-link-body">
                  <button
                    className="doc-link hl-link-quote"
                    title={`Open ${passagePlace(there)}`}
                    onClick={() => props.onOpen(there.evidenceId, there.page)}
                  >
                    {passageWords(there, 90)}
                  </button>
                  <span className="muted small">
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
  return (
    <form
      className="side-form hl-link-form"
      aria-label="Link this passage to another"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!picked) return;
        setBusy(true);
        await props.onSave(picked, note);
        setBusy(false);
      }}
    >
      <Field label="The other passage">
        <FileCombo
          id={`passage-to-${props.from}`}
          label="The other passage"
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
          placeholder={list === null ? "Listing the project's highlights…" : 'Words, document, comment or tag'}
          disabled={list === null}
          listLabel="Highlights to link to"
          noMatch="No highlight in this project has that in its words, document, comment or tags."
          none="Highlight the other passage first: a link joins two highlights."
        />
      </Field>
      <Field label="Why (optional)">
        <input
          value={note}
          maxLength={500}
          placeholder="contradicts, confirms, the reply to…"
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div className="row end">
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy || !picked}>
          Link
        </button>
      </div>
    </form>
  );
}
