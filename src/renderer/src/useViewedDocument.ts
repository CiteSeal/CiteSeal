import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../shared/text';
import type { ViewedDocument } from '../../shared/types';
import { api } from './api';

/**
 * The document the review screen shows: read when the screen opens on it and again on `load`, kept
 * at hand by the main process for as long as it is on screen, and given up when the screen leaves
 * it. Also the project's other documents, for mentioning one in a comment. It draws nothing.
 */
export function useViewedDocument(
  projectId: string,
  evidenceId: string,
  readOnly: boolean,
  notify: (message: string) => void,
  onGone: () => void,
) {
  const [doc, setDoc] = useState<ViewedDocument | null>(null);
  const [others, setOthers] = useState<{ id: string; name: string }[]>([]);
  // The newest handlers, without making a new one a reason to read the document again.
  const handlers = useRef({ notify, onGone });
  handlers.current = { notify, onGone };

  useEffect(() => {
    if (readOnly) return;
    void api
      .listEvidence(projectId)
      .then((list) =>
        setOthers(list.filter((d) => !d.derivedFrom && d.id !== evidenceId).map((d) => ({ id: d.id, name: d.name }))),
      )
      .catch((err: unknown) => console.warn('[listEvidence] failed', err));
  }, [projectId, evidenceId, readOnly]);

  const load = useCallback(async () => {
    try {
      setDoc(await api.viewDocument(projectId, evidenceId));
    } catch (err) {
      // It cannot be shown: say why, and leave the screen.
      handlers.current.notify(errorText(err));
      handlers.current.onGone();
    }
  }, [projectId, evidenceId]);
  useEffect(() => {
    setDoc(null);
    void load();
  }, [load]);

  // While this screen shows the document, its copy is kept, so reading it does not fetch it again.
  useEffect(() => {
    void api.keepOpen(projectId, evidenceId, true).catch((err: unknown) => console.warn('[keepOpen] failed', err));
    return () => {
      void api.keepOpen(projectId, evidenceId, false).catch((err: unknown) => console.warn('[keepOpen] failed', err));
    };
  }, [projectId, evidenceId]);

  // A document opened before its text was read has none of what the reading shows (pages the recognizer was
  // unsure of, tables, how many documents it holds). The first page asked for its words is answered only once the
  // whole document is read, so that is the moment to ask again, once, and add just those to what is on screen: the
  // pages, the scroll position, the zoom and the selection are left as they are.
  const hinted = useRef<string | null>(null);
  useEffect(() => {
    hinted.current = null;
  }, [projectId, evidenceId]);
  const readNow = useCallback(() => {
    if (hinted.current === evidenceId) return;
    hinted.current = evidenceId;
    void api
      .documentHints(projectId, evidenceId)
      .then((hints) =>
        setDoc((d) =>
          d && d.record.id === evidenceId
            ? {
                ...d,
                unsurePages: hints.unsurePages,
                tablePages: hints.tablePages,
                holdsDocuments: hints.holdsDocuments,
              }
            : d,
        ),
      )
      .catch((err: unknown) => console.warn('[documentHints] failed', err));
  }, [projectId, evidenceId]);

  return { doc, load, others, readNow };
}
