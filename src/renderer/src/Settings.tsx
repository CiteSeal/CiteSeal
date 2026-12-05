import { CLOUD_HOST, cloudAddress, onCiteSealCloud, slugFrom, slugProblem } from '../../shared/brand';
import { currentMember } from './derived';
import { useCallback, useEffect, useState } from 'react';
import type { Computer, Member, Role, Theme } from '../../shared/types';
import { api } from './api';
import { MeaningSearchCard } from './MeaningSearchCard';
import { ReviewerForm } from './Reviewer';
import type { ReviewerProfile } from '../../shared/personas';
import type { Ctx } from './App';
import { CloudSetup, ModelSetup } from './Connect';
import { WorkspaceProviderSetup } from './WorkspaceProvider';
import { ConfirmButton, CopyValue, errorText, Field, fmtDate, Modal, SealCheck, TabList, warnFailed } from './ui';
import { Picker } from './Picker';

const SECTIONS = ['Your profile', 'This computer', 'AI models', 'Cloud storage', 'Workspace server', 'Team'] as const;
export type Section = (typeof SECTIONS)[number];

export function SettingsModal({ ctx, onClose, initial }: { ctx: Ctx; onClose(): void; initial?: Section }) {
  const [section, setSection] = useState<Section>(initial ?? 'Your profile');
  const isOwner = currentMember(ctx.state.workspace)?.role === 'owner';
  return (
    <Modal title="Settings" onClose={onClose} wide fixed>
      <TabList label="Settings sections" className="tabs" tabs={SECTIONS} value={section} onChange={setSection} />
      {section !== 'Your profile' && section !== 'This computer' && !isOwner && !ctx.state.sync.signedIn && (
        <div className="banner">Only a workspace owner can change these settings.</div>
      )}
      {section === 'Your profile' && <ProfileSection ctx={ctx} />}
      {section === 'This computer' && <ComputerSection ctx={ctx} />}
      {section === 'AI models' && (
        <>
          <WorkspaceProviderSetup ctx={ctx} />
          {ctx.state.workspaceProvider?.available && <h3 className="settings-sub">Your own models</h3>}
          <ModelSetup ctx={ctx} />
        </>
      )}
      {section === 'Cloud storage' && (
        <>
          {ctx.state.connections.length === 0 && (
            <p className="muted">
              Connect an account to review folders kept in it. The app only reads from it, and never changes your files.
            </p>
          )}
          <CloudSetup ctx={ctx} />
          <h3 className="settings-sub">Copies of documents</h3>
          <label className="check card">
            <input
              type="checkbox"
              checked={ctx.state.settings.keepCopies === true}
              onChange={(e) => void ctx.act(() => api.saveSettings({ keepCopies: e.target.checked }))}
            />
            <span>
              <strong>Keep a sealed copy of every document opened.</strong> When on, documents opened from now on are
              saved on this computer, so you can still check them if the original is changed or deleted. When off, only
              what the assistant quoted is kept.
            </span>
          </label>
        </>
      )}
      {section === 'Workspace server' && <ServerSection ctx={ctx} />}
      {section === 'Team' && <TeamSection ctx={ctx} />}
    </Modal>
  );
}

// ---------- Your profile ----------

function ProfileSection({ ctx }: { ctx: Ctx }) {
  const { workspace, sync } = ctx.state;
  const me = currentMember(workspace);
  const [name, setName] = useState(me?.name ?? '');
  const [email, setEmail] = useState(me?.email ?? '');
  useEffect(() => {
    setName(me?.name ?? '');
    setEmail(me?.email ?? '');
  }, [me?.id, me?.name, me?.email]);
  const changed = name.trim() !== (me?.name ?? '') || email.trim() !== (me?.email ?? '');
  const save = async () => {
    if (await ctx.act(() => api.setProfile({ name, email }))) ctx.notify('Profile saved.', 'info');
  };
  return (
    <div className="stack">
      <p className="muted">
        {sync.signedIn
          ? "Your name and email come from the workspace's team list. Ask an owner to change them."
          : 'Shown next to what you do in the audit log and in exports. Kept on this computer and sent nowhere.'}
      </p>
      <div className="card stack">
        <div className="grid2">
          <Field label="Name">
            <input
              value={name}
              disabled={sync.signedIn}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          </Field>
          <Field label="Email address (optional)">
            <input
              type="email"
              value={email}
              disabled={sync.signedIn}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </Field>
        </div>
        {!sync.signedIn && (
          <div className="row end">
            <button className="primary" disabled={!changed || !name.trim()} onClick={() => void save()}>
              Save
            </button>
          </div>
        )}
      </div>
      <WorkSection ctx={ctx} />
    </div>
  );
}

