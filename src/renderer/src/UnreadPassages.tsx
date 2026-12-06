import { useEffect, useMemo, useState } from 'react';
import type { ModelPick, ModelProfile, Project, UnreadPassage } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { count, errorText, Icon } from './ui';
import { useLiveEffect } from './useLoader';
import { recall, remember } from './remembered';
import { ModelSelect, useProviderModels } from './ModelChoice';

/** How many pages "561-615" or "12" covers. */
export function pageCount(pages: string): number {
  const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(pages.trim());
  if (!m) return 1;
  return m[2] ? Math.max(1, Number(m[2]) - Number(m[1]) + 1) : 1;
}

/** What a session on another model is asked, to read the passages a provider refused. */
export function readRefusedBrief(gaps: UnreadPassage[]): string {
  const list = gaps.map((g) => `- "${g.name}" (evidence_id ${g.evidenceId}), pages ${g.pages}`).join('\n');
  return (
    "These passages were not read in this project: another model's provider refused them for their content. " +
    'Read each one yourself with read_pages, and do with it what this project is doing: call list_chronology and ' +
    'list_findings first, then add each dated event to the chronology and record a finding where documents ' +
    'disagree, quoting the page word for word. Do not ask me questions; say what you decided.\n\n' +
    `${list}\n\nWhen done, tell me what you added for each passage and anything you could not read.`
  );
}

/**
 * The passages a provider refused in this project, at the head of the Chronology and Findings: what was not read,
 * with a way to have another model read them now, and to have it read whatever is refused from now on.
 */
