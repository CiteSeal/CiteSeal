import { plural } from '../../shared/text';
import { currentMember } from './derived';
import { missingKey, usableModel } from '../../shared/providers';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { type ChatMeta, CLOUD_LABEL, type Finding, type Project, type Source } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { CloudSetup, ModelSetup } from './Connect';
import { describeChoice, FolderBrowser, type FolderChoice } from './Folders';
import { MoveOffer } from './Move';
import { count as countOf, errorText, Field, fmtDate, Icon, Loading, type IconName, SealCheck } from './ui';
import { useLiveEffect } from './useLoader';

/** One place a project's documents live, as shown in lists. */
export function describeSource(s: Source): string {
  return s.provider === 'local'
    ? `${CLOUD_LABEL.local} › ${s.localPath ?? 'folder'}`
    : `${CLOUD_LABEL[s.provider]} › ${s.root?.path ?? 'entire drive'}`;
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
      <Field
        label="What is this review about? (optional)"
        hint="Given to the AI assistant as background for every session in the project."
      >
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="e.g. Reviewing supplier agreements signed 2021–2024 for renewal and termination terms."
        />
      </Field>
      <div className="row end">
        {props.onCancel && <button onClick={props.onCancel}>Cancel</button>}
        <button className="primary" disabled={busy || !name.trim()} onClick={() => void create()}>
          Create project
        </button>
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
        <button
          className="choice"
          disabled={busy || shared}
          onClick={() => void run(() => api.addLocalFolder(project.id))}
        >
          <span className="choice-title">
            <Icon name="folder" size={15} /> A folder on this computer
          </span>
          <span className="choice-text">
            {shared
              ? 'Not available in a shared workspace: your teammates could not open it.'
              : 'Files are read where they are. Nothing is uploaded, moved or changed.'}
          </span>
        </button>
        <button
          className={`choice${cloud ? ' selected' : ''}`}
          aria-pressed={cloud}
          disabled={busy}
          onClick={() => setCloud(!cloud)}
        >
          <span className="choice-title">
            <Icon name="cloud" size={15} /> A folder in cloud storage
          </span>
          <span className="choice-text">Dropbox or OneDrive. The app reads your files and never changes them.</span>
        </button>
      </div>
      {cloud && !hasCloud && <CloudSetup ctx={ctx} />}
      {cloud && hasCloud && (
        <div className="field">
          <span className="hint">
            Open the folder the review should cover. The AI assistant cannot see anything outside it, and nothing in it
            is changed.
          </span>
          <FolderBrowser ctx={ctx} onChange={setChoice} />
          <div className="row between">
            <span className="scope">
              <Icon name="lock" size={14} /> Review scope: {describeChoice(ctx, choice)}
            </span>
            <button
              className="primary"
              disabled={busy || !choice}
              onClick={() => choice && void run(() => api.addSource(project.id, choice.connectionId, choice.folder))}
            >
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
  n: number;
  icon: IconName;
  title: string;
  status: string;
  done: boolean;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  // The mark is pressed once, as the step is finished here; a step already done when the screen opens shows it set.
  const wasDone = useRef(props.done);
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (props.done && !wasDone.current) setPressed(true);
    wasDone.current = props.done;
  }, [props.done]);
  return (
    <section className={`step${props.done ? ' done' : ''}${props.open ? ' open' : ''}`}>
      <button className="step-head" aria-expanded={props.open} onClick={props.onToggle}>
        <span className={`step-mark${pressed ? ' pressed' : ''}`}>
          {props.done ? <Icon name="check" size={15} /> : props.n}
        </span>
        <span className="step-titles">
          <span className="step-title">{props.title}</span>
          <span className="step-status">{props.status}</span>
        </span>
        <span className="step-icon">
          <Icon name={props.icon} size={18} />
        </span>
      </button>
      {props.open && <div className="step-body">{props.children}</div>}
    </section>
  );
}

interface ProjectStats {
  chats: ChatMeta[];
  findings: Finding[];
  evidence: number;
}

