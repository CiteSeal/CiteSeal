import { clip } from '../../shared/text';
import { useEffect, useRef, useState } from 'react';
import { type Annotation, type FileNote, type FileNotePatch, type Finding, type FrameGrab, type FrameNote, HIGHLIGHT_COLORS, type HighlightColor } from '../../shared/types';
import { MentionArea, type MentionDoc, Mentions } from './Mention';
import { clock } from '../../shared/time';
import { Field, fmtDate, Icon, Loading } from './ui';

// The panel beside the page on the review screen: the file's details, findings, and the frames taken from a video.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const sayDate = (d: string) => {
  const [y, m, day] = d.split('-');
  return [day && String(Number(day)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
};

/** The file's labels, as they stand. */
export function Details({ note, readOnly }: { note: FileNote | null; readOnly: boolean }) {
  if (!note || !(note.title || note.category || note.tags.length > 0 || note.authoredAt)) {
    return <p className="muted small">{readOnly ? 'This file has no labels yet.' : 'No title, category, tags or date yet. Add them here, or ask the assistant to label the files.'}</p>;
  }
  return (
    <dl className="doc-details">
      {note.title && <><dt>Title</dt><dd>{note.title}</dd></>}
      {note.category && <><dt>Category</dt><dd>{note.category}</dd></>}
      {note.tags.length > 0 && <><dt>Tags</dt><dd className="row wrap">{note.tags.map((t) => <span key={t} className="chip">{t}</span>)}</dd></>}
      {note.authoredAt && <><dt>Written</dt><dd>{sayDate(note.authoredAt)}{note.authoredBasis && <div className="muted small">{note.authoredBasis}</div>}</dd></>}
    </dl>
  );
}

export function DetailsForm({ note, onSave, onCancel }: { note: FileNote | null; onSave(patch: FileNotePatch): Promise<void>; onCancel(): void }) {
  const [title, setTitle] = useState(note?.title ?? '');
  const [category, setCategory] = useState(note?.category ?? '');
  const [tags, setTags] = useState((note?.tags ?? []).join(', '));
  const [authoredAt, setAuthoredAt] = useState(note?.authoredAt ?? '');
  const [basis, setBasis] = useState(note?.authoredBasis ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const date = authoredAt.trim();
    await onSave({
      title, category, tags: tags.split(',').map((t) => t.trim()).filter(Boolean), authoredAt: date,
      // A date somebody typed says so, unless they said where it comes from.
      authoredBasis: date ? (basis.trim() || 'entered by a reviewer') : '',
    });
    setBusy(false);
  };
  return (
    <form className="side-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label="Title" hint="What the document is, in the words of its own heading."><input id="details-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label="Category" hint="One broad kind: contract, email, transcript."><input id="details-category" value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)} /></Field>
      <Field label="Tags" hint="Separated by commas."><input id="details-tags" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
      <Field label="Date written" hint="YYYY, YYYY-MM or YYYY-MM-DD: the date on the document, not the file's."><input id="details-date" value={authoredAt} placeholder="YYYY-MM-DD" onChange={(e) => setAuthoredAt(e.target.value)} /></Field>
      <Field label="Where that date comes from"><input id="details-basis" value={basis} maxLength={200} placeholder="date at the top of the letter" onChange={(e) => setBasis(e.target.value)} /></Field>
      <div className="row end">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button id="details-save" type="submit" className="primary" disabled={busy}>Save</button>
      </div>
    </form>
  );
}

