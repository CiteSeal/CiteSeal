import { TabBar } from './TabBar';
import { useState } from 'react';
import { CLOUD_LABEL, type EvidenceRecord, type Project, type Source } from '../../shared/types';
import { KeepCopies } from './KeepCopies';
import { api } from './api';
import { useLoader } from './useLoader';
import { basedOnText, derivedKind, hasParent, currentMember, isTextVersion } from './derived';
import type { Ctx } from './App';
import { SpeechDialog, SPOKEN } from './Speech';
import { BatchList, TRANSCRIBABLE, TranscribeDialog } from './Transcribe';
import { AddDocuments } from './Setup';
import { RelocateDialog, sourceConnected } from './Relocate';
import {
  AccessMark,
  ConfirmButton,
  count,
  Empty,
  errorText,
  fmtDate,
  fmtSize,
  Icon,
  Loading,
  Modal,
  SealCheck,
  shortHash,
  useSort,
} from './ui';

// The Sources tab: the project's folders, and the documents read from them.

/** A badge's explanation, for the pointer and for the keyboard alike. */
const note = (text: string) => ({ title: text, 'data-note': text });

export function SourcesTab({
  ctx,
  project,
  readOnly,
  openDocument,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string): void;
}) {
  const [adding, setAdding] = useState(false);
  const [relocating, setRelocating] = useState<Source | null>(null);
  // The files the app made from what is in each folder, listed under it as the Evidence tab lists them under their originals.
  const [records] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const nameOf = (evidenceId: string) =>
    records?.find((r) => r.id === evidenceId)?.name ?? 'a document no longer on record';
  const conn = (id: string) => ctx.state.connections.find((c) => c.id === id);
  return (
    <div className="tab-frame">
      {project.sources.length > 0 && (
        <TabBar
          action={
            !readOnly && (
              <button onClick={() => setAdding(true)}>
                <Icon name="plus" size={14} /> Add a folder
              </button>
            )
          }
          count={`${count(project.sources.length, 'folder', 'folders')}${records ? ` · ${count(records.length, 'document', 'documents')} on record` : ''}`}
        />
      )}
      <div className="scroll tab-scroll stack">
        {project.sources.length === 0 && (
          <Empty icon="folder" title="Where are the documents?">
            {readOnly
              ? 'No folder has been added to this project yet.'
              : 'Choose a folder on this computer or in cloud storage for this project to review.'}
          </Empty>
        )}
        {project.sources.length === 0 && !readOnly && <AddDocuments ctx={ctx} project={project} />}
        {relocating && (
          <RelocateDialog ctx={ctx} project={project} source={relocating} onClose={() => setRelocating(null)} />
        )}
        {project.sources.map((s) => (
          <div key={s.id} className="item">
            <div className="item-icon">
              <Icon name="folder" />
            </div>
            <div className="item-main">
              <h2 className="item-heading">
                {s.uploads
                  ? 'Files added to this project'
                  : s.provider === 'local'
                    ? s.localPath
                    : s.root
                      ? s.root.path
                      : 'Entire drive'}
              </h2>
              <div className="muted">
                {s.uploads
                  ? 'Kept on this computer only. Added with + in a session.'
                  : `${CLOUD_LABEL[s.provider]}${s.provider === 'local' ? ' · nothing is uploaded' : ` · ${conn(s.connectionId)?.label ?? 'connection removed'}`}`}
                {s.provider !== 'local' && (
                  <>
                    {' '}
                    ·{' '}
                    <button className="link" onClick={() => void ctx.act(() => api.openSourceFolder(project.id, s.id))}>
                      Open in {CLOUD_LABEL[s.provider]} <Icon name="external" size={12} />
                    </button>
                  </>
                )}
              </div>
              <div className="muted small">
                {s.uploads
                  ? 'Read only: the app never changes these files'
                  : 'Read only: the app never changes a file in this folder'}{' '}
                · added {fmtDate(s.addedAt)}
              </div>
              {sourceConnected(ctx, s) && s.unreachable && (
                <div className="banner small">Its documents cannot be opened on this computer. {s.unreachable}</div>
              )}
              {!sourceConnected(ctx, s) && (
                <div className="banner small">
                  The {CLOUD_LABEL[s.provider]} account this folder is opened with is not connected on this computer, so
                  its documents cannot be opened.{' '}
                  {!readOnly && (
                    <button className="link" onClick={() => setRelocating(s)}>
                      Reconnect {CLOUD_LABEL[s.provider]} and find the folder…
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="row-actions">
              {!readOnly && s.provider !== 'local' && !s.uploads && (
                <button onClick={() => setRelocating(s)} title="The folder was moved, or is now in another account">
                  Folder moved…
                </button>
              )}
              {!readOnly && !s.uploads && (
                <ConfirmButton
                  label="Remove folder…"
                  title="Remove this folder from the project?"
                  confirm="Remove folder"
                  onConfirm={() => ctx.act(() => api.removeSource(project.id, s.id))}
                >
                  <p className="mono">{s.provider === 'local' ? s.localPath : s.root ? s.root.path : 'Entire drive'}</p>
                  <p>
                    The assistant can no longer reach it. Documents already acquired stay in Evidence, and findings that
                    cite them are kept.
                  </p>
                  <p>Nothing in the folder is changed. You can add it again later.</p>
                </ConfirmButton>
              )}
            </div>
            {(() => {
              const made = (records ?? []).filter((r) => r.derivedFrom && !isTextVersion(r) && r.sourceId === s.id);
              if (made.length === 0) return null;
              return (
                <div className="source-derived">
                  <h3>{count(made.length, 'file', 'files')} the app made from this folder</h3>
                  <p className="muted small">
                    {s.provider === 'local' || s.uploads
                      ? "Kept in the app's own storage on this computer. Nothing is added to the folder."
                      : 'Saved in the folder named _CiteSeal inside this one, beside the originals.'}
                  </p>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Document</th>
                          <th>Made from</th>
                          <th>SHA-256</th>
                          <th>Made</th>
                        </tr>
                      </thead>
                      <tbody>
                        {made.map((r) => (
                          <tr key={r.id}>
                            <td className="derived">
                              <div className="derived-link">
                                <span aria-hidden="true">↳</span>
                                <button className="doc-link" title="Open" onClick={() => openDocument(r.id)}>
                                  {r.name}
                                </button>
                              </div>
                              <div className="muted small">
                                {derivedKind(r)} · {fmtSize(r.size)}
                              </div>
                            </td>
                            <td>
                              {hasParent(r) ? (
                                <button
                                  className="doc-link"
                                  title="Open the original"
                                  onClick={() => openDocument(r.derivedFrom!.evidenceId)}
                                >
                                  {nameOf(r.derivedFrom!.evidenceId)}
                                </button>
                              ) : (
                                <span className="muted small">{basedOnText(r, nameOf)}</span>
                              )}
                            </td>
                            <td className="mono" title={r.sha256}>
                              {shortHash(r.sha256)}
                            </td>
                            <td className="small nowrap">{fmtDate(r.acquiredAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </div>
        ))}
        {adding && (
          <Modal title="Add a folder" onClose={() => setAdding(false)} wide>
            <AddDocuments ctx={ctx} project={project} onAdded={() => setAdding(false)} />
          </Modal>
        )}
      </div>
    </div>
  );
}

// ---------- Evidence ----------

/** What the Evidence screen's empty state suggests asking. */
const EVIDENCE_PROMPT = 'Open every document in the project folder and tell me in a few lines what each one is.';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- no screen shows this at present
function EvidenceTab({
  ctx,
  project,
  openDocument,
  ask,
}: {
  ctx: Ctx;
  project: Project;
  openDocument(evidenceId: string, page?: number): void;
  ask?(draft: string): void;
}) {
  const [records, reload] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [check, setCheck] = useState<{ checked: number; failed: string[]; unreachable: number } | null>(null);
  const [transcribing, setTranscribing] = useState<EvidenceRecord | null>(null);
  const keep = ctx.state.settings.keepCopies === true;
  const me = currentMember(ctx.state.workspace);
  const canTranscribe = (r: EvidenceRecord) => !r.derivedFrom && me?.role !== 'viewer' && TRANSCRIBABLE.test(r.name);
  const [hearing, setHearing] = useState<EvidenceRecord | null>(null);
  const canHear = (r: EvidenceRecord) => !r.derivedFrom && me?.role !== 'viewer' && SPOKEN.test(r.name);
  const shared = ctx.state.sync.signedIn;
  const who = (actor: string) => {
    const name = ctx.state.workspace.members.find((m) => m.id === actor.replace(/^agent:/, ''))?.name ?? 'unknown';
    return actor.startsWith('agent:') ? `AI assistant for ${name}` : name;
  };
  const sort = useSort<EvidenceRecord>(
    {
      name: (r) => r.name,
      source: (r) => CLOUD_LABEL[r.provider],
      sha: (r) => r.sha256,
      provider: (r) => (r.providerHashVerified === true ? 0 : r.providerHashVerified === null ? 1 : 2),
      version: (r) => r.version,
      acquired: (r) => r.acquiredAt,
      opened: (r) => r.opened?.lastAt,
      sent: (r) => (r.sentTo ?? []).map((d) => d.profile).join(', '),
      by: (r) => who(r.acquiredBy),
    },
    `citeseal:columns:evidence:${project.id}`,
  );
  if (!records) return <Loading label="Loading documents…" />;
  const conflicts = records.filter((r) => r.hashConflict).length;
  // A derived document is listed directly under the one it was made from.
  const children = (id: string) => records.filter((r) => r.derivedFrom?.evidenceId === id);
  const known = new Set(records.map((r) => r.id));
  const ordered = sort
    .sorted(records.filter((r) => !r.derivedFrom || !known.has(r.derivedFrom.evidenceId)))
    .flatMap((r) => [r, ...children(r.id)]);
  return (
    <div className="scroll pad-lg stack">
      <div className="row between">
        <p className="muted">
          Every document the assistant opens is listed here with a unique fingerprint.{' '}
          {keep
            ? 'A sealed copy is kept on this computer and checked each time it is read.'
            : 'No copy is kept. Next time, the document is read again from its source and checked against its fingerprint.'}{' '}
          Text copies of scanned files are listed under the original. "Sent to" shows which AI models saw each document.
        </p>
        <button
          onClick={async () => {
            try {
              setCheck(null);
              setCheck(await api.verifyEvidence(project.id));
              reload();
            } catch (err) {
              ctx.notify(errorText(err));
            }
          }}
        >
          Check every document against its fingerprint
        </button>
      </div>
      <KeepCopies ctx={ctx} />
      {check && (
        <div className={`banner ${check.failed.length ? 'bad' : 'good'}`} role="status">
          {check.failed.length === 0 && <SealCheck size={20} pressed />}
          {check.failed.length === 0
            ? `All ${check.checked} documents are unchanged.`
            : `${check.failed.length} of ${check.checked} documents have changed since they were first opened, either here or at their source.`}
          {check.unreachable > 0 && ` ${check.unreachable} could not be checked because their source can’t be reached.`}
        </div>
      )}
      {conflicts > 0 && (
        <div className="banner bad" role="alert">
          {conflicts} records disagree: the same file looks different on different computers. Open the file again and
          compare before relying on findings that cite it.
        </div>
      )}
      <BatchList ctx={ctx} project={project} onSaved={reload} openDocument={openDocument} />
      {records.length === 0 ? (
        <Empty
          icon="hash"
          title="No documents opened yet"
          action={
            ask && (
              <button className="primary" onClick={() => ask(EVIDENCE_PROMPT)}>
                Ask the assistant to read them
              </button>
            )
          }
        >
          Each file the assistant or you open is copied here, fingerprinted and logged, so every quotation can be
          checked against it.
        </Empty>
      ) : (
        <div className="table-scroll">
          {transcribing && (
            <TranscribeDialog
              ctx={ctx}
              project={project}
              record={transcribing}
              onClose={() => setTranscribing(null)}
              onDone={(id) => {
                setTranscribing(null);
                reload();
                openDocument(id);
              }}
            />
          )}
          {hearing && (
            <SpeechDialog
              ctx={ctx}
              project={project}
              record={hearing}
              onClose={() => setHearing(null)}
              onDone={(id) => {
                setHearing(null);
                reload();
                openDocument(id);
              }}
            />
          )}
          <div className="table-scroll">
            <table className="evidence-table" ref={sort.table}>
              <thead>
                <tr>
                  {sort.th('name', 'Document')}
                  {sort.th('source', 'Source')}
                  {sort.th('sha', 'SHA-256')}
                  {sort.th('provider', 'Provider hash')}
                  {sort.th('version', 'Version')}
                  {sort.th('acquired', 'Acquired')}
                  {sort.th('opened', 'Opened')}
                  {sort.th('sent', 'Sent to')}
                  {shared && sort.th('by', 'By')}
                </tr>
              </thead>
              <tbody>
                {ordered.map((r) => (
                  <tr key={r.id} className={check?.failed.includes(r.id) || r.hashConflict ? 'bad-row' : ''}>
                    <td className={r.derivedFrom && hasParent(r) ? 'derived' : ''}>
                      <div>
                        {r.derivedFrom && hasParent(r) && '↳ '}
                        <button
                          className="doc-link"
                          title="Open, highlight and comment"
                          onClick={() => openDocument(r.id)}
                        >
                          {r.name}
                        </button>
                      </div>
                      <div className="muted small">
                        {r.derivedFrom
                          ? `${derivedKind(r)} · ${fmtSize(r.size)}${hasParent(r) ? '' : ` · ${basedOnText(r, (id) => records.find((x) => x.id === id)?.name ?? 'a document')}`}`
                          : `${r.path} · ${fmtSize(r.size)}`}
                        {(r.annotations ?? 0) > 0 && ` · ${count(r.annotations ?? 0, 'highlight', 'highlights')}`}
                      </div>
                      {canTranscribe(r) && (
                        <button
                          className="small transcribe"
                          title="Have an AI model write it out in the layout of the original"
                          onClick={() => setTranscribing(r)}
                        >
                          Transcribe…
                        </button>
                      )}
                      {canHear(r) && (
                        <button
                          className="small transcribe"
                          title="Write out what is said in it, on this computer"
                          onClick={() => setHearing(r)}
                        >
                          Transcribe speech…
                        </button>
                      )}
                    </td>
                    <td>{r.derivedFrom ? <span className="muted">made by the app</span> : CLOUD_LABEL[r.provider]}</td>
                    <td className="mono" title={r.sha256}>
                      {shortHash(r.sha256)}
                      {r.hashConflict && (
                        <div>
                          <span className="badge bad">fingerprint conflict</span>
                        </div>
                      )}
                      {r.kept && <div className="muted small">sealed copy kept</div>}
                    </td>
                    <td>
                      {r.providerHashVerified === true && <span className="badge good">matched</span>}
                      {r.providerHashVerified === null && !r.derivedFrom && (
                        <span
                          className="badge"
                          tabIndex={0}
                          {...note(
                            r.providerHash
                              ? `${r.providerHash.algo} is recorded but not recomputed by this app`
                              : 'The provider reported no fingerprint',
                          )}
                        >
                          not checked
                        </span>
                      )}
                    </td>
                    <td className="mono small" title={r.version ?? undefined}>
                      {r.version ? (r.version.length > 14 ? `${r.version.slice(0, 12)}…` : r.version) : '—'}
                    </td>
                    <td className="small nowrap">{fmtDate(r.acquiredAt)}</td>
                    <td className="small">
                      {r.opened ? (
                        <div
                          title={`Last opened ${fmtDate(r.opened.lastAt)} for ${r.opened.lastBy}${r.opened.lastModel ? ` by ${r.opened.lastModel}` : ''}. Opening a text version counts here too. Every access is in the audit log with the user, model and computer address.`}
                        >
                          {r.opened.count}× · {fmtDate(r.opened.lastAt)}
                          <div className="muted">
                            {r.opened.lastBy}
                            {r.opened.lastModel ? ` · ${r.opened.lastModel}` : ''}
                          </div>
                        </div>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="small">
                      {(r.sentTo ?? []).length === 0 && <span className="muted">not sent</span>}
                      {(r.sentTo ?? []).map((d) => (
                        <div
                          key={`${d.profile} ${d.endpoint}`}
                          title={`${d.endpoint}\n${count(d.calls, 'model call', 'model calls')}, last ${fmtDate(d.lastAt)}`}
                        >
                          {d.profile} <AccessMark access={d.access} />
                          {d.picture && <span className="muted"> + picture</span>}
                        </div>
                      ))}
                    </td>
                    {shared && <td className="small">{who(r.acquiredBy)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