/** The one thing about a project that most needs a person, if anything does. */
function attention(p: Project, s: ProjectStats | undefined): { text: string; tone: 'warn' | 'todo' | 'ok' } {
  if (p.keyState === 'waiting') return { text: "Waiting for a teammate's computer to pass on the key", tone: 'warn' };
  if (p.sources.length === 0) return { text: 'No documents yet', tone: 'todo' };
  if (!s) return { text: '', tone: 'ok' };
  const proposed = s.findings.filter((f) => f.status === 'proposed').length;
  if (proposed > 0) return { text: `${plural(proposed, 'finding')} waiting for your decision`, tone: 'warn' };
  if (s.chats.length === 0) return { text: 'No session started', tone: 'todo' };
  return { text: 'Up to date', tone: 'ok' };
}

/** Home once setup is behind you: where every project stands, and what in each needs a person. */
function Overview({
  ctx,
  stats,
  openProject,
}: {
  ctx: Ctx;
  stats: Record<string, ProjectStats>;
  openProject(id: string): void;
}) {
  const { projects, workspace, settings } = ctx.state;
  const [creating, setCreating] = useState(false);
  const all = Object.values(stats);
  const waiting = all.reduce((n, s) => n + s.findings.filter((f) => f.status === 'proposed').length, 0);
  const models = settings.modelProfiles.filter(usableModel);
  const keyless = settings.modelProfiles.filter(missingKey);
  // The project touched most recently comes first.
  const latest = (p: Project) =>
    (stats[p.id]?.chats ?? []).reduce((d, c) => (c.createdAt > d ? c.createdAt : d), p.createdAt);
  const ordered = [...projects].sort((a, b) => latest(b).localeCompare(latest(a)));

  return (
    <>
      <header className="home-head">
        <div className="title-row">
          {ctx.lead}
          <h1 className="display">{workspace.name}</h1>
        </div>
        <p className="lede">
          {plural(projects.length, 'project')}
          {' · '}
          {waiting > 0
            ? `${plural(waiting, 'finding')} waiting for a decision`
            : all.some((s) => s.findings.length > 0)
              ? 'every finding decided'
              : 'no findings yet'}
          {' · '}
          {models.length > 0 ? `reviewing with ${models.map((m) => m.name).join(', ')}` : 'no AI model ready'}
        </p>
      </header>
      {keyless.length > 0 && (
        <div className="banner">
          {keyless.map((m) => m.name).join(', ')} {keyless.length === 1 ? 'has' : 'have'} no API key on this computer.
          Add it under Settings › AI models.
        </div>
      )}
      <div className="overview">
        {ordered.map((p) => {
          const s = stats[p.id];
          const need = attention(p, s);
          const count = (status: Finding['status']) => s?.findings.filter((f) => f.status === status).length ?? 0;
          const last = s?.chats.length
            ? [...s.chats].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
            : undefined;
          return (
            <button key={p.id} className="project-card" onClick={() => openProject(p.id)}>
              <span className="project-card-head">
                <strong>{p.name}</strong>
                {need.text && (
                  <span className={`need ${need.tone}`}>
                    {need.tone === 'ok' && <SealCheck size={13} />}
                    {need.text}
                  </span>
                )}
                <Icon name="arrow" size={15} />
              </span>
              {p.description && <span className="project-card-about">{p.description}</span>}
              <span className="project-facts">
                <span>
                  <b>Documents</b>
                  {p.sources.length === 0 ? 'None added' : p.sources.map(describeSource).join(' · ')}
                </span>
                <span>
                  <b>Sessions</b>
                  {s ? (last ? `${s.chats.length} · latest ${fmtDate(last.createdAt)}` : 'None') : '…'}
                </span>
                <span>
                  <b>Findings</b>
                  {s
                    ? s.findings.length === 0
                      ? 'None'
                      : `${count('proposed')} to decide · ${count('confirmed')} confirmed · ${count('rejected')} rejected`
                    : '…'}
                </span>
                <span>
                  <b>Evidence</b>
                  {s ? (s.evidence === 0 ? 'Nothing opened' : `${plural(s.evidence, 'file')} on record`) : '…'}
                </span>
              </span>
              {last && <span className="project-card-last">Latest session: {last.title || 'Untitled'}</span>}
            </button>
          );
        })}
      </div>
      {creating ? (
        <div className="panel">
          <ProjectCreator
            ctx={ctx}
            onCreated={(id) => {
              setCreating(false);
              openProject(id);
            }}
            onCancel={() => setCreating(false)}
          />
        </div>
      ) : (
        <div>
          <button onClick={() => setCreating(true)}>
            <Icon name="plus" size={14} /> New project
          </button>
        </div>
      )}
    </>
  );
}

