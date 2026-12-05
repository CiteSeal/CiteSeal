import { useState } from 'react';
import { CLOUD_LABEL, type CloudProvider, type Project, type RelocatePlan, type Source } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { describeChoice, FolderBrowser, type FolderChoice } from './Folders';
import { Busy, count, errorText, Icon, Modal, SealCheck, SealTrace } from './ui';

// A cloud folder whose documents are now somewhere else: moved within the same account, or the account is
// no longer connected on this computer. The reviewer chooses where the folder is now; each document on
// record is found there by its fingerprint, shown, and re-pointed only when they confirm.

/** Whether this computer has the account a cloud folder is opened with. */
export function sourceConnected(ctx: Ctx, s: Source): boolean {
  return s.provider === 'local' || ctx.state.connections.some((c) => c.id === s.connectionId);
}

export function RelocateDialog({
  ctx,
  project,
  source,
  onClose,
}: {
  ctx: Ctx;
  project: Project;
  source: Source;
  onClose(): void;
}) {
  const provider = source.provider as CloudProvider;
  const label = CLOUD_LABEL[provider];
  const connected = sourceConnected(ctx, source);
  const accounts = ctx.state.connections.filter((c) => c.provider === provider);
  const [choice, setChoice] = useState<FolderChoice | null>(null);
  const [plan, setPlan] = useState<{ plan: RelocatePlan; for: FolderChoice } | null>(null);
  const [busy, setBusy] = useState<'connecting' | 'checking' | 'applying' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (what: typeof busy, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const connect = () =>
    run('connecting', async () => {
      await api.connectCloud(provider);
      await ctx.refresh();
    });
  const target = (c: FolderChoice) => ({ connectionId: c.connectionId, root: c.folder });
  const check = () =>
    run('checking', async () => {
      if (!choice) return;
      setPlan({ plan: await api.planRelocateSource(project.id, source.id, target(choice)), for: choice });
    });
  const apply = () =>
    run('applying', async () => {
      if (!plan) return;
      const done = await api.relocateSource(project.id, source.id, target(plan.for));
      await ctx.refresh();
      ctx.notify(
        `The folder now points to ${describeChoice(ctx, plan.for)}. ${count(done.relocated, 'document was', 'documents were')} re-pointed; their fingerprints are unchanged.`,
        'info',
      );
      onClose();
    });

  const current =
    plan && choice && plan.for.connectionId === choice.connectionId && plan.for.folder?.ref === choice.folder?.ref;
  /** A path as it sits inside a folder, so a row shows only the part that tells documents apart. */
  const within = (path: string, root: string | undefined) =>
    root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path.replace(/^\//, '');
  const oldRoot = source.root?.path;
  const newRoot = plan?.for.folder?.path;
  const moved = plan?.plan.matched.filter((m) => !m.same) ?? [];
  const changed = plan?.plan.missing.filter((m) => m.changed) ?? [];
  const missing = plan?.plan.missing.filter((m) => !m.changed) ?? [];

  return (
    <Modal title="Find this folder in its new place" onClose={() => busy !== 'applying' && onClose()} wide>
      <div className={`stack relocate${plan && current ? ' planned' : ''}`}>
        <p className="muted">
          On record: {label} › {source.root ? source.root.path : 'the entire drive'}
          {connected ? '' : `, opened with a ${label} account that is not connected on this computer`}.
        </p>
        {accounts.length === 0 ? (
          <>
            <div className="banner">
              {connected
                ? `Connect ${label} to choose where the folder is now.`
                : `This folder came from ${label}, and no ${label} account is connected on this computer. Connect the account that holds the folder now; it can be a new sign-in.`}
            </div>
            <div className="row end">
              <button onClick={onClose}>Cancel</button>
              <button className="primary" disabled={busy !== null} onClick={() => void connect()}>
                {busy === 'connecting' ? `Waiting for ${label}…` : `Connect ${label}`}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              Open the folder where these documents are now. The app finds each one by its fingerprint, not its name,
              and shows you what it found before anything changes. Nothing in {label} is changed.
            </p>
            <FolderBrowser
              ctx={ctx}
              only={provider}
              onChange={(c) => {
                setChoice(c);
              }}
            />
            <div className="muted small">Chosen: {describeChoice(ctx, choice)}</div>

            {busy === 'checking' && (
              <div className="custody-checking" role="status">
                <SealTrace size={18} /> Reading the folder and comparing fingerprints…
              </div>
            )}
            {plan && current && busy !== 'checking' && (
              <div className="stack tight" role="status">
                <div className="custody-head">
                  {plan.plan.missing.length === 0 && plan.plan.matched.length > 0 ? (
                    <>
                      <SealCheck size={20} pressed />
                      <span>
                        {plan.plan.matched.length === 1
                          ? 'The document was found, and its fingerprint matches.'
                          : `All ${plan.plan.matched.length} documents were found, and every fingerprint matches.`}
                      </span>
                    </>
                  ) : (
                    <span>
                      {plan.plan.matched.length} of {plan.plan.matched.length + plan.plan.missing.length} documents
                      found with the same fingerprint.
                    </span>
                  )}
                </div>
                {moved.length < plan.plan.matched.length && (
                  <div className="muted small">
                    {count(plan.plan.matched.length - moved.length, 'is', 'are')} already where the record says.
                  </div>
                )}
                {/* Problems first, then each document found, sealed in turn as the eye reaches it. */}
                <ul className="custody">
                  {changed.map((m) => (
                    <li key={m.evidenceId} className="bad">
                      <span className="custody-mark">
                        <Icon name="alert" size={15} />
                      </span>
                      <span className="custody-name">{m.name}</span>
                      <span className="custody-where">
                        Its content differs from the record, so it is not re-pointed.
                      </span>
                    </li>
                  ))}
                  {missing.map((m) => (
                    <li key={m.evidenceId} className="missing">
                      <span className="custody-mark">
                        <span className="custody-ring" />
                      </span>
                      <span className="custody-name">{m.name}</span>
                      <span className="custody-where">Not in this folder. It keeps its record.</span>
                    </li>
                  ))}
                  {moved.map((m, i) => (
                    <li key={m.evidenceId} className="good" style={{ ['--i' as string]: Math.min(i, 14) }}>
                      <span className="custody-mark">
                        <SealCheck size={16} pressed />
                      </span>
                      <span className="custody-name">{m.name}</span>
                      <span className="custody-where">
                        {/* Said only when it sits under another name or subfolder than before. */}
                        {within(m.from, oldRoot) !== within(m.to, newRoot) &&
                          `was ${within(m.from, oldRoot)}, now ${within(m.to, newRoot)}`}
                      </span>
                    </li>
                  ))}
                </ul>
                {plan.plan.missing.length > 0 && (
                  <p className="muted small">
                    Documents not re-pointed keep their records and findings, and their record still names where they
                    were.
                    {moved.length > 0 &&
                      ` Pointing the folder here re-points the ${count(moved.length, 'other', 'others')}.`}
                  </p>
                )}
              </div>
            )}
            {error && (
              <div className="banner bad" role="alert">
                {error}
              </div>
            )}
            <div className="row end">
              <button onClick={onClose} disabled={busy === 'applying'}>
                Cancel
              </button>
              {accounts.length > 0 && !connected && (
                <button disabled={busy !== null} onClick={() => void connect()}>
                  Connect another {label} account
                </button>
              )}
              <button onClick={() => void check()} disabled={busy !== null || !choice}>
                <Busy on={busy === 'checking'} label="Checking fingerprints…">
                  {current ? 'Check again' : 'Check the documents'}
                </Busy>
              </button>
              <button
                className="primary"
                disabled={
                  busy !== null || !current || (plan!.plan.matched.length === 0 && plan!.plan.missing.length > 0)
                }
                onClick={() => void apply()}
              >
                <Busy on={busy === 'applying'} label="Re-pointing…">
                  Point the folder here
                </Busy>
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
