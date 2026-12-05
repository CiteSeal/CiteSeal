// A project's settings, from its ⋯ menu: the models it uses on this computer and what its transcripts are made from,
// who is in it, and its audit log.
import type { ModelPick, Project } from '../../shared/types';
import { modelLabel, usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { api } from './api';
import type { Ctx } from './App';
import { ModelSelect, projectPick, useProviderModels } from './ModelChoice';
import type { Section } from './Settings';
import { Field, Modal, TabList } from './ui';
import { useEffect, useState } from 'react';
import { currentMember } from './derived';
import { AuditTab } from './ProjectAudit';
import { TeamTab } from './ProjectTeam';

function ModelsSection({
  ctx,
  project,
  readOnly,
  openSettings,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openSettings(at: Section): void;
}) {
  const { settings } = ctx.state;
  const offered = useProviderModels(settings);
  const chosen = settings.projectModels?.[project.id] ?? {};
  const ready = settings.modelProfiles.filter(usableModel);
  const byId = (id: string | undefined) => ready.find((p) => p.id === id);
  const workspaceDefault = byId(settings.defaultModelProfileId ?? undefined) ?? ready[0];
  // A choice shows the moment it is made: saving it reads the app's whole state again, which takes a moment. Once the
  // saved settings arrive they are what is shown; a save that fails puts the choice back as it was.
  type Patch = Parameters<typeof api.setProjectModels>[1];
  const [made, setMade] = useState<Patch>({});
  useEffect(() => setMade({}), [settings.projectModels, settings.backupReaders]);
  const defaultPick = 'model' in made ? (made.model ?? null) : projectPick(settings, chosen.model, chosen.modelId);
  const backupPick =
    'backup' in made
      ? (made.backup ?? null)
      : projectPick(settings, settings.backupReaders?.[project.id], chosen.backupModelId);
  const visionPick =
    'vision' in made ? (made.vision ?? null) : projectPick(settings, chosen.vision, chosen.visionModelId);
  // What new sessions start on: the project's choice, else the default under Settings › AI models.
  const main =
    defaultPick ?? (workspaceDefault ? { profileId: workspaceDefault.id, model: workspaceDefault.model } : null);
  const mainProfile = byId(main?.profileId);
  const mainSees =
    mainProfile && main ? seesPictures({ ...mainProfile, model: main.model }, settings.visionModels) : undefined;
  const named = (pick: ModelPick | null) =>
    pick ? `${byId(pick.profileId)?.name ?? 'a model'} · ${modelLabel(byId(pick.profileId), pick.model)}` : '';
  const from = made.transcribeFrom ?? chosen.transcribeFrom ?? 'ocr';
  const set = (patch: Patch) => {
    setMade((m) => ({ ...m, ...patch }));
    void ctx
      .act(() => api.setProjectModels(project.id, patch))
      .then((ok) => {
        if (!ok) setMade({});
      });
  };

  if (ready.length === 0)
    return (
      <div className="scroll pad-lg stack">
        <h2 className="h3">Models for this project</h2>
        <div className="banner info">
          <span>
            Set up an AI model first.{' '}
            <button className="link" onClick={() => openSettings('AI models')}>
              Settings › AI models
            </button>
          </span>
        </div>
      </div>
    );

  return (
    <div className="scroll pad-lg stack project-settings">
      <div>
        <h2 className="h3">Models for this project</h2>
        <p className="muted small">
          Each is one of a provider's models, listed under the provider. Kept on this computer, as your AI models are.
          Teammates choose their own on theirs. Each change is recorded in the audit log.
        </p>
      </div>

      <Field
        label="Default model"
        hint="The model a new session in this project starts on. A session can still switch to another."
      >
        <ModelSelect
          settings={settings}
          offered={offered}
          from="ocr"
          value={defaultPick}
          none={`The default under Settings › AI models${workspaceDefault ? ` (${workspaceDefault.name} · ${modelLabel(workspaceDefault, workspaceDefault.model)})` : ''}`}
          disabled={readOnly}
          label="Default model"
          onChange={(pick) => set({ model: pick })}
        />
      </Field>

      <Field
        label="Backup model for refusals"
        hint="When a session's model's provider refuses a passage for its content, a helper on this model reads it instead, for the same task. Without one, the passage is left out and listed as not read on the Chronology and Findings tabs."
      >
        <ModelSelect
          settings={settings}
          offered={offered}
          from="ocr"
          value={backupPick}
          none="None"
          disabled={readOnly}
          label="Backup model for refusals"
          onChange={(pick) => set({ backup: pick })}
        />
      </Field>

      <Field
        label="Model for pictures"
        hint="Looks at pictures for a session whose model cannot read them: what the assistant asks to see, and the pages of a transcript made from page pictures. The pictures are sent to this model. Only models that read pictures, or are not checked yet, are listed."
      >
        <ModelSelect
          settings={settings}
          offered={offered}
          from="pictures"
          value={visionPick}
          none="None"
          disabled={readOnly}
          label="Model for pictures"
          onChange={(pick) => set({ vision: pick })}
        />
      </Field>
      {main && (
        <p className="muted small">
          {mainSees === true
            ? `${named(main)} reads pictures itself, so sessions on it do not need this.`
            : mainSees === false
              ? visionPick
                ? `${named(main)} does not read pictures: sessions on it have pictures looked at by ${named(visionPick)}.`
                : `${named(main)} does not read pictures: without a model here, sessions on it cannot look at a page or a photograph.`
              : `Not yet known whether ${named(main)} reads pictures.`}
        </p>
      )}

      <div className="field">
        <span className="field-label">Transcripts are made from</span>
        <div className="choices" role="radiogroup" aria-label="Transcripts are made from">
          <button
            role="radio"
            aria-checked={from === 'ocr'}
            className={`choice${from === 'ocr' ? ' selected' : ''}`}
            disabled={readOnly}
            onClick={() => set({ transcribeFrom: 'ocr' })}
          >
            <span className="choice-title">The scanned text</span>
            <span className="choice-text">Read by text recognition (OCR). Any model. Only words are sent.</span>
          </button>
          <button
            role="radio"
            aria-checked={from === 'pictures'}
            className={`choice${from === 'pictures' ? ' selected' : ''}`}
            disabled={readOnly}
            onClick={() => set({ transcribeFrom: 'pictures' })}
          >
            <span className="choice-title">Page pictures</span>
            <span className="choice-text">
              Best for handwriting and forms. A model that reads pictures sees each page.
            </span>
          </button>
        </div>
        <span className="hint">
          What Transcribe… starts on, and how the assistant makes a transcript. Transcribe… can still choose the other.
        </span>
      </div>
    </div>
  );
}

const SECTIONS = ['Models', 'Team', 'Audit log'] as const;
export type ProjectSection = (typeof SECTIONS)[number];

/** The project's settings screen: its models, who is in it, and its audit log, each a section of its own. */
export function ProjectSettingsModal({
  ctx,
  project,
  openSettings,
  initial,
  onClose,
}: {
  ctx: Ctx;
  project: Project;
  openSettings(at: Section): void;
  initial?: ProjectSection;
  onClose(): void;
}) {
  const [section, setSection] = useState<ProjectSection>(initial ?? 'Models');
  const readOnly = currentMember(ctx.state.workspace)?.role === 'viewer' || Boolean(project.movedTo);
  return (
    <Modal
      title={`${project.name} · Project settings`}
      onClose={onClose}
      wide
      fixed
      className="project-settings-modal"
      footer={
        <>
          {/* The app's own settings, at the part where this section's choices are set up. */}
          <button
            onClick={() => {
              onClose();
              openSettings(section === 'Team' ? 'Team' : section === 'Models' ? 'AI models' : 'Your profile');
            }}
          >
            System settings
          </button>
          <button className="primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <TabList
        label="Project settings sections"
        className="tabs"
        tabs={SECTIONS}
        value={section}
        onChange={setSection}
      />
      {section === 'Models' && (
        <ModelsSection ctx={ctx} project={project} readOnly={readOnly} openSettings={openSettings} />
      )}
      {section === 'Team' && (
        <TeamTab
          ctx={ctx}
          project={project}
          openSettings={(at) => {
            onClose();
            openSettings(at);
          }}
        />
      )}
      {section === 'Audit log' && <AuditTab ctx={ctx} project={project} />}
    </Modal>
  );
}
