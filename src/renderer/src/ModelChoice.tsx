// Choosing the AI model that is sent page pictures or page text, and saying where they go: shared by every dialog that
// sends a page to a model, so each says the same thing in the same words.
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppState, ModelPick, ModelProfile, ProviderModels } from '../../shared/types';
import { accessOf, usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { api } from './api';
import { AccessMark, Field, Icon, warnFailed } from './ui';

type Settings = AppState['settings'];

/** The models a dialog offers: for pictures only those that read them or are not yet known to; for text all that are set up. */
export function modelsFor(settings: Settings, from: 'ocr' | 'pictures') {
  const ready = settings.modelProfiles.filter(usableModel);
  // Ones the app has not learned about yet are offered too, marked as such.
  const sees = ready.filter((p) => seesPictures(p, settings.visionModels) === true);
  const untested = ready.filter((p) => seesPictures(p, settings.visionModels) === undefined);
  const usable = from === 'ocr' ? ready : [...sees, ...untested];
  return { ready, sees, untested, usable };
}

/** The providers' model lists, as the session's model menu has them: each profile's own model first. */
export function useProviderModels(settings: Settings): ProviderModels[] {
  const [offered, setOffered] = useState<ProviderModels[]>([]);
  const key = settings.modelProfiles.map((p) => `${p.id}:${p.model}:${p.hasKey}`).join(',');
  useEffect(() => {
    let live = true;
    void api
      .listProviderModels()
      .then((list) => {
        if (live) setOffered(Array.isArray(list) ? list : []);
      })
      .catch(warnFailed('listProviderModels'));
    return () => {
      live = false;
    };
  }, [key]);
  return offered;
}

/**
 * Each provider that is set up, with its models: the profile's own first, then the rest its provider lists. For
 * pictures, only the models that read them or are not known yet not to, each marked with what is known.
 */
export function providerModels(
  settings: Settings,
  offered: ProviderModels[],
  from: 'ocr' | 'pictures',
): { profile: ModelProfile; models: { model: string; sees: boolean | undefined }[] }[] {
  return settings.modelProfiles.filter(usableModel).flatMap((profile) => {
    const listed = offered.find((o) => o.profileId === profile.id)?.models ?? [];
    const names = [profile.model, ...listed.filter((m) => m !== profile.model)];
    const models = names
      .map((model) => ({ model, sees: seesPictures({ ...profile, model }, settings.visionModels) }))
      .filter((m) => from === 'ocr' || m.sees !== false);
    return models.length > 0 ? [{ profile, models }] : [];
  });
}

/**
 * Whether the letters of `query` come in order in `text`, and where: "v41f" finds deepseek-v4.1-flash. Null when they
 * do not. A run of letters next to each other, or one at the start of a word, ranks a match higher.
 */
export function lettersIn(query: string, text: string): { at: number[]; score: number } | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return { at: [], score: 0 };
  const t = text.toLowerCase();
  const at: number[] = [];
  let score = 0;
  let from = 0;
  for (const ch of q) {
    const i = t.indexOf(ch, from);
    if (i < 0) return null;
    if (at.length > 0 && i === at[at.length - 1] + 1) score += 3;
    if (i === 0 || /[^a-z0-9]/.test(t[i - 1])) score += 2;
    score -= Math.min(i - from, 4) * 0.25;
    at.push(i);
    from = i + 1;
  }
  return { at, score };
}

