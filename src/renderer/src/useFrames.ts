import { type RefObject, useEffect, useState } from 'react';
import { errorText } from '../../shared/text';
import type { FrameNote, ViewedDocument } from '../../shared/types';
import { api } from './api';

/**
 * The frames captured from a video: their pictures as they are fetched, the one open over the
 * player, capturing the picture the player shows right now, and going to a moment.
 */
export function useFrames(input: {
  projectId: string;
  doc: ViewedDocument | null;
  video: RefObject<HTMLVideoElement | null>;
  /** The moment to open the video at, in seconds. */
  startAt: number | undefined;
  /** Read the document again, after its frames changed. */
  load(): Promise<void>;
  act(fn: () => Promise<unknown>): Promise<boolean>;
  notify(message: string): void;
  /** A frame was captured, is open, and its card has been read in: the screen brings that card into view. */
  onCaptured(grabId: string): void;
}) {
  const { projectId, doc, video, startAt, load, act, notify, onCaptured } = input;
  const [openGrab, setOpenGrab] = useState<string | null>(null);
  const [pictures, setPictures] = useState<Record<string, string>>({});
  // Each captured frame's picture is fetched once, as the list shows it.
  const grabIds = doc ? doc.grabs.map((g) => g.id).join(' ') : '';
  useEffect(() => {
    if (!doc) return;
    let canceled = false;
    void (async () => {
      for (const g of doc.grabs) {
        if (canceled || pictures[g.id]) continue;
        const url = await api.frameImage(projectId, g.id).catch((err: unknown) => {
          console.warn('[frameImage] failed', err);
          return null;
        });
        if (url && !canceled) setPictures((p) => ({ ...p, [g.id]: url }));
      }
    })();
    return () => {
      canceled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pictures already fetched are skipped, so they are not a reason to fetch again
  }, [grabIds, projectId]);
  // Opened at a moment (from a captured frame's own page): go there once the video can.
  useEffect(() => {
    const v = video.current;
    if (!v || doc?.kind !== 'video' || !startAt) return;
    const go = () => {
      v.currentTime = startAt!;
    };
    if (v.readyState >= 1) go();
    else v.addEventListener('loadedmetadata', go, { once: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- goes to the moment once per document and start, not when the player's refs change
  }, [doc?.media, startAt]);

  /** Keep the picture the player is showing right now, with its moment. */
  const capture = async () => {
    const v = video.current;
    if (!v || !doc || !v.videoWidth) return;
    v.pause();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      canvas.getContext('2d')!.drawImage(v, 0, 0);
      const url = canvas.toDataURL('image/jpeg', 0.92);
      const grab = await api.captureFrame(projectId, {
        evidenceId: doc.record.id,
        atSeconds: v.currentTime,
        jpeg: url.slice(url.indexOf(',') + 1),
      });
      setPictures((p) => ({ ...p, [grab.id]: url }));
      setOpenGrab(grab.id);
      await load();
      onCaptured(grab.id);
    } catch (err) {
      notify(`The frame could not be captured: ${errorText(err)}`);
    }
  };
  const saveGrab = async (id: string, patch: { comment?: string; notes?: FrameNote[] }) => {
    if (await act(() => api.saveFrameGrab(projectId, { id, ...patch }))) void load();
  };
  const seek = (seconds: number) => {
    setOpenGrab(null);
    const v = video.current;
    if (v) {
      v.currentTime = seconds;
      v.focus();
    }
  };

  return { openGrab, setOpenGrab, pictures, capture, saveGrab, seek };
}