const THEMES: { id: Theme; label: string; hint: string }[] = [
  { id: 'system', label: 'Match the system', hint: 'Light by day, dark by night, as your computer is set' },
  { id: 'light', label: 'Light', hint: 'Paper and ink' },
  { id: 'dark', label: 'Dark', hint: 'Easier in a dim room' },
];

/** A small CiteSeal window drawn in one theme's own colors: the sidebar, a heading, lines of text and a checked quotation. */
function ThemeSketch() {
  return (
    <span className="sketch" aria-hidden="true">
      <span className="sketch-side">
        <i />
        <i />
        <i />
      </span>
      <span className="sketch-main">
        <b />
        <i />
        <i className="short" />
        <span className="sketch-quote">
          <i />
          <i className="short" />
        </span>
      </span>
    </span>
  );
}

/** How the app looks on this computer, and where it keeps its data. Each person sets these for themselves. */
function ComputerSection({ ctx }: { ctx: Ctx }) {
  const [theme, setTheme] = useState<Theme>(ctx.state.settings.theme ?? 'system');
  const choose = async (next: Theme) => {
    setTheme(next);
    await ctx.act(() => api.setTheme(next));
  };
  return (
    <div className="stack">
      <p className="muted">Kept on this computer only, so each person on a team sets their own.</p>
      <div className="card stack">
        <h3 id="appearance-label">Appearance</h3>
        <div className="theme-choices" role="radiogroup" aria-labelledby="appearance-label">
          {THEMES.map((t) => (
            <label key={t.id} className={`theme-choice ${t.id}${theme === t.id ? ' chosen' : ''}`}>
              <input
                type="radio"
                className="sr-only"
                name="theme"
                value={t.id}
                checked={theme === t.id}
                onChange={() => void choose(t.id)}
              />
              <span className="theme-frame">
                {t.id === 'system' ? (
                  <>
                    <span className="sketch-half light">
                      <ThemeSketch />
                    </span>
                    <span className="sketch-half dark">
                      <ThemeSketch />
                    </span>
                  </>
                ) : (
                  <span className={`sketch-half whole ${t.id}`}>
                    <ThemeSketch />
                  </span>
                )}
                {theme === t.id && (
                  <span className="theme-seal">
                    <SealCheck size={22} pressed />
                  </span>
                )}
              </span>
              <span className="theme-name">{t.label}</span>
              <span className="theme-hint muted small">{t.hint}</span>
            </label>
          ))}
        </div>
      </div>
      <MeaningSearchCard ctx={ctx} />
      <div className="card stack">
        <h3>Data folder</h3>
        <p className="muted small">Projects, the copies of documents and the audit log are kept here.</p>
        <div className="row">
          <code className="small data-path">{ctx.state.dataDir}</code>
          <button onClick={() => void ctx.act(() => api.openDataFolder())}>Open the folder</button>
        </div>
      </div>
    </div>
  );
}

