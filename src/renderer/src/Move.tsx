import { useState } from 'react';
import { currentMember } from './derived';
import { CLOUD_LABEL, type MovableProject, type MovePlan, type MoveTarget, type Source } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { describeChoice, type FolderChoice, FolderPickerModal } from './Folders';
import { describeSource } from './Setup';
import { Busy, count, errorText, fmtDate, Icon, Modal } from './ui';
import { useLiveEffect } from './useLoader';

const labelOf = (s: Source) =>
  s.uploads ? 'Files added to this project' : `${CLOUD_LABEL.local} › ${s.localPath ?? 'folder'}`;

/**
 * In a team workspace: the projects kept on this computer that can be moved into it.
 * Shown on Home to owners and reviewers, the people who can create a project.
 */
export function MoveOffer({ ctx, openProject }: { ctx: Ctx; openProject(id: string): void }) {
  const { sync, workspace } = ctx.state;
  const me = currentMember(workspace);
  const [movable, setMovable] = useState<MovableProject[]>([]);
  const [moving, setMoving] = useState<MovableProject | null>(null);
  const [open, setOpen] = useState(false);
  const can = sync.signedIn && (me?.role === 'owner' || me?.role === 'reviewer');
  const projectIds = ctx.state.projects.map((p) => p.id).join(',');

  useLiveEffect(
    (live) => {
      if (!can) return;
      void api.listMovableProjects().then(
        (list) => {
          if (live()) setMovable(list.filter((p) => !p.movedTo));
        },
        () => {},
      );
    },
    [can, projectIds],
  );

  if (!can || movable.length === 0) return null;
  return (
    <section className="panel stack tight move-offer">
      <div className="row between">
        <div>
          <strong>Bring a project from this computer</strong>
          <div className="muted small">
            {count(movable.length, 'project', 'projects')} on this computer can be moved into {workspace.name}. It then
            belongs to you there, and you choose who else is on it.
          </div>
        </div>
        <button onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open &&
        movable.map((p) => (
          <div key={p.id} className="item">
            <div className="item-icon">
              <Icon name="folder" />
            </div>
            <div className="item-main">
              <div>
                <strong>{p.name}</strong>
              </div>
              <div className="muted small">
                {count(p.documents, 'document', 'documents')} · {count(p.findings, 'finding', 'findings')} ·{' '}
                {count(p.sessions, 'session', 'sessions')}
                {p.sources.length > 0 && (
                  <> · {p.sources.map((s) => (s.provider === 'local' ? labelOf(s) : describeSource(s))).join(' · ')}</>
                )}
              </div>
            </div>
            <button onClick={() => setMoving(p)}>Move to the team…</button>
          </div>
        ))}
      {moving && (
        <MoveModal
          ctx={ctx}
          project={moving}
          onClose={() => setMoving(null)}
          onMoved={() => {
            setMovable(movable.filter((x) => x.id !== moving.id));
            setMoving(null);
            openProject(moving.id);
          }}
        />
      )}
    </section>
  );
}

