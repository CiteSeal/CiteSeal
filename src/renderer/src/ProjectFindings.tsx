import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { type Citation, type EvidenceRecord, type Finding, type Project } from '../../shared/types';
import { openLink, openLinks } from '../../shared/brand';
import { termPattern } from '../../shared/searchTerms';
import { clock } from '../../shared/time';
import { api } from './api';
import { UnreadPassages } from './UnreadPassages';
import { useLoader } from './useLoader';
import { MentionArea, Mentions } from './Mention';
import type { Ctx } from './App';
import { memberName } from './derived';
import {
  enterSaves,
  Busy,
  CopyLink,
  count,
  Empty,
  errorText,
  Field,
  fmtDate,
  Icon,
  Loading,
  Modal,
  SealCheck,
  shortHash,
  StatusBadge,
} from './ui';
import type { Jump } from './Project';
import { SecondCheckDialog, SecondCheckResult } from './SecondCheck';
import { Picker } from './Picker';
import { Overflow } from './Overflow';
import { FindingBox } from './ViewerPanel';

// The Findings tab, and the form a person writes a finding in.

export function FindingsTab({
  ctx,
  project,
  readOnly,
  openDocument,
  focus,
  openSession,
  changed,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number): void;
  focus: Jump | null;
  /** Opens one of the project's sessions. */
  openSession?(chatId: string): void;
  /** Goes up as sessions save steps. */
  changed?: number;
}) {
  const [findings, reload] = useLoader<Finding[]>(project.id, () => api.listFindings(project.id), ctx.notify);
  const name = memberName(ctx.state.workspace);
  /** In a CiteSeal Cloud workspace, each finding has a link a teammate can open. */
  const links = openLinks(ctx.state.sync);
  const [sealed, setSealed] = useState<string | null>(null);
  // Arriving from a search result: bring that finding into view.
  const shownOnce = findings !== null;
  useEffect(() => {
    if (focus?.findingId && shownOnce)
      document.getElementById(`finding-${focus.findingId}`)?.scrollIntoView({ block: 'center' });
  }, [focus, shownOnce]);
  const [adding, setAdding] = useState(false);
  /** The finding a second check is being asked for. */
  const [checking, setChecking] = useState<Finding | null>(null);
  /** A decided finding being changed in place, or about to be deleted. */
  const [changing, setChanging] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Finding | null>(null);
  // Findings already listed when the tab opens are simply there; one recorded while it is open arrives.
  // Worked out once per load, so a later redraw does not cut the arrival short.
  const seen = useRef<{ list: Finding[] | null; ids: Set<string> | null; arrived: Set<string> }>({
    list: null,
    ids: null,
    arrived: new Set(),
  });
  if (findings && findings !== seen.current.list) {
    const was = seen.current.ids;
    seen.current = {
      list: findings,
      ids: new Set([...(was ?? []), ...findings.map((f) => f.id)]),
      arrived: new Set(was ? findings.filter((f) => !was.has(f.id)).map((f) => f.id) : []),
    };
  }
  const arrived = seen.current.arrived;
  // The words typed narrow the list: every word must be in the finding's title, summary, the passages it quotes or
  // the names of their documents.
  const [words, setWords] = useState('');
  const typed = useDeferredValue(words);
  const tests = useMemo(
    () =>
      typed
        .split(/\s+/)
        .filter((t) => t.replace(/\*/g, ''))
        .map((t) => new RegExp(termPattern(t), 'iu')),
    [typed],
  );
  const shown = useMemo(
    () =>
      !findings || tests.length === 0
        ? findings
        : findings.filter((f) => {
            const text = [
              f.title,
              f.summary,
              f.about?.fileName ?? '',
              ...f.citations.flatMap((c) => [c.quote, c.fileName]),
            ].join('\n');
            return tests.every((re) => re.test(text));
          }),
    [findings, tests],
  );
  if (!findings || !shown) return <Loading label="Loading findings…" />;
  const addButton = !readOnly && (
    <button onClick={() => setAdding(true)}>
      <Icon name="plus" size={14} /> Add a finding or note
    </button>
  );
  if (findings.length === 0 && !adding) {
    return (
      <Empty icon="shield" title="No findings yet" action={addButton}>
        Findings the AI assistant records appear here as “proposed”. Each one carries verbatim citations for a human to
        confirm or reject. You can also write your own.
      </Empty>
    );
  }
  const setStatus = async (id: string, status: Finding['status']) => {
    try {
      await api.setFindingStatus(id, status);
      // Confirming is the moment a person puts their name to a finding: the seal lands on it, once.
      setSealed(status === 'confirmed' ? id : null);
      reload();
    } catch (err) {
      ctx.notify(errorText(err));
    }
  };
  return (
    <div className="tab-frame">
      {!adding && (
        <div className="tab-bar">
          <div className="filter-bar findings-bar">
            <div className="filter-search">
              <Icon name="search" />
              <input
                type="search"
                aria-label="Filter the findings by their words"
                placeholder="Filter by words in a finding or its quotes"
                value={words}
                onChange={(e) => setWords(e.target.value)}
              />
            </div>
            <span className="grow" />
            {addButton}
          </div>
          {tests.length > 0 ? (
            <p className="filter-tally muted small findings-tally" aria-live="polite">
              {shown.length} of {count(findings.length, 'finding', 'findings')} ·{' '}
              <button className="link" onClick={() => setWords('')}>
                Clear filter
              </button>
            </p>
          ) : (
            <FindingsLedger findings={findings} justSealed={sealed !== null} />
          )}
        </div>
      )}
      <div className="scroll tab-scroll stack">
        {openSession && (
          <UnreadPassages
            ctx={ctx}
            project={project}
            readOnly={readOnly}
            openDocument={openDocument}
            openSession={openSession}
            changed={changed}
          />
        )}
        {checking && (
          <SecondCheckDialog ctx={ctx} finding={checking} onClose={() => setChecking(null)} onDone={() => reload()} />
        )}
        {deleting && (
          <Modal title="Delete this finding?" onClose={() => setDeleting(null)}>
            <div className="confirm-text">
              <p>
                “{deleting.title}” goes from the project: from Findings, from the documents it quotes and from the
                reports.
              </p>
              <p className="muted small">
                The audit log keeps it whole, with who deleted it. This cannot be undone. To set it aside instead, leave
                it rejected.
              </p>
            </div>
            <div className="row end">
              <button autoFocus onClick={() => setDeleting(null)}>
                Cancel
              </button>
              <button
                className="danger"
                onClick={() => {
                  const id = deleting.id;
                  setDeleting(null);
                  void ctx
                    .act(() => api.deleteFinding(id))
                    .then((ok) => {
                      if (ok) reload();
                    });
                }}
              >
                Delete finding
              </button>
            </div>
          </Modal>
        )}
        {adding ? (
          <FindingForm
            ctx={ctx}
            project={project}
            onClose={() => setAdding(false)}
            onSaved={() => {
              setAdding(false);
              reload();
            }}
          />
        ) : (
          shown.length === 0 && (
            <div className="filter-none">
              No finding has all of those words.{' '}
              <button className="link" onClick={() => setWords('')}>
                Clear filter
              </button>
            </div>
          )
        )}
        {shown.map((f) => (
          <article
            key={f.id}
            id={`finding-${f.id}`}
            className={`card finding is-${f.status}${focus?.findingId === f.id ? ' found' : ''}${sealed === f.id ? ' just-sealed' : ''}${arrived.has(f.id) ? ' arrived' : ''}`}
          >
            <div className="row between">
              <h2 className="h3">{f.title}</h2>
              <div className="row">
                {f.author && f.citations.length === 0 && (
                  <span
                    className="badge kind-note"
                    title="Written by a person. No document passage is attached."
                    data-note="Written by a person. No document passage is attached."
                    tabIndex={0}
                  >
                    note
                  </span>
                )}
                <span className={`badge sev-${f.severity}`}>{f.severity}</span>
                <StatusBadge status={f.status} pressed={sealed === f.id} />
              </div>
            </div>
            {changing === f.id ? (
              <EditFinding
                ctx={ctx}
                project={project}
                finding={f}
                onClose={() => setChanging(null)}
                onSaved={() => {
                  setChanging(null);
                  reload();
                }}
              />
            ) : (
              <p className="pre-wrap">
                <Mentions text={f.summary} onOpen={openDocument} />
              </p>
            )}
            {f.about && (
              <div className="cite-meta">
                About{' '}
                <button
                  className="doc-link"
                  title="Open the document"
                  onClick={() => openDocument(f.about!.evidenceId)}
                >
                  {f.about.fileName}
                </button>{' '}
                as a whole
              </div>
            )}
            {f.citations.map((c, i) => (
              <CitationQuote key={i} c={c} openDocument={openDocument} />
            ))}
            {f.secondCheck && <SecondCheckResult check={f.secondCheck} finding={f} name={name} />}
            <div className="row between">
              <span className="muted small">
                {f.author ? `Written by ${name(f.author)}` : `Proposed by ${f.proposedBy}`} · {fmtDate(f.createdAt)}
                {f.reviewedBy && !(f.reviewedBy === f.author && f.status === 'confirmed') && (
                  <>
                    {' '}
                    · {f.status} by {name(f.reviewedBy)} {fmtDate(f.reviewedAt)}
                  </>
                )}
              </span>
              <div className="row">
                {links && <CopyLink href={openLink(project.id, { kind: 'finding', id: f.id })} />}
                {!readOnly && (
                  <div className="row">
                    {f.citations.length > 0 && (
                      <button
                        className="ghost small"
                        title="Ask an AI model whether the quotations support this finding, and for the reading against it"
                        onClick={() => setChecking(f)}
                      >
                        {f.secondCheck ? 'Check again' : 'Second check'}
                      </button>
                    )}
                    {f.status !== 'proposed' && (
                      <button className="small" onClick={() => void setStatus(f.id, 'proposed')}>
                        Reopen
                      </button>
                    )}
                    {f.status !== 'rejected' && (
                      <button className="small" onClick={() => void setStatus(f.id, 'rejected')}>
                        Reject
                      </button>
                    )}
                    {f.status !== 'confirmed' && (
                      <button
                        className={`small${f.status === 'proposed' ? ' primary' : ''}`}
                        onClick={() => void setStatus(f.id, 'confirmed')}
                      >
                        Confirm
                      </button>
                    )}
                    {f.status !== 'proposed' && changing !== f.id && (
                      <Overflow
                        label={`More for “${f.title}”`}
                        items={[
                          { label: 'Edit', icon: 'pencil', onSelect: () => setChanging(f.id) },
                          { label: 'Delete…', icon: 'trash', danger: true, onSelect: () => setDeleting(f) },
                        ]}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

/**
 * Where the review stands: how many findings still wait for a person, or, once none do, the
 * seal on the whole list. It is pressed only when the last decision is made here, not on every visit.
 */
function FindingsLedger({ findings, justSealed }: { findings: Finding[]; justSealed: boolean }) {
  const of = (s: Finding['status']) => findings.filter((f) => f.status === s).length;
  const proposed = of('proposed');
  if (proposed > 0)
    return (
      <p className="findings-ledger muted" aria-live="polite">
        {count(proposed, 'finding waits', 'findings wait')} for a decision
      </p>
    );
  const confirmed = of('confirmed');
  const rejected = of('rejected');
  return (
    <p className={`findings-ledger done${justSealed ? ' fresh' : ''}`} aria-live="polite">
      <SealCheck size={18} pressed={justSealed} />
      <span>
        Every finding has a decision
        <span className="muted">
          {' '}
          · {confirmed} confirmed{rejected > 0 && `, ${rejected} rejected`}
        </span>
      </span>
    </p>
  );
}

/** Between the parts of a source line: held to the part before it, so a wrapped line never starts with the dot. */
const SEP = '\u00a0· ';

/** A checked quotation: the words, the document and place they are from, its fingerprint and version, and whether OCR read them. */
export function CitationQuote({
  c,
  openDocument,
}: {
  c: Citation;
  openDocument(evidenceId: string, page?: number, quote?: string): void;
}) {
  return (
    <blockquote className="citation">
      <div className="quote">“{c.quote}”</div>
      <div className="cite-meta">
        <span
          className="cite-checked"
          title="This quote was checked word for word against the stored page when it was recorded."
        >
          <SealCheck size={13} />
        </span>
        <button
          className="doc-link"
          title="Open the document at this passage"
          onClick={() => openDocument(c.evidenceId, c.page, c.quote)}
        >
          {c.fileName}
        </button>
        {SEP}
        {c.unit} {c.page}
        {c.cells && <>, {c.cells}</>}
        {c.atSeconds !== undefined && <> at {clock(c.atSeconds)}</>}
        {SEP}
        <span className="mono nowrap" title={c.sha256}>
          SHA-256 {shortHash(c.sha256)}
        </span>
        {c.version && (
          <>
            {SEP}version <span className="mono nowrap">{c.version}</span>
          </>
        )}
        {c.ocr && (
          <>
            {SEP}
            <span
              className="badge warn keep-case"
              title="This text was read from a picture by OCR. Check it against the original before relying on it."
              data-note="This text was read from a picture by OCR. Check it against the original before relying on it."
              tabIndex={0}
            >
              read by OCR
            </span>
          </>
        )}
      </div>
    </blockquote>
  );
}

/** A decided finding's words changed in place: its title, what was found and its severity, not its quotations. */
function EditFinding(props: { ctx: Ctx; project: Project; finding: Finding; onClose(): void; onSaved(): void }) {
  const [evidence] = useLoader<EvidenceRecord[]>(
    props.project.id,
    () => api.listEvidence(props.project.id),
    props.ctx.notify,
  );
  return (
    <FindingBox
      docs={(evidence ?? []).filter((d) => !d.derivedFrom)}
      about=""
      unit="page"
      editing={props.finding}
      onCancel={props.onClose}
      onSave={async (f) => {
        if (await props.ctx.act(() => api.editFinding(props.finding.id, f))) props.onSaved();
      }}
    />
  );
}

/** A person's own finding or note. Quotes are optional; each one given is checked against the document before it is saved. */
function FindingForm({
  ctx,
  project,
  onClose,
  onSaved,
}: {
  ctx: Ctx;
  project: Project;
  onClose(): void;
  onSaved(): void;
}) {
  const [evidence] = useLoader<EvidenceRecord[]>(project.id, () => api.listEvidence(project.id), ctx.notify);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<Finding['severity']>('info');
  const [quotes, setQuotes] = useState<{ evidenceId: string; page: string; quote: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const docs = evidence ?? [];
  const change = (i: number, patch: Partial<(typeof quotes)[number]>) =>
    setQuotes(quotes.map((q, at) => (at === i ? { ...q, ...patch } : q)));
  const save = async () => {
    setBusy(true);
    try {
      await api.addFinding(project.id, {
        title,
        summary,
        severity,
        citations: quotes
          .filter((q) => q.quote.trim())
          .map((q) => ({ evidenceId: q.evidenceId, page: Math.max(1, Number(q.page) || 1), quote: q.quote })),
      });
      onSaved();
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setBusy(false);
  };
  return (
    <section
      className="card stack finding-form"
      aria-label="Add a finding or note"
      onKeyDown={enterSaves(() => void save(), !busy && !!title.trim() && !!summary.trim())}
    >
      <h2 className="h3">Your own finding or note</h2>
      <p className="muted small">
        Add a quote and the app checks it word for word against the document, as it does for the AI assistant. Without a
        quote it is saved as a note, marked as having no document behind it. Either way it carries your name.
      </p>
      <Field label="Title">
        <input id="finding-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field label="What you found" hint="Type @ to mention another document.">
        <MentionArea
          id="finding-summary"
          rows={3}
          value={summary}
          docs={docs.filter((d) => !d.derivedFrom)}
          onChange={setSummary}
        />
      </Field>
      <Field label="Severity">
        <Picker
          id="finding-severity"
          className="fit"
          value={severity}
          onChange={(v) => setSeverity(v as Finding['severity'])}
        >
          <option value="info">Info</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </Picker>
      </Field>
      {quotes.map((q, i) => (
        <div key={i} className="quote-row">
          <Field label="Document">
            <Picker id={`finding-doc-${i}`} value={q.evidenceId} onChange={(v) => change(i, { evidenceId: v })}>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Picker>
          </Field>
          <Field label="Page, section or frame">
            <input
              id={`finding-page-${i}`}
              type="number"
              min={1}
              value={q.page}
              onChange={(e) => change(i, { page: e.target.value })}
            />
          </Field>
          <Field label="Quote, exactly as written">
            <textarea
              id={`finding-quote-${i}`}
              rows={2}
              value={q.quote}
              onChange={(e) => change(i, { quote: e.target.value })}
            />
          </Field>
          <button className="link" onClick={() => setQuotes(quotes.filter((_, at) => at !== i))}>
            Remove this quote
          </button>
        </div>
      ))}
      <div className="row between">
        {docs.length > 0 ? (
          <button onClick={() => setQuotes([...quotes, { evidenceId: docs[0].id, page: '1', quote: '' }])}>
            <Icon name="plus" size={14} /> Add a quote
          </button>
        ) : (
          <span className="muted small">
            No document has been opened in this project yet, so there is nothing to quote from.
          </span>
        )}
        <div className="row">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !title.trim() || !summary.trim()} onClick={() => void save()}>
            <Busy on={busy} label="Checking the quotes…">
              Add to findings
            </Busy>
          </button>
        </div>
      </div>
    </section>
  );
}
