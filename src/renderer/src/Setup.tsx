import { type ReactNode, useEffect, useRef, useState } from 'react';
import { CLOUD_LABEL, type Project, type Source } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { CloudSetup, ModelSetup } from './Connect';
import { describeChoice, FolderBrowser, type FolderChoice } from './Folders';
import { errorText, Field, Icon, type IconName } from './ui';

/** One place a project's documents live, as shown in lists. */
export function describeSource(s: Source): string {
  return s.provider === 'local' ? `${CLOUD_LABEL.local} › ${s.localPath ?? 'folder'}` : `${CLOUD_LABEL[s.provider]} › ${s.root?.path ?? 'entire drive'}`;
}

/** A project starts as a name and a purpose. Its documents are added afterwards. */
export function ProjectCreator(props: { ctx: Ctx; onCreated(projectId: string): void; onCancel?(): void }) {
  const { ctx } = props;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      const project = await api.createProject({ name, description });
      await ctx.refresh();
      props.onCreated(project.id);
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };

  return (
    <div className="stack">
      <Field label="Project name">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme vendor contracts review" />
      </Field>
      <Field label="What is this review about?" hint="Given to the AI reviewer as background for every conversation in the project.">
        <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Reviewing supplier agreements signed 2021–2024 for renewal and termination terms." />
      </Field>
      <div className="row end">
        {props.onCancel && <button onClick={props.onCancel}>Cancel</button>}
        <button className="primary" disabled={busy || !name.trim()} onClick={() => void create()}>Create project</button>
      </div>
    </div>
  );
}

