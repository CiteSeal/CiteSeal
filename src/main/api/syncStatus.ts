import fs from 'node:fs';
import path from 'node:path';
import type { Project } from '../../shared/types';
import type { Share } from '../share';
import type { Store } from '../store';
import { SyncHttpError, SyncOfflineError } from '../sync';
import { now } from '../util';
import type { ApiState } from './context';

/** Fetching the shared copy from the workspace server, and what the sync status says (and logs) when that fails. */
export function createSyncStatus({
  store,
  state,
  share,
  remote,
  resolveConnection,
  placeSources,
}: {
  store: Store;
  state: ApiState;
  share: Share;
  remote(): boolean;
  resolveConnection(sourceId: string, provider: Project['sources'][number]['provider']): string;
  /** Find each shared folder in this person's own account (sourcePlaces). */
  placeSources?(): Promise<void>;
}) {
  const db = store.db;
  const refreshMirror = async (): Promise<void> => {
    if (!remote()) {
      state.syncStatus = 'local';
      state.syncMessage = undefined;
      return;
    }
    try {
      await share.refresh();
      // An account this person connected after a source was shared now opens it.
      for (const p of db.projects)
        for (const src of p.sources) src.connectionId ||= resolveConnection(src.id, src.provider);
      // A folder that cannot be found here is marked on its source; it does not stop the rest of the refresh.
      await placeSources?.().catch((err: unknown) => console.warn('[sources] not placed', err));
      state.syncStatus = 'online';
      state.syncMessage = undefined;
    } catch (err) {
      if (err instanceof SyncHttpError && err.status === 401) {
        // Removed from the workspace, or this computer was: nothing more will be accepted from it.
        state.syncStatus = 'error';
        state.syncMessage = `The server no longer accepts this computer: ${err.message}`;
        return;
      }
      // Keep showing the last copy fetched; what is recorded meanwhile is sent when the server answers again.
      state.syncStatus = err instanceof SyncOfflineError ? 'offline' : 'error';
      const where = share.lastStep();
      const said = describeError(err);
      state.syncMessage =
        err instanceof SyncHttpError
          ? `The workspace server refused the request${where ? ` while ${where}` : ''}: ${said}`
          : `Something went wrong on this computer${where ? ` while ${where}` : ''}: ${said}`;
      noteSyncFailure(where, err);
    }
  };
  /** Words for any error, including a thrown value that is not an Error or an Error with no message. */
  const describeError = (err: unknown): string => {
    if (err instanceof Error) return err.message || err.name || 'an error with no description';
    if (typeof err === 'string' && err) return err;
    try {
      return JSON.stringify(err) ?? String(err);
    } catch {
      return String(err);
    }
  };
  /**
   * Keeps the last failures of talking to the workspace server, with their technical detail, in a file in the app's
   * data folder, so a failure can be looked into after the fact. Nothing in it comes from the documents.
   */
  let lastNoted = '';
  const noteSyncFailure = (where: string, err: unknown): void => {
    const line = JSON.stringify({
      at: now(),
      where,
      kind: err instanceof Error ? err.constructor.name : typeof err,
      message: describeError(err),
      status: err instanceof SyncHttpError ? err.status : undefined,
      stack: err instanceof Error ? err.stack?.split('\n').slice(0, 8).join('\n') : undefined,
    });
    // The same failure every 20 seconds is written once.
    const key = `${where}|${describeError(err)}`;
    if (key === lastNoted) return;
    lastNoted = key;
    try {
      const file = path.join(store.dataDir, 'sync-errors.log');
      const kept = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-99) : [];
      fs.writeFileSync(file, `${[...kept, line].join('\n')}\n`);
    } catch {
      /* the log is a help, not a requirement */
    }
  };

  return { refreshMirror };
}
