import type { CloudEntry, FileNote, Project } from '../../shared/types';
import { type Connector } from '../connectors';
import { fileKey } from '../fileindex';
import type { ApiDeps } from '../api';

/** Every file in a project's folders, walked and kept for a short time (the Files tab). */
export function createProjectWalker({
  deps,
  connectorFor,
  kept,
}: {
  deps: ApiDeps;
  connectorFor(connectionId: string): Connector;
  /** Where the last listing of each project's folders is kept between runs of the app. */
  kept?: { get<T>(key: string): T | null; set(key: string, value: unknown): void };
}) {
  // ---------- every file in a project's folders ----------
  // Listed on the Files tab whether or not anyone has labeled it. Walking a large cloud folder takes a
  // while, so the result is kept for a short time and, in the app, fetched again behind the screen. The last
  // complete listing is also kept between runs, so the first look after the app starts shows it at once.

  const WALK_FRESH_MS = 60_000;
  const MAX_LISTED = 5000;
  type Walked = { at: number; files: FileNote[]; unreachable: string[]; truncated: boolean };
  const walkedFiles = new Map<string, Walked>();
  const keptKey = (projectId: string) => `files:${projectId}`;
  const sourcesOf = (project: Project) => project.sources.map((s) => s.id).join(',');
  /** Forget what was found in a project's folders, here and between runs: the next look lists them again. */
  const forget = (projectId: string) => {
    walkedFiles.delete(projectId);
    kept?.set(keptKey(projectId), null);
  };
  const walking = new Map<string, Promise<Walked>>();
  /** Which folders each walk under way set out to list. */
  const walkingSources = new Map<string, string>();
  const walkProject = (project: Project): Promise<Walked> => {
    const running = walking.get(project.id);
    // A walk already under way is joined, unless the project's folders have changed since it started.
    if (running && walkingSources.get(project.id) === project.sources.map((s) => s.id).join(',')) return running;
    const run = (async (): Promise<Walked> => {
      const walkedSources = project.sources.map((s) => s.id).join(',');
      const files: FileNote[] = [];
      const unreachable: string[] = [];
      let truncated = false;
      for (const source of project.sources) {
        const label = source.uploads
          ? 'Files added to this project'
          : source.provider === 'local'
            ? (source.localPath ?? 'a folder')
            : (source.root?.path ?? 'Entire drive');
        // A shared folder this person's account has no access to is not looked for by someone else's path.
        if (source.unreachable) {
          unreachable.push(label);
          continue;
        }
        try {
          const connector = connectorFor(source.connectionId);
          const add = (e: CloudEntry) => {
            if (files.length >= MAX_LISTED) return (truncated = true);
            files.push({
              key: fileKey(source.id, e.ref),
              projectId: project.id,
              sourceId: source.id,
              fileRef: e.ref,
              name: e.name,
              path: e.path,
              ...(e.size === undefined ? {} : { size: e.size }),
              tags: [],
              updatedBy: '',
              updatedAt: '',
            });
            return false;
          };
          if (connector.listAll) {
            // One listing of everything under the folder, rather than a request for each folder in it.
            let cursor: string | undefined;
            do {
              const page = await connector.listAll(source.root ?? null, cursor);
              for (const e of page.entries) {
                if (e.kind === 'folder' || !connector.within(e, source.root ?? null)) continue;
                if (add(e)) break;
              }
              cursor = truncated ? undefined : page.nextCursor;
            } while (cursor);
            continue;
          }
          const pending: (CloudEntry | null)[] = [source.root ?? null];
          while (pending.length > 0 && !truncated) {
            const folder = pending.shift()!;
            let cursor: string | undefined;
            do {
              const page = await connector.list(folder, cursor);
              for (const e of page.entries) {
                if (!connector.within(e, source.root ?? null)) continue;
                if (e.kind === 'folder') {
                  pending.push(e);
                  continue;
                }
                if (add(e)) break;
              }
              cursor = truncated ? undefined : page.nextCursor;
            } while (cursor);
          }
        } catch {
          // No account for this source on this computer, or it cannot be reached right now.
          unreachable.push(label);
        }
      }
      files.sort((a, b) => a.path.localeCompare(b.path));
      const done = { at: Date.now(), files, unreachable, truncated };
      // A folder added or taken out while this walk ran: what it found is not kept, so the next look walks again.
      if (sourcesOf(project) === walkedSources) {
        walkedFiles.set(project.id, done);
        // Kept between runs only when every folder was reached: a listing cut short by a lost connection must not
        // take the place of the last whole one.
        if (unreachable.length === 0) kept?.set(keptKey(project.id), { sources: walkedSources, files, truncated });
      }
      return done;
    })().finally(() => {
      if (walking.get(project.id) === run) walking.delete(project.id);
    });
    walking.set(project.id, run);
    walkingSources.set(project.id, project.sources.map((s) => s.id).join(','));
    return run;
  };
  /** The files in a project's folders: what was found last if it is recent, otherwise found again. */
  const folderContents = async (project: Project): Promise<Walked> => {
    let last = walkedFiles.get(project.id);
    if (!last && deps.refresh === 'background') {
      // The first look since the app started: what was found in the folders the last time it ran, if they are the
      // same folders, shown at once and, being old, found again behind the screen.
      const stored = kept?.get<{ sources: string; files: FileNote[]; truncated: boolean }>(keptKey(project.id));
      if (stored && stored.sources === sourcesOf(project) && Array.isArray(stored.files)) {
        last = { at: 0, files: stored.files, unreachable: [], truncated: Boolean(stored.truncated) };
        walkedFiles.set(project.id, last);
      }
    }
    if (!last) return walkProject(project);
    if (Date.now() - last.at < WALK_FRESH_MS) return last;
    if (deps.refresh !== 'background') return walkProject(project);
    // Shown as last found; when the folder turns out to have changed, the screen is told.
    const before = last.files.map((f) => f.key).join('\n');
    void walkProject(project).then(
      (now) => {
        if (now.files.map((f) => f.key).join('\n') !== before)
          deps.changed?.({ scope: 'files', projectId: project.id });
      },
      () => {},
    );
    return last;
  };
  return { walkedFiles, walkProject, folderContents, forget };
}
