import { useEffect, useRef, useState } from 'react';
import type { Resolution, ThreadReply } from '../../shared/types';
import { MentionArea, type MentionDoc, type MentionPerson, Mentions } from './Mention';
import { fmtDate, Icon, SealCheck } from './ui';

/** Which text is being changed: the opening comment, or one reply. */
const OPENING = 'opening';

/**
 * The comment on a highlight or captured frame and the replies under it. The comment opens the thread: until there
 * is one, Reply writes it. A box to type in appears only once Reply or Edit is pressed. Anyone who can mark the
 * document can reply and resolve; a reply is changed or deleted only by whoever wrote it. A resolved thread folds
 * away to one line until it is opened again.
 */
export function Thread(props: {
  /** The highlight's or frame's own comment, and who may change it. */
  opening: { text: string; canEdit: boolean; onSave(text: string): Promise<boolean> };
  replies: ThreadReply[];
  resolved?: Resolution;
  /** Whether this person can reply and resolve: an owner or reviewer, on a project that can still change. */
  canWrite: boolean;
  /** This person's member id, to know which replies are theirs. */
  me: string;
  /** What the thread is under, for screen readers: "the highlight on page 3". */
  about: string;
  /** Open the box straight away: the highlight was just made and is waiting for its comment. */
  startWriting?: boolean;
  name(by: string): string;
  docs: MentionDoc[];
  /** The project's people, to mention with @. */
  people: MentionPerson[];
  onOpenDoc(evidenceId: string): void;
  onReply(body: string): Promise<boolean>;
  onEdit(replyId: string, body: string): Promise<boolean>;
  onDelete(replyId: string): Promise<boolean>;
  onResolve(resolved: boolean): Promise<boolean>;
}) {
  const [draft, setDraft] = useState('');
  const [writing, setWriting] = useState(Boolean(props.startWriting));
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (props.startWriting) setWriting(true);
  }, [props.startWriting]);
  /** What was already here when the thread was shown: anything after it settles in as it arrives. */
  const seen = useRef<Set<string> | null>(null);
  seen.current ??= new Set([...props.replies.map((r) => r.id), ...(props.opening.text ? [OPENING] : [])]);
  const fresh = (id: string) => !seen.current!.has(id);
  /** Set when this person resolves it here, so the seal is pressed on once, not each time the thread is drawn. */
  const [sealed, setSealed] = useState(false);

  const comment = props.opening.text;
  const live = props.replies.filter((r) => !r.deletedAt).length;
  const canStart = comment ? props.canWrite : props.opening.canEdit;

  const run = async (fn: () => Promise<boolean>, after?: () => void) => {
    setBusy(true);
    try {
      if (await fn()) after?.();
    } finally {
      setBusy(false);
    }
  };

  const stopWriting = () => {
    setWriting(false);
    setDraft('');
  };
  const send = () =>
    void run(
      // The first thing written is the comment itself; after it, each is a reply.
      () => (comment ? props.onReply(draft) : props.opening.onSave(draft)),
      stopWriting,
    );

  if (props.resolved && !unfolded) {
    return (
      <div className="thread-folded">
        <span className="thread-seal">
          <SealCheck size={15} pressed={sealed} />
        </span>
        <span className="muted small">
          Resolved by {props.name(props.resolved.by)} · {fmtDate(props.resolved.at)}
          {live > 0 && ` · ${live} ${live === 1 ? 'reply' : 'replies'}`}
        </span>
        <span className="grow" />
        <button className="small" onClick={() => setUnfolded(true)} aria-label={`Show the thread on ${props.about}`}>
          Show
        </button>
      </div>
    );
  }

  /** A box for changing a text already written. Its button saves; Escape or Cancel leaves it as it was. */
  const editor = (id: string, onSave: (body: string) => Promise<boolean>, label: string) => {
    if (editing?.id !== id) return null;
    const save = () =>
      void run(
        () => onSave(editing.body),
        () => setEditing(null),
      );
    return (
      <>
        <MentionArea
          id={`thread-edit-${id}`}
          rows={Math.min(6, Math.max(2, editing.body.split('\n').length))}
          value={editing.body}
          docs={props.docs}
          people={props.people}
          autoFocus
          ariaLabel={label}
          onChange={(body) => setEditing({ id, body })}
          onSubmit={save}
          submitLabel="Save"
          // The comment may be emptied; a reply is deleted instead.
          canSubmit={!busy && (id === OPENING || editing.body.trim() !== '')}
          onCancel={() => setEditing(null)}
        />
      </>
    );
  };

  /** Small actions on a comment or reply, shown on hover and on keyboard focus. */
  const actions = (edit: () => void, remove?: () => void, what = 'reply') => (
    <span className="thread-actions">
      <button className="thread-act" aria-label={`Edit your ${what}`} title="Edit" onClick={edit}>
        <Icon name="pencil" size={14} />
      </button>
      {remove && (
        <button
          className="thread-act"
          aria-label={`Delete your ${what}`}
          title="Delete"
          disabled={busy}
          onClick={remove}
        >
          <Icon name="trash" size={14} />
        </button>
      )}
    </span>
  );

  return (
    <div className="thread" role="group" aria-label={`Comment and replies on ${props.about}`}>
      {comment &&
        (editor(OPENING, props.opening.onSave, `Change the comment on ${props.about}`) || (
          <div className={`thread-item thread-opening${fresh(OPENING) ? ' fresh' : ''}`}>
            <p className="hl-note-comment">
              <Mentions text={comment} onOpen={props.onOpenDoc} />
            </p>
            {props.opening.canEdit && actions(() => setEditing({ id: OPENING, body: comment }), undefined, 'comment')}
          </div>
        ))}
      {props.replies.length > 0 && (
        <ol className="thread-replies">
          {props.replies.map((r) => (
            <li
              key={r.id}
              className={`thread-item${r.deletedAt ? ' deleted' : ''}${fresh(r.id) && !r.deletedAt ? ' fresh' : ''}`}
            >
              {r.deletedAt ? (
                <span className="muted small">A reply by {props.name(r.by)} was deleted.</span>
              ) : (
                editor(r.id, (body) => props.onEdit(r.id, body), 'Change your reply') || (
                  <>
                    <span className="thread-who small">
                      <strong>{props.name(r.by)}</strong>
                      <span className="muted">
                        {fmtDate(r.at)}
                        {r.editedAt && ' · edited'}
                      </span>
                      {props.canWrite &&
                        r.by === props.me &&
                        actions(
                          () => setEditing({ id: r.id, body: r.body }),
                          () => void run(() => props.onDelete(r.id)),
                        )}
                    </span>
                    <p className="hl-note-comment">
                      <Mentions text={r.body} onOpen={props.onOpenDoc} />
                    </p>
                  </>
                )
              )}
            </li>
          ))}
        </ol>
      )}
      {writing && canStart ? (
        <>
          <MentionArea
            id={`thread-reply-${props.about}`}
            rows={Math.min(6, Math.max(2, draft.split('\n').length))}
            value={draft}
            docs={props.docs}
            people={props.people}
            autoFocus
            placeholder={
              comment
                ? 'Reply. Type @ to mention a person or a document.'
                : 'Add a comment. Type @ to mention a person or a document.'
            }
            ariaLabel={comment ? `Reply on ${props.about}` : `Comment on ${props.about}`}
            onChange={setDraft}
            onSubmit={send}
            submitLabel={comment ? 'Send reply' : 'Save comment'}
            canSubmit={!busy && draft.trim() !== ''}
            onCancel={stopWriting}
          />
        </>
      ) : (
        (canStart || (props.canWrite && (comment || live > 0))) && (
          <div className="thread-tools">
            {canStart && (
              <button className="small" onClick={() => setWriting(true)}>
                Reply
              </button>
            )}
            <span className="grow" />
            {/* Nothing to settle until something has been said. */}
            {props.canWrite && (comment || live > 0 || props.resolved) && (
              <button
                className="small"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => props.onResolve(!props.resolved),
                    () => {
                      setSealed(!props.resolved);
                      setUnfolded(false);
                    },
                  )
                }
              >
                {props.resolved ? 'Reopen' : 'Resolve'}
              </button>
            )}
          </div>
        )
      )}
      {props.resolved && (
        <span className="muted small">
          Resolved by {props.name(props.resolved.by)} · {fmtDate(props.resolved.at)}
        </span>
      )}
    </div>
  );
}