/** Organization, field and use: kept on this computer, so each person sets their own, in a team workspace too. */
function WorkSection({ ctx }: { ctx: Ctx }) {
  const saved = ctx.state.settings.reviewer ?? {};
  const [reviewer, setReviewer] = useState<ReviewerProfile>(saved);
  useEffect(() => setReviewer(ctx.state.settings.reviewer ?? {}), [ctx.state.settings.reviewer]);
  const changed = JSON.stringify(reviewer) !== JSON.stringify(saved);
  const save = async () => {
    if (await ctx.act(() => api.setReviewer(reviewer)))
      ctx.notify('Saved. New messages to the assistant use it.', 'info');
  };
  return (
    <div className="card stack">
      <h3>Your work</h3>
      <Field
        label="Organization (optional)"
        hint="Kept on this computer. It is not sent to the AI model or to a workspace server."
      >
        <input
          value={reviewer.company ?? ''}
          onChange={(e) => setReviewer({ ...reviewer, company: e.target.value })}
          autoComplete="organization"
        />
      </Field>
      <ReviewerForm value={reviewer} onChange={setReviewer} />
      <div className="row end">
        <button
          className="primary"
          disabled={!changed || (reviewer.field === 'other' && !reviewer.fieldOther?.trim())}
          onClick={() => void save()}
        >
          Save
        </button>
      </div>
    </div>
  );
}

// ---------- Workspace server ----------

function ServerSection({ ctx }: { ctx: Ctx }) {
  const { sync } = ctx.state;
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [serverUrl, setServerUrl] = useState(ctx.state.settings.sync.serverUrl);
  const [busy, setBusy] = useState<'link' | 'sso' | null>(null);
  // Someone with an invite joins; someone without one starts a workspace. One form at a time.
  const [path, setPath] = useState<'join' | 'create'>('join');
  const me = currentMember(ctx.state.workspace);

  const join = async (how: 'link' | 'sso') => {
    setBusy(how);
    if (await ctx.act(() => (how === 'link' ? api.syncJoin(link, name) : api.syncJoinSso(serverUrl)))) {
      ctx.notify('Connected to the workspace server.', 'info');
    }
    setBusy(null);
  };

  return (
    <div className="stack">
      <p className="muted">
        Share projects with your team through CiteSeal Cloud or your organization's own server. Everything is encrypted
        on this computer first: the server never receives documents and cannot read what it stores.
      </p>
      {sync.signedIn ? (
        <div className="card stack">
          <div className="row between">
            <div>
              <strong>{me?.name || me?.email}</strong> <span className="badge">{me?.role}</span>{' '}
              <span className="muted">in {sync.team}</span>
              <div className="mono small">{sync.server}</div>
              {onCiteSealCloud(sync.server) && (
                <div className="muted small">
                  A workspace on CiteSeal Cloud, run by the makers of this app. It holds no key to your projects.
                </div>
              )}
              <div className="muted small">
                {sync.status === 'online'
                  ? 'Connected'
                  : sync.status === 'connecting'
                    ? 'Connecting…'
                    : sync.status === 'offline'
                      ? 'Server unreachable; changes are kept here and sent later'
                      : sync.message}
                {sync.pendingAuditEvents > 0 &&
                  (sync.pendingAuditEvents === 1
                    ? ' · 1 audit log entry waiting to be sent'
                    : ` · ${sync.pendingAuditEvents} audit log entries waiting to be sent`)}
              </div>
            </div>
            <ConfirmButton
              label="Disconnect from the server"
              title={`Disconnect from ${sync.team}?`}
              confirm="Disconnect"
              onConfirm={() => ctx.act(() => api.syncSignOut())}
            >
              <p>
                This app goes back to its local workspace. You stop seeing the team's projects until you join again.
              </p>
              <p>This computer keeps its keys, so a new invite link from an owner brings the same projects back.</p>
            </ConfirmButton>
          </div>
        </div>
      ) : (
        <>
          <div className="seg seg-full server-path" role="radiogroup" aria-label="How to start">
            <button
              role="radio"
              aria-checked={path === 'join'}
              className={path === 'join' ? 'on' : ''}
              onClick={() => setPath('join')}
            >
              I have an invite link
            </button>
            <button
              role="radio"
              aria-checked={path === 'create'}
              className={path === 'create' ? 'on' : ''}
              onClick={() => setPath('create')}
            >
              Start a new workspace
            </button>
          </div>
          {path === 'join' && (
            <div className="card stack">
              <h3>Join with an invite link</h3>
              <Field
                label="Invite link"
                hint={`Sent to you by a workspace owner. It works once. A CiteSeal Cloud link starts with https://${CLOUD_HOST}/ and a server of your own with its own address; both are joined here.`}
              >
                <input
                  id="invite-link"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder={`https://${CLOUD_HOST}/your-team/join#…`}
                />
              </Field>
              <Field label="Your name" hint="Used only if the person who invited you left it blank.">
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <div className="row end">
                <button className="primary" disabled={busy !== null || !link.trim()} onClick={() => void join('link')}>
                  {busy === 'link' ? 'Joining…' : 'Join the workspace'}
                </button>
              </div>
            </div>
          )}
          {path === 'create' && <CreateCloud ctx={ctx} disabled={busy !== null} />}
          <details className="more">
            <summary>Sign in with your organization's account instead</summary>
            <div className="card stack">
              <Field
                label="Server address"
                hint="Only for servers with single sign-on. For CiteSeal Cloud, use your invite link instead."
              >
                <input
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://review.example.org"
                />
              </Field>
              <div className="row end">
                <button disabled={busy !== null || !serverUrl.trim()} onClick={() => void join('sso')}>
                  {busy === 'sso' ? 'Waiting for sign-in in your browser…' : 'Sign in'}
                </button>
              </div>
            </div>
          </details>
        </>
      )}
      <div className="card row between device-code">
        <div>
          <div className="field-label">This computer's verification code</div>
          <div className="mono code-big">{sync.deviceCode}</div>
          <span className="hint">
            Read this to a teammate when they ask for it. They compare it with what their app shows for your computer
            before sharing a project with it.
          </span>
        </div>
      </div>
    </div>
  );
}