/** The text with the letters at `at` drawn as found. */
function Found({ text, at }: { text: string; at: number[] }) {
  if (at.length === 0) return <>{text}</>;
  const hit = new Set(at);
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === hit.has(i)) last.text += text[i];
    else parts.push({ text: text[i], hit: hit.has(i) });
  }
  return <>{parts.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

const same = (a: ModelPick | null, b: ModelPick | null) =>
  a === b || (a !== null && b !== null && a.profileId === b.profileId && a.model === b.model);

/**
 * A provider's model, chosen by typing a few of its letters: every provider that is set up, with all the models its
 * provider offers, found as you type and picked with the keyboard or a click. `none` is the words of the choice to
 * leave it unmade. For pictures, only models that read them or are not checked yet are offered, marked as such.
 */
export function ModelSelect({
  settings,
  offered,
  from,
  value,
  none,
  disabled,
  label,
  onChange,
}: {
  settings: Settings;
  offered: ProviderModels[];
  from: 'ocr' | 'pictures';
  value: ModelPick | null;
  none?: string;
  disabled?: boolean;
  /** What is chosen, for a screen reader: the field's label. */
  label?: string;
  onChange(pick: ModelPick | null): void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ top: number; left: number; width: number; up: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const groups = providerModels(settings, offered, from);
  // A choice made before its provider's list arrived, or of a model it no longer lists, is still offered.
  const all =
    value && !groups.some((g) => g.profile.id === value.profileId && g.models.some((m) => m.model === value.model))
      ? groups.map((g) =>
          g.profile.id === value.profileId
            ? { ...g, models: [...g.models, { model: value.model, sees: undefined }] }
            : g,
        )
      : groups;

  // What the search finds, best first within each provider; a provider whose name matches keeps all its models.
  const shown = all.flatMap(({ profile, models }) => {
    const byName = query.trim() ? lettersIn(query, profile.name) : null;
    const found = models
      .map((m) => ({ ...m, hit: lettersIn(query, m.model) ?? (byName ? { at: [], score: -1 } : null) }))
      .filter((m): m is typeof m & { hit: { at: number[]; score: number } } => m.hit !== null);
    if (query.trim()) found.sort((a, b) => b.hit.score - a.hit.score);
    return found.length > 0 ? [{ profile, models: found, total: models.length }] : [];
  });
  const options: (ModelPick | null)[] = [
    ...(none !== undefined && !query.trim() ? [null] : []),
    ...shown.flatMap((g) => g.models.map((m) => ({ profileId: g.profile.id, model: m.model }))),
  ];
  const count = shown.reduce((n, g) => n + g.models.length, 0);
  // For pictures, the models the search would find that are known not to read them: said, not silently missing.
  const blind =
    from === 'pictures' && query.trim()
      ? providerModels(settings, offered, 'ocr')
          .flatMap((g) => g.models)
          .filter((m) => m.sees === false && lettersIn(query, m.model)).length
      : 0;
  const totalModels = all.reduce((n, g) => n + g.models.length, 0);
  const optionId = (i: number) => `${id}-o${i}`;

  const place = () => {
    const r = trigger.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const up = below < 300 && r.top > below;
    // As wide as the choice, within reason: a list as wide as the window puts the check far from the name.
    setOpen({ top: up ? r.top - 6 : r.bottom + 6, left: r.left, width: Math.min(Math.max(r.width, 340), 560), up });
  };
  const show = (typed = '') => {
    if (disabled) return;
    setQuery(typed);
    place();
  };
  const close = (refocus = true) => {
    setOpen(null);
    if (refocus) trigger.current?.focus();
  };
  const choose = (pick: ModelPick | null) => {
    onChange(pick);
    close();
  };
  // On opening, the current choice is the active one; as the search changes, the best match is.
  useLayoutEffect(() => {
    if (!open) return;
    const current = options.findIndex((o) => same(o, value));
    setActive(query.trim() ? 0 : Math.max(0, current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open !== null, query]);
  useLayoutEffect(() => {
    list.current?.querySelector(`#${CSS.escape(optionId(active))}`)?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open !== null]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!list.current?.parentElement?.contains(t) && !trigger.current?.contains(t)) close(false);
    };
    const away = () => close(false);
    document.addEventListener('mousedown', outside);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('resize', away);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open !== null]);

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    const last = options.length - 1;
    const step: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 };
    if (e.key in step) {
      e.preventDefault();
      setActive((a) => Math.min(last, Math.max(0, a + step[e.key])));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (options.length > 0) choose(options[Math.min(active, last)]);
    } else if (e.key === 'Escape') {
      // Closes the list, not the window it is in.
      e.preventDefault();
      e.stopPropagation();
      if (query) setQuery('');
      else close();
    } else if (e.key === 'Tab') close(false);
  };

  const profile = value ? all.find((g) => g.profile.id === value.profileId)?.profile : undefined;
  const sees = profile && value ? seesPictures({ ...profile, model: value.model }, settings.visionModels) : undefined;
  let n = none !== undefined && !query.trim() ? 1 : 0;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="model-select"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open !== null}
        aria-label={
          label ? `${label}: ${value ? `${profile?.name ?? ''} ${value.model}` : (none ?? 'none')}` : undefined
        }
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          // Typing on the closed choice starts the search with what was typed.
          if (!open && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== ' ') {
            e.preventDefault();
            show(e.key);
          } else if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            show();
          }
        }}
      >
        {value ? (
          <span className="ms-value">
            <span className="ms-provider">{profile?.name ?? 'A model profile no longer set up'}</span>
            <span className="ms-model">{value.model}</span>
            {profile && value.model === profile.model && <span className="ms-tag">default</span>}
            {sees === true && <span className="badge keep-case mm-vision">Vision</span>}
          </span>
        ) : (
          <span className="ms-none">{none ?? 'Choose a model'}</span>
        )}
        <span className="ms-chevron" aria-hidden="true">
          <Icon name="chevron" size={14} />
        </span>
      </button>
      {open &&
        createPortal(
          <div
            className={`model-select-pop${open.up ? ' up' : ''}`}
            style={{ top: open.top, left: open.left, width: open.width }}
          >
            <div className="mm-search">
              <Icon name="search" size={14} />
              <input
                autoFocus
                role="combobox"
                aria-expanded="true"
                aria-controls={`${id}-list`}
                aria-activedescendant={options.length > 0 ? optionId(active) : undefined}
                aria-label={label ? `Find ${label.toLowerCase()}` : 'Find a model'}
                placeholder={`Type a few letters of ${totalModels === 1 ? 'the model' : `any of ${totalModels} models`}…`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={keys}
              />
            </div>
            <div className="ms-list" role="listbox" id={`${id}-list`} ref={list} aria-label={label ?? 'Models'}>
              {none !== undefined && !query.trim() && (
                <div
                  id={optionId(0)}
                  role="option"
                  aria-selected={value === null}
                  className={`ms-option ms-none-option${active === 0 ? ' active' : ''}`}
                  onMouseMove={() => setActive(0)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(null)}
                >
                  <span className="ms-option-name">{none}</span>
                  {value === null && (
                    <span className="mm-check">
                      <Icon name="check" size={14} />
                    </span>
                  )}
                </div>
              )}
              {shown.map((g) => (
                <div key={g.profile.id} role="group" aria-label={g.profile.name}>
                  <div className="ms-group" aria-hidden="true">
                    <span>{g.profile.name}</span>
                    <span className="ms-count">
                      {g.models.length === g.total ? g.total : `${g.models.length} of ${g.total}`}
                    </span>
                  </div>
                  {g.models.map((m) => {
                    const i = n++;
                    const pick = { profileId: g.profile.id, model: m.model };
                    const chosen = same(pick, value);
                    return (
                      <div
                        key={m.model}
                        id={optionId(i)}
                        role="option"
                        aria-selected={chosen}
                        className={`ms-option${active === i ? ' active' : ''}`}
                        onMouseMove={() => setActive(i)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => choose(pick)}
                      >
                        <span className="ms-option-name">
                          <Found text={m.model} at={m.hit.at} />
                        </span>
                        {m.model === g.profile.model && <span className="ms-tag">default</span>}
                        {from === 'pictures' && m.sees === undefined ? (
                          <span className="ms-unknown">not checked yet</span>
                        ) : (
                          m.sees === true && <span className="badge keep-case mm-vision">Vision</span>
                        )}
                        {chosen && (
                          <span className="mm-check">
                            <Icon name="check" size={14} />
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
              {count === 0 && query.trim() && (
                <div className="mm-empty">
                  {blind > 0
                    ? `${blind === 1 ? 'The model' : `All ${blind} models`} with “${query.trim()}” ${blind === 1 ? 'does' : 'do'} not read pictures.`
                    : `No model has the letters “${query.trim()}” in that order.`}
                </div>
              )}
              {count > 0 && blind > 0 && (
                <div className="mm-empty">
                  {blind === 1 ? '1 more matches but does' : `${blind} more match but do`} not read pictures.
                </div>
              )}
            </div>
            <div className="ms-foot" aria-hidden="true">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> to move · <kbd>Enter</kbd> to choose · <kbd>Esc</kbd> to close
              </span>
              {query.trim() && <span>{count === 1 ? '1 model' : `${count} models`}</span>}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** A project's choice, as a pick: its profile and model, the profile's own model when it names none. */
export function projectPick(
  settings: Settings,
  profileId: string | undefined,
  model: string | undefined,
): ModelPick | null {
  const profile = profileId ? settings.modelProfiles.find((p) => p.id === profileId) : undefined;
  return profile ? { profileId: profile.id, model: model ?? profile.model } : null;
}

/**
 * The model to start with: for pictures the project's model for pictures, then for either the project's default model,
 * then the default under Settings › AI models, each if it can do this; otherwise the first that can.
 */
export const firstModel = (settings: Settings, from: 'ocr' | 'pictures', projectId?: string): ModelPick | null => {
  const { usable } = modelsFor(settings, from);
  const chosen = projectId ? settings.projectModels?.[projectId] : undefined;
  const wanted = [
    from === 'pictures' ? projectPick(settings, chosen?.vision, chosen?.visionModelId) : null,
    projectPick(settings, chosen?.model, chosen?.modelId),
    projectPick(settings, settings.defaultModelProfileId ?? undefined, undefined),
    ...usable.map((p) => projectPick(settings, p.id, undefined)),
  ];
  const can = (pick: ModelPick | null) => {
    const profile = pick && usable.find((p) => p.id === pick.profileId);
    return Boolean(
      profile && (from === 'ocr' || seesPictures({ ...profile, model: pick!.model }, settings.visionModels) !== false),
    );
  };
  return wanted.find(can) ?? null;
};

/** The model's pick list and the line that says where the pages go. */
export function ModelChoice({
  settings,
  from,
  value,
  disabled,
  onChange,
}: {
  settings: Settings;
  from: 'ocr' | 'pictures';
  value: ModelPick | null;
  disabled?: boolean;
  onChange(pick: ModelPick | null): void;
}) {
  const offered = useProviderModels(settings);
  const { ready, usable } = modelsFor(settings, from);
  const profile: ModelProfile | undefined = usable.find((p) => p.id === value?.profileId);
  if (usable.length === 0)
    return (
      <div className="banner">
        {ready.length === 0
          ? 'Set up an AI model under Settings › AI models first.'
          : 'None of your AI models can read pictures. Add one under Settings › AI models, or use the scanned text.'}
      </div>
    );
  return (
    <>
      <Field label="AI model">
        <ModelSelect
          settings={settings}
          offered={offered}
          from={from}
          value={value}
          disabled={disabled}
          label="AI model"
          onChange={onChange}
        />
      </Field>
      {profile && value && (
        <div className={`banner${accessOf(profile) === 'public' ? ' bad' : ''}`}>
          <span>
            {from === 'ocr' ? 'Page text goes to ' : 'Page pictures go to '}
            <strong>
              {profile.name} · {value.model}
            </strong>{' '}
            <AccessMark access={accessOf(profile)} />.{from === 'ocr' && ' Changed words are flagged.'}
            {from === 'pictures' &&
              seesPictures({ ...profile, model: value.model }, settings.visionModels) === undefined &&
              ' Not yet known if it reads pictures.'}
          </span>
        </div>
      )}
    </>
  );
}
