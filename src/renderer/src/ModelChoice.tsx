// Choosing the AI model that is sent page pictures or page text, and saying where they go: shared by every dialog that
// sends a page to a model, so each says the same thing in the same words.
import { useEffect, useState } from 'react';
import type { AppState, ModelPick, ModelProfile, ProviderModels } from '../../shared/types';
import { accessOf, usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { api } from './api';
import { AccessMark, Field, warnFailed } from './ui';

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

const pickKey = (p: ModelPick) => `${p.profileId}\n${p.model}`;

/**
 * A pick list of every provider that is set up and its models, grouped by provider. `none` is the first option's
 * words, for a choice that can be left unmade.
 */
export function ModelSelect({
  settings,
  offered,
  from,
  value,
  none,
  disabled,
  onChange,
}: {
  settings: Settings;
  offered: ProviderModels[];
  from: 'ocr' | 'pictures';
  value: ModelPick | null;
  none?: string;
  disabled?: boolean;
  onChange(pick: ModelPick | null): void;
}) {
  const groups = providerModels(settings, offered, from);
  // A choice made before its provider's list arrived, or of a model it no longer lists, is still shown.
  const shown =
    value && !groups.some((g) => g.profile.id === value.profileId && g.models.some((m) => m.model === value.model))
      ? groups.map((g) =>
          g.profile.id === value.profileId
            ? { ...g, models: [...g.models, { model: value.model, sees: undefined }] }
            : g,
        )
      : groups;
  return (
    <select
      value={value ? pickKey(value) : ''}
      disabled={disabled}
      onChange={(e) => {
        const [profileId, model] = e.target.value.split('\n');
        onChange(profileId ? { profileId, model: model ?? '' } : null);
      }}
    >
      {none !== undefined && <option value="">{none}</option>}
      {shown.map(({ profile, models }) => (
        <optgroup key={profile.id} label={profile.name}>
          {models.map(({ model, sees }) => (
            <option key={model} value={pickKey({ profileId: profile.id, model })}>
              {/* The provider is named in each, since a closed list shows only the option chosen. */}
              {profile.name} · {model}
              {model === profile.model ? ' (its default)' : ''}
              {from === 'pictures' && sees === undefined ? ' · not checked yet' : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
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