/** Start a workspace on CiteSeal Cloud. Nothing is sent until Create is pressed. */
function CreateCloud({ ctx, disabled }: { ctx: Ctx; disabled: boolean }) {
  const me = currentMember(ctx.state.workspace);
  const [teamName, setTeamName] = useState('');
  /** Follows the team's name until the person types an address of their own. */
  const [slug, setSlug] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState(me?.name ?? '');
  const [ownerEmail, setOwnerEmail] = useState(me?.email ?? '');
  const [accessCode, setAccessCode] = useState('');
  const [busy, setBusy] = useState(false);
  const address = slug ?? slugFrom(teamName);
  const problem = address ? slugProblem(address) : null;
  const create = async () => {
    setBusy(true);
    if (await ctx.act(() => api.syncCreateCloud({ slug: address, teamName, ownerName, ownerEmail, accessCode }))) {
      ctx.notify(`Your workspace is at ${cloudAddress(address)}. Invite your team under Settings › Team.`, 'info');
    }
    setBusy(false);
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <h3>Create a workspace on CiteSeal Cloud</h3>
      <p className="muted small">
        We run the server, so nobody on your team has to. It only passes things along: your projects are encrypted on
        your computers and it holds no key to them. You become the workspace's first owner, and this computer's keys are
        what prove it, so there is no password. Nothing is sent until you press Create.
      </p>
      <div className="grid2">
        <Field label="Workspace name" hint="What your team will see: your firm, or the matter.">
          <input id="cloud-team" value={teamName} maxLength={80} onChange={(e) => setTeamName(e.target.value)} />
        </Field>
        <Field label="Address" hint={problem ?? (address ? cloudAddress(address) : `https://${CLOUD_HOST}/your-team`)}>
          <input
            id="cloud-slug"
            value={address}
            maxLength={32}
            spellCheck={false}
            aria-invalid={problem !== null}
            onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
          />
        </Field>
        <Field label="Your name">
          <input
            id="cloud-owner"
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            autoComplete="name"
          />
        </Field>
        <Field
          label="Email address (optional)"
          hint="So we can reach the owner about the workspace. It is not a sign-in."
        >
          <input
            id="cloud-email"
            type="email"
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
            autoComplete="email"
          />
        </Field>
      </div>
      <Field label="Access code" hint="Enter the invite code you were given, or leave empty if you don’t have one.">
        <input id="cloud-code" value={accessCode} spellCheck={false} onChange={(e) => setAccessCode(e.target.value)} />
      </Field>
      <div className="row between">
        <span className="hint">Your local workspace is set aside untouched, and comes back when you disconnect.</span>
        <button
          id="cloud-create"
          type="submit"
          className="primary"
          disabled={disabled || busy || !teamName.trim() || !ownerName.trim() || !address || problem !== null}
        >
          {busy ? 'Creating…' : 'Create workspace'}
        </button>
      </div>
    </form>
  );
}

