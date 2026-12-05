import { useState } from 'react';
import { accessOf, modelLabel, usableModel } from '../../shared/providers';
import type { ClaimCheck, Finding } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { firstModel, ModelSelect, useProviderModels } from './ModelChoice';
import { Busy, AccessMark, errorText, Field, fmtDate, Modal } from './ui';

/**
 * A second check on a finding: a model asked whether its quotations support it, and for the strongest reading
 * against it. Shown as that model's reading, beside the finding, for a person to weigh: never as a verification.
 */

export const CLAIM_VERDICT: Record<ClaimCheck['verdict'], string> = {
  supports: 'Supports it',
  partly: 'Supports it in part',
  'does-not-support': 'Does not support it',
  contradicts: 'Contradicts it',
};

export function SecondCheckDialog(props: { ctx: Ctx; finding: Finding; onClose(): void; onDone(f: Finding): void }) {
  const { settings } = props.ctx.state;
  const ready = settings.modelProfiles.filter(usableModel);
  const offered = useProviderModels(settings);
  // Any of a provider's models, starting where the project's work does: its default model.
  const [chosen, setChosen] = useState(() => firstModel(settings, 'ocr', props.finding.projectId));
  const [busy, setBusy] = useState(false);
  const profile = ready.find((p) => p.id === chosen?.profileId);
  const docs = new Set(props.finding.citations.map((c) => c.fileName)).size;
  const run = async () => {
    setBusy(true);
    try {
      props.onDone(await api.secondCheckFinding(props.finding.id, chosen!.profileId, chosen!.model));
      props.onClose();
    } catch (err) {
      props.ctx.notify(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Modal title="Second check" onClose={() => !busy && props.onClose()}>
      <div className="stack">
        <p className="muted">
          An AI model reads the finding and each of its {props.finding.citations.length} quotations with the words
          around it, and says whether they support what the finding says, and what the other side would point to. Its
          answer is kept beside the finding as its reading, for you to weigh. It does not confirm or reject anything.
        </p>
        {ready.length === 0 ? (
          <div className="banner info">Set up an AI model under Settings › AI models first.</div>
        ) : (
          <>
            <Field label="AI model">
              <ModelSelect
                settings={settings}
                offered={offered}
                from="ocr"
                value={chosen}
                disabled={busy}
                label="AI model"
                onChange={setChosen}
              />
            </Field>
            {profile && chosen && (
              <div className={`banner${accessOf(profile) === 'public' ? ' bad' : ''}`}>
                <span>
                  The finding and the passages around its quotations, from {docs}{' '}
                  {docs === 1 ? 'document' : 'documents'}, go to{' '}
                  <strong>
                    {profile.name} · {modelLabel(profile, chosen.model)}
                  </strong>{' '}
                  <AccessMark access={accessOf(profile)} />. The call is noted in the audit log and on each
                  document&rsquo;s record.
                </span>
              </div>
            )}
          </>
        )}
        <div className="row end">
          <button disabled={busy} onClick={props.onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !profile} onClick={() => void run()}>
            <Busy on={busy} label="Asking…">
              Ask for a second check
            </Busy>
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** A finding's latest second check: the model's verdict, its reasons, and the reading against the finding. */
export function SecondCheckResult(props: { check: ClaimCheck; finding: Finding; name(id: string | null): string }) {
  const c = props.check;
  const stale = c.of.title !== props.finding.title || c.of.summary !== props.finding.summary;
  return (
    <section className={`second-check sc-${c.verdict}`} aria-label="Second check">
      <div className="sc-head">
        <span className="sc-label">Second check</span>
        <span className={`sc-verdict sc-${c.verdict}`}>{CLAIM_VERDICT[c.verdict]}</span>
        <span className="muted small">
          {c.model} <AccessMark access={c.access} /> · asked by {props.name(c.by)} · {fmtDate(c.at)}
        </span>
      </div>
      {stale && (
        <p className="small sc-stale">The finding has been changed since; this is a reading of its earlier words.</p>
      )}
      <p className="sc-text">{c.reasons}</p>
      {c.against && (
        <p className="sc-text">
          <span className="sc-against">The other side:</span> {c.against}
        </p>
      )}
      <p className="muted small">A model&rsquo;s reading of the quotations, not a verification.</p>
    </section>
  );
}
