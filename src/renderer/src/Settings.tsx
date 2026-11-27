import { useState } from 'react';
import {
  CLOUD_LABEL, CLOUD_PROVIDERS, type CloudProvider, type Effort, type Member, type ModelKind, type ModelProfile,
  type Role,
} from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { Field, Modal } from './ui';

const SECTIONS = ['AI models', 'Cloud storage', 'Workspace server', 'Team'] as const;
type Section = (typeof SECTIONS)[number];

export function SettingsModal({ ctx, onClose }: { ctx: Ctx; onClose(): void }) {
  const [section, setSection] = useState<Section>('AI models');
  const isOwner = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId)?.role === 'owner';
  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="tabs">
        {SECTIONS.map((s) => <button key={s} className={s === section ? 'active' : ''} onClick={() => setSection(s)}>{s}</button>)}
      </div>
      {!isOwner && <div className="banner">Only a workspace owner can change these settings.</div>}
      {section === 'AI models' && <ModelsSection ctx={ctx} />}
      {section === 'Cloud storage' && <CloudSection ctx={ctx} />}
      {section === 'Workspace server' && <ServerSection ctx={ctx} />}
      {section === 'Team' && <TeamSection ctx={ctx} />}
    </Modal>
  );
}

// ---------- AI models ----------

type ProfileDraft = Omit<ModelProfile, 'id' | 'hasKey'> & { id?: string };

const BLANK: Record<ModelKind, ProfileDraft> = {
  anthropic: { name: '', kind: 'anthropic', model: 'claude-opus-5-5', effort: 'high', dataPolicy: '' },
  'openai-compatible': { name: '', kind: 'openai-compatible', model: '', baseUrl: '', dataPolicy: '' },
};