/** Writing a finding from the document: one that quotes the selected words, or one about the document as a whole. */
export function FindingBox(props: {
  about: string; unit: string; page?: number; quote?: string; docs: MentionDoc[]; onCancel(): void;
  onSave(f: { title: string; summary: string; severity: Finding['severity'] }): Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<Finding['severity']>('info');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await props.onSave({ title, summary, severity });
    setBusy(false);
  };
  return (
    <form className="side-form" aria-label={props.quote ? 'A finding that quotes the selected words' : 'A finding about this document'} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {props.quote
        ? (
          <div className="hl-note cited">
            <span className="hl-note-where">{props.unit} {props.page}</span>
            <span className="hl-note-quote">“{clip(props.quote, 400)}”</span>
            <span className="muted small">The app checks these words against the stored {props.unit} when you save.</span>
          </div>
        )
        : <p className="muted small">About {props.about} as a whole. It quotes nothing, so it is saved as a note with your name; select words in the document first to quote them.</p>}
      <Field label="Title"><input id="doc-finding-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label="What you found" hint="Type @ to mention another document."><MentionArea id="doc-finding-summary" rows={3} value={summary} docs={props.docs} onChange={setSummary} /></Field>
      <Field label="Severity">
        <select className="fit" id="doc-finding-severity" value={severity} onChange={(e) => setSeverity(e.target.value as Finding['severity'])}>
          <option value="info">Info</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
        </select>
      </Field>
      <div className="row end">
        <button type="button" onClick={props.onCancel}>Cancel</button>
        <button id="doc-finding-save" type="submit" className="primary" disabled={busy || !title.trim() || !summary.trim()}>Save</button>
      </div>
    </form>
  );
}

/** A captured frame, large, with the notes placed on it. Clicking the picture places a new one. */
export function FrameStage({ grab, picture, readOnly, onAdd }: { grab: FrameGrab; picture?: string; readOnly: boolean; onAdd(x: number, y: number): void }) {
  if (!picture) return <Loading compact label="Fetching the picture…" />;
  return (
    <div className="frame-wrap">
      <img
        className={`frame-picture${readOnly ? '' : ' can-note'}`} src={picture} alt={`Frame at ${clock(grab.atSeconds)}`}
        onClick={(e) => {
          if (readOnly) return;
          const r = e.currentTarget.getBoundingClientRect();
          onAdd((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        }}
      />
      {grab.notes.map((n, i) => (
        <span key={n.id} className="frame-pin" style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }} title={n.text || 'A note with nothing written yet'}>{i + 1}</span>
      ))}
    </div>
  );
}

