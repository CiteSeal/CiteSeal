import { useState } from 'react';
import type { ModelKind, ModelProfile } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { ConfirmButton, Field, fmtDate } from './ui';
import { Picker } from './Picker';

type Draft = Omit<ModelProfile, 'id' | 'hasKey'>;
const blank: Draft = { name: '', kind: 'anthropic', model: '', dataPolicy: '' };

/**
 * The workspace's AI provider setup, under Settings › AI models: one model connection the
 * workspace's owners and reviewers use, stored end-to-end encrypted on the workspace server. Owners
 * set, change and remove it, and accept or decline a setup offered by CiteSeal staff.
 */
export function WorkspaceProviderSetup({ ctx }: { ctx: Ctx }) {
  const wp = ctx.state.workspaceProvider;
  const me = ctx.state.workspace.members.find((m) => m.id === ctx.state.workspace.currentMemberId);
  const isOwner = me?.role === 'owner';
  const [draft, setDraft] = useState<Draft | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  if (!wp?.available) return null;
  const setup = wp.setup;
  const by = (id?: string) => ctx.state.workspace.members.find((m) => m.id === id)?.name ?? 'an owner';
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    const ok = await ctx.act(() => api.saveWorkspaceProvider(draft, apiKey.trim() || undefined));
    setBusy(false);
    if (ok) {
      setDraft(null);
      setApiKey('');
    }
  };

  return (
    <section className="stack" aria-labelledby="workspace-setup-label">
      <h3 id="workspace-setup-label">Workspace setup</h3>
      <p className="muted">
        One model connection for everyone in the workspace who runs reviews. It is encrypted on this computer before it
        goes to the workspace server, and only owners' and reviewers' computers can open it. New sessions start on it;
        anyone can pick another model for a session.
      </p>

      {wp.offer && isOwner && (
        <div className="card stack" role="region" aria-label="Offered setup">
          <strong>
            Offered by CiteSeal staff on {fmtDate(wp.offer.createdAt)}
            <span className="muted"> ({wp.offer.createdBy})</span>
          </strong>
          {wp.offer.setup ? (
            <span>
              {wp.offer.setup.name} · <span className="mono">{wp.offer.setup.model}</span>
              {wp.offer.setup.baseUrl ? <span className="mono"> · {wp.offer.setup.baseUrl}</span> : ' · Anthropic API'}
              {wp.offer.hasKey ? ' · with an API key' : ' · no API key'}
            </span>
          ) : (
            <span className="muted">{wp.offer.error ?? 'This computer cannot open this offer.'}</span>
          )}
          <span className="hint">
            Nothing uses it until you accept it. Accepting stores it again as the workspace setup, encrypted and signed
            by this computer{setup ? ', in place of the current one' : ''}.
          </span>
          <div className="row end">
            <button disabled={busy} onClick={() => void ctx.act(() => api.declineProviderOffer(wp.offer!.id))}>
              Decline
            </button>
            <button
              className="primary"
              disabled={busy || !wp.offer.setup}
              onClick={() => void ctx.act(() => api.acceptProviderOffer(wp.offer!.id))}
            >
              Accept offer
            </button>
          </div>
        </div>
      )}

      {wp.error && <div className="banner">{wp.error}</div>}
      {wp.rekeyNeeded && (
        <div className="banner info">
          Someone who could open the setup lost access. An owner's app makes a new key the next time it refreshes.
        </div>
      )}

      {setup && !draft && (
        <div className="card stack tight">
          <div className="row between wrap">
            <span>
              <strong>{setup.name}</strong> <span className="mono muted">{setup.model}</span>
              {setup.baseUrl && <span className="mono muted"> · {setup.baseUrl}</span>}{' '}
              {!setup.hasKey && <span className="badge">no key</span>}
            </span>
            {isOwner && (
              <span className="row">
                <button onClick={() => setDraft({ ...setup })}>Change</button>
                <ConfirmButton
                  label="Remove"
                  title="Remove the workspace setup?"
                  confirm="Remove setup"
                  onConfirm={() => ctx.act(() => api.removeWorkspaceProvider())}
                >
                  <p>
                    Nobody in the workspace can run sessions on it any more, including sessions already started on it.
                  </p>
                  <p>Their own model profiles are not affected.</p>
                </ConfirmButton>
              </span>
            )}
          </div>
          {setup.dataPolicy && <span className="muted small">{setup.dataPolicy}</span>}
          {wp.updatedAt && (
            <span className="muted small">
              Set by {by(wp.updatedBy)} on {fmtDate(wp.updatedAt)}
            </span>
          )}
        </div>
      )}
      {!setup && !draft && !wp.error && (
        <p className="muted">{isOwner ? 'No workspace setup yet.' : 'No workspace setup yet. An owner can add one.'}</p>
      )}
      {isOwner && !setup && !draft && (
        <div>
          <button onClick={() => setDraft({ ...blank })}>Set up for the workspace</button>
        </div>
      )}

      {draft && (
        <div className="card stack">
          <div className="grid2">
            <Field label="Provider">
              <Picker value={draft.kind} onChange={(v) => set({ kind: v as ModelKind })}>
                <option value="anthropic">Claude (Anthropic API)</option>
                <option value="openai-compatible">OpenAI-compatible endpoint</option>
              </Picker>
            </Field>
            <Field label="Display name" hint="Shown in the model picker and the audit log.">
              <input
                value={draft.name}
                onChange={(e) => set({ name: e.target.value })}
                placeholder="e.g. Firm Claude"
              />
            </Field>
            <Field label="Model id">
              <input className="mono" value={draft.model} onChange={(e) => set({ model: e.target.value })} />
            </Field>
            <Field
              label={draft.kind === 'anthropic' ? 'Base URL (optional)' : 'Base URL'}
              hint={draft.kind === 'anthropic' ? 'Leave empty for the Anthropic API.' : 'For example https://host/v1.'}
            >
              <input
                className="mono"
                value={draft.baseUrl ?? ''}
                onChange={(e) => set({ baseUrl: e.target.value || undefined })}
              />
            </Field>
          </div>
          <Field
            label="API key"
            hint={
              setup ? 'Leave empty to keep the key the setup has.' : 'Shared with the workspace’s owners and reviewers.'
            }
          >
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" />
          </Field>
          <Field
            label="Data handling"
            hint="What you know about how this provider treats what it is sent. Recorded with every model call; the app cannot check it."
          >
            <input value={draft.dataPolicy} onChange={(e) => set({ dataPolicy: e.target.value })} />
          </Field>
          <div className="row end">
            <button
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setApiKey('');
              }}
            >
              Cancel
            </button>
            <button className="primary" disabled={busy || !draft.model.trim()} onClick={() => void save()}>
              Save for the workspace
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
