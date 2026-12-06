import { useEffect, useState } from 'react';
import type { OcrJob } from '../../shared/types';
import { onAgentEvent } from './api';

/**
 * The text recognition running on one document now, if any, as the main process reports it page by page. `known` is
 * what the app already knew when the screen opened, since a reading may have begun before this screen was there to hear it.
 * A reading that ends (done or failed) is no longer reported. `alsoOf` is a second document whose reading counts.
 */
export function useOcrJob(evidenceId: string, known: readonly OcrJob[] = [], alsoOf?: string): OcrJob | null {
  // A text version of a document is made by reading the document it was made from, which is whose job this is.
  const mine = (id: string) => id === evidenceId || id === alsoOf;
  // A transcript being written is not a reading: only readings by text recognition are this document's job here.
  const reading = (j: OcrJob) => !j.kind && mine(j.evidenceId);
  const [job, setJob] = useState<OcrJob | null>(() => known.find(reading) ?? null);
  useEffect(() => {
    setJob(known.find(reading) ?? null);
    return onAgentEvent((ev) => {
      if (ev.type !== 'ocr_job' || ev.job.kind || !mine(ev.job.evidenceId)) return;
      setJob(ev.job.stage === 'reading' ? ev.job : null);
    });
    // `known` is only the starting point: a new list of it is no reason to forget what has been heard since.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- known is only the starting point; a new list of it must not forget what has been heard since
  }, [evidenceId, alsoOf]);
  return job;
}

/**
 * How far a reading is, in words: "112 of 250 pages", or for an Outlook data file "1,200 of 4,000 messages". A single
 * picture has no pages to count, so no count.
 */
export function ocrCount(job: OcrJob): string | null {
  return job.total > 1
    ? `${job.done.toLocaleString('en-US')} of ${job.total.toLocaleString('en-US')} ${job.counting ?? 'pages'}`
    : null;
}
