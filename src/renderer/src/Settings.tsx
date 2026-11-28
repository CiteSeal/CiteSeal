import { useState } from 'react';
import type { Member, Role } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { CloudSetup, ModelSetup } from './Connect';
import { Field, Modal } from './ui';

const SECTIONS = ['AI models', 'Cloud storage', 'Workspace server', 'Team'] as const;
export type Section = (typeof SECTIONS)[number];

export function SettingsModal({ ctx, onClose, initial }: { ctx: Ctx; onClose(): void; initial?: Section }) {
  const [section, setSection] = useState<Section>(initial ?? 'AI models');
  const isOwner = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId)?.role === 'owner';
  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="tabs">
        {SECTIONS.map((s) => <button key={s} className={s === section ? 'active' : ''} onClick={() => setSection(s)}>{s}</button>)}
      </div>
      {!isOwner && <div className="banner">Only a workspace owner can change these settings.</div>}
      {section === 'AI models' && (
        <>
          <p className="muted">
            Each review runs on one of these model endpoints. The endpoint, model and data-handling note are written to
            the audit log with every model call.
          </p>
          <ModelSetup ctx={ctx} />
        </>
      )}
      {section === 'Cloud storage' && <CloudSetup ctx={ctx} />}
      {section === 'Workspace server' && <ServerSection ctx={ctx} />}
      {section === 'Team' && <TeamSection ctx={ctx} />}
    </Modal>
  );
}

// ---------- Workspace server ----------

function ServerSection({ ctx }: { ctx: Ctx }) {
  const { sync } = ctx.state;
  const saved = ctx.state.settings.sync;
  const [serverUrl, setServerUrl] = useState(saved.serverUrl);
  const [issuer, setIssuer] = useState(saved.issuer);
  const [clientId, setClientId] = useState(saved.clientId);
  const [busy, setBusy] = useState(false);
  const me = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId);

  const signIn = async () => {
    setBusy(true);
    if (await ctx.act(() => api.saveSyncConfig({ serverUrl, issuer, clientId }))) {
      if (await ctx.act(() => api.syncSignIn())) ctx.notify('Signed in to the workspace server.', 'info');
    }
    setBusy(false);
  };

  return (
    <div className="stack">
      <p className="muted">
        Connect to your organisation's self-hosted workspace server to share projects with your team. You sign in
        through your identity provider; members, projects, findings, conversations, evidence records and the audit log
        then live on the server. The document copies themselves stay on each reviewer's computer.
      </p>
      {sync.signedIn ? (
        <div className="card stack">
          <div className="row between">
            <div>
              <strong>{me?.name || me?.email}</strong> <span className="badge">{me?.role}</span>
              <div className="mono small">{saved.serverUrl}</div>
              <div className="muted small">
                {sync.status === 'online' ? 'Connected' : sync.status === 'offline' ? 'Server unreachable' : sync.message}
                {sync.pendingAuditEvents > 0 && ` · ${sync.pendingAuditEvents} audit events waiting to be sent`}
              </div>
            </div>
            <button onClick={() => void ctx.act(() => api.syncSignOut())}>Sign out</button>
          </div>
          <span className="hint">Signing out returns this app to its local workspace, exactly as you left it.</span>
        </div>
      ) : (
        <div className="card stack">
          <Field label="Server URL" hint="For the sample dev stack: http://localhost:8787">
            <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="https://harness.example.org" />
          </Field>
          <div className="grid2">
            <Field label="Identity provider issuer" hint="Entra ID: https://login.microsoftonline.com/<tenant-id>/v2.0 · dev stack: http://localhost:5556/dex">
              <input value={issuer} onChange={(e) => setIssuer(e.target.value)} />
            </Field>
            <Field label="Client ID" hint="The app registration's client ID · dev stack: forensic-harness-desktop">
              <input value={clientId} onChange={(e) => setClientId(e.target.value)} />
            </Field>
          </div>
          <span className="hint">The app registration needs this redirect URI: <span className="mono">{ctx.state.oauthRedirectUri}</span></span>
          <div className="row end">
            <button className="primary" disabled={busy || !serverUrl || !issuer || !clientId} onClick={() => void signIn()}>
              {busy ? 'Waiting for sign-in in your browser…' : 'Sign in'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Team ----------

function TeamSection({ ctx }: { ctx: Ctx }) {
  const { workspace } = ctx.state;
  const [name, setName] = useState(workspace.name);
  const [draft, setDraft] = useState<(Omit<Member, 'id'> & { id?: string }) | null>(null);
  const shared = ctx.state.sync.signedIn;
  return (
    <div className="stack">
      <Field label="Workspace name">
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== workspace.name && void ctx.act(() => api.updateWorkspace({ name }))} />
      </Field>
      {shared ? (
        <div className="banner good">
          These are the members of the shared workspace on the server. Invite someone by email; they join the first
          time they sign in with that address through your identity provider.
        </div>
      ) : (
        <div className="banner">
          Profiles here are local to this computer and are not authenticated: anyone using this copy of the app can
          switch between them. To share projects with a team, sign in under “Workspace server”.
        </div>
      )}
      {workspace.members.map((m) => (
        <div key={m.id} className="card row between">
          <span>
            <strong>{m.name || m.email}</strong> <span className="muted">{m.email}</span> <span className="badge">{m.role}</span>
            {m.status === 'invited' && <span className="badge status-proposed">invited</span>}
          </span>
          <div className="row">
            <button onClick={() => setDraft({ ...m })}>Edit</button>
            <button disabled={m.id === workspace.currentMemberId} onClick={() => void ctx.act(() => api.removeMember(m.id))}>Remove</button>
          </div>
        </div>
      ))}
      {!draft && <div><button onClick={() => setDraft({ name: '', email: '', role: 'reviewer' })}>{shared ? 'Invite member' : 'Add member'}</button></div>}
      {draft && (
        <div className="card stack">
          <div className="grid2">
            <Field label="Name"><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
            <Field label="Email" hint={shared && draft.id ? 'The email is fixed once someone is invited.' : undefined}>
              <input value={draft.email} disabled={shared && Boolean(draft.id)} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            </Field>
          </div>
          <Field label="Role">
            <select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as Role })}>
              <option value="owner">Owner — manages settings, sees every project</option>
              <option value="reviewer">Reviewer — runs reviews and confirms findings</option>
              <option value="viewer">Viewer — read-only</option>
            </select>
          </Field>
          <div className="row end">
            <button onClick={() => setDraft(null)}>Cancel</button>
            <button className="primary" disabled={shared ? !draft.email.trim() : !draft.name.trim()} onClick={async () => { if (await ctx.act(() => api.saveMember(draft))) setDraft(null); }}>Save</button>
          </div>
        </div>
      )}
    </div>
  );
}
