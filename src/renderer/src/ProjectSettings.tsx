// A project's settings, from its ⋯ menu: the models it uses on this computer and what its transcripts are made from,
// who is in it, and its audit log.
import type { ModelProfile, Project } from '../../shared/types';
import { usableModel } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import { api } from './api';
import type { Ctx } from './App';
import { modelsFor } from './ModelChoice';
import type { Section } from './Settings';
import { Field, Modal, TabList } from './ui';
import { useState } from 'react';
import { currentMember } from './derived';
import { AuditTab } from './ProjectAudit';
import { TeamTab } from './ProjectTeam';

const label = (p: ModelProfile) => `${p.name} · ${p.model}`;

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
  const chosen = settings.projectModels?.[project.id] ?? {};
  const backup = settings.backupReaders?.[project.id] ?? '';
  const ready = settings.modelProfiles.filter(usableModel);
  const byId = (id: string | undefined) => ready.find((p) => p.id === id);
  const workspaceDefault = byId(settings.defaultModelProfileId ?? undefined) ?? ready[0];
  const main = byId(chosen.model) ?? workspaceDefault;
  const mainSees = main ? seesPictures(main, settings.visionModels) : undefined;
  const { sees, untested } = modelsFor(settings, 'pictures');
  const from = chosen.transcribeFrom ?? 'ocr';
  const set = (patch: Parameters<typeof api.setProjectModels>[1]) =>
    void ctx.act(() => api.setProjectModels(project.id, patch));

  if (ready.length === 0)
    return (
      <div className="scroll pad-lg stack">
        <h2 className="h3">Models for this project</h2>
        <div className="banner">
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
          Kept on this computer, as your AI models are. Teammates choose their own on theirs. Each change is recorded in
          the Audit log.
        </p>
      </div>

      <Field
        label="Default model"
        hint="The model a new session in this project starts on. A session can still switch to another."
      >
        <select value={chosen.model ?? ''} disabled={readOnly} onChange={(e) => set({ model: e.target.value || null })}>
          <option value="">
            The default under Settings › AI models{workspaceDefault ? ` (${label(workspaceDefault)})` : ''}
          </option>
          {ready.map((p) => (
            <option key={p.id} value={p.id}>
              {label(p)}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label="Backup model for refusals"
        hint="When a session's model's provider refuses a passage for its content, a helper on this model reads it instead, for the same task. Without one, the passage is left out and listed as not read on the Chronology and Findings tabs."
      >
        <select
          value={backup}
          disabled={readOnly}
          onChange={(e) => void ctx.act(() => api.setBackupReader(project.id, e.target.value || null))}
        >
          <option value="">None</option>
          {ready.map((p) => (
            <option key={p.id} value={p.id}>
              {label(p)}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label="Model for pictures"
        hint="Looks at pictures for a session whose model cannot read them: what the assistant asks to see, and the pages of a transcript made from page pictures. The pictures are sent to this model."
      >
        <select
          value={chosen.vision ?? ''}
          disabled={readOnly}
          onChange={(e) => set({ vision: e.target.value || null })}
        >
          <option value="">None</option>
          {sees.length > 0 && (
            <optgroup label="Can read pictures">
              {sees.map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p)}
                </option>
              ))}
            </optgroup>
          )}
          {untested.length > 0 && (
            <optgroup label="Not checked yet">
              {untested.map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </Field>
      {main && (
        <p className="muted small">
          {mainSees === true
            ? `${main.name} reads pictures itself, so sessions on it do not need this.`
            : mainSees === false
              ? chosen.vision
                ? `${main.name} does not read pictures: sessions on it have pictures looked at by ${byId(chosen.vision)?.name ?? 'the model above'}.`
                : `${main.name} does not read pictures: without a model here, sessions on it cannot look at a page or a photograph.`
              : `Not yet known whether ${main.name} reads pictures.`}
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
    <Modal title={`${project.name} · Project settings`} onClose={onClose} wide fixed className="project-settings-modal">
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
