// Settings › This computer: search by meaning, turned on and off here, with how far the documents have got.
import { useEffect, useState } from 'react';
import type { MeaningSearchState } from '../../shared/types';
import { api, onAgentEvent } from './api';
import type { Ctx } from './App';
import { errorText, fmtSize, warnFailed } from './ui';

export function MeaningSearchCard({ ctx }: { ctx: Ctx }) {
  const [state, setState] = useState<MeaningSearchState | null>(null);
  const [download, setDownload] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api
      .meaningSearch()
      .then((s) => live && setState(s))
      .catch(warnFailed('meaningSearch'));
    const stop = onAgentEvent((ev) => {
      if (ev.type !== 'progress') return;
      if (ev.chatId === 'meaning-model') setDownload({ done: ev.done, total: ev.total });
      if (ev.chatId === 'meaning-index')
        setState((s) => s && { ...s, documents: ev.done, total: ev.total, working: ev.step.startsWith('Making') });
    });
    return () => {
      live = false;
      stop();
    };
  }, []);
  if (!state?.available) return null;
  const turn = async (on: boolean) => {
    setBusy(true);
    try {
      setState(await api.setMeaningSearch(on));
    } catch (err) {
      ctx.notify(errorText(err));
    }
    setDownload(null);
    setBusy(false);
  };
  const pct = state.total ? Math.round((state.documents / state.total) * 100) : 100;
  return (
    <div className="card stack meaning-card">
      <h3>Search by meaning</h3>
      <p className="muted small">
        Finds pages that say what you are looking for in other words: "where the key was found" finds the page about a
        key under the slippers. The text of every readable document, and of every transcript the app makes, is turned
        into vectors on this computer by {state.model}, a {fmtSize(state.bytes)} model fetched once from Hugging Face.
        Nothing about your documents leaves the computer. It works in the background, and waits while an assistant is
        answering.
      </p>
      {state.on ? (
        <>
          <div className="meaning-progress" role="status">
            <span>
              {state.working
                ? `Making documents searchable by meaning: ${state.documents} of ${state.total}`
                : state.total
                  ? `${state.documents} of ${state.total} documents searchable by meaning, in ${state.passages.toLocaleString('en-US')} passages`
                  : 'No readable documents yet. Documents are added as they are read.'}
            </span>
            {state.working && <progress max={state.total || 1} value={state.documents} aria-label={`${pct}%`} />}
          </div>
          <div className="row">
            <button disabled={busy} onClick={() => void turn(false)}>
              Turn off
            </button>
            <span className="muted small">Turning it off deletes the vectors; the model stays on this computer.</span>
          </div>
        </>
      ) : (
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => void turn(true)}>
            {busy
              ? download
                ? `Downloading the search model… ${Math.round((download.done / Math.max(download.total, 1)) * 100)}%`
                : 'Turning it on…'
              : state.modelReady
                ? 'Turn on'
                : `Turn on (downloads ${fmtSize(state.bytes)} once)`}
          </button>
        </div>
      )}
    </div>
  );
}