// ---------- Team ----------

function TeamSection({ ctx }: { ctx: Ctx }) {
  return ctx.state.sync.signedIn ? <SharedTeam ctx={ctx} /> : <LocalTeam ctx={ctx} />;
}

const ROLE_OPTIONS = (
  <>
    <option value="owner">Owner: manages people and settings</option>
    <option value="reviewer">Reviewer: runs reviews and confirms findings</option>
    <option value="viewer">Viewer: read-only</option>
  </>
);

/** The team on a workspace server: people, their computers, and the invite links that let them in. */
function SharedTeam({ ctx }: { ctx: Ctx }) {
  const { workspace } = ctx.state;
  const isOwner = currentMember(workspace)?.role === 'owner';
  const [computers, setComputers] = useState<Computer[]>([]);
  const [draft, setDraft] = useState<{ name: string; email: string; role: Role } | null>(null);
  const [issued, setIssued] = useState<{ what: string; link: string } | null>(null);
  const load = useCallback(() => void api.listComputers().then(setComputers).catch(warnFailed('listComputers')), []);
  useEffect(load, [load, workspace.members.length]);

  const invite = async () => {
    if (!draft) return;
    try {
      const link = await api.inviteMember(draft);
      setIssued({ what: `Invite link for ${draft.name}`, link });
      setDraft(null);
      await ctx.refresh();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  const anotherComputer = async (memberId: string, name: string) => {
    try {
      setIssued({ what: `Link to add another computer for ${name}`, link: await api.inviteComputer(memberId) });
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  const verify = async (c: Computer, verified: boolean) => {
    if (await ctx.act(() => api.setComputerVerified(c.deviceId, verified))) load();
  };

  return (
    <div className="stack">
      <div className="banner info">
        <span>
          Before you share a project with someone, ask for the code on their Settings › Workspace server and tick their
          computer here if it matches. It stops anyone, the server included, from adding a computer of their own.
        </span>
      </div>
      {issued && (
        <div className="card stack">
          <strong>{issued.what}</strong>
          <CopyValue value={issued.link} />
          <span className="hint">
            Send it privately. It works once and expires in seven days. Anyone who gets it first can join as that
            person.
          </span>
          <div className="row end">
            <button onClick={() => setIssued(null)}>Done</button>
          </div>
        </div>
      )}
      {workspace.members.map((m) => {
        const own = computers.filter((c) => c.memberId === m.id);
        return (
          <div key={m.id} className="card stack tight">
            <div className="row between wrap member-row">
              <span className="member-who">
                <strong>{m.name || m.email}</strong> <span className="muted">{m.email}</span>{' '}
                <span className="badge">{m.role}</span>
                {m.status === 'invited' && <span className="badge status-proposed">invited, not joined yet</span>}
              </span>
              <div className="row wrap member-actions">
                {(isOwner || m.id === workspace.currentMemberId) && (
                  <button onClick={() => void anotherComputer(m.id, m.name)}>Add a computer</button>
                )}
                {isOwner && (
                  <Picker
                    className="fit"
                    value={m.role}
                    aria-label={`Role of ${m.name}`}
                    onChange={(v) =>
                      void ctx.act(() => api.saveMember({ id: m.id, name: m.name, email: m.email, role: v as Role }))
                    }
                  >
                    {ROLE_OPTIONS}
                  </Picker>
                )}
                {isOwner && (
                  <ConfirmButton
                    label="Remove from workspace"
                    disabled={m.id === workspace.currentMemberId}
                    title={`Remove ${m.name || m.email} from the workspace?`}
                    confirm="Remove from workspace"
                    onConfirm={() => ctx.act(() => api.removeMember(m.id))}
                  >
                    <p>
                      They stop receiving anything new from this workspace. What their computers already downloaded
                      stays with them.
                    </p>
                    <p>What they did stays in the audit log. To bring them back, send them a new invite link.</p>
                  </ConfirmButton>
                )}
              </div>
            </div>
            {own.map((c) => (
              <label key={c.deviceId} className="row between computer">
                <span>
                  <span className="mono">{c.code}</span>{' '}
                  <span className="muted small">
                    {c.thisComputer ? 'this computer' : `computer added ${fmtDate(c.addedAt)}`}
                  </span>
                </span>
                {c.thisComputer ? (
                  <span className="badge access-private">this computer</span>
                ) : (
                  <span className="row">
                    <span className={`badge ${c.verified ? 'access-private' : 'access-public'}`}>
                      {c.verified ? 'verified' : 'not verified'}
                    </span>
                    <input
                      type="checkbox"
                      checked={c.verified}
                      aria-label={`Code matches for ${c.memberName}'s computer`}
                      onChange={(e) => void verify(c, e.target.checked)}
                    />
                  </span>
                )}
              </label>
            ))}
          </div>
        );
      })}
      {isOwner && !draft && (
        <div>
          <button onClick={() => setDraft({ name: '', email: '', role: 'reviewer' })}>Invite someone</button>
        </div>
      )}
      {draft && (
        <div className="card stack">
          <div className="grid2">
            <Field label="Name">
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field
              label="Email address (optional)"
              hint="Only needed if they will sign in with your organization's account."
            >
              <input value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            </Field>
          </div>
          <Field label="Role">
            <Picker value={draft.role} onChange={(v) => setDraft({ ...draft, role: v as Role })}>
              {ROLE_OPTIONS}
            </Picker>
          </Field>
          <div className="row end">
            <button onClick={() => setDraft(null)}>Cancel</button>
            <button className="primary" disabled={!draft.name.trim()} onClick={() => void invite()}>
              Create invite link
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function LocalTeam({ ctx }: { ctx: Ctx }) {
  const { workspace } = ctx.state;
  const [name, setName] = useState(workspace.name);
  const [draft, setDraft] = useState<(Omit<Member, 'id'> & { id?: string }) | null>(null);
  return (
    <div className="stack">
      <div className="card stack">
        <Field label="Workspace name">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name !== workspace.name && void ctx.act(() => api.updateWorkspace({ name }))}
          />
        </Field>
      </div>
      <h3>People on this computer</h3>
      <p className="muted">
        Profiles here are not signed in: anyone using this copy of the app can switch between them. To work with a team
        on their own computers, connect under <strong>Workspace server</strong>.
      </p>
      {workspace.members.map((m) => (
        <div key={m.id} className="card row between">
          <span>
            <strong>{m.name || m.email}</strong> <span className="muted">{m.email}</span>{' '}
            <span className="badge">{m.role}</span>
          </span>
          <div className="row">
            <button onClick={() => setDraft({ ...m })}>Edit</button>
            <ConfirmButton
              label="Remove from workspace"
              disabled={m.id === workspace.currentMemberId}
              title={`Remove ${m.name || m.email}?`}
              confirm="Remove profile"
              onConfirm={() => ctx.act(() => api.removeMember(m.id))}
            >
              <p>Their profile is removed from this computer and from every project it was on.</p>
              <p>What they did stays in the audit log.</p>
            </ConfirmButton>
          </div>
        </div>
      ))}
      {!draft && (
        <div className="row">
          <button onClick={() => setDraft({ name: '', email: '', role: 'reviewer' })}>Add a person</button>
          {workspace.members.length === 1 && (
            <span className="muted small">Just you so far. Add someone who reviews on this computer.</span>
          )}
        </div>
      )}
      {draft && (
        <div className="card stack">
          <div className="grid2">
            <Field label="Name">
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label="Email address">
              <input value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            </Field>
          </div>
          <Field label="Role">
            <Picker value={draft.role} onChange={(v) => setDraft({ ...draft, role: v as Role })}>
              {ROLE_OPTIONS}
            </Picker>
          </Field>
          <div className="row end">
            <button onClick={() => setDraft(null)}>Cancel</button>
            <button
              className="primary"
              disabled={!draft.name.trim()}
              onClick={async () => {
                if (await ctx.act(() => api.saveMember(draft))) setDraft(null);
              }}
            >
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
