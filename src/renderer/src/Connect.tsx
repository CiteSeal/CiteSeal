import { type ReactNode, useEffect, useState } from 'react';
import {
  CLOUD_LABEL,
  OFFERED_CLOUD_PROVIDERS,
  type CloudProvider,
  type Effort,
  type LocalModelState,
  type ModelProfile,
  type ModelTestResult,
} from '../../shared/types';
import {
  type Access,
  ACCESS_LABEL,
  ACCESS_TEXT,
  accessOf,
  POLICIES_REVIEWED,
  presetOf,
  PROVIDER_PRESETS,
  type ProviderPreset,
  type Region,
  REGION_LABEL,
  regionOf,
  TIERS,
  type Zdr,
  ZDR_LABEL,
  ZDR_TEXT,
  zdrOf,
} from '../../shared/providers';
import {
  COMPACT_PERCENT,
  COMPACT_PERCENT_MAX,
  COMPACT_PERCENT_MIN,
  compactAt,
  CONTEXT_WINDOW_MAX,
  CONTEXT_WINDOW_MIN,
  contextSource,
  parseTokens,
} from '../../shared/context';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import { ConfirmButton, CopyValue, errorText, Field, Flag, Icon, InfoTip, Modal, SealCheck, SealTrace } from './ui';
import { Overflow } from './Overflow';

// ---------- AI models ----------

type ProfileDraft = Omit<ModelProfile, 'id' | 'hasKey'> & { id?: string };

const blankFor = (preset: ProviderPreset): ProfileDraft => ({
  name: preset.id === 'custom' ? '' : preset.label,
  kind: preset.kind,
  model: preset.model ?? '',
  baseUrl: preset.kind !== 'openai-compatible' ? undefined : (preset.regions?.[0].baseUrl ?? preset.baseUrl ?? ''),
  effort: preset.kind === 'anthropic' ? 'high' : undefined,
  dataPolicy: '',
  ...(preset.zdrOption ? { zdrOnly: true } : {}),
});

function AccessBadge({ access }: { access: Access }) {
  return (
    <span className={`badge access-${access}`} title={ACCESS_TEXT[access]}>
      {ACCESS_LABEL[access]}
    </span>
  );
}

function ZdrBadge({ zdr }: { zdr?: Zdr }) {
  return zdr ? (
    <span className={`badge keep-case zdr-${zdr}`} title={ZDR_TEXT[zdr]}>
      {ZDR_LABEL[zdr]}
    </span>
  ) : null;
}

function RegionFlag({ region }: { region?: Region }) {
  return region ? <Flag region={region} label={`Processed in: ${REGION_LABEL[region]}`} /> : null;
}

/** What a provider says about the data it receives, with links to read it in full. */
function PolicyBox({
  preset,
  access,
  region,
  zdr,
}: {
  preset: ProviderPreset;
  access: Access;
  region?: Region;
  zdr?: Zdr;
}) {
  return (
    <div className="policy-box stack tight">
      <div className="row">
        <AccessBadge access={access} /> <span>{ACCESS_TEXT[access]}</span>
      </div>
      {zdr && (
        <div className="row">
          <ZdrBadge zdr={zdr} /> <span>{ZDR_TEXT[zdr]}</span>
        </div>
      )}
      {region && (
        <div className="row">
          <RegionFlag region={region} />{' '}
          <span>
            The provider says requests are processed in {region === 'CN' || region === 'SG' ? '' : 'the '}
            {REGION_LABEL[region]}.
          </span>
        </div>
      )}
      <div>{preset.policy}</div>
      <div>
        {preset.termsUrl && (
          <a href={preset.termsUrl} target="_blank" rel="noreferrer">
            Terms of use <Icon name="external" size={12} />
          </a>
        )}
        {preset.policyUrl && (
          <a href={preset.policyUrl} target="_blank" rel="noreferrer">
            Data handling <Icon name="external" size={12} />
          </a>
        )}
        {(preset.termsUrl || preset.policyUrl) && (
          <span className="muted small">
            Summary last checked {POLICIES_REVIEWED}. The provider's own pages are what count.
          </span>
        )}
      </div>
    </div>
  );
}

/** What is wrong with the context size and the summary level as entered; both empty when they can be saved. */
function contextProblems(windowText: string, percent: number | undefined): { window?: string; percent?: string } {
  const tokens = parseTokens(windowText);
  return {
    ...(tokens !== undefined && !(tokens >= CONTEXT_WINDOW_MIN && tokens <= CONTEXT_WINDOW_MAX)
      ? {
          window: `Enter a number of tokens from ${CONTEXT_WINDOW_MIN.toLocaleString('en-US')} to ${CONTEXT_WINDOW_MAX.toLocaleString('en-US')}, such as 128000 or 128k.`,
        }
      : {}),
    ...(percent !== undefined && !(percent >= COMPACT_PERCENT_MIN && percent <= COMPACT_PERCENT_MAX)
      ? { percent: `Enter a share from ${COMPACT_PERCENT_MIN}% to ${COMPACT_PERCENT_MAX}%.` }
      : {}),
  };
}

