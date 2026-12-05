import { currentMember } from './derived';
import { useState } from 'react';
import { type ExportFormat, type ExportResult, type Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { Busy, ConfirmDialog, CopyValue, errorText, Field, fmtSize, Modal, SealCheck } from './ui';
import { Overflow, type OverflowItem } from './Overflow';
import { ProjectSettingsModal } from './ProjectSettings';
import type { Section } from './Settings';

// A project's own menu: rename it, its settings (models, team, audit log), export the review, delete it.

/** An export just saved: its name and size, and the fingerprint the audit log recorded for it. */
export function ExportSaved({
  ctx,
  title,
  heading,
  saved,
  onClose,
}: {
  ctx: Ctx;
  title: string;
  heading: string;
  saved: ExportResult;
  onClose(): void;
}) {
  const name = saved.file.split(/[\\/]/).pop();
  return (
    <Modal title={title} onClose={onClose}>
      <div className="export-sealed" role="status">
        <SealCheck size={44} pressed />
        <div>
          <h3>{heading}</h3>
          <div className="mono small" title={saved.file}>
            {name} · {fmtSize(saved.bytes)}
          </div>
        </div>
      </div>
      <div className="field export-fingerprint">
        <span className="field-label">Fingerprint (SHA-256)</span>
        <CopyValue value={saved.sha256} />
      </div>
      <p className="muted small">
        The audit log records this fingerprint. Whoever receives the file can compute it again to show it is the one
        exported here, unchanged.
      </p>
      <div className="row end">
        <button onClick={() => void ctx.act(() => api.showExportedFile(saved.file))}>Show in folder</button>
        <button className="primary" autoFocus onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

/**
 * A dialog that offers the kinds of file an export can be saved as, saves the one chosen, and then shows where it
 * went and its fingerprint.
 */
export function ExportChoices<F extends string>({
  ctx,
  title,
  choices,
  save,
  note,
  onClose,
}: {
  ctx: Ctx;
  title: string;
  /** Each kind of file: its name on the button, its name while it is made, what it holds, and the heading once saved. */
  choices: { format: F; title: string; busyTitle: string; text: string; saved: string }[];
  /** Saves the file; null when the person closed the save dialog without choosing a place. */
  save(format: F): Promise<ExportResult | null>;
  note: string;
  onClose(): void;
}) {
  const [busy, setBusy] = useState<F | null>(null);
  const [saved, setSaved] = useState<(ExportResult & { heading: string }) | null>(null);
  const run = async (choice: (typeof choices)[number]) => {
    setBusy(choice.format);
    try {
      const result = await save(choice.format);
      if (result) setSaved({ ...result, heading: choice.saved });
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  if (saved) return <ExportSaved ctx={ctx} title={title} heading={saved.heading} saved={saved} onClose={onClose} />;
  return (
    <Modal
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="choices">
        {choices.map((c) => (
          <button key={c.format} className="choice" disabled={busy !== null} onClick={() => void run(c)}>
            <span className="choice-title">{busy === c.format ? c.busyTitle : c.title}</span>
            <span className="choice-text">{c.text}</span>
          </button>
        ))}
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>
        {note}
      </p>
    </Modal>
  );
}

/** Asks which kind of export to make, and says what the report fetches before it does. */
function ExportReview({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  return (
    <ExportChoices<ExportFormat>
      ctx={ctx}
      title="Export review"
      choices={[
        {
          format: 'pdf',
          title: 'PDF report',
          busyTitle: 'Preparing the report…',
          text:
            'To read and hand over: findings, the chronology, documents and their fingerprints, the models used and ' +
            "their providers' data policies, every session, and the audit log.",
          saved: 'Report saved',
        },
        {
          format: 'docx',
          title: 'Word report',
          busyTitle: 'Preparing the report…',
          text: 'The same report as the PDF, to edit or paste from.',
          saved: 'Report saved',
        },
        {
          format: 'xlsx',
          title: 'Excel workbook of findings',
          busyTitle: 'Saving…',
          text:
            'To sort and filter: every finding with its status, severity and who decided it, and every quotation ' +
            'behind them with its document, where in it, and its fingerprint.',
          saved: 'Workbook saved',
        },
        {
          format: 'json',
          title: 'JSON data',
          busyTitle: 'Saving…',
          text:
            'For other software: findings, the chronology, evidence records and audit entries as data. ' +
            'Conversations are not included.',
          saved: 'Data saved',
        },
      ]}
      save={(format) => api.exportProject(project.id, format)}
      note={
        "The report includes today's data-handling terms of each AI provider used, so the app visits their websites. " +
        'They learn nothing about the project. No export includes the documents. Each export is noted in the ' +
        'audit log.'
      }
      onClose={onClose}
    />
  );
}

/** Change a project's name and purpose. */
function EditProject({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    if (await ctx.act(() => api.updateProject(project.id, { name, description }))) onClose();
    setBusy(false);
  };
  return (
    <Modal title="Edit project" onClose={() => !busy && onClose()}>
      <div className="stack">
        <Field label="Project name">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          label="What is this review about? (optional)"
          hint="Given to the AI assistant as background for every session in the project."
        >
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="row end">
          <button disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !name.trim()} onClick={() => void save()}>
            <Busy on={busy} label="Saving…">
              Save changes
            </Busy>
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Asks before deleting a project, saying what goes and what stays. Starts on Cancel. */
function DeleteProject({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  const shared = ctx.state.sync.signedIn && !project.movedTo;
  return (
    <ConfirmDialog
      title={`Delete "${project.name}"?`}
      confirm="Delete project"
      onConfirm={() => ctx.act(() => api.deleteProject(project.id))}
      onClose={onClose}
    >
      <p>
        Its sessions, findings, notes, evidence copies and uploaded files are deleted from this computer
        {shared ? ', and the project is deleted from the team workspace for every member' : ''}. This cannot be undone.
      </p>
      <p>
        Folders you added from this computer or from cloud storage are not touched. The audit log keeps its entries
        about the project, and records the deletion.
      </p>
    </ConfirmDialog>
  );
}

/**
 * A project's actions: edit, export, delete. Shown as "⋯" at the top of the project and as "⋮" beside
 * it in the sidebar. The menu is drawn over everything, so a scrolling list does not cut it off.
 */
export function ProjectMenu({
  ctx,
  project,
  vertical,
  className,
  openSettings,
}: {
  ctx: Ctx;
  project: Project;
  vertical?: boolean;
  className?: string;
  /** Opens the app's settings at a section, for the project settings' Team section to invite someone. */
  openSettings(at: Section): void;
}) {
  const [dialog, setDialog] = useState<'edit' | 'settings' | 'export' | 'delete' | null>(null);
  const me = currentMember(ctx.state.workspace);
  const canEdit = me?.role !== 'viewer' && !project.movedTo;
  const canDelete = me?.role === 'owner';

  const items: OverflowItem[] = [
    ...(canEdit ? [{ label: 'Edit project', icon: 'pencil' as const, onSelect: () => setDialog('edit') }] : []),
    { label: 'Project settings', icon: 'gear', onSelect: () => setDialog('settings') },
    { label: 'Export review…', icon: 'external', onSelect: () => setDialog('export') },
    ...(canDelete
      ? [
          {
            label: 'Delete project…',
            icon: 'trash' as const,
            danger: true,
            apart: true,
            onSelect: () => setDialog('delete'),
          },
        ]
      : []),
  ];
  return (
    <>
      <Overflow
        label={`Actions for ${project.name}`}
        items={items}
        icon={vertical ? 'kebab' : 'more'}
        className={`ghost${className ? ` ${className}` : ''}`}
      />
      {dialog === 'edit' && <EditProject ctx={ctx} project={project} onClose={() => setDialog(null)} />}
      {dialog === 'settings' && (
        <ProjectSettingsModal ctx={ctx} project={project} openSettings={openSettings} onClose={() => setDialog(null)} />
      )}
      {dialog === 'export' && <ExportReview ctx={ctx} project={project} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteProject ctx={ctx} project={project} onClose={() => setDialog(null)} />}
    </>
  );
}
