// Choosing the AI model that is sent page pictures or page text, and saying where they go: shared by every dialog that
// sends a page to a model, so each says the same thing in the same words.
import type { AppState, ModelProfile } from '../../shared/types';
import { accessOf, usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { AccessMark, Field } from './ui';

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

/**
 * The model to start with: for pictures the project's model for pictures, then for either the project's default model,
 * then the default under Settings › AI models, each if it can do this; otherwise the first that can.
 */
export const firstModel = (settings: Settings, from: 'ocr' | 'pictures', projectId?: string): string => {
  const { usable } = modelsFor(settings, from);
  const chosen = projectId ? settings.projectModels?.[projectId] : undefined;
  const wanted = [from === 'pictures' ? chosen?.vision : undefined, chosen?.model, settings.defaultModelProfileId];
  return wanted.map((id) => usable.find((p) => p.id === id)).find(Boolean)?.id ?? usable[0]?.id ?? '';
};

/** The model's pick list and the line that says where the pages go. */
export function ModelChoice({
  settings,
  from,
  profileId,
  disabled,
  onChange,
}: {
  settings: Settings;
  from: 'ocr' | 'pictures';
  profileId: string;
  disabled?: boolean;
  onChange(id: string): void;
}) {
  const { ready, sees, untested, usable } = modelsFor(settings, from);
  const profile: ModelProfile | undefined = usable.find((p) => p.id === profileId);
  const option = (p: ModelProfile) => (
    <option key={p.id} value={p.id}>
      {p.name} · {p.model}
    </option>
  );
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
        <select value={profileId} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {from === 'ocr' ? (
            ready.map(option)
          ) : (
            <>
              {sees.length > 0 && <optgroup label="Can read pictures">{sees.map(option)}</optgroup>}
              {untested.length > 0 && <optgroup label="Not checked yet">{untested.map(option)}</optgroup>}
            </>
          )}
        </select>
      </Field>
      {profile && (
        <div className={`banner${accessOf(profile) === 'public' ? ' bad' : ''}`}>
          <span>
            {from === 'ocr' ? 'Page text goes to ' : 'Page pictures go to '}
            <strong>{profile.name}</strong> <AccessMark access={accessOf(profile)} />.
            {from === 'ocr' && ' Changed words are flagged.'}
            {from === 'pictures' &&
              seesPictures(profile, settings.visionModels) === undefined &&
              ' Not yet known if it reads pictures.'}
          </span>
        </div>
      )}
    </>
  );
}
