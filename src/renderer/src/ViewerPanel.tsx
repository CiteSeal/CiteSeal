import { MENTION_REMOVAL, mentionPlaceCapital } from '../../shared/mentionLinks';
import { clip } from '../../shared/text';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type Annotation,
  type DocumentLink,
  type FileMention,
  type FileNote,
  type FactInput,
  type FileNotePatch,
  type Finding,
  type FrameGrab,
  type FrameNote,
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from '../../shared/types';
import { MentionArea, type MentionDoc, Mentions } from './Mention';
import { clock } from '../../shared/time';
import { Field, fmtDate, Icon, Loading, shortHash } from './ui';
import { sayDate } from './filesShared';
import { draftInput, draftReady, EMPTY_DRAFT, type FactDraft, FactFields } from './FactFields';
import { Picker } from './Picker';
import { Marked } from './FileFilter';

/** A frame's point is yellow until it is given a color. */
const colorOf = (n: { color?: HighlightColor }): HighlightColor => n.color ?? 'yellow';

/** One button for each highlight color, the one in use pressed. */
function Swatches(props: {
  value?: HighlightColor;
  label(c: HighlightColor): string;
  onPick(c: HighlightColor): void;
}) {
  return HIGHLIGHT_COLORS.map((c) => (
    <button
      key={c}
      className={`swatch mark-${c}${c === props.value ? ' on' : ''}`}
      aria-label={props.label(c)}
      aria-pressed={c === props.value}
      title={props.label(c)}
      onClick={() => props.onPick(c)}
    />
  ));
}

// The panel beside the page on the review screen: the file's details, findings, and the frames taken from a video.

/** The file's labels, as they stand. */
export function Details({ note, readOnly }: { note: FileNote | null; readOnly: boolean }) {
  if (!note || !(note.title || note.category || note.tags.length > 0 || note.authoredAt)) {
    return (
      <p className="muted small">
        {readOnly
          ? 'This file has no labels yet.'
          : 'No title, category, tags or date yet. Add them here, or ask the assistant to label the files.'}
      </p>
    );
  }
  return (
    <dl className="doc-details">
      {note.title && (
        <>
          <dt>Title</dt>
          <dd>{note.title}</dd>
        </>
      )}
      {note.category && (
        <>
          <dt>Category</dt>
          <dd>{note.category}</dd>
        </>
      )}
      {note.tags.length > 0 && (
        <>
          <dt>Tags</dt>
          <dd className="row wrap">
            {note.tags.map((t) => (
              <span key={t} className="chip">
                {t}
              </span>
            ))}
          </dd>
        </>
      )}
      {note.authoredAt && (
        <>
          <dt>Written</dt>
          <dd>
            {sayDate(note.authoredAt)}
            {note.authoredBasis && <div className="muted small">{note.authoredBasis}</div>}
          </dd>
        </>
      )}
    </dl>
  );
}

export function DetailsForm({
  note,
  onSave,
  onCancel,
}: {
  note: FileNote | null;
  onSave(patch: FileNotePatch): Promise<void>;
  onCancel(): void;
}) {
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
      title,
      category,
      tags: tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      authoredAt: date,
      // A date somebody typed says so, unless they said where it comes from.
      authoredBasis: date ? basis.trim() || 'entered by a reviewer' : '',
    });
    setBusy(false);
  };
  return (
    <form
      className="side-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="Title" hint="What the document is, in the words of its own heading.">
        <input id="details-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field label="Category" hint="One broad kind: contract, email, transcript.">
        <input id="details-category" value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)} />
      </Field>
      <Field label="Tags" hint="Separated by commas.">
        <input id="details-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
      </Field>
      <Field label="Date written" hint="YYYY, YYYY-MM or YYYY-MM-DD: the date on the document, not the file's.">
        <input
          id="details-date"
          value={authoredAt}
          placeholder="YYYY-MM-DD"
          onChange={(e) => setAuthoredAt(e.target.value)}
        />
      </Field>
      <Field label="Where that date comes from">
        <input
          id="details-basis"
          value={basis}
          maxLength={200}
          placeholder="date at the top of the letter"
          onChange={(e) => setBasis(e.target.value)}
        />
      </Field>
      <div className="row end">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button id="details-save" type="submit" className="primary" disabled={busy}>
          Save
        </button>
      </div>
    </form>
  );
}