function ModelsSection({ ctx }: { ctx: Ctx }) {
  const { modelProfiles, defaultModelProfileId } = ctx.state.settings;
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [apiKey, setApiKey] = useState('');
  const edit = (d: ProfileDraft | null) => { setDraft(d); setApiKey(''); };
  const set = (patch: Partial<ProfileDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <div className="stack">
      <p className="muted">
        Each review runs on one of these model endpoints. Add as many as you need: Claude through the Anthropic API,
        or any private or self-hosted endpoint that speaks the OpenAI chat-completions format (Azure OpenAI, vLLM,
        Ollama, an internal gateway). The endpoint, model and data-handling note are written to the audit log with
        every model call.
      </p>
      {modelProfiles.map((p) => (
        <div key={p.id} className="card row between">
          <div>
            <strong>{p.name}</strong> {p.id === defaultModelProfileId && <span className="badge">default</span>}
            <div className="mono small">{p.model} · {p.kind === 'anthropic' ? (p.baseUrl ?? 'api.anthropic.com') : p.baseUrl}</div>
            <div className="muted small">
              {p.hasKey ? 'API key stored' : p.kind === 'anthropic' ? 'No key stored (uses ANTHROPIC_API_KEY or an ant login profile)' : 'No API key stored'}
              {' · '}
              {p.dataPolicy ? `Data handling: ${p.dataPolicy}` : 'No data-handling note'}
            </div>
          </div>
          <div className="row">
            {p.id !== defaultModelProfileId && <button onClick={() => void ctx.act(() => api.saveSettings({ defaultModelProfileId: p.id }))}>Make default</button>}
            <button onClick={() => edit({ ...p })}>Edit</button>
            <button onClick={() => void ctx.act(() => api.removeModelProfile(p.id))}>Remove</button>
          </div>
        </div>
      ))}
      {!draft && (
        <div className="row">
          <button onClick={() => edit({ ...BLANK.anthropic })}>Add Claude (Anthropic API)</button>
          <button onClick={() => edit({ ...BLANK['openai-compatible'] })}>Add OpenAI-compatible endpoint</button>
        </div>
      )}
      {draft && (
        <div className="card stack">
          <h3>{draft.id ? 'Edit model' : draft.kind === 'anthropic' ? 'Add Claude' : 'Add OpenAI-compatible endpoint'}</h3>
          <div className="grid2">
            <Field label="Display name"><input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Private Llama (on-prem)" /></Field>
            <Field label="Model id"><input value={draft.model} onChange={(e) => set({ model: e.target.value })} placeholder={draft.kind === 'anthropic' ? 'claude-opus-5-5' : 'e.g. llama-3.3-70b'} /></Field>
          </div>
          <Field
            label={draft.kind === 'anthropic' ? 'Base URL (optional gateway)' : 'Base URL'}
            hint={draft.kind === 'anthropic' ? 'Leave empty to call api.anthropic.com directly.' : 'The URL that precedes /chat/completions, e.g. https://llm.internal.example/v1. The model must support tool calling.'}
          >
            <input value={draft.baseUrl ?? ''} onChange={(e) => set({ baseUrl: e.target.value })} />
          </Field>
          <div className="grid2">
            <Field label="API key" hint={draft.id ? 'Leave empty to keep the stored key.' : 'Stored encrypted with the OS keychain.'}>
              <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" />
            </Field>
            {draft.kind === 'anthropic' && (
              <Field label="Effort" hint="How thoroughly the model reasons. Higher costs more.">
                <select value={draft.effort ?? ''} onChange={(e) => set({ effort: (e.target.value || undefined) as Effort | undefined })}>
                  <option value="">Model default</option>
                  {(['low', 'medium', 'high', 'xhigh', 'max'] as Effort[]).map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </Field>
            )}
          </div>
          <Field label="Data-handling note" hint="What you have confirmed about this endpoint, e.g. “ZDR addendum signed” or “self-hosted, no egress”. Recorded for the audit trail; the app cannot verify it.">
            <input value={draft.dataPolicy} onChange={(e) => set({ dataPolicy: e.target.value })} />
          </Field>
          <div className="row end">
            <button onClick={() => edit(null)}>Cancel</button>
            <button
              className="primary"
              onClick={async () => { if (await ctx.act(() => api.saveModelProfile(draft, apiKey || undefined))) edit(null); }}
            >
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Cloud storage ----------

const SETUP_HINT: Record<CloudProvider, string> = {
  dropbox: 'Create a scoped app at dropbox.com/developers/apps with the files.metadata.read and files.content.read permissions.',
  onedrive: 'Register an app in Microsoft Entra ID as a “Mobile and desktop” platform with delegated Files.Read.All.',
  box: 'Create a Custom App (User Authentication, OAuth 2.0) in the Box developer console with only “Read all files and folders”.',
};

function CloudSection({ ctx }: { ctx: Ctx }) {
  const { cloud } = ctx.state.settings;
  const [dropbox, setDropbox] = useState(cloud.dropbox.clientId);
  const [onedrive, setOnedrive] = useState(cloud.onedrive.clientId);
  const [tenant, setTenant] = useState(cloud.onedrive.tenant);
  const [box, setBox] = useState(cloud.box.clientId);
  const [boxSecret, setBoxSecret] = useState('');
  const [connecting, setConnecting] = useState<CloudProvider | null>(null);

  const save = (provider: CloudProvider) =>
    ctx.act(() =>
      api.saveSettings({
        cloud:
          provider === 'dropbox' ? { dropbox: { clientId: dropbox } }
            : provider === 'onedrive' ? { onedrive: { clientId: onedrive, tenant } }
              : { box: { clientId: box, clientSecret: boxSecret || undefined } },
      }),
    );

  const connect = async (provider: CloudProvider) => {
    if (!(await save(provider))) return;
    setConnecting(provider);
    if (await ctx.act(() => api.connectCloud(provider))) ctx.notify(`${CLOUD_LABEL[provider]} connected.`, 'info');
    setConnecting(null);
  };

  return (
    <div className="stack">
      <p className="muted">
        Each provider needs an app registration that your organisation controls. The app requests read-only scopes
        only. Register this redirect URI with each one: <span className="mono">{ctx.state.oauthRedirectUri}</span>
      </p>
      {CLOUD_PROVIDERS.map((provider) => (
        <div key={provider} className="card stack">
          <div className="row between">
            <h3>{CLOUD_LABEL[provider]}</h3>
            <button className="primary" disabled={connecting !== null} onClick={() => void connect(provider)}>
              {connecting === provider ? 'Waiting for sign-in in your browser…' : 'Connect account'}
            </button>
          </div>
          <span className="hint">{SETUP_HINT[provider]}</span>
          {provider === 'dropbox' && (
            <Field label="App key (client ID)"><input value={dropbox} onChange={(e) => setDropbox(e.target.value)} onBlur={() => void save('dropbox')} /></Field>
          )}
          {provider === 'onedrive' && (
            <div className="grid2">
              <Field label="Application (client) ID"><input value={onedrive} onChange={(e) => setOnedrive(e.target.value)} onBlur={() => void save('onedrive')} /></Field>
              <Field label="Tenant" hint="“common”, or your tenant ID to restrict sign-in to your organisation."><input value={tenant} onChange={(e) => setTenant(e.target.value)} onBlur={() => void save('onedrive')} /></Field>
            </div>
          )}
          {provider === 'box' && (
            <div className="grid2">
              <Field label="Client ID"><input value={box} onChange={(e) => setBox(e.target.value)} onBlur={() => void save('box')} /></Field>
              <Field label="Client secret" hint={cloud.box.hasSecret ? 'A secret is stored. Enter a new one to replace it.' : 'Box requires a client secret. Stored encrypted.'}>
                <input type="password" value={boxSecret} onChange={(e) => setBoxSecret(e.target.value)} autoComplete="off" />
              </Field>
            </div>
          )}
          {ctx.state.connections.filter((c) => c.provider === provider).map((c) => (
            <div key={c.id} className="row between conn">
              <span>✓ {c.label}</span>
              <button onClick={() => void ctx.act(() => api.removeConnection(c.id))}>Disconnect</button>
            </div>
          ))}
        </div>
      ))}
    </div>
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
        through your identity provider; members, roles, projects, sources and the audit log then live on the server.
        Findings, conversations and evidence records still stay on this computer for now.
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