const SOURCE_TEXT = {
  set: '',
  listed: "from the provider's model list",
  assumed: "assumed from the model's name",
} as const;

/** The model's context size and the point at which a session is summarized for it, each with what applies when left empty. */
function ContextFields(props: {
  draft: ProfileDraft;
  learned?: Record<string, number>;
  windowText: string;
  onWindowText(text: string): void;
  onPercent(percent: number | undefined): void;
}) {
  const { draft } = props;
  const otherwise = contextSource({ ...draft, contextWindow: undefined }, props.learned);
  const problems = contextProblems(props.windowText, draft.compactPercent);
  const tokens = (n: number) => n.toLocaleString('en-US');
  return (
    <div className="grid2">
      <Field
        label="Context size (tokens)"
        hint={
          problems.window ??
          (otherwise
            ? `How many tokens the model takes in one request. Leave empty to use ${tokens(otherwise.tokens)}, ${SOURCE_TEXT[otherwise.from]}.`
            : 'How many tokens the model takes in one request. Leave empty to assume 128,000: nothing is known about this model.')
        }
      >
        <input
          inputMode="numeric"
          value={props.windowText}
          aria-invalid={Boolean(problems.window) || undefined}
          onChange={(e) => props.onWindowText(e.target.value)}
          placeholder={otherwise ? tokens(otherwise.tokens) : '128,000'}
        />
      </Field>
      <Field
        label="Summarize at (% of context)"
        hint={
          (problems.percent ??
            // With no size to go by, there is no figure in tokens to give.
            `${problems.window ? '' : `The session is summarized for the model at ${tokens(compactAt(draft, props.learned))} tokens. `}${draft.compactPercent ? '' : `Leave empty for ${COMPACT_PERCENT}%, and 400,000 tokens at most.`}`.trim()) ||
          undefined
        }
      >
        <input
          type="number"
          min={COMPACT_PERCENT_MIN}
          max={COMPACT_PERCENT_MAX}
          step={5}
          value={draft.compactPercent ?? ''}
          aria-invalid={Boolean(problems.percent) || undefined}
          onChange={(e) => props.onPercent(e.target.value === '' ? undefined : Math.round(Number(e.target.value)))}
          placeholder={String(COMPACT_PERCENT)}
        />
      </Field>
    </div>
  );
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1e6).toLocaleString('en-US')} MB`;

/** The built-in model's file: on this computer, or a download to agree to, with its progress while it runs. */
function LocalModelBox({ state, onState }: { state: LocalModelState | null; onState(s: LocalModelState): void }) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () =>
      onAgentEvent((ev) => {
        if (ev.type === 'progress' && ev.chatId === 'local-model') setProgress({ done: ev.done, total: ev.total });
      }),
    [],
  );
  if (!state) return null;
  if (state.ready)
    return (
      <div className="banner good">
        <Icon name="check" size={14} /> {state.label} is on this computer, in {state.folder}.
      </div>
    );
  const download = async () => {
    setError(null);
    setProgress({ done: 0, total: state.bytes });
    try {
      onState(await api.downloadLocalModel());
    } catch (err) {
      setError(errorText(err));
    }
    setProgress(null);
  };
  return (
    <div className="policy-box stack tight">
      <div>
        The model, {state.label}, is not part of the app. It is downloaded once ({megabytes(state.bytes)}) from{' '}
        <span className="mono">{state.source}</span> and checked against its fingerprint before it is used. To give this
        computer the file by hand instead, put <span className="mono">{state.file}</span> in{' '}
        <span className="mono">{state.folder}</span>.
      </div>
      {progress ? (
        <div className="progress-box" role="status" aria-live="polite">
          <div className="progress-line">
            <span>Downloading {state.label}…</span>
            <span className="muted">
              {megabytes(progress.done)} of {megabytes(progress.total)}
            </span>
          </div>
          <progress max={progress.total || 1} value={progress.done} />
        </div>
      ) : (
        <div className="row">
          <button className="primary" onClick={() => void download()}>
            Download {state.label} ({megabytes(state.bytes)})
          </button>
        </div>
      )}
      {error && <div className="banner bad">{error}</div>}
    </div>
  );
}

export function ModelSetup({ ctx }: { ctx: Ctx }) {
  const { modelProfiles, defaultModelProfileId, contextModels } = ctx.state.settings;
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [tests, setTests] = useState<Record<string, ModelTestResult | 'running'>>({});
  /** The saved model whose removal is being confirmed. */
  const [removing, setRemoving] = useState<ModelProfile | null>(null);
  const [preset, setPreset] = useState<ProviderPreset>(PROVIDER_PRESETS[0]);
  const [models, setModels] = useState<string[] | 'loading' | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  /** The names a provider gave its models, by id, from the last list fetched. */
  const [modelLabels, setModelLabels] = useState<Record<string, string>>({});
  /** The context size as typed, so "128k" or "128,000" can be written as it is read. */
  const [windowText, setWindowText] = useState('');
  /** Whether the built-in model's file is here, asked for when its form is opened. */
  const [local, setLocal] = useState<LocalModelState | null>(null);
  useEffect(() => {
    if (draft?.kind === 'embedded') api.localModel().then(setLocal, (err) => ctx.notify(errorText(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.kind]);
  const edit = (d: ProfileDraft | null, from?: ProviderPreset) => {
    setDraft(d);
    setWindowText(d?.contextWindow ? d.contextWindow.toLocaleString('en-US') : '');
    setApiKey('');
    setModels(null);
    setModelsError(null);
    setModelLabels({});
    if (d) setPreset(from ?? presetOf(d));
  };

  /** quiet: fetched without being asked, so a failure leaves the built-in list without a complaint. */
  const loadModels = async (quiet = false) => {
    if (!draft) return;
    setModels('loading');
    setModelsError(null);
    try {
      const list = await api.listEndpointModels({
        baseUrl: draft.baseUrl ?? '',
        apiKey: apiKey || undefined,
        profileId: draft.id,
        kind: draft.kind === 'anthropic' ? 'anthropic' : undefined,
      });
      setModels(list.map((m) => m.id));
      setModelLabels(Object.fromEntries(list.flatMap((m) => (m.label ? [[m.id, m.label]] : []))));
      if (list.length === 0 && !quiet) setModelsError('The provider listed no models. Type the model id instead.');
    } catch (err) {
      setModels(null);
      if (!quiet) setModelsError(`${errorText(err)} You can still type the model id.`);
    }
  };

  const fetched = Array.isArray(models) && models.length > 0 ? models : null;
  /**
   * The built-in suggestions still shown. Once the provider's own list is in, Claude's names come from
   * Anthropic, and OpenAI's suggestions stay on top only where the key can use them.
   */
  const builtIn = !fetched
    ? (preset.suggestedModels ?? [])
    : draft?.kind === 'anthropic'
      ? []
      : (preset.suggestedModels ?? []).filter((m) => fetched.includes(m.id));
  // A provider with a list of its own (Claude, OpenAI) is asked as soon as there is a key: the stored one, or one being typed.
  const keyReady =
    Boolean(preset.suggestedModels) && Boolean(draft) && (Boolean(draft!.id) || apiKey.trim().length >= 20);
  useEffect(() => {
    if (!keyReady) return;
    const t = setTimeout(() => void loadModels(true), apiKey ? 600 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyReady, draft?.id, apiKey]);
  const set = (patch: Partial<ProfileDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: 'running' }));
    try {
      const result = await api.testModelProfile(id);
      setTests((t) => ({ ...t, [id]: result }));
    } catch (err) {
      setTests((t) => ({ ...t, [id]: { ok: false, message: errorText(err), ms: 0 } }));
    }
  };

  const saveAndTest = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const id = await api.saveModelProfile(draft, apiKey || undefined);
      await ctx.refresh();
      edit(null);
      void test(id);
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setSaving(false);
  };

  /** Your own server, rather than a named provider. */
  const custom = preset.id === 'custom';
  const keySaved = Boolean(draft?.id && modelProfiles.find((p) => p.id === draft.id)?.hasKey);
  const nameField = draft && (
    <Field
      label="Display name"
      hint={custom ? 'Shown in the model picker and the audit log. Leave empty to use the model id.' : undefined}
    >
      <input
        autoFocus={custom}
        value={draft.name}
        onChange={(e) => set({ name: e.target.value })}
        placeholder={custom ? draft.model || 'e.g. Firm server' : 'Shown in the model picker'}
      />
    </Field>
  );

  return (
    <div className="stack">
      {modelProfiles.map((p) => {
        const t = tests[p.id];
        return (
          <div key={p.id} className="item model-row">
            {/* The tile answers the test: the seal is inked while it runs, pressed when the model answers. */}
            <div
              className={`item-icon model-mark${t && t !== 'running' ? (t.ok ? ' good' : ' bad') : ''}`}
              aria-hidden="true"
            >
              {t === 'running' ? (
                <SealTrace size={20} />
              ) : t?.ok ? (
                <SealCheck size={20} pressed />
              ) : t ? (
                <Icon name="alert" />
              ) : (
                <Icon name="ai" />
              )}
            </div>
            <div className="item-main">
              <div
                className="model-line"
                title={[
                  p.hasKey
                    ? 'API key stored in the OS keychain'
                    : p.kind === 'anthropic'
                      ? 'No key stored; uses ANTHROPIC_API_KEY from the environment'
                      : p.kind === 'embedded'
                        ? 'Runs inside CiteSeal on this computer'
                        : 'No API key',
                  p.zdrOnly && 'zero-retention hosts only',
                  p.contextWindow && `${p.contextWindow.toLocaleString('en-US')}-token context`,
                  p.compactPercent && `summarized at ${p.compactPercent}%`,
                  p.skipReasoning && 'thinking not read',
                  p.dataPolicy,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                <strong>{p.name}</strong>
                <span className="mono muted model-id">
                  {p.model}
                  {/* The address matters only for a server of your own; a known provider's is always the same. */}
                  {presetOf(p).id === 'custom' && p.baseUrl ? ` · ${p.baseUrl}` : ''}
                </span>
                {p.id === defaultModelProfileId && modelProfiles.length > 1 && <span className="badge">default</span>}
                {!p.hasKey && p.kind === 'openai-compatible' && <span className="badge">no key</span>}
                <AccessBadge access={accessOf(p)} /> <ZdrBadge zdr={zdrOf(p)} /> <RegionFlag region={regionOf(p)} />
              </div>
              {t === 'running' && <div className="test-line">Sending a test request…</div>}
              {t && t !== 'running' && (
                <div className={`test-line ${t.ok ? 'good' : 'bad'}`}>
                  {t.ok ? (
                    <>
                      <Icon name="check" size={14} /> Working. {t.message} answered in {(t.ms / 1000).toFixed(1)} s.
                    </>
                  ) : (
                    `Test failed: ${/Could not resolve authentication method/.test(t.message) ? 'there is no API key. Add one, or set ANTHROPIC_API_KEY before starting the app.' : t.message}`
                  )}
                </div>
              )}
            </div>
            <div className="item-actions">
              {/* One action on the row: the key a model still needs, or else the test. The rest wait in the menu. */}
              {!p.hasKey && p.kind === 'anthropic' ? (
                <button className="primary" onClick={() => edit({ ...p })}>
                  Add API key
                </button>
              ) : (
                <button onClick={() => void test(p.id)} disabled={t === 'running'}>
                  {t === 'running' ? 'Testing…' : 'Test connection'}
                </button>
              )}
              <Overflow
                label={`More for ${p.name}`}
                items={[
                  ...(!p.hasKey && p.kind === 'anthropic'
                    ? [{ label: 'Test connection', icon: 'check' as const, onSelect: () => void test(p.id) }]
                    : []),
                  { label: 'Edit', icon: 'pencil' as const, onSelect: () => edit({ ...p }) },
                  ...(p.id !== defaultModelProfileId
                    ? [
                        {
                          label: 'Make default',
                          icon: 'pin' as const,
                          onSelect: () => void ctx.act(() => api.saveSettings({ defaultModelProfileId: p.id })),
                        },
                      ]
                    : []),
                  {
                    label: 'Remove model…',
                    icon: 'trash' as const,
                    danger: true,
                    apart: true,
                    onSelect: () => setRemoving(p),
                  },
                ]}
              />
            </div>
          </div>
        );
      })}
      {removing && (
        <Modal title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <div className="confirm-text">
            <p>
              {removing.hasKey
                ? 'The profile and its API key are deleted from this computer.'
                : 'The profile is deleted from this computer.'}
            </p>
            <p>
              Sessions that used it cannot continue; start a new session with another model. The audit log still records
              which model answered.
            </p>
          </div>
          <div className="row end">
            <button autoFocus onClick={() => setRemoving(null)}>
              Cancel
            </button>
            <button
              className="danger"
              onClick={async () => {
                const id = removing.id;
                setRemoving(null);
                await ctx.act(() => api.removeModelProfile(id));
              }}
            >
              Remove model
            </button>
          </div>
        </Modal>
      )}

      {!draft && (
        <>
          {modelProfiles.length > 0 && <div className="field-label">Add another</div>}
          {TIERS.map((tier) => (
            <div key={tier.id} className="stack tight">
              <div className="tier-head">
                <strong>{tier.label}</strong> <span className="muted">{tier.text}</span>
              </div>
              <div className="choices three">
                {PROVIDER_PRESETS.filter((p) => p.tier === tier.id && !p.hidden).map((p) => (
                  <button key={p.id} className="choice" onClick={() => edit(blankFor(p), p)}>
                    <span className="choice-title">
                      <RegionFlag region={p.region ?? p.regions?.[0].region} />
                      {p.label}
                      {p.id !== 'custom' && p.access === 'private' && <AccessBadge access={p.access} />}
                      <ZdrBadge zdr={p.zdr} />
                      <InfoTip
                        inert
                        text={`${p.id === 'custom' ? '' : `${ACCESS_LABEL[p.access]} provider. `}${p.zdr ? `${ZDR_TEXT[p.zdr]} ` : ''}${p.policy}`}
                      />
                    </span>
                    <span className="choice-text">{p.text}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      {draft && (
        <div className="panel stack">
          <h3>
            {draft.id ? `Edit ${draft.name}` : `Connect ${preset.id === 'custom' ? 'your own server' : preset.label}`}
          </h3>
          {preset.caution && <div className="banner">{preset.caution}</div>}
          <PolicyBox preset={preset} access={accessOf(draft)} region={regionOf(draft)} zdr={zdrOf(draft)} />
          {/* Your own server has no name of its own, so it is asked for first; a provider's is filled in for you. */}
          {custom && nameField}
          {draft.kind === 'openai-compatible' && (
            <div className={preset.regions ? 'grid2' : ''}>
              {preset.regions && (
                <Field label="Region">
                  <select
                    value={draft.baseUrl}
                    onChange={(e) => {
                      set({ baseUrl: e.target.value });
                      setModels(null);
                    }}
                  >
                    {preset.regions.map((r) => (
                      <option key={r.baseUrl} value={r.baseUrl}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field
                label="Base URL"
                hint={
                  preset.id === 'custom'
                    ? 'The part before /chat/completions, e.g. https://llm.internal.example/v1'
                    : undefined
                }
              >
                <input value={draft.baseUrl ?? ''} onChange={(e) => set({ baseUrl: e.target.value })} />
              </Field>
            </div>
          )}
          {draft.kind === 'embedded' && <LocalModelBox state={local} onState={setLocal} />}
          {draft.kind !== 'embedded' && (
            <Field
              label={preset.keyOptional ? 'API key (if needed)' : 'API key'}
              hint={
                keySaved
                  ? 'Leave empty to keep the saved key.'
                  : 'Stored securely on this computer and sent only to this provider.'
              }
            >
              <input
                autoFocus={!custom}
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                placeholder={
                  keySaved ? 'A key is saved. Type a new one to replace it.' : draft.id ? 'No key saved' : undefined
                }
              />
            </Field>
          )}
          {preset.suggestedModels && (
            <Field
              label="Model"
              hint={
                modelsError ??
                'The most capable model reads most carefully; the smaller ones answer faster and cost less.'
              }
            >
              <div className="row">
                <select value={draft.model} onChange={(e) => set({ model: e.target.value })}>
                  {/* Claude's own list, once fetched, replaces the built-in one; other providers' lists only add to it. */}
                  {builtIn.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                      {m.text ? ` — ${m.text}` : ''}
                    </option>
                  ))}
                  {[...(Array.isArray(models) ? models : []), draft.model]
                    .filter((id, i, all) => id && all.indexOf(id) === i && !builtIn.some((m) => m.id === id))
                    .map((id) => (
                      <option key={id} value={id}>
                        {modelLabels[id] ?? id}
                      </option>
                    ))}
                </select>
                {models === 'loading' ? (
                  <span className="muted small busy-line">
                    <SealTrace size={14} /> Fetching {preset.label}'s list…
                  </span>
                ) : (
                  !fetched && <button onClick={() => void loadModels()}>Show all models</button>
                )}
              </div>
            </Field>
          )}
          {draft.kind === 'openai-compatible' && !preset.suggestedModels && (
            <Field
              label="Model"
              hint={modelsError ?? 'Choose a model that supports tool calling, or the assistant cannot open documents.'}
            >
              <div className="row">
                <input
                  list="endpoint-models"
                  value={draft.model}
                  onChange={(e) => set({ model: e.target.value })}
                  placeholder={preset.modelExample}
                />
                <button onClick={() => void loadModels()} disabled={models === 'loading'}>
                  {models === 'loading'
                    ? 'Fetching the list…'
                    : Array.isArray(models)
                      ? `${models.length} found`
                      : 'Show available models'}
                </button>
              </div>
              <datalist id="endpoint-models">
                {Array.isArray(models) && models.map((m) => <option key={m} value={m} />)}
              </datalist>
              {Array.isArray(models) && models.length > 0 && models.length <= 40 && (
                <div className="chips">
                  {models.map((m) => (
                    <button
                      key={m}
                      className={`small${draft.model === m ? ' on' : ''}`}
                      onClick={() => set({ model: m })}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </Field>
          )}
          {preset.zdrOption && (
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(draft.zdrOnly)}
                onChange={(e) => set({ zdrOnly: e.target.checked })}
              />
              <span>
                <strong>Zero-retention hosts only.</strong> Only use hosts that say they keep nothing you send. Some
                models won't be available. OpenRouter relies on each host's word and doesn't guarantee it.
              </span>
            </label>
          )}
          <Field
            label="Data-handling note"
            hint="What you know about how this provider handles data, e.g. “No-retention agreement signed”. Saved in the audit log each time the model is used. The app can’t check it."
          >
            <input value={draft.dataPolicy} onChange={(e) => set({ dataPolicy: e.target.value })} />
          </Field>
          <details className="more">
            <summary>More options</summary>
            <div className="stack">
              {(!custom || draft.kind === 'anthropic') && (
                <div className="grid2">
                  {!custom && nameField}
                  {draft.kind === 'anthropic' && (
                    <Field label="Model id">
                      <input value={draft.model} onChange={(e) => set({ model: e.target.value })} />
                    </Field>
                  )}
                </div>
              )}
              {draft.kind === 'anthropic' && (
                <div className="grid2">
                  <Field label="Gateway URL" hint="Leave empty to call api.anthropic.com directly.">
                    <input value={draft.baseUrl ?? ''} onChange={(e) => set({ baseUrl: e.target.value })} />
                  </Field>
                  <Field label="Effort" hint="How thoroughly the model reasons. Higher costs more.">
                    <select
                      value={draft.effort ?? ''}
                      onChange={(e) => set({ effort: (e.target.value || undefined) as Effort | undefined })}
                    >
                      <option value="">Model default</option>
                      {(['low', 'medium', 'high', 'xhigh', 'max'] as Effort[]).map((x) => (
                        <option key={x} value={x}>
                          {x}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              )}
              <ContextFields
                draft={draft}
                learned={contextModels}
                windowText={windowText}
                onWindowText={(text) => {
                  setWindowText(text);
                  // Only a size that can be saved is used, here and in the figures shown beside it.
                  const tokens = parseTokens(text);
                  const valid = tokens !== undefined && tokens >= CONTEXT_WINDOW_MIN && tokens <= CONTEXT_WINDOW_MAX;
                  set({ contextWindow: valid ? tokens : undefined });
                }}
                onPercent={(compactPercent) => set({ compactPercent })}
              />
              {draft.kind === 'openai-compatible' && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.skipReasoning)}
                    onChange={(e) => set({ skipReasoning: e.target.checked || undefined })}
                  />
                  <span>
                    <strong>Don't read the model's thinking.</strong> For a service that sends its thinking encrypted,
                    which shows up as a block of random characters. The thinking isn't shown or kept with the session;
                    the audit log records only its length and fingerprint (SHA-256).
                  </span>
                </label>
              )}
            </div>
          </details>
          <div className="row end">
            <button onClick={() => edit(null)}>Cancel</button>
            <button
              className="primary"
              disabled={
                saving ||
                Object.keys(contextProblems(windowText, draft.compactPercent)).length > 0 ||
                (draft.kind === 'embedded' && !local?.ready)
              }
              title={draft.kind === 'embedded' && !local?.ready ? 'Download the model first.' : undefined}
              onClick={() => void saveAndTest()}
            >
              Save and test
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Cloud storage ----------

interface Guide {
  console: { label: string; url: string };
  /** One-time registration steps; `uri` renders the redirect URI with a copy button. */
  steps(uri: ReactNode): ReactNode[];
}

const GUIDE: Record<CloudProvider, Guide> = {
  dropbox: {
    console: { label: 'Open the Dropbox App Console', url: 'https://www.dropbox.com/developers/apps' },
    steps: (uri) => [
      <>
        Choose <b>Create app</b>, then <b>Scoped access</b> and <b>Full Dropbox</b>, and give it a name.
      </>,
      <>
        On the <b>Permissions</b> tab tick <span className="mono">files.metadata.read</span> and{' '}
        <span className="mono">files.content.read</span>, then <b>Submit</b>. Leave every write permission unticked.
      </>,
      <>
        On the <b>Settings</b> tab add this redirect URI: {uri}
      </>,
      <>
        Copy the <b>App key</b> from the Settings tab and paste it below.
      </>,
    ],
  },
  onedrive: {
    console: { label: 'Open Microsoft Entra admin center', url: 'https://entra.microsoft.com' },
    steps: (uri) => [
      <>
        Go to <b>App registrations</b> and choose <b>New registration</b>.
      </>,
      <>
        Under <b>Redirect URI</b> pick the platform <b>Public client/native (mobile &amp; desktop)</b> and enter: {uri}
      </>,
      <>
        Under <b>API permissions</b> add the Microsoft Graph <b>delegated</b> permissions{' '}
        <span className="mono">Files.Read.All</span> and <span className="mono">User.Read</span>. Add nothing that can
        write.
      </>,
      <>
        Copy the <b>Application (client) ID</b> from the Overview page and paste it below.
      </>,
    ],
  },
  box: {
    console: { label: 'Open the Box Developer Console', url: 'https://app.box.com/developers/console' },
    steps: (uri) => [
      <>
        Choose <b>Create Platform App</b>, then <b>Custom App</b> with <b>User Authentication (OAuth 2.0)</b>.
      </>,
      <>
        On the <b>Configuration</b> tab set the OAuth 2.0 redirect URI to: {uri}
      </>,
      <>
        Under <b>Application Scopes</b> tick only <b>Read all files and folders stored in Box</b>, then save.
      </>,
      <>
        Copy the <b>Client ID</b> and <b>Client Secret</b> and paste them below.
      </>,
    ],
  },
};

export function CloudSetup({ ctx }: { ctx: Ctx }) {
  const { cloud } = ctx.state.settings;
  const { connections, demoDrive } = ctx.state;
  const [provider, setProvider] = useState<CloudProvider | null>(connections.length === 0 ? null : null);
  const [dropbox, setDropbox] = useState(cloud.dropbox.clientId);
  const [onedrive, setOnedrive] = useState(cloud.onedrive.clientId);
  const [tenant, setTenant] = useState(cloud.onedrive.tenant);
  const [box, setBox] = useState(cloud.box.clientId);
  const [boxSecret, setBoxSecret] = useState('');
  const [connecting, setConnecting] = useState(false);
  /** Showing the fields for an organization's own app registration, for a provider that does not need one. */
  const [ownApp, setOwnApp] = useState(false);
  const builtIn = (p: CloudProvider) => ctx.state.builtInCloud.includes(p);
  const ownId: Record<CloudProvider, string> = { dropbox, onedrive, box };
  /** This provider can be signed in to as it is, with the registration that came with the app. */
  const oneClick = (p: CloudProvider) => builtIn(p) && !ownId[p].trim();

  const registered: Record<CloudProvider, boolean> = {
    dropbox: Boolean(dropbox.trim()) || builtIn('dropbox'),
    onedrive: Boolean(onedrive.trim()) || builtIn('onedrive'),
    box: box.trim() ? cloud.box.hasSecret || Boolean(boxSecret) : builtIn('box'),
  };

  const connect = async (p: CloudProvider) => {
    setConnecting(true);
    const saved =
      demoDrive ||
      (await ctx.act(() =>
        api.saveSettings({
          cloud:
            p === 'dropbox'
              ? { dropbox: { clientId: dropbox } }
              : p === 'onedrive'
                ? { onedrive: { clientId: onedrive, tenant } }
                : { box: { clientId: box, clientSecret: boxSecret || undefined } },
        }),
      ));
    if (saved && (await ctx.act(() => api.connectCloud(p)))) {
      ctx.notify(`${CLOUD_LABEL[p]} connected.`, 'info');
      setProvider(null);
    }
    setConnecting(false);
  };

  const uri = <CopyValue value={ctx.state.oauthRedirectUri} />;

  return (
    <div className="stack">
      {demoDrive && (
        <div className="banner">
          Demo mode: “connecting” a provider opens a folder on this computer instead of a real account. No sign-in
          happens.
        </div>
      )}
      {connections.map((c) => (
        <div key={c.id} className="item">
          <div className="item-icon">
            <Icon name="cloud" />
          </div>
          <div className="item-main">
            <div>
              <strong>{CLOUD_LABEL[c.provider]}</strong>
            </div>
            <div className="muted">{c.label}</div>
            <div className="muted small">
              {c.cannotSave
                ? 'Reads your files. Connect again to let the app save the copies it makes beside them.'
                : 'Reads your files; adds only its own copies, in a _CiteSeal folder'}
            </div>
          </div>
          <div className="item-actions">
            <ConfirmButton
              label="Disconnect account"
              title={`Disconnect ${CLOUD_LABEL[c.provider]}?`}
              confirm="Disconnect account"
              onConfirm={() => ctx.act(() => api.removeConnection(c.id))}
            >
              <p>The sign-in for {c.label} is deleted from this computer. Nothing in the account is changed.</p>
              <p>To use it again, connect it again.</p>
            </ConfirmButton>
          </div>
        </div>
      ))}

      {connections.length > 0 && <div className="field-label">Connect another account</div>}
      <div className="choices">
        {OFFERED_CLOUD_PROVIDERS.map((p) => (
          <button
            key={p}
            className={`choice${provider === p ? ' selected' : ''}`}
            aria-pressed={provider === p}
            onClick={() => {
              setProvider(provider === p ? null : p);
              setOwnApp(false);
            }}
          >
            <span className="choice-title">{CLOUD_LABEL[p]}</span>
            <span className="choice-text">
              {connections.some((c) => c.provider === p)
                ? 'Connected'
                : demoDrive
                  ? 'Demo folder on this computer'
                  : oneClick(p)
                    ? 'Ready to connect'
                    : registered[p]
                      ? 'App registered, ready to connect'
                      : 'Needs a one-time app registration'}
            </span>
          </button>
        ))}
      </div>

      {provider && (
        <div className="panel stack">
          <h3>Connect {CLOUD_LABEL[provider]}</h3>
          {!demoDrive && oneClick(provider) && !ownApp && (
            <>
              {provider === 'box' ? (
                <>
                  <p className="muted">
                    Sign in with your Box account and approve the request. The app reads your files and adds only copies
                    it makes itself, in a folder of its own; it never changes or deletes anything. Box will show the
                    request as coming from the CiteSeal app.
                  </p>
                  <div className="banner">
                    Box only completes a sign-in for an app that holds a secret key, and a key cannot be kept safely
                    inside an app. So the last step of this sign-in, and each later renewal of it, goes through{' '}
                    <strong>{ctx.state.boxSignInHost}</strong>, which adds the key and passes Box's answer back. That
                    service states that it does not store or log the sign-in. Your files do not go through it: they are
                    fetched from Box straight to this computer. To keep the sign-in away from it entirely, use your
                    organization's own app registration.
                  </div>
                </>
              ) : (
                <p className="muted">
                  Sign in with your {CLOUD_LABEL[provider]} account and approve the request. The app reads your files
                  and adds only copies it makes itself, in a folder of its own; it never changes or deletes anything.
                  The sign-in is kept on this computer, and files are fetched from {CLOUD_LABEL[provider]} straight to
                  it; nothing passes through CiteSeal's servers. {CLOUD_LABEL[provider]} will show the request as coming
                  from the CiteSeal app.
                </p>
              )}
              <p className="muted small">
                Some organizations only allow apps they have registered themselves.{' '}
                <button className="link" onClick={() => setOwnApp(true)}>
                  Use your organization's own app registration
                </button>
              </p>
            </>
          )}
          {!demoDrive && !(oneClick(provider) && !ownApp) && (
            <>
              <p className="muted">
                {CLOUD_LABEL[provider]} only lets an app sign people in after it has been registered. This is done once
                for your organization, usually by whoever administers {CLOUD_LABEL[provider]}; everyone else just pastes
                the same ID. Registering it yourselves means the access is under your control, not ours.
              </p>
              <a className="button" href={GUIDE[provider].console.url} target="_blank" rel="noreferrer">
                {GUIDE[provider].console.label} <Icon name="external" size={14} />
              </a>
              <ol className="guide">
                {GUIDE[provider].steps(uri).map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              {provider === 'dropbox' && (
                <Field label="App key">
                  <input value={dropbox} onChange={(e) => setDropbox(e.target.value)} />
                </Field>
              )}
              {provider === 'onedrive' && (
                <div className="grid2">
                  <Field label="Application (client) ID">
                    <input value={onedrive} onChange={(e) => setOnedrive(e.target.value)} />
                  </Field>
                  <Field
                    label="Tenant"
                    hint="“common”, or your tenant ID to allow only accounts from your organization."
                  >
                    <input value={tenant} onChange={(e) => setTenant(e.target.value)} />
                  </Field>
                </div>
              )}
              {provider === 'box' && (
                <div className="grid2">
                  <Field label="Client ID">
                    <input value={box} onChange={(e) => setBox(e.target.value)} />
                  </Field>
                  <Field
                    label="Client secret"
                    hint={
                      cloud.box.hasSecret
                        ? 'A secret is stored. Enter a new one to replace it.'
                        : "Encrypted with this computer's keychain."
                    }
                  >
                    <input
                      type="password"
                      value={boxSecret}
                      onChange={(e) => setBoxSecret(e.target.value)}
                      autoComplete="off"
                    />
                  </Field>
                </div>
              )}
            </>
          )}
          <div className="row between">
            <span className="muted small">
              {connecting
                ? 'Finish signing in in the browser window that just opened. This screen updates by itself.'
                : 'Your browser opens for you to sign in and approve the request.'}
            </span>
            <div className="row">
              <button onClick={() => setProvider(null)} disabled={connecting}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={connecting || (!demoDrive && !registered[provider])}
                onClick={() => void connect(provider)}
              >
                {connecting ? 'Waiting for sign-in…' : `Sign in to ${CLOUD_LABEL[provider]}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