export function UnreadPassages({
  ctx,
  project,
  readOnly,
  openDocument,
  openSession,
  changed,
  pendingOnly,
}: {
  /** Shown only while passages wait to be read: the word that all were read since is said on one tab, not two. */
  pendingOnly?: boolean;
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number): void;
  openSession(chatId: string): void;
  /** Goes up when sessions may have saved new steps, so the list is read again. */
  changed?: number;
}) {
  const [gaps, setGaps] = useState<UnreadPassage[] | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The passages the person had seen, all read, when they put the note away here: it comes back for a new one. */
  const dismissKey = `citeseal:unread-dismissed:${project.id}`;
  const [dismissed, setDismissed] = useState(() => recall(dismissKey));
  useEffect(() => setDismissed(recall(dismissKey)), [dismissKey]);
  useLiveEffect(
    (live) => {
      Promise.all([api.unreadPassages(project.id), api.backupReader(project.id)]).then(
        ([g, b]) => {
          if (!live()) return;
          setGaps(g);
          setBackup(b);
        },
        () => {},
      );
    },
    [project.id, changed],
  );

  const profiles = ctx.state.settings.modelProfiles;
  const pending = useMemo(() => (gaps ?? []).filter((g) => !g.readLater), [gaps]);
  const refusers = useMemo(() => [...new Set((gaps ?? []).map((g) => g.refusedBy))], [gaps]);
  // The models that can read them: any other profile, the backup reader first.
  const others = profiles.filter((p) => !refusers.includes(p.name));
  const offered = useProviderModels(ctx.state.settings);
  // Any of another provider's models; it starts on the backup reader's, else the first other provider's own model.
  const [pick, setPick] = useState<ModelPick | null>(null);
  const start = others.find((p) => p.id === backup) ?? others[0];
  const chosenPick: ModelPick | null =
    pick && others.some((p) => p.id === pick.profileId)
      ? pick
      : start
        ? { profileId: start.id, model: start.model }
        : null;
  const chosen: ModelProfile | undefined = others.find((p) => p.id === chosenPick?.profileId);
  const backupProfile = profiles.find((p) => p.id === backup);

  if (!gaps || (gaps.length === 0 && !backupProfile)) return null;
  const seen = gaps
    .map((g) => `${g.evidenceId}|${g.pages}|${g.chatId}`)
    .sort()
    .join(',');
  // Put away once all was read: shown again only when a provider has refused something since.
  if (pending.length === 0 && dismissed !== null && dismissed === seen) return null;
  if (pendingOnly && pending.length === 0) return null;
  const dismiss = () => {
    remember(dismissKey, seen);
    setDismissed(seen);
  };

  const pages = pending.reduce((n, g) => n + pageCount(g.pages), 0);
  const docs = new Set(pending.map((g) => g.evidenceId)).size;
  const where = (p: ModelProfile) => (p.baseUrl ? new URL(p.baseUrl).host : 'api.anthropic.com');

  const readNow = async () => {
    if (!chosen) return;
    setBusy(true);
    try {
      const chat = await api.createChat(project.id, chosen.id, chosenPick?.model);
      await api.sendMessage(chat.id, readRefusedBrief(pending));
      openSession(chat.id);
    } catch (err) {
      ctx.notify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const setReader = async (id: string | null) => {
    try {
      await api.setBackupReader(project.id, id);
      setBackup(id);
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };

  return (
    <section className={`unread${pending.length > 0 ? ' has-gaps' : ''}`} aria-label="Pages not read">
      <div className="unread-head">
        {pending.length > 0 ? (
          <span>
            <b>Not read: {count(pages, 'page', 'pages')}</b> in {count(docs, 'document', 'documents')}.{' '}
            {refusers.join(' and ')}
            {refusers.length === 1 ? "'s" : "'"} content filter refused {pages === 1 ? 'it' : 'them'}, so nothing here
            rests on {pages === 1 ? 'that page' : 'those pages'}.
          </span>
        ) : (
          <span>Every passage a provider refused in this project has been read since.</span>
        )}
        {gaps.length > 0 && (
          <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide the list' : `Show ${count(gaps.length, 'passage', 'passages')}`}
          </button>
        )}
        {pending.length === 0 && (
          <button
            className="icon-btn ghost small-icon unread-dismiss"
            aria-label="Dismiss"
            title="Dismiss this note. It comes back if a provider refuses a passage again; who reads refused passages is also in Project settings."
            onClick={dismiss}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      {open && (
        <ul className="unread-list">
          {gaps.map((g) => (
            <li key={`${g.evidenceId}|${g.pages}`}>
              <button className="doc-link" onClick={() => openDocument(g.evidenceId, Number(g.pages.split(/[-–]/)[0]))}>
                {g.name}
              </button>
              , pages {g.pages} · refused by {g.refusedBy} ({g.code}) in{' '}
              <button className="link" onClick={() => openSession(g.chatId)}>
                {g.chatTitle}
              </button>
              {g.readLater ? (
                <span className="muted"> · read since by {g.readLater.by}</span>
              ) : (
                <span className="unread-flag"> · not read</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && others.length > 0 && (
        <div className="unread-actions">
          {pending.length > 0 && chosen && (
            <>
              <div className="unread-model">
                <ModelSelect
                  settings={ctx.state.settings}
                  offered={offered}
                  from="ocr"
                  value={chosenPick}
                  label="Model to read them with"
                  exclude={profiles.filter((p) => refusers.includes(p.name)).map((p) => p.id)}
                  onChange={setPick}
                />
              </div>
              <button className="primary small" disabled={busy} onClick={() => void readNow()}>
                Read these with {chosen.name}
              </button>
              <span className="muted">
                Starts a session that sends {pages === 1 ? 'this page' : 'these pages'} to {where(chosen)}.
              </span>
            </>
          )}
          {backupProfile ? (
            <span className="unread-backup">
              From now on, {backupProfile.name} reads what a provider refuses in this project.{' '}
              <button className="link" onClick={() => void setReader(null)}>
                Stop
              </button>
            </span>
          ) : (
            chosen && (
              <label className="unread-backup">
                <input type="checkbox" checked={false} onChange={() => void setReader(chosen.id)} /> From now on, have{' '}
                {chosen.name} read what a provider refuses in this project (sent to {where(chosen)})
              </label>
            )
          )}
        </div>
      )}
    </section>
  );
}