/** After setup the four steps stay within reach, folded away under the project list. */
function SetupFold({ children }: { children: ReactNode }) {
  return (
    <details className="more setup-fold">
      <summary>Setup: add another AI model or folder</summary>
      <div className="stack">{children}</div>
    </details>
  );
}

export function Home(props: {
  ctx: Ctx;
  openProject(id: string): void;
  /** Every project's sessions, findings and documents are read: Home shows what it will go on showing. */
  onLoaded?(): void;
}) {
  const { ctx } = props;
  const { settings, projects, workspace } = ctx.state;
  const me = currentMember(workspace);
  const isOwner = me?.role === 'owner';
  const [stats, setStats] = useState<Record<string, ProjectStats>>({});
  // Whether a review was ever started is known only once every project's sessions are loaded. Until then Home starts
  // from what it found last time in this workspace, so someone past setup does not see the setup steps flash by.
  const seenKey = `citeseal.reviewed.${workspace.name}`;
  const loaded = projects.every((p) => p.id in stats);
  const reviewed = loaded
    ? Object.values(stats).some((s) => s.chats.length > 0)
    : localStorage.getItem(seenKey) === '1';
  useEffect(() => {
    if (loaded) localStorage.setItem(seenKey, reviewed ? '1' : '0');
  }, [loaded, reviewed, seenKey]);
  const { onLoaded } = props;
  useEffect(() => {
    if (loaded) onLoaded?.();
  }, [loaded, onLoaded]);

  const projectIds = projects.map((p) => p.id).join(',');
  useLiveEffect(
    (live) => {
      void Promise.all(
        projects.map(async (p) => {
          const [chats, findings, evidence] = await Promise.all([
            api.listChats(p.id).catch(() => []),
            api.listFindings(p.id).catch(() => []),
            api.listEvidence(p.id).catch(() => []),
          ]);
          return [p.id, { chats, findings, evidence: evidence.length }] as const;
        }),
      ).then((rows) => {
        if (live()) setStats(Object.fromEntries(rows));
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the counts when the set of projects changes, not each time the project objects do
    [projectIds],
  );

  const ready: Project | undefined = projects.find((p) => p.sources.length > 0);
  const done: Record<StepId, boolean> = {
    // The built-in Claude profile only counts once it has a key to call with.
    model: settings.modelProfiles.some(usableModel),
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
  const Steps = allDone ? SetupFold : Fragment;
  // Until every project's sessions are read, whether setup is finished is not known: wait rather than show the setup steps.
  if (!loaded)
    return (
      <div className="scroll">
        <Loading label="Loading your workspace…" />
      </div>
    );

  return (
    <div className="scroll">
      <div className="home">
        {allDone ? (
          <Overview ctx={ctx} stats={stats} openProject={props.openProject} />
        ) : (
          <header className="home-head">
            <div className="title-row">
              {ctx.lead}
              <h1 className="display">Set up your review workspace</h1>
            </div>
            <p className="lede">
              Four steps: choose the AI that reads your documents, create a project, point it at the documents, and ask
              your first question.
            </p>
            <div className="progress" role="img" aria-label={`${count} of ${order.length} steps done`}>
              {order.map((s) => (
                <span key={s} className={done[s] ? 'on' : ''} />
              ))}
              <span className="progress-text">
                {count} of {order.length} steps done
              </span>
            </div>
          </header>
        )}

        <MoveOffer ctx={ctx} openProject={props.openProject} />

        <Steps>
          {!isOwner && !done.model && (
            <div className="banner info">
              Only a workspace owner can add AI models. Ask an owner to finish the first step.
            </div>
          )}

          <Step
            n={1}
            icon="ai"
            title="Connect an AI model"
            done={done.model}
            open={current === 'model'}
            onToggle={() => toggle('model')}
            status={
              done.model
                ? settings.modelProfiles
                    .filter(usableModel)
                    .map((p) => p.name)
                    .join(', ')
                : 'Choose which model reads the documents. You can add more than one.'
            }
          >
            <p className="muted">
              Your documents are sent only to the AI model you connect here, and each use is recorded in the audit log.
              To keep everything on this computer, choose Ollama or LM Studio here and a folder on this computer in step
              3.
            </p>
            <ModelSetup ctx={ctx} />
            {done.model && next && next !== 'model' && (
              <div className="row end">
                <button className="primary" onClick={() => setOpen(undefined)}>
                  Continue <Icon name="arrow" size={14} />
                </button>
              </div>
            )}
          </Step>

          <Step
            n={2}
            icon="folder"
            title="Create a project"
            done={done.project}
            open={current === 'project'}
            onToggle={() => toggle('project')}
            status={
              done.project
                ? countOf(projects.length, 'project', 'projects')
                : 'Name the review and say what it is about.'
            }
          >
            {projects.length > 0 && (
              <div className="stack tight">
                {projects.map((p) => (
                  <button key={p.id} className="item as-button" onClick={() => props.openProject(p.id)}>
                    <div className="item-icon">
                      <Icon name="folder" />
                    </div>
                    <div className="item-main">
                      <div>
                        <strong>{p.name}</strong>
                      </div>
                      <div className="muted small">
                        {p.sources.length === 0
                          ? 'No documents yet. Add a folder in step 3.'
                          : p.sources.map(describeSource).join(' · ')}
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
            n={3}
            icon="cloud"
            title="Add documents"
            done={done.documents}
            open={current === 'documents'}
            onToggle={() => toggle('documents')}
            status={
              done.documents && ready
                ? ready.sources.map(describeSource).join(' · ')
                : 'A folder on this computer, or in Dropbox or OneDrive.'
            }
          >
            {target ? (
              <>
                <p className="muted">
                  Where are the documents for <strong>{target.name}</strong>? The assistant can read only what is inside
                  the folder you choose, and cannot change anything in it. You can add more folders later under Sources.
                </p>
                <AddDocuments ctx={ctx} project={target} onAdded={() => setOpen('review')} />
              </>
            ) : (
              <p className="muted">Create a project first; documents are added to a project.</p>
            )}
          </Step>

          <Step
            n={4}
            icon="chat"
            title="Ask your first question"
            done={done.review}
            open={current === 'review'}
            onToggle={() => toggle('review')}
            status={done.review ? 'First question asked' : 'Open the project and tell the assistant what to look for.'}
          >
            {ready && done.model ? (
              <div className="row between">
                <p className="muted">
                  The assistant browses the folder, opens the documents it needs and answers with quotes you can check.
                  Anything it wants to put on record arrives as a proposed finding for a person to confirm.
                </p>
                <button className="primary" onClick={() => props.openProject(ready.id)}>
                  Open “{ready.name}” <Icon name="arrow" size={14} />
                </button>
              </div>
            ) : (
              <p className="muted">
                Finish the steps above first: this needs an AI model and a project with documents.
              </p>
            )}
          </Step>
        </Steps>

        <aside className="assurances">
          <div>
            <Icon name="eye" size={18} />
            <div>
              <strong>Never changed</strong>
              <p>
                The app blocks every request that could change, move or delete a file. In cloud storage it adds only
                copies it makes itself, in its own folder.
              </p>
            </div>
          </div>
          <div>
            <Icon name="hash" size={18} />
            <div>
              <strong>Every document fingerprinted</strong>
              <p>Each file the assistant opens gets a unique fingerprint, so any change can be detected.</p>
            </div>
          </div>
          <div>
            <Icon name="shield" size={18} />
            <div>
              <strong>Nothing on record unchecked</strong>
              <p>A finding is refused unless its quotes appear word for word in the document.</p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
