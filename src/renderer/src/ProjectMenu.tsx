import { currentMember } from './derived';
import {
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
} from 'react';
import { createPortal } from 'react-dom';
import { type ExportFormat, type ExportResult, type Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { CopyValue, count, errorText, Field, fmtSize, Icon, Modal, SealCheck } from './ui';

// A project's own menu: export the review, rename it, delete it.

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
          Done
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
        "The PDF includes today's data-handling terms of each AI provider used, so the app visits their websites. " +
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
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Asks before deleting a project, saying what goes and what stays. Starts on Cancel. */
function DeleteProject({ ctx, project, onClose }: { ctx: Ctx; project: Project; onClose(): void }) {
  const [busy, setBusy] = useState(false);
  const shared = ctx.state.sync.signedIn && !project.movedTo;
  const go = async () => {
    setBusy(true);
    await ctx.act(() => api.deleteProject(project.id));
    setBusy(false);
    onClose();
  };
  return (
    <Modal title={`Delete "${project.name}"?`} onClose={() => !busy && onClose()}>
      <div className="confirm-text">
        <p>
          Its sessions, findings, notes, evidence copies and uploaded files are deleted from this computer
          {shared ? ', and the project is deleted from the team workspace for every member' : ''}. This cannot be
          undone.
        </p>
        <p>
          Folders you added from this computer or from cloud storage are not touched. The audit log keeps its entries
          about the project, and records the deletion.
        </p>
      </div>
      <div className="row end">
        <button autoFocus disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button className="danger" disabled={busy} onClick={() => void go()}>
          Delete project
        </button>
      </div>
    </Modal>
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
}: {
  ctx: Ctx;
  project: Project;
  vertical?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState<{ top: number; right: number } | null>(null);
  const [dialog, setDialog] = useState<'edit' | 'export' | 'delete' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const me = currentMember(ctx.state.workspace);
  const canEdit = me?.role !== 'viewer' && !project.movedTo;
  const canDelete = me?.role === 'owner';

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(null);
    };
    const away = () => setOpen(null);
    document.addEventListener('mousedown', outside);
    window.addEventListener('resize', away);
    document.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('resize', away);
      document.removeEventListener('scroll', away, true);
    };
  }, [open]);

  const toggle = (e: ReactMouseEvent) => {
    e.stopPropagation();
    if (open) return setOpen(null);
    const r = trigger.current!.getBoundingClientRect();
    setOpen({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  };
  const close = (refocus = true) => {
    setOpen(null);
    if (refocus) trigger.current?.focus();
  };
  // The menu hangs from the right edge of its button. Beside the sidebar that would run off the left of the
  // window, so it is brought back inside before it is seen; likewise at the bottom.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !el) return;
    const EDGE = 8;
    if (el.offsetLeft < EDGE) {
      el.style.right = 'auto';
      el.style.left = `${EDGE}px`;
    }
    if (el.offsetTop + el.offsetHeight > window.innerHeight - EDGE)
      el.style.top = `${Math.max(EDGE, window.innerHeight - EDGE - el.offsetHeight)}px`;
  }, [open]);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === 'ArrowDown'
        ? i + 1
        : e.key === 'ArrowUp'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? items.length - 1
              : null;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') close(false);
    else if (to !== null) {
      e.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    }
  };
  const pick = (d: 'edit' | 'export' | 'delete') => () => {
    close(false);
    setDialog(d);
  };
  /** Read every document on record again and compare it with its fingerprint. */
  const checkAll = () => {
    close(false);
    void ctx.act(async () => {
      const r = await api.verifyEvidence(project.id);
      const changed = r.failed.length;
      ctx.notify(
        `${count(r.checked, 'document', 'documents')} checked against ${r.checked === 1 ? 'its fingerprint' : 'their fingerprints'}: ` +
          (changed
            ? `${changed} ${changed === 1 ? 'has changed since it was' : 'have changed since they were'} recorded.`
            : 'none has changed.') +
          (r.unreachable ? ` ${r.unreachable} could not be read right now.` : ''),
        changed ? undefined : 'info',
      );
    });
  };

  return (
    <>
      <button
        ref={trigger}
        className={`ghost icon-button ${className ?? ''}`}
        aria-label={`Actions for ${project.name}`}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        onClick={toggle}
      >
        <Icon name={vertical ? 'kebab' : 'more'} />
      </button>
      {open &&
        createPortal(
          <div
            className="menu floating"
            role="menu"
            aria-label={`Actions for ${project.name}`}
            ref={menu}
            onKeyDown={keys}
            style={{ top: open.top, right: open.right }}
          >
            {canEdit && (
              <button role="menuitem" onClick={pick('edit')}>
                <Icon name="pencil" /> <span>Edit project</span>
              </button>
            )}
            <button role="menuitem" onClick={pick('export')}>
              <Icon name="external" /> <span>Export review</span>
            </button>
            <button role="menuitem" onClick={checkAll}>
              <Icon name="shield" /> <span>Check every document against its fingerprint</span>
            </button>
            {canDelete && (
              <>
                <div className="menu-sep" />
                <button role="menuitem" className="danger-text" onClick={pick('delete')}>
                  <Icon name="trash" /> <span>Delete project…</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
      {dialog === 'edit' && <EditProject ctx={ctx} project={project} onClose={() => setDialog(null)} />}
      {dialog === 'export' && <ExportReview ctx={ctx} project={project} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteProject ctx={ctx} project={project} onClose={() => setDialog(null)} />}
    </>
  );
}
