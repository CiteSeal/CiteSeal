import { CLOUD_HOST } from '../../shared/brand';
import { currentMember } from './derived';
import { useEffect, useState } from 'react';
import type { ReviewerProfile } from '../../shared/personas';
import { usableModel } from '../../shared/providers';
import { api } from './api';
import type { Ctx } from './App';
import { CloudSetup, ModelSetup } from './Connect';
import { ReviewerForm } from './Reviewer';
import { Busy, errorText, Field, Icon, Logo } from './ui';

/**
 * The first thing a new person sees: who they are, what kind of forensic work they do, whether they work alone or with a team, which
 * AI reads their documents, and where the documents are. Every step after the name can be left
 * for later, and the whole thing can be skipped; it is never shown again once it has been. Someone
 * who joins a workspace that came with its AI model skips the AI step.
 */

const STEPS = ['You', 'Your work', 'Where you work', 'AI model', 'Documents'] as const;
/** Where people sign up to hear about the hosted service. They enter their own details there; the app sends nothing. */
const CLOUD_URL = 'https://citeseal.org/cloud';

export function Welcome({ ctx, invite }: { ctx: Ctx; invite?: string }) {
  const { state } = ctx;
  const me = currentMember(state.workspace);
  const [step, setStep] = useState(0);
  const [name, setName] = useState(me && me.name !== 'Owner' ? me.name : '');
  const [email, setEmail] = useState(me?.email ?? '');
  const [reviewer, setReviewer] = useState<ReviewerProfile>(state.settings.reviewer ?? {});
  const [mode, setMode] = useState<'local' | 'team' | null>(state.sync.signedIn ? 'team' : null);
  const [link, setLink] = useState(invite ?? '');
  // A link the computer handed to the app is filled in on the first screen, where "Have an invite link?" asks for it.
  useEffect(() => {
    if (!invite) return;
    setLink(invite);
    if (!state.sync.signedIn) setStep(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new link brings the first screen back
  }, [invite]);
  const [serverUrl, setServerUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);

  const finish = () => void ctx.act(() => api.finishWelcome());
  /** The model the workspace came with, if any: then there is no AI step to take. */
  const workspaceModel = state.workspaceProvider.setup;
  const after = (s: number) => (s === 2 && workspaceModel ? 4 : s + 1);
  const next = () => (step === STEPS.length - 1 ? finish() : setStep(after(step)));

  const saveProfile = async () => {
    setBusy(true);
    if (
      await ctx.act(async () => {
        await api.setProfile({ name, email });
        await api.setReviewer(reviewer);
      })
    )
      setStep(1);
    setBusy(false);
  };
  const saveWork = async () => {
    setBusy(true);
    if (await ctx.act(() => api.setReviewer(reviewer))) setStep(2);
    setBusy(false);
  };
  const join = async (how: 'link' | 'sso') => {
    setBusy(true);
    try {
      await (how === 'link' ? api.syncJoin(link, name) : api.syncJoinSso(serverUrl));
      await ctx.refresh();
      setStep((await api.getState()).workspaceProvider.setup ? 4 : 3);
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };
  /**
   * Joining from the first screen, before anything else is filled in. The workspace knows who the link was made for,
   * so the name it has is written in the box when that is still empty, and the person goes on from this screen: the
   * steps after it skip what the workspace already settled.
   */
  const joinFirst = async () => {
    setBusy(true);
    try {
      await api.syncJoin(link, name);
      await ctx.refresh();
      const joined = currentMember((await api.getState()).workspace);
      if (!name.trim() && joined?.name && joined.name !== 'Owner') setName(joined.name);
      if (!email.trim() && joined?.email) setEmail(joined.email);
      setMode('team');
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };

  const hasModel = state.settings.modelProfiles.some(usableModel);
  const hasCloud = state.connections.length > 0;

  return (
    <div className="welcome">
      <div className="drag-region" />
      <div className="welcome-card">
        <header className="welcome-head">
          <span className="welcome-mark">
            <Logo />
          </span>
          <ol className="welcome-steps" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
            {STEPS.map((s, i) => (
              <li
                key={s}
                className={i === step ? 'now' : i < step ? 'done' : ''}
                aria-current={i === step ? 'step' : undefined}
              >
                {s}
              </li>
            ))}
          </ol>
          <button className="link" onClick={finish}>
            Skip setup
          </button>
        </header>

        {step === 0 && (
          <form
            className="welcome-body"
            onSubmit={(e) => {
              e.preventDefault();
              void saveProfile();
            }}
          >
            <h1 className="display">
              Welcome to Cite<b>Seal</b>
            </h1>
            <p className="lede">
              An AI assistant reads your documents and puts nothing on record unless it can quote the page, word for
              word. Setting it up takes five short steps; only your name is needed now, and the rest can wait. First,
              who is doing the reviewing?
            </p>
            <Field label="Your name" hint="Written next to everything you do in the audit log.">
              <input value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="name" />
            </Field>
            <Field
              label="Email address (optional)"
              hint="Shown on exports and to teammates. It is not used to sign you up for anything."
            >
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </Field>
            <Field label="Organization (optional)" hint="Kept on this computer.">
              <input
                value={reviewer.company ?? ''}
                onChange={(e) => setReviewer({ ...reviewer, company: e.target.value })}
                autoComplete="organization"
              />
            </Field>
            <div className="welcome-foot">
              <span />
              <button className="primary" disabled={busy || !name.trim()}>
                Continue <Icon name="arrow" size={14} />
              </button>
            </div>
            <section className="welcome-invite" aria-labelledby="welcome-invite-title">
              <h2 id="welcome-invite-title">Have an invite link?</h2>
              {state.sync.signedIn ? (
                <div className="banner good" role="status">
                  You are connected to {state.sync.team}
                  {workspaceModel ? `, which came with its AI model (${workspaceModel.name})` : ''}. Check your name
                  above and continue.
                </div>
              ) : (
                <>
                  <p className="muted">
                    If you were sent a link to a workspace, on CiteSeal Cloud or a server your organization runs, paste
                    it here. It works once, and it brings your name and the workspace's AI setup when it has one.
                  </p>
                  <div className="row">
                    <input
                      value={link}
                      onChange={(e) => setLink(e.target.value)}
                      placeholder={`https://${CLOUD_HOST}/your-team/join#…`}
                      aria-label="Invite link"
                      spellCheck={false}
                      onKeyDown={(e) => {
                        // Enter here joins; it does not send the form above on to the next step.
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        if (!busy && link.trim()) void joinFirst();
                      }}
                    />
                    <button type="button" disabled={busy || !link.trim()} onClick={() => void joinFirst()}>
                      <Busy on={busy} label="Joining…">
                        Join the workspace
                      </Busy>
                    </button>
                  </div>
                </>
              )}
            </section>
          </form>
        )}

        {step === 1 && (
          <form
            className="welcome-body"
            onSubmit={(e) => {
              e.preventDefault();
              void saveWork();
            }}
          >
            <h1 className="display">What do you review, {name.trim().split(/\s+/)[0]}?</h1>
            <p className="lede">Choose the closest. You can change it later under Settings › Your profile.</p>
            <ReviewerForm value={reviewer} onChange={setReviewer} />
            <div className="welcome-foot">
              <button type="button" onClick={() => setStep(0)}>
                Back
              </button>
              <button
                className="primary"
                disabled={busy || (reviewer.field === 'other' && !reviewer.fieldOther?.trim())}
              >
                {reviewer.field ? 'Continue' : 'Skip this'} <Icon name="arrow" size={14} />
              </button>
            </div>
          </form>
        )}

        {step === 2 && (
          <div className="welcome-body">
            <h1 className="display">Where will you work, {name.trim().split(/\s+/)[0]}?</h1>
            <p className="lede">You can change this at any time. Your documents stay where they are either way.</p>
            <div className="choices" role="radiogroup" aria-label="Where you will work">
              <button
                role="radio"
                className={`choice${mode === 'local' ? ' selected' : ''}`}
                aria-checked={mode === 'local'}
                onClick={() => setMode('local')}
              >
                <span className="choice-title">On this computer</span>
                <span className="choice-text">
                  Your projects, findings and logs are kept here and nowhere else. Nothing to sign in to.
                </span>
              </button>
              <button
                role="radio"
                className={`choice${mode === 'team' ? ' selected' : ''}`}
                aria-checked={mode === 'team'}
                onClick={() => setMode('team')}
              >
                <span className="choice-title">With a team workspace</span>
                <span className="choice-text">
                  Share projects with colleagues through CiteSeal Cloud or a server your organization runs. What it
                  stores is encrypted and it cannot read it.
                </span>
              </button>
            </div>

            {mode === 'team' && !state.sync.signedIn && (
              <div className="card stack">
                <Field
                  label="Invite link"
                  hint="Sent to you by whoever runs the workspace, on CiteSeal Cloud or a server of your own. It works once."
                >
                  <input
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    placeholder={`https://${CLOUD_HOST}/your-team/join#…`}
                    autoFocus
                  />
                </Field>
                <div className="row end">
                  <button className="primary" disabled={busy || !link.trim()} onClick={() => void join('link')}>
                    <Busy on={busy} label="Joining…">
                      Join the workspace
                    </Busy>
                  </button>
                </div>
                <details className="more">
                  <summary>Sign in with your organization's account instead</summary>
                  <div className="row">
                    <input
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      placeholder="https://review.example.org"
                      aria-label="Workspace server address"
                    />
                    <button disabled={busy || !serverUrl.trim()} onClick={() => void join('sso')}>
                      Sign in
                    </button>
                  </div>
                </details>
                <span className="hint">
                  No invite yet? Continue on this computer. You can join a workspace later under Settings › Workspace
                  server.
                </span>
              </div>
            )}
            {state.sync.signedIn && <div className="banner good">You are connected to {state.sync.team}.</div>}

            <aside className="cloud-note">
              <div>
                <strong>CiteSeal Cloud is open by invitation.</strong>
                <p>
                  A team workspace that we run, so nobody on your team has to look after a server. It cannot read your
                  projects either. With an access code, create one under Settings › Workspace server.
                </p>
              </div>
              {asked ? (
                <span className="muted small">The sign-up page is open in your browser.</span>
              ) : (
                <a className="button" href={CLOUD_URL} target="_blank" rel="noreferrer" onClick={() => setAsked(true)}>
                  Ask for an access code <Icon name="external" size={13} />
                </a>
              )}
            </aside>

            <div className="welcome-foot">
              <button onClick={() => setStep(1)}>Back</button>
              <button
                className="primary"
                disabled={mode === null || (mode === 'team' && !state.sync.signedIn && link.trim() !== '')}
                onClick={next}
              >
                {mode === 'team' && !state.sync.signedIn ? 'Continue without joining' : 'Continue'}{' '}
                <Icon name="arrow" size={14} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="welcome-body">
            <h1 className="display">Choose the AI that reads your documents</h1>
            <p className="lede">
              What the assistant reads is sent to the model you pick, with your own key. Each provider is marked private
              or public; the <em>i</em> shows what it says it does with your data. To keep everything on this computer,
              choose Ollama or LM Studio.
            </p>
            <ModelSetup ctx={ctx} />
            <div className="welcome-foot">
              <button onClick={() => setStep(2)}>Back</button>
              <button className={hasModel ? 'primary' : ''} onClick={next}>
                {hasModel ? 'Continue' : "I'll do this later"} <Icon name="arrow" size={14} />
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="welcome-body">
            <h1 className="display">Where are your documents?</h1>
            <p className="lede">
              The app only ever reads them. If they are in Dropbox or OneDrive, connect it here. If they are on this
              computer there is nothing to connect: you will pick the folder when you create a project.
            </p>
            {workspaceModel && (
              <div className="banner good">
                Your workspace came with its AI model, {workspaceModel.name} ({workspaceModel.model}), so there is
                nothing to set up there. An owner can change it under Settings › AI models.
              </div>
            )}
            <CloudSetup ctx={ctx} />
            <p className="welcome-next">
              <strong>Next, on Home:</strong> create a project, point it at your documents and ask your first question.
              The assistant answers with quotes it has checked against the page, and each finding waits for you to
              confirm it.
            </p>
            <div className="welcome-foot">
              <button onClick={() => setStep(workspaceModel ? 2 : 3)}>Back</button>
              <button className="primary" onClick={finish}>
                {hasCloud ? 'Finish' : 'My documents are on this computer'} <Icon name="arrow" size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