/** One captured frame in the panel: its picture and moment, a comment, and the notes placed on the picture. */
export function GrabCard(props: {
  grab: FrameGrab; picture?: string; open: boolean; readOnly: boolean; by: string; docs: MentionDoc[]; focusNote: string | null;
  onOpen(): void; onSeek(): void; onSave(patch: { comment?: string; notes?: FrameNote[] }): void; onRemove(): void; onOpenDoc(evidenceId: string): void;
}) {
  const g = props.grab;
  const [comment, setComment] = useState(g.comment);
  useEffect(() => setComment(g.comment), [g.comment]);
  const setNote = (id: string, text: string) => props.onSave({ notes: g.notes.map((n) => (n.id === id ? { ...n, text } : n)) });
  return (
    <div className={`hl-note grab${props.open ? ' active' : ''}`}>
      <div className="grab-head">
        <button className="grab-thumb" onClick={props.onOpen} aria-pressed={props.open} aria-label={`${props.open ? 'Close' : 'Open'} the frame at ${clock(g.atSeconds)}`}>
          {props.picture ? <img src={props.picture} alt="" /> : <span className="muted small">…</span>}
        </button>
        <div className="grab-meta">
          <button className="doc-link" title="Go to this moment in the video" onClick={props.onSeek}>{clock(g.atSeconds)}</button>
          <span className="muted small">By {props.by} · {fmtDate(g.updatedAt ?? g.at)}</span>
        </div>
      </div>
      {props.readOnly
        ? g.comment && <p className="hl-note-comment"><Mentions text={g.comment} onOpen={props.onOpenDoc} /></p>
        : (
          <MentionArea
            id={`grab-comment-${g.id}`} rows={2} value={comment} docs={props.docs} placeholder="What does this frame show? Type @ to mention a document."
            ariaLabel={`Comment on the frame at ${clock(g.atSeconds)}`} onChange={setComment} onBlur={() => comment.trim() !== g.comment && props.onSave({ comment })}
          />
        )}
      {g.notes.length > 0 && (
        <ol className="grab-notes">
          {g.notes.map((n) => (
            <li key={n.id}>
              {props.readOnly
                ? <span>{n.text || <span className="muted">Nothing written</span>}</span>
                : (
                  <>
                    <input defaultValue={n.text} autoFocus={props.focusNote === n.id} placeholder="What is at this spot?" aria-label={`Note ${g.notes.indexOf(n) + 1} on the frame`}
                      onBlur={(e) => e.target.value.trim() !== n.text && setNote(n.id, e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                    <button className="chip-x" aria-label={`Remove note ${g.notes.indexOf(n) + 1}`} onClick={() => props.onSave({ notes: g.notes.filter((x) => x.id !== n.id) })}><Icon name="close" size={11} /></button>
                  </>
                )}
            </li>
          ))}
        </ol>
      )}
      {!props.readOnly && (
        <div className="hl-note-tools">
          <span className="muted small">{props.open ? 'Click the picture to add a note.' : 'Open it to put notes on the picture.'}</span>
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>Remove frame</button>
        </div>
      )}
    </div>
  );
}

export function Note(props: {
  a: Annotation; active: boolean; readOnly: boolean; by: string; where: string; also?: string; docs: MentionDoc[]; onOpen(evidenceId: string): void;
  /** What an area highlight is an area of: "page", or "picture" on a picture file. */
  areaOf?: string;
  onPick(): void; onSave(patch: { comment?: string; color?: HighlightColor }): void; onRemove(): void;
}) {
  const { a } = props;
  const [comment, setComment] = useState(a.comment);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setComment(a.comment), [a.comment]);
  // A highlight just made is waiting for its comment.
  useEffect(() => { if (props.active && !props.readOnly && a.comment === '') box.current?.focus(); }, [props.active, props.readOnly, a.comment]);
  return (
    <div className={`hl-note${props.active ? ' active' : ''}`}>
      <button className="hl-note-head" onClick={props.onPick}>
        <span className={`swatch hl-note-dot mark-${a.color}`} aria-hidden="true">{a.point?.n}</span>
        <span className="hl-note-where">{props.where}</span>
      </button>
      {a.point
        ? <span className="hl-note-quote muted">Point {a.point.n} on the {props.areaOf ?? 'page'}</span>
        : a.region
        ? <span className="hl-note-quote muted">An area of the {props.areaOf ?? 'page'}</span>
        : <span className="hl-note-quote">“{clip(a.quote, 220)}”</span>}
      {props.readOnly
        ? a.comment && <p className="hl-note-comment"><Mentions text={a.comment} onOpen={props.onOpen} /></p>
        : (
          <>
            <MentionArea
              boxRef={box} id={`comment-${a.id}`} rows={Math.min(6, Math.max(2, comment.split('\n').length))} value={comment} docs={props.docs}
              placeholder="Add a comment. Type @ to mention another document." ariaLabel={`Comment on the highlight on ${props.where}`}
              onChange={setComment} onBlur={() => comment.trim() !== a.comment && props.onSave({ comment })}
            />
            {/* While it can be edited the comment shows as typed; what it mentions is offered as links beneath. */}
            {/@\[/.test(a.comment) && <div className="hl-note-mentions"><Mentions text={a.comment} onOpen={props.onOpen} /></div>}
          </>
        )}
      <span className="muted small">By {props.by} · {fmtDate(a.updatedAt ?? a.at)}</span>
      {props.also && <span className="muted small">{props.also}</span>}
      {!props.readOnly && (
        <div className="hl-note-tools">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch mark-${c}${c === a.color ? ' on' : ''}`} aria-label={`Change the highlight to ${c}`} aria-pressed={c === a.color} onClick={() => c !== a.color && props.onSave({ color: c })} />
          ))}
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>Remove highlight</button>
        </div>
      )}
    </div>
  );
}
