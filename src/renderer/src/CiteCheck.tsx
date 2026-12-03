import { useCallback, useEffect, useState } from 'react';
import { HOW, VERDICT, verdictLine } from '../../shared/citeCheck';
import type { CiteCheckReport, CiteCheckResult, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { errorText, Loading, Modal } from './ui';

/**
 * A draft's quotations checked against the documents: a summary of the verdicts, then each quotation with what its
 * citation says, where its words are, and buttons that open the document there or the draft where it quotes it.
 */

type Filter = 'attention' | 'verified' | 'all';
const ATTENTION: CiteCheckResult['verdict'][] = ['wrong-page', 'other-document', 'differs', 'not-found'];

const placeOf = (l: { name: string; page: number; unit: string }) =>
  l.unit === 'page' ? `p. ${l.page}` : `${l.unit} ${l.page}`;

/** A quotation not found word for word: the document's words, with what the draft changed marked. */
function Differences({ r }: { r: CiteCheckResult }) {
  if (!r.closest) return null;
  return (
    <div className="cc-closest">
      <div className="cc-closest-label">The document reads</div>
      <blockquote className="cc-passage">“{r.closest.passage}”</blockquote>
      {r.closest.changes.length > 0 && (
        <ul className="cc-changes">
          {r.closest.changes.map((c, i) => (
            <li key={i}>
              {c.draft && c.document ? (
                <>
                  The draft has <del>{c.draft}</del> where the document has <ins>{c.document}</ins>
                </>
              ) : c.draft ? (
                <>
                  The draft adds <del>{c.draft}</del>
                </>
              ) : (
                <>
                  The draft leaves out <ins>{c.document}</ins>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CiteCheck(props: {
  ctx: Ctx;
  project: Project;
  evidenceId: string;
  name: string;
  onOpen(evidenceId: string, page?: number): void;
  onDraftPage(page: number): void;
  onClose(): void;
}) {
  const [report, setReport] = useState<CiteCheckReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('attention');
  const [saving, setSaving] = useState(false);
  const run = useCallback(() => {
    setReport(null);
    setFailed(null);
    api
      .citeCheckDocument(props.project.id, props.evidenceId)
      .then((r) => {
        setReport(r);
        // With nothing to look at, start on everything.
        if (!r.results.some((x) => ATTENTION.includes(x.verdict))) setFilter('all');
      })
      .catch((err) => setFailed(errorText(err)));
  }, [props.project.id, props.evidenceId]);
  useEffect(run, [run]);

  const save = async () => {
    setSaving(true);
    try {
      const saved = await api.exportCiteCheck(props.project.id, props.evidenceId);
      if (saved) props.ctx.notify(`Cite-check saved as ${saved.file}`);
    } catch (err) {
      props.ctx.notify(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const results = report?.results ?? [];
  const attention = results.filter((r) => ATTENTION.includes(r.verdict));
  const shown =
    filter === 'all' ? results : filter === 'verified' ? results.filter((r) => r.verdict === 'verified') : attention;
  const unit = report?.draft.unit === 'page' ? 'p.' : (report?.draft.unit ?? 'section');

  return (
    <Modal title={`Cite-check: ${props.name}`} onClose={props.onClose} wide>
      {failed && <p className="banner bad">{failed}</p>}
      {!report && !failed && <Loading label="Looking for every quotation in the documents…" />}
      {report && (
        <div className="cite-check">
          <p className="muted small">
            {results.length === 0
              ? 'No quotations were found in this document: words of three or more in quotation marks.'
              : `${results.length} ${results.length === 1 ? 'quotation' : 'quotations'}, checked against the text of ${report.documentsSearched} ${report.documentsSearched === 1 ? 'document' : 'documents'} the project has read. A document not read yet is not searched: Check on the Automated checks tab reads every file in the project's folders.`}
          </p>
          {results.length > 0 && (
            <div className="cc-tally" role="group" aria-label="Show">
              <button aria-pressed={filter === 'attention'} onClick={() => setFilter('attention')}>
                <strong>{attention.length}</strong> to look at
              </button>
              <button aria-pressed={filter === 'verified'} onClick={() => setFilter('verified')}>
                <strong>{results.length - attention.length}</strong> verified
              </button>
              <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                All {results.length}
              </button>
            </div>
          )}
          {shown.length === 0 && results.length > 0 && (
            <p className="muted">{filter === 'attention' ? 'Every quotation is where it is cited.' : 'None.'}</p>
          )}
          <ol className="cc-list">
            {shown.map((r) => {
              const n = results.indexOf(r) + 1;
              const at = r.found[0];
              return (
                <li key={n} className={`cc-item cc-${r.verdict}`}>
                  <div className="cc-head">
                    <span className="cc-n">{n}</span>
                    <span className={`cc-verdict cc-${r.verdict}`}>{VERDICT[r.verdict]}</span>
                    {r.how && r.how !== 'exact' && <span className="muted small">{HOW[r.how]}</span>}
                  </div>
                  <blockquote className="cc-quote">“{r.quote}”</blockquote>
                  <div className="cc-cited small">
                    {r.citedAs ? (
                      <>
                        Cited as <span className="cc-cite">{r.citedAs}</span>
                      </>
                    ) : (
                      <span className="muted">No citation beside it</span>
                    )}
                  </div>
                  <p className="cc-line">{verdictLine(r)}</p>
                  <Differences r={r} />
                  <div className="cc-actions">
                    {at && (
                      <button onClick={() => props.onOpen(at.evidenceId, at.unit === 'page' ? at.page : undefined)}>
                        Open {at.name}, {placeOf(at)}
                      </button>
                    )}
                    <button
                      className="ghost"
                      onClick={() => {
                        props.onDraftPage(r.draftPage);
                        props.onClose();
                      }}
                    >
                      Go to it in the draft ({unit} {r.draftPage})
                    </button>
                    {r.found.length > 1 && (
                      <span className="muted small">
                        Also in{' '}
                        {r.found
                          .slice(1, 4)
                          .map((l) => `${l.name}, ${placeOf(l)}`)
                          .join('; ')}
                        {r.found.length > 4 ? ` and ${r.found.length - 4} more` : ''}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="muted small">
            The check shows that the words are where they are cited; it does not show that the draft reads them fairly.
            It is noted in the audit log.
          </p>
          <div className="row end">
            <button onClick={run}>Check again</button>
            <button className="primary" disabled={saving || results.length === 0} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save as PDF'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