/** Choose where a project's documents are now, check them by fingerprint, then move the project. */
function MoveModal({
  ctx,
  project,
  onClose,
  onMoved,
}: {
  ctx: Ctx;
  project: MovableProject;
  onClose(): void;
  onMoved(): void;
}) {
  const local = project.sources.filter((s) => s.provider === 'local');
  const kept = project.sources.filter((s) => s.provider !== 'local');
  const [choices, setChoices] = useState<Record<string, FolderChoice>>({});
  const [picking, setPicking] = useState<Source | null>(null);
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [leaveBehind, setLeaveBehind] = useState(false);
  const [busy, setBusy] = useState<'checking' | 'moving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const noCloud = ctx.state.connections.length === 0;

  const targets = (): Record<string, MoveTarget> =>
    Object.fromEntries(
      Object.entries(choices).map(([id, c]) => [id, { connectionId: c.connectionId, root: c.folder }]),
    );

  const check = async () => {
    setBusy('checking');
    setError(null);
    try {
      setPlan(await api.planMove(project.id, targets()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const move = async () => {
    setBusy('moving');
    setError(null);
    try {
      await api.moveProject(project.id, targets(), leaveBehind);
      await ctx.refresh();
      ctx.notify(
        `“${project.name}” is now in ${ctx.state.workspace.name}. Add people to it under Project settings › Team, in its ⋯ menu.`,
        'info',
      );
      onMoved();
    } catch (err) {
      setError(errorText(err));
      await ctx.refresh();
    } finally {
      setBusy(null);
    }
  };

  const ready = plan !== null && plan.unchosen.length === 0 && (plan.missing.length === 0 || leaveBehind);
  return (
    <Modal title={`Move “${project.name}” to the team`} onClose={() => busy !== 'moving' && onClose()} wide>
      {picking ? (
        <FolderPickerModal
          ctx={ctx}
          onClose={() => setPicking(null)}
          onPick={(c) => {
            setChoices({ ...choices, [picking.id]: c });
            setPlan(null);
            setPicking(null);
          }}
        />
      ) : null}
      <div className="stack">
        <p className="muted">
          The project's findings, highlights, labels, sessions and log are encrypted on this computer and sent to the
          team's server, as for any shared project. Everything done by profiles on this computer is credited to you
          there, with the original name kept on each entry. The copy on this computer stays, read-only.
        </p>

        {local.length > 0 && (
          <div className="stack tight">
            <div className="field-label">Choose where these documents are now</div>
            <p className="muted small">
              A folder on this computer cannot be shared. Copy its documents to Dropbox or OneDrive yourself first, then
              choose that folder here. The app finds each document by its fingerprint, not its name, and changes
              nothing.
            </p>
            {noCloud && (
              <div className="banner info">Connect Dropbox or OneDrive under Settings › Cloud storage first.</div>
            )}
            {local.map((s) => (
              <div key={s.id} className="item">
                <div className="item-icon">
                  <Icon name="folder" />
                </div>
                <div className="item-main">
                  <div>
                    <strong>{labelOf(s)}</strong>
                  </div>
                  <div className="muted small">
                    {choices[s.id] ? `Now in ${describeChoice(ctx, choices[s.id])}` : 'No cloud folder chosen yet'}
                  </div>
                </div>
                <button disabled={noCloud || busy !== null} onClick={() => setPicking(s)}>
                  {choices[s.id] ? 'Change…' : 'Choose folder…'}
                </button>
              </div>
            ))}
          </div>
        )}
        {kept.length > 0 && (
          <div className="muted small">Stays where it is: {kept.map(describeSource).join(' · ')}</div>
        )}

        {plan && (
          <div className="stack tight" role="status">
            <div className="field-label">What was found</div>
            {plan.unchosen.length > 0 && <div className="banner">Still to choose: {plan.unchosen.join(', ')}.</div>}
            <div>{count(plan.matched.length, 'document', 'documents')} found with the same fingerprint.</div>
            {plan.missing.length > 0 && (
              <>
                <div className="error">{count(plan.missing.length, 'document was', 'documents were')} not found:</div>
                <ul className="small">
                  {plan.missing.map((m) => (
                    <li key={m.evidenceId}>
                      {m.name} <span className="muted">({m.from})</span>
                      {m.changed && (
                        <span className="muted">
                          {' '}
                          · a file of that name is at {m.changed}, but its content is different
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                <label className="check">
                  <input type="checkbox" checked={leaveBehind} onChange={(e) => setLeaveBehind(e.target.checked)} />
                  <span>
                    Leave these behind: their records and findings move, marked as not reachable from the team
                  </span>
                </label>
              </>
            )}
          </div>
        )}
        {error && (
          <div className="banner bad" role="alert">
            {error}
          </div>
        )}

        <div className="row end">
          <button onClick={onClose} disabled={busy === 'moving'}>
            Cancel
          </button>
          {local.length > 0 && (
            <button onClick={() => void check()} disabled={busy !== null}>
              <Busy on={busy === 'checking'} label="Checking fingerprints…">
                {plan ? 'Check again' : 'Check the documents'}
              </Busy>
            </button>
          )}
          <button
            className="primary"
            disabled={busy !== null || (local.length > 0 && !ready)}
            onClick={() => void move()}
          >
            <Busy on={busy === 'moving'} label="Sending the project…">
              Move to the team
            </Busy>
          </button>
        </div>
        <p className="muted small">
          Created {fmtDate(project.createdAt)}. Moving can be done once; it cannot be undone from here.
        </p>
      </div>
    </Modal>
  );
}