/** One link between this file and another, read as a sentence, with its grounds. */
/** The places a file mentions another, each a press away from being opened there. */
export function MentionPlaces(props: { mentions: FileMention[]; onOpen(m: FileMention): void; small?: boolean }) {
  return (
    <ul className="mention-places">
      {props.mentions.map((m) => (
        <li key={`${m.where}:${m.id}`}>
          <button
            className={`doc-link${props.small ? ' small' : ''}`}
            title="Open the document at this place"
            onClick={() => props.onOpen(m)}
          >
            {mentionPlaceCapital(m)}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function LinkCard(props: {
  l: DocumentLink;
  readOnly: boolean;
  /** Just made, or just followed here from the other file: its two rings close as it is set down. */ fresh?: boolean;
  by: string;
  opening: boolean;
  onOpen(f: FileNote): void;
  /** Open the document where a mention is written. */
  onOpenPlace(m: FileMention): void;
  onRemove(): void;
}) {
  const { link, outgoing, other } = props.l;
  // A link worked out from mentions is not stored: it says where the mentions are and goes with them.
  const mentions = link.mentions;
  // So is one the app found between a plain-text copy and its original: it goes when their words no longer agree.
  const found = link.textCopy !== undefined;
  const file = other ? (
    <button
      className="doc-link"
      disabled={props.opening}
      title={`Open ${other.path}`}
      onClick={() => props.onOpen(other)}
    >
      {other.title || other.name}
    </button>
  ) : (
    <span className="muted">a file no longer listed</span>
  );
  return (
    <div className={`hl-note linked${props.fresh ? ' fresh' : ''}`} data-link={link.id}>
      <span className="linked-line">
        <svg
          className="link-mark"
          width="20"
          height="12"
          viewBox="0 0 20 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect className="link-ring from" x="1" y="2.25" width="10.5" height="7.5" rx="3.75" />
          <rect className="link-ring to" x="8.5" y="2.25" width="10.5" height="7.5" rx="3.75" />
        </svg>
        <span>
          {mentions && !outgoing ? (
            <>
              This file <strong>is mentioned by</strong> {file}
            </>
          ) : outgoing ? (
            <>
              This file <strong>{link.relation}</strong> {file}
            </>
          ) : (
            <>
              {file} <strong>{link.relation}</strong> this file
            </>
          )}
        </span>
      </span>
      {other?.title && <span className="muted small">{other.name}</span>}
      {link.note && <p className="hl-note-comment">{link.note}</p>}
      {mentions && <MentionPlaces mentions={mentions} onOpen={props.onOpenPlace} small />}
      <span className="muted small">
        {found ? 'Found by the app' : `${mentions ? 'First mentioned by' : 'By'} ${props.by}`} · {fmtDate(link.at)}
      </span>
      {mentions && !props.readOnly && <span className="muted small">{MENTION_REMOVAL}</span>}
      {!mentions && !found && !props.readOnly && (
        <div className="hl-note-tools">
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>
            Remove link
          </button>
        </div>
      )}
    </div>
  );
}

/** Ways two files commonly relate, offered as the relation is typed. Any other wording is taken as well. */
const RELATIONS = [
  'is attached to',
  'replies to',
  'refers to',
  'is a later version of',
  'is a copy of',
  'is the signed copy of',
  'is a translation of',
];

/**
 * Linking this file to another of the project's files: how it relates, which file, and the grounds.
 * The other file is found by typing part of its name, title or folder; arrow keys move through the
 * list, Enter chooses.
 */
export function LinkForm(props: {
  files(): Promise<FileNote[]>;
  onCancel(): void;
  onSave(toKey: string, relation: string, note: string): Promise<void>;
}) {
  const [files, setFiles] = useState<FileNote[] | null>(null);
  const [relation, setRelation] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<FileNote | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useRef(props.files);
  useEffect(() => {
    let gone = false;
    void load.current().then((list) => {
      if (!gone) setFiles(list);
    });
    return () => {
      gone = true;
    };
  }, []);
  const q = query.trim().toLowerCase();
  const matching =
    open && !picked && files
      ? files.filter((f) => `${f.name} ${f.title ?? ''} ${f.path}`.toLowerCase().includes(q))
      : [];
  const offered = matching.slice(0, 8);
  const choose = (f: FileNote) => {
    setPicked(f);
    setOpen(false);
  };
  /** The common wordings that hold what is typed so far, offered while the relation box has the keyboard. */
  const [wording, setWording] = useState(false);
  const [wordAt, setWordAt] = useState(-1);
  const typed = relation.trim().toLowerCase();
  const worded = wording ? RELATIONS.filter((r) => r.includes(typed) && r !== typed) : [];
  const word = (r: string) => {
    setRelation(r);
    setWording(false);
    setWordAt(-1);
  };
  const save = async () => {
    if (!picked) return;
    setBusy(true);
    await props.onSave(picked.key, relation, note);
    setBusy(false);
  };
  return (
    <form
      className="side-form"
      aria-label="Link this file to another"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="This file…">
        <div className="mention-box">
          <input
            id="link-relation"
            value={relation}
            maxLength={80}
            placeholder="replies to"
            autoComplete="off"
            autoFocus
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={worded.length > 0}
            aria-controls="link-relation-list"
            aria-activedescendant={wordAt >= 0 && worded[wordAt] ? `link-relation-list-${wordAt}` : undefined}
            onChange={(e) => {
              setRelation(e.target.value);
              setWording(true);
              setWordAt(-1);
            }}
            onFocus={() => setWording(true)}
            onBlur={() => setWording(false)}
            onKeyDown={(e) => {
              if (worded.length === 0) return;
              if (e.key === 'ArrowDown') setWordAt((i) => (i + 1) % worded.length);
              else if (e.key === 'ArrowUp') setWordAt((i) => (i <= 0 ? worded.length - 1 : i - 1));
              // Enter takes a suggestion only once one is pointed at: what was typed stands otherwise.
              else if (e.key === 'Enter' && wordAt >= 0) word(worded[wordAt]);
              else if (e.key === 'Escape') setWording(false);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
          {worded.length > 0 && (
            <ul
              className="mention-list"
              id="link-relation-list"
              role="listbox"
              aria-label="Common ways two files relate"
            >
              {worded.map((r, i) => (
                <li
                  key={r}
                  id={`link-relation-list-${i}`}
                  role="option"
                  aria-selected={i === wordAt}
                  className={i === wordAt ? 'on' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    word(r);
                  }}
                  onMouseEnter={() => setWordAt(i)}
                >
                  {r}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Field>
      <Field label="The other file">
        <div className="mention-box">
          <input
            id="link-file"
            value={picked ? picked.name : query}
            placeholder={files === null ? "Listing the project's files…" : 'Name, title or folder'}
            autoComplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={offered.length > 0}
            aria-controls="link-file-list"
            aria-activedescendant={offered[at] ? `link-file-list-${at}` : undefined}
            onChange={(e) => {
              setPicked(null);
              setQuery(e.target.value);
              setOpen(true);
              setAt(0);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (offered.length === 0) return;
              if (e.key === 'ArrowDown') setAt((i) => (i + 1) % offered.length);
              else if (e.key === 'ArrowUp') setAt((i) => (i - 1 + offered.length) % offered.length);
              else if (e.key === 'Enter') choose(offered[at]);
              else if (e.key === 'Escape') setOpen(false);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
          {offered.length > 0 && (
            <ul className="mention-list" id="link-file-list" role="listbox" aria-label="Files to link to">
              {offered.map((f, i) => (
                // Chosen on mouse-down so the box keeps the keyboard and is not treated as left.
                <li
                  key={f.key}
                  id={`link-file-list-${i}`}
                  role="option"
                  aria-selected={i === at}
                  className={i === at ? 'on' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(f);
                  }}
                  onMouseEnter={() => setAt(i)}
                >
                  <span>
                    <Marked text={f.name} query={query.trim()} />
                  </span>
                  <span className="muted small">{f.title ? `${f.title} · ${f.path}` : f.path}</span>
                </li>
              ))}
              {matching.length > offered.length && (
                <li className="muted small list-more" role="presentation">
                  {matching.length - offered.length} more. Type more of the name to narrow them.
                </li>
              )}
            </ul>
          )}
          {open && !picked && files !== null && matching.length === 0 && (
            <div className="mention-list muted small" role="status">
              {files.length === 0
                ? 'The project has no other file to link to.'
                : 'No file in this project has that in its name, title or folder.'}
            </div>
          )}
        </div>
      </Field>
      <Field label="Grounds (optional)">
        <textarea
          id="link-note"
          rows={2}
          value={note}
          placeholder="Why you say so"
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div className="row end">
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
        <button
          id="link-save"
          type="submit"
          className="primary"
          disabled={busy || !picked || relation.trim().length < 3}
        >
          Link
        </button>
      </div>
    </form>
  );
}

/** Writing a finding from the document: one that quotes the selected words, or one about the document as a whole. */
export function FindingBox(props: {
  about: string;
  unit: string;
  page?: number;
  quote?: string;
  docs: MentionDoc[];
  onCancel(): void;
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
    <form
      className="side-form"
      aria-label={props.quote ? 'A finding that quotes the selected words' : 'A finding about this document'}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {props.quote ? (
        <div className="hl-note cited">
          <span className="hl-note-where">
            {props.unit} {props.page}
          </span>
          <span className="hl-note-quote">“{clip(props.quote, 400)}”</span>
          <span className="muted small">The app checks these words against the stored {props.unit} when you save.</span>
        </div>
      ) : (
        <p className="muted small">
          About {props.about} as a whole. It quotes nothing, so it is saved as a note with your name; select words in
          the document first to quote them.
        </p>
      )}
      <Field label="Title">
        <input id="doc-finding-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field label="What you found" hint="Type @ to mention another document.">
        <MentionArea id="doc-finding-summary" rows={3} value={summary} docs={props.docs} onChange={setSummary} />
      </Field>
      <Field label="Severity">
        <Picker
          className="fit"
          id="doc-finding-severity"
          value={severity}
          onChange={(v) => setSeverity(v as Finding['severity'])}
        >
          <option value="info">Info</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </Picker>
      </Field>
      <div className="row end">
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
        <button
          id="doc-finding-save"
          type="submit"
          className="primary"
          disabled={busy || !title.trim() || !summary.trim()}
        >
          Save
        </button>
      </div>
    </form>
  );
}

/** A fact for the chronology, quoting the words selected in the document. */
export function FactBox(props: {
  unit: string;
  page: number;
  quote: string;
  onCancel(): void;
  onSave(input: Omit<FactInput, 'citations'>): Promise<void>;
}) {
  const [draft, setDraft] = useState<FactDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await props.onSave(draftInput(draft));
    setBusy(false);
  };
  return (
    <form
      className="side-form"
      aria-label="A fact for the chronology that quotes the selected words"
      onSubmit={(e) => {
        e.preventDefault();
        if (draftReady(draft)) void save();
      }}
    >
      <div className="hl-note cited">
        <span className="hl-note-where">
          {props.unit} {props.page}
        </span>
        <span className="hl-note-quote">“{clip(props.quote, 400)}”</span>
        <span className="muted small">The app checks these words against the stored {props.unit} when you save.</span>
      </div>
      <FactFields draft={draft} onChange={setDraft} idPrefix="doc-fact" autoFocus />
      <div className="row end">
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
        <button id="doc-fact-save" type="submit" className="primary" disabled={busy || !draftReady(draft)}>
          Add to chronology
        </button>
      </div>
    </form>
  );
}

/** A captured frame, large, with the notes placed on it. Clicking the picture places a new one. */
export function FrameStage({
  grab,
  picture,
  readOnly,
  hot,
  fresh,
  onAdd,
  onPick,
}: {
  grab: FrameGrab;
  picture?: string;
  readOnly: boolean;
  /** The note whose field has the reader's attention in the panel: its pin is marked. */
  hot?: string | null;
  /** The note just placed: its pin settles onto the spot. */
  fresh?: string | null;
  onAdd(x: number, y: number): void;
  /** A pin was chosen: the panel shows what is written at it. */
  onPick?(noteId: string): void;
}) {
  if (!picture) return <Loading compact label="Fetching the picture…" />;
  return (
    <div className="frame-wrap">
      <img
        className={`frame-picture${readOnly ? '' : ' can-note'}`}
        src={picture}
        alt={`Frame at ${clock(grab.atSeconds)}`}
        onClick={(e) => {
          if (readOnly) return;
          const r = e.currentTarget.getBoundingClientRect();
          onAdd((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        }}
      />
      {grab.notes.map((n, i) => (
        <button
          key={n.id}
          className={`frame-pin mark-${colorOf(n)}${hot === n.id ? ' hot' : ''}${fresh === n.id ? ' fresh' : ''}`}
          style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }}
          title={n.text || 'A note with nothing written yet'}
          aria-label={`Note ${i + 1}: ${n.text || 'nothing written yet'}`}
          onClick={() => onPick?.(n.id)}
        >
          {i + 1}
        </button>
      ))}
    </div>
  );
}

/** The size of a picture of that shape shown whole inside a frame's small picture (94 by 54 within its border). */
const fit = (shape: number) =>
  shape > 94 / 54 ? { width: 94, height: Math.round(94 / shape) } : { width: Math.round(54 * shape), height: 54 };

/** One captured frame in the panel: its picture and moment, a comment, and the notes placed on the picture. */
export function GrabCard(props: {
  grab: FrameGrab;
  picture?: string;
  open: boolean;
  readOnly: boolean;
  by: string;
  /** The SHA-256 of the picture, which is a document of its own. */
  sha256?: string;
  docs: MentionDoc[];
  focusNote: string | null;
  /** The note whose pin was chosen on the picture, or whose field is in use. */
  hot?: string | null;
  onHot?(noteId: string | null): void;
  onOpen(): void;
  onSeek(): void;
  onSave(patch: { comment?: string; notes?: FrameNote[] }): void;
  onRemove(): void;
  onOpenDoc(evidenceId: string): void;
  /** The replies under it. */
  thread?: ReactNode;
}) {
  const g = props.grab;
  const [comment, setComment] = useState(g.comment);
  useEffect(() => setComment(g.comment), [g.comment]);
  /** The note whose point is being given a color. */
  const [coloring, setColoring] = useState<string | null>(null);
  /** The picture's width over its height, known once it has loaded. */
  const [shape, setShape] = useState(16 / 9);
  const setNote = (id: string, text: string) =>
    props.onSave({ notes: g.notes.map((n) => (n.id === id ? { ...n, text } : n)) });
  return (
    <div className={`hl-note grab${props.open ? ' active' : ''}`} data-mark={g.id}>
      <div className="grab-head">
        <button
          className="grab-thumb"
          onClick={props.onOpen}
          aria-pressed={props.open}
          aria-label={`${props.open ? 'Close' : 'Open'} the frame at ${clock(g.atSeconds)}`}
        >
          {props.picture ? (
            // The whole picture, so each note's point sits where it is on the frame.
            <span className="grab-pic" style={fit(shape)}>
              <img
                src={props.picture}
                alt=""
                onLoad={(e) => setShape(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight))}
              />
              {g.notes.map((n) => (
                <span
                  key={n.id}
                  className={`grab-dot mark-${colorOf(n)}${props.hot === n.id ? ' hot' : ''}`}
                  style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }}
                />
              ))}
            </span>
          ) : (
            <span className="muted small">…</span>
          )}
        </button>
        <div className="grab-meta">
          <button className="doc-link" title="Go to this moment in the video" onClick={props.onSeek}>
            {clock(g.atSeconds)}
          </button>
          <span className="muted small">
            By {props.by} · {fmtDate(g.updatedAt ?? g.at)}
          </span>
          {props.sha256 && (
            <span className="muted small" title={`The picture's fingerprint: SHA-256 ${props.sha256}`}>
              SHA-256 <span className="mono">{shortHash(props.sha256)}</span>
            </span>
          )}
        </div>
      </div>
      {!props.thread && (
        <>
          {props.readOnly ? (
            g.comment && (
              <p className="hl-note-comment">
                <Mentions text={g.comment} onOpen={props.onOpenDoc} />
              </p>
            )
          ) : (
            <MentionArea
              id={`grab-comment-${g.id}`}
              rows={2}
              value={comment}
              docs={props.docs}
              placeholder="What does this frame show? Type @ to mention a document."
              ariaLabel={`Comment on the frame at ${clock(g.atSeconds)}`}
              onChange={setComment}
              onBlur={() => comment.trim() !== g.comment && props.onSave({ comment })}
            />
          )}
        </>
      )}
      {g.notes.length > 0 && (
        <ol className="grab-notes">
          {g.notes.map((n, i) => (
            <li
              key={n.id}
              data-note={n.id}
              className={props.hot === n.id ? 'hot' : undefined}
              onMouseEnter={() => props.onHot?.(n.id)}
              onMouseLeave={() => props.onHot?.(null)}
            >
              {props.readOnly ? (
                <span className={`frame-pin inline mark-${colorOf(n)}`} aria-hidden="true">
                  {i + 1}
                </span>
              ) : (
                <button
                  className={`frame-pin inline mark-${colorOf(n)}`}
                  aria-label={`Note ${i + 1} is ${colorOf(n)}. Change its color`}
                  title="Change this point's color"
                  aria-expanded={coloring === n.id}
                  onClick={() => setColoring(coloring === n.id ? null : n.id)}
                >
                  {i + 1}
                </button>
              )}
              {props.readOnly ? (
                <span>{n.text || <span className="muted">Nothing written</span>}</span>
              ) : (
                <>
                  <input
                    defaultValue={n.text}
                    onFocus={() => props.onHot?.(n.id)}
                    autoFocus={props.focusNote === n.id}
                    placeholder="What is at this spot?"
                    aria-label={`Note ${i + 1} on the frame`}
                    onBlur={(e) => {
                      props.onHot?.(null);
                      if (e.target.value.trim() !== n.text) setNote(n.id, e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                    }}
                  />
                  <button
                    className="chip-x"
                    aria-label={`Remove note ${i + 1}`}
                    title={`Remove note ${i + 1}`}
                    onClick={() => props.onSave({ notes: g.notes.filter((x) => x.id !== n.id) })}
                  >
                    <Icon name="close" size={11} />
                  </button>
                </>
              )}
              {coloring === n.id && !props.readOnly && (
                <div className="grab-colors" role="group" aria-label={`Color of note ${i + 1}`}>
                  <Swatches
                    value={colorOf(n)}
                    label={(c) => c}
                    onPick={(c) => {
                      setColoring(null);
                      if (c !== colorOf(n))
                        props.onSave({ notes: g.notes.map((x) => (x.id === n.id ? { ...x, color: c } : x)) });
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {props.thread}
      {!props.readOnly && (
        <div className="hl-note-tools">
          <span className="muted small">
            {props.open ? 'Click the picture to add a note.' : 'Open it to put notes on the picture.'}
          </span>
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>
            Remove frame
          </button>
        </div>
      )}
    </div>
  );
}

export function Note(props: {
  a: Annotation;
  active: boolean;
  readOnly: boolean;
  by: string;
  where: string;
  also?: string;
  docs: MentionDoc[];
  onOpen(evidenceId: string, page?: number): void;
  /** What an area highlight is an area of: "page", or "picture" on a picture file. */
  areaOf?: string;
  onPick(): void;
  onSave(patch: { comment?: string; color?: HighlightColor }): void;
  onRemove(): void;
  /** The replies under it. */
  thread?: ReactNode;
}) {
  const { a } = props;
  const [comment, setComment] = useState(a.comment);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setComment(a.comment), [a.comment]);
  // A highlight just made is waiting for its comment.
  useEffect(() => {
    if (props.active && !props.readOnly && a.comment === '') box.current?.focus();
  }, [props.active, props.readOnly, a.comment]);
  return (
    <div className={`hl-note${props.active ? ' active' : ''}`} data-mark={a.id}>
      <button className="hl-note-head" onClick={props.onPick}>
        <span className={`swatch hl-note-dot mark-${a.color}`} aria-hidden="true">
          {a.point?.n}
        </span>
        <span className="hl-note-where">{props.where}</span>
      </button>
      {a.point ? (
        <span className="hl-note-quote muted">
          Point {a.point.n} on the {props.areaOf ?? 'page'}
        </span>
      ) : a.region ? (
        <span className="hl-note-quote muted">An area of the {props.areaOf ?? 'page'}</span>
      ) : (
        <span className="hl-note-quote">“{clip(a.quote, 220)}”</span>
      )}
      {/* With a thread, the comment opens it and is written there. */}
      {!props.thread && (
        <>
          {props.readOnly ? (
            a.comment && (
              <p className="hl-note-comment">
                <Mentions text={a.comment} onOpen={props.onOpen} />
              </p>
            )
          ) : (
            <>
              <MentionArea
                boxRef={box}
                id={`comment-${a.id}`}
                rows={Math.min(6, Math.max(2, comment.split('\n').length))}
                value={comment}
                docs={props.docs}
                placeholder="Add a comment. Type @ to mention another document."
                ariaLabel={`Comment on the highlight on ${props.where}`}
                onChange={setComment}
                onBlur={() => comment.trim() !== a.comment && props.onSave({ comment })}
              />
              {/* While it can be edited the comment shows as typed; what it mentions is offered as links beneath. */}
              {/@\[/.test(a.comment) && (
                <div className="hl-note-mentions">
                  <Mentions text={a.comment} onOpen={props.onOpen} />
                </div>
              )}
            </>
          )}
        </>
      )}
      <span className="muted small">
        By {props.by} · {fmtDate(a.updatedAt ?? a.at)}
      </span>
      {props.also && <span className="muted small">{props.also}</span>}
      {a.markedOn && (
        <span className="muted small">
          Marked on{' '}
          <button
            className="doc-link"
            title="Open the part this was marked on"
            onClick={() => props.onOpen(a.markedOn!.evidenceId, a.markedOn!.page)}
          >
            {a.markedOn.name}
          </button>
          , page {a.markedOn.page}
        </span>
      )}
      {props.thread}
      {!props.readOnly && (
        <div className="hl-note-tools">
          <Swatches
            value={a.color}
            label={(c) => `Change the highlight to ${c}`}
            onPick={(c) => c !== a.color && props.onSave({ color: c })}
          />
          <span className="grow" />
          <button className="small" onClick={props.onRemove}>
            Remove highlight
          </button>
        </div>
      )}
    </div>
  );
}
