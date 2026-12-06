import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorText } from '../../shared/text';
import type { EvidenceRecord, ViewedDocument } from '../../shared/types';
import { api } from './api';

/** The project's documents a comment can mention: not this one, and not the copies the app made. */
export const mentionable = (list: readonly EvidenceRecord[], evidenceId: string): { id: string; name: string }[] =>
  list.filter((d) => !d.derivedFrom && d.id !== evidenceId).map((d) => ({ id: d.id, name: d.name }));

/**
 * The document the review screen shows: read when the screen opens on it and again on `load`, kept
 * at hand by the main process for as long as it is on screen, and given up when the screen leaves
 * it. It draws nothing.
 */
export function useViewedDocument(
  projectId: string,
  evidenceId: string,
  notify: (message: string) => void,
  onGone: () => void,
) {
  const [whole, setDoc] = useState<ViewedDocument | null>(null);
  // What was just taken away and can still be put back (see Ctx.removeLater): not shown, though still on record.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const hide = useCallback((id: string) => setGone((g) => new Set(g).add(id)), []);
  const show = useCallback(
    (id: string) =>
      setGone((g) => {
        const next = new Set(g);
        next.delete(id);
        return next;
      }),
    [],
  );
  const doc = useMemo(
    () =>
      whole && gone.size > 0
        ? {
            ...whole,
            annotations: whole.annotations.filter((a) => !gone.has(a.id)),
            grabs: whole.grabs.filter((g) => !gone.has(g.id)),
            links: whole.links.filter((l) => !gone.has(l.link.id)),
            replies: whole.replies.map((r) => (gone.has(r.id) && !r.deletedAt ? { ...r, deletedAt: r.at } : r)),
          }
        : whole,
    [whole, gone],
  );
  // The newest handlers, without making a new one a reason to read the document again.
  const handlers = useRef({ notify, onGone });
  handlers.current = { notify, onGone };

  // A long mailbox is read a stretch of messages at a time: the stretch on screen, which every reading asks for again.
  const stretch = useRef(0);
  const load = useCallback(async () => {
    try {
      setDoc(
        stretch.current > 0
          ? await api.viewDocument(projectId, evidenceId, { messagesFrom: stretch.current })
          : await api.viewDocument(projectId, evidenceId),
      );
    } catch (err) {
      // It cannot be shown: say why, and leave the screen.
      handlers.current.notify(errorText(err));
      handlers.current.onGone();
    }
  }, [projectId, evidenceId]);
  useEffect(() => {
    stretch.current = 0;
    setDoc(null);
    void load();
  }, [load]);
  /**
   * Another stretch of a long mailbox, starting at message `from` (from 0): what is on screen stays until it has
   * come, and if it cannot be read the screen says why and stays where it was.
   */
  const showStretch = useCallback(
    async (from: number) => {
      const before = stretch.current;
      stretch.current = from;
      try {
        const next = await api.viewDocument(projectId, evidenceId, { messagesFrom: from });
        // The reader may have moved on again, or to another document, while this one was coming.
        if (stretch.current === from) setDoc((d) => (d && d.record.id === evidenceId ? next : d));
      } catch (err) {
        if (stretch.current === from) stretch.current = before;
        handlers.current.notify(errorText(err));
      }
    },
    [projectId, evidenceId],
  );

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
  const askHints = useCallback(() => {
    void api
      .documentHints(projectId, evidenceId)
      .then((hints) =>
        setDoc((d) =>
          d && d.record.id === evidenceId
            ? {
                ...d,
                unsurePages: hints.unsurePages,
                unreadPages: hints.unreadPages,
                tablePages: hints.tablePages,
                dismissedTablePages: hints.dismissedTablePages,
                holdsDocuments: hints.holdsDocuments,
              }
            : d,
        ),
      )
      .catch((err: unknown) => console.warn('[documentHints] failed', err));
  }, [projectId, evidenceId]);

  const readNow = useCallback(() => {
    if (hinted.current === evidenceId) return;
    hinted.current = evidenceId;
    askHints();
  }, [evidenceId, askHints]);

  // A table was dismissed or shown again: the pages that have tables are not the same as they were.
  return { doc, load, showStretch, readNow, askHints, gone, hide, show };
}