/** Choose where a project's documents are: a folder on this computer, or a folder in cloud storage. */
export function AddDocuments({ ctx, project, onAdded }: { ctx: Ctx; project: Project; onAdded?(): void }) {
  const [cloud, setCloud] = useState(false);
  const [choice, setChoice] = useState<FolderChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const shared = ctx.state.sync.signedIn;
  const hasCloud = ctx.state.connections.length > 0;

  const run = async (add: () => Promise<boolean | void>) => {
    setBusy(true);
    try {
      const added = await add();
      await ctx.refresh();
      if (added !== false) {
        setCloud(false);
        onAdded?.();
      }
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };

  return (
    <div className="stack">
      <div className="choices">
        <button className="choice" disabled={busy || shared} onClick={() => void run(() => api.addLocalFolder(project.id))}>
          <span className="choice-title"><Icon name="folder" size={15} /> A folder on this computer</span>
          <span className="choice-text">
            {shared
              ? 'Not available in a shared workspace: your teammates could not open it.'
              : 'Files are read where they are. Nothing is uploaded, moved or changed.'}
          </span>
        </button>
        <button className={`choice${cloud ? ' selected' : ''}`} aria-pressed={cloud} disabled={busy} onClick={() => setCloud(!cloud)}>
          <span className="choice-title"><Icon name="cloud" size={15} /> A folder in cloud storage</span>
          <span className="choice-text">Dropbox, OneDrive or Box. The app asks for read-only access.</span>
        </button>
      </div>
      {cloud && !hasCloud && <CloudSetup ctx={ctx} />}
      {cloud && hasCloud && (
        <div className="field">
          <span className="hint">Open the folder the review should cover. The AI reviewer cannot see anything outside it, and nothing in it is changed.</span>
          <FolderBrowser ctx={ctx} onChange={setChoice} />
          <div className="row between">
            <span className="scope"><Icon name="lock" size={14} /> Review scope: {describeChoice(ctx, choice)}</span>
            <button className="primary" disabled={busy || !choice} onClick={() => choice && void run(() => api.addSource(project.id, choice.connectionId, choice.folder))}>
              {choice?.folder ? `Add “${choice.folder.name}”` : 'Add the entire drive'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

type StepId = 'model' | 'project' | 'documents' | 'review';

function Step(props: {
  n: number; icon: IconName; title: string; status: string; done: boolean; open: boolean; onToggle(): void; children: ReactNode;
}) {
  return (
    <section className={`step${props.done ? ' done' : ''}${props.open ? ' open' : ''}`}>
      <button className="step-head" aria-expanded={props.open} onClick={props.onToggle}>
        <span className="step-mark">{props.done ? <Icon name="check" size={15} /> : props.n}</span>
        <span className="step-titles">
          <span className="step-title">{props.title}</span>
          <span className="step-status">{props.status}</span>
        </span>
        <span className="step-icon"><Icon name={props.icon} size={18} /></span>
      </button>
      {props.open && <div className="step-body">{props.children}</div>}
    </section>
  );
}

export function Home(props: { ctx: Ctx; openProject(id: string): void }) {
  const { ctx } = props;
  const { settings, projects, workspace } = ctx.state;
  const me = workspace.members.find((m) => m.id === workspace.currentMemberId);
  const isOwner = me?.role === 'owner';
  const [reviewed, setReviewed] = useState(false);

  const projectIds = projects.map((p) => p.id).join(',');
  useEffect(() => {
    let live = true;
    void Promise.all(projects.map((p) => api.listChats(p.id).catch(() => [])))
      .then((lists) => { if (live) setReviewed(lists.some((l) => l.length > 0)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIds]);

  const ready: Project | undefined = projects.find((p) => p.sources.length > 0);
  const done: Record<StepId, boolean> = {
    // The built-in Claude profile only counts once it has a key to call with.
    model: settings.modelProfiles.some((p) => p.hasKey || p.kind !== 'anthropic'),
    project: projects.length > 0,
    documents: Boolean(ready),
    review: reviewed,
  };
  const order: StepId[] = ['model', 'project', 'documents', 'review'];
  // Documents go to the project still waiting for some, else to the newest one.
  const target: Project | undefined = projects.find((p) => p.sources.length === 0) ?? projects[projects.length - 1];
  const next = order.find((s) => !done[s]) ?? null;
  const [open, setOpen] = useState<StepId | null | undefined>(undefined);
  // Finishing the step that is open moves on to the next one. The model step stays open instead,
  // so the result of its connection test is not hidden the moment it is saved. That is decided
  // during render, not in an effect, so the step never closes and loses the result in between.
  const doneKey = order.map((s) => (done[s] ? '1' : '0')).join('');
  const last = useRef<{ doneKey: string; current: StepId | null }>({ doneKey, current: null });
  const modelJustDone = last.current.current === 'model' && doneKey[0] === '1' && last.current.doneKey[0] === '0';
  const current = modelJustDone ? 'model' : open === undefined ? next : open;
  useEffect(() => {
    const was = last.current;
    const finished = order.find((s, i) => s === was.current && doneKey[i] === '1' && was.doneKey[i] === '0');
    last.current = { doneKey, current };
    if (finished) setOpen(finished === 'model' ? 'model' : undefined);
  });
  const toggle = (s: StepId) => setOpen(current === s ? null : s);
  const count = order.filter((s) => done[s]).length;
  const allDone = count === order.length;


  return (
    <div className="scroll">
      <div className="home">
        <header className="home-head">
          <div className="eyebrow">{allDone ? workspace.name : 'Getting started'}</div>
          <h1 className="display">{allDone ? 'Your review workspace is ready' : 'Set up your review workspace'}</h1>
          <p className="lede">
            {allDone
              ? 'Open a project to continue, or add another model, project or folder below.'
              : 'Four steps: choose the AI that reads your documents, create a project, point it at the documents, and ask your first question.'}
          </p>
          <div className="progress" role="img" aria-label={`${count} of ${order.length} steps done`}>
            {order.map((s) => <span key={s} className={done[s] ? 'on' : ''} />)}
            <span className="progress-text">{count} of {order.length} done</span>
          </div>
        </header>

        {!isOwner && !done.model && (
          <div className="banner">Only a workspace owner can add AI models. Ask an owner to finish the first step.</div>
        )}

        <Step
          n={1} icon="ai" title="Connect an AI model" done={done.model} open={current === 'model'} onToggle={() => toggle('model')}
          status={done.model ? settings.modelProfiles.filter((p) => p.hasKey || p.kind !== 'anthropic').map((p) => p.name).join(', ') : 'Choose which model reads the documents. You can add more than one.'}
        >
          <p className="muted">
            Document text is sent only to the model you connect here, using your own key or endpoint. Every call is
            written to the audit log with the endpoint that served it. To keep everything on this computer, choose
            Ollama or LM Studio here and a folder on this computer in step 3.
          </p>
          <ModelSetup ctx={ctx} />
          {done.model && next && next !== 'model' && (
            <div className="row end"><button className="primary" onClick={() => setOpen(undefined)}>Continue <Icon name="arrow" size={14} /></button></div>
          )}
        </Step>

        <Step
          n={2} icon="folder" title="Create a project" done={done.project} open={current === 'project'} onToggle={() => toggle('project')}
          status={done.project ? `${projects.length} project${projects.length === 1 ? '' : 's'}` : 'Name the review and say what it is about.'}
        >
          {projects.length > 0 && (
            <div className="stack tight">
              {projects.map((p) => (
                <button key={p.id} className="item as-button" onClick={() => props.openProject(p.id)}>
                  <div className="item-icon"><Icon name="folder" /></div>
                  <div className="item-main">
                    <div><strong>{p.name}</strong></div>
                    <div className="muted small">
                      {p.sources.length === 0 ? 'No documents yet. Add a folder in step 3.' : p.sources.map(describeSource).join(' · ')}
                    </div>
                  </div>
                  <Icon name="arrow" />
                </button>
              ))}
              <div className="field-label">New project</div>
            </div>
          )}
          <ProjectCreator ctx={ctx} onCreated={() => setOpen('documents')} />
        </Step>

        <Step
          n={3} icon="cloud" title="Add documents" done={done.documents} open={current === 'documents'} onToggle={() => toggle('documents')}
          status={done.documents && ready ? ready.sources.map(describeSource).join(' · ') : 'A folder on this computer, or in Dropbox, OneDrive or Box.'}
        >
          {target ? (
            <>
              <p className="muted">
                Where are the documents for <strong>{target.name}</strong>? The reviewer can read only what is inside the
                folder you choose, and cannot change anything in it. You can add more folders later under Sources.
              </p>
              <AddDocuments ctx={ctx} project={target} onAdded={() => setOpen('review')} />
            </>
          ) : (
            <p className="muted">Create a project first; documents are added to a project.</p>
          )}
        </Step>

        <Step
          n={4} icon="chat" title="Ask your first question" done={done.review} open={current === 'review'} onToggle={() => toggle('review')}
          status={done.review ? 'Reviews started' : 'Open the project and tell the reviewer what to look for.'}
        >
          {ready && done.model ? (
            <div className="row between">
              <p className="muted">
                The reviewer browses the folder, opens the documents it needs and answers with quotes you can check.
                Anything it wants to put on record arrives as a proposed finding for a person to confirm.
              </p>
              <button className="primary" onClick={() => props.openProject(ready.id)}>Open “{ready.name}” <Icon name="arrow" size={14} /></button>
            </div>
          ) : (
            <p className="muted">Finish the steps above first: this needs an AI model and a project with documents.</p>
          )}
        </Step>

        <aside className="assurances">
          <div><Icon name="eye" size={18} /><div><strong>Read-only</strong><p>The app requests read-only access and blocks every request that could change a file.</p></div></div>
          <div><Icon name="hash" size={18} /><div><strong>Every document fingerprinted</strong><p>Each file the reviewer opens is copied to this computer and identified by its SHA-256.</p></div></div>
          <div><Icon name="shield" size={18} /><div><strong>Nothing on record unchecked</strong><p>A finding is refused unless its quotes appear word for word in the document.</p></div></div>
        </aside>
      </div>
    </div>
  );
}
