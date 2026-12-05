import { type Project, type Member } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import type { Section } from './Settings';
import { avatarTone, count } from './ui';

// Project settings › Team: who is in the project and what each may do.

/** What each role can do in a project, in plain words. */
const ROLE_CAN: Record<Member['role'], string> = {
  owner: 'Can do everything, including adding people',
  reviewer: 'Can ask the assistant and confirm findings',
  viewer: 'Can read, but not change anything',
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

export function TeamTab({
  ctx,
  project,
  openSettings,
}: {
  ctx: Ctx;
  project: Project;
  openSettings(at: Section): void;
}) {
  const { members, currentMemberId } = ctx.state.workspace;
  const shared = ctx.state.sync.signedIn;
  const isOwner = members.find((m) => m.id === currentMemberId)?.role === 'owner';
  // On this computer alone an owner sees every project. On a server nobody does until they are
  // added, because seeing a project means holding its key.
  const always = (m: Member) => !shared && m.role === 'owner';
  const toggle = (id: string) => {
    const next = project.memberIds.includes(id)
      ? project.memberIds.filter((x) => x !== id)
      : [...project.memberIds, id];
    void ctx.act(() => api.updateProject(project.id, { memberIds: next }));
  };
  const inside = members.filter((m) => always(m) || project.memberIds.includes(m.id)).length;
  const alone = members.length === 1;
  return (
    <div className="scroll pad-lg stack">
      <div className="row between team-head">
        <div>
          <h2 className="h3">Who can open this project</h2>
          <p className="muted small">
            {isOwner ? 'Switch someone on to let them in.' : 'Only an owner can change who is in.'}
            {shared && isOwner && " A colleague's computer needs checking first, in Settings › Team."}
          </p>
        </div>
        <span className="muted small tabular">
          {inside} of {count(members.length, 'person', 'people')}
        </span>
      </div>
      <div className="team-list">
        {members.map((m) => {
          const fixed = always(m) || (shared && m.id === currentMemberId);
          const on = always(m) || project.memberIds.includes(m.id);
          return (
            <label key={m.id} className={`team-row${on ? ' in' : ''}`}>
              <span className={`avatar team-avatar ${avatarTone(m.id)}`} aria-hidden="true">
                {initials(m.name)}
              </span>
              <span className="team-who">
                <span>
                  <strong>{m.name}</strong>
                  {m.id === currentMemberId && <span className="muted"> (you)</span>}
                  {m.status === 'invited' && <span className="badge status-proposed">invited, not joined yet</span>}
                </span>
                <span className="muted small">
                  {ROLE_CAN[m.role]}
                  {m.email ? ` · ${m.email}` : ''}
                </span>
              </span>
              <span className="muted small team-state">
                {fixed && on ? 'Always in' : on ? 'Has access' : 'No access'}
              </span>
              <input
                type="checkbox"
                role="switch"
                className="switch"
                aria-label={`${m.name} can open this project`}
                disabled={!isOwner || fixed}
                checked={on}
                onChange={() => toggle(m.id)}
              />
            </label>
          );
        })}
      </div>
      {alone && isOwner && (
        <div className="team-invite">
          <span>It's just you so far. Invite a teammate to review this case with you.</span>
          <button onClick={() => openSettings('Team')}>Invite a teammate</button>
        </div>
      )}
      {shared && isOwner && !alone && (
        <p className="muted small">
          Taking someone out stops new changes reaching them. They keep what they already have.
        </p>
      )}
    </div>
  );
}
