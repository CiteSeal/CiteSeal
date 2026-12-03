import type { Source, SourceAnchor } from '../../shared/types';
import type { AuditLog } from '../audit';
import { CloudApiError, type Connector, FolderNotReachable } from '../connectors/types';
import type { SourcePlace, Store } from '../store';

/** One string per anchor, to tell whether a folder was found for the anchor a source has now. */
export const anchorKey = (a: SourceAnchor | undefined): string => (a ? `${a.sharedFolderId}${a.inside}` : '');

const NOT_ANCHORED =
  'This Dropbox folder was added before the app could find a shared folder in each member’s own Dropbox, and the account connected here does not know it. It will open here once the app of whoever added it has been opened with this version, or after they choose the folder again with "Folder moved…".';

/** A shared Dropbox folder this computer has not looked for yet, or could not look for (offline, say). */
export const NOT_FOUND_YET =
  'The app has not found this folder in the Dropbox account connected here yet. It looks again each time it fetches from the workspace server.';

/** How long a folder this account could not reach is left before it is looked for again. */
const RETRY_MS = 60_000;

/**
 * Shared cloud folders, found in this computer's own account. A Dropbox shared folder is the same folder for every
 * member, but each keeps it at a place of their own, so a shared project's folder carries where it is inside its
 * shared folder (its anchor), and each computer looks it up with its own sign-in. Everything that reads the folder
 * (listing, search, the scope check, the app's own `_CiteSeal` folder) then works from this computer's own path.
 */
export function createSourcePlaces(deps: {
  store: Store;
  audit: AuditLog;
  connectorFor(connectionId: string): Connector;
  /** Whether the person here may change what the team sees of a project: an owner or reviewer. */
  mayPublish(): boolean;
  actor(): string;
}) {
  const db = deps.store.db;

  const remember = (source: Source, place: SourcePlace): void => {
    db.sourceRoots[source.id] = place;
    if (place.root) {
      source.root = place.root;
      delete source.unreachable;
    } else if (place.problem) source.unreachable = place.problem;
  };

  /** A folder just chosen here: note which shared folder it is in, so teammates' apps find it in their own Dropbox. */
  const anchorChosen = async (source: Source, connector: Connector): Promise<void> => {
    delete source.anchor;
    delete source.unreachable;
    if (!source.root || !connector.anchorOf) return;
    const anchor = await connector.anchorOf(source.root);
    if (anchor) source.anchor = anchor;
    remember(source, { connectionId: source.connectionId, anchor: anchorKey(source.anchor), root: source.root });
  };

  const placeOne = async (projectId: string, source: Source, connector: Connector): Promise<boolean> => {
    const locate = connector.locate!.bind(connector);
    let anchor = source.anchor;
    if (!anchor) {
      // A folder shared before folders were anchored. Its id may open it here; if so, anchor it for everyone.
      const here = await connector.stat(source.root!.ref);
      anchor = (await connector.anchorOf?.(here)) ?? undefined;
      if (!anchor) {
        remember(source, { connectionId: source.connectionId, anchor: '', root: here });
        return true;
      }
      if (deps.mayPublish()) {
        source.anchor = anchor;
        deps.store.save();
        deps.audit.append({
          actor: deps.actor(),
          projectId,
          action: 'source.anchor',
          detail: {
            sourceId: source.id,
            provider: source.provider,
            sharedFolderId: anchor.sharedFolderId,
            inside: anchor.inside,
          },
        });
      }
    }
    remember(source, {
      connectionId: source.connectionId,
      anchor: anchorKey(anchor),
      root: await locate(anchor, source.root!.ref),
    });
    return true;
  };

  /**
   * Find, in this computer's own account, every shared folder not yet found for its current anchor and connection.
   * A folder this account cannot reach is marked with why; one that failed for another reason (offline, say) is
   * left as it was and looked for again later.
   */
  const placeAll = async (): Promise<void> => {
    let changed = false;
    for (const p of db.projects) {
      if (p.movedTo) continue;
      for (const s of p.sources) {
        if (s.provider === 'local' || s.uploads || !s.root || !s.connectionId) continue;
        const held = db.sourceRoots[s.id];
        const current = held && held.connectionId === s.connectionId && held.anchor === anchorKey(s.anchor);
        if (current && held.root) {
          if (s.root !== held.root) s.root = held.root;
          delete s.unreachable;
          continue;
        }
        if (current && held.problem && Date.now() - (held.triedAt ?? 0) < RETRY_MS) {
          s.unreachable = held.problem;
          continue;
        }
        let connector: Connector;
        try {
          connector = deps.connectorFor(s.connectionId);
        } catch {
          continue;
        }
        if (!connector.locate) continue;
        try {
          changed = (await placeOne(p.id, s, connector)) || changed;
        } catch (err) {
          // Not anchored yet, and not known to this account by the id it was added with.
          const unknownHere = !s.anchor && err instanceof CloudApiError && [400, 403, 404, 409].includes(err.status);
          // Anything else (offline, say) leaves the folder as it was, to be looked for again later.
          if (!(err instanceof FolderNotReachable) && !unknownHere) continue;
          remember(s, {
            connectionId: s.connectionId,
            anchor: anchorKey(s.anchor),
            problem: err instanceof FolderNotReachable ? err.message : NOT_ANCHORED,
            triedAt: Date.now(),
          });
          changed = true;
        }
      }
    }
    if (changed) deps.store.save();
  };

  return { placeAll, anchorChosen };
}
