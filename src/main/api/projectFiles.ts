import type { CloudEntry, FileNote, Project } from '../../shared/types';
import { type Connector } from '../connectors';
import { fileKey } from '../fileindex';
import type { ApiDeps } from '../api';

/** Every file in a project's folders, walked and kept for a short time (the Files tab). */
export function createProjectWalker({
  deps,
  connectorFor,
}: {
  deps: ApiDeps;
  connectorFor(connectionId: string): Connector;
}) {
  // ---------- every file in a project's folders ----------
  // Listed on the Files tab whether or not anyone has labeled it. Walking a large cloud folder takes a
  // while, so the result is kept for a short time and, in the app, fetched again behind the screen.

  const WALK_FRESH_MS = 60_000;
  const MAX_LISTED = 5000;
  type Walked = { at: number; files: FileNote[]; unreachable: string[]; truncated: boolean };
  const walkedFiles = new Map<string, Walked>();
  const walking = new Map<string, Promise<Walked>>();
  const walkProject = (project: Project): Promise<Walked> => {
    const running = walking.get(project.id);
    if (running) return running;
    const run = (async (): Promise<Walked> => {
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
                if (files.length >= MAX_LISTED) {
                  truncated = true;
                  break;
                }
                files.push({
                  key: fileKey(source.id, e.ref),
                  projectId: project.id,
                  sourceId: source.id,
                  fileRef: e.ref,
                  name: e.name,
                  path: e.path,
                  tags: [],
                  updatedBy: '',
                  updatedAt: '',
                });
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
      walkedFiles.set(project.id, done);
      return done;
    })().finally(() => walking.delete(project.id));
    walking.set(project.id, run);
    return run;
  };
  /** The files in a project's folders: what was found last if it is recent, otherwise found again. */
  const folderContents = async (project: Project): Promise<Walked> => {
    const kept = walkedFiles.get(project.id);
    if (!kept) return walkProject(project);
    if (Date.now() - kept.at < WALK_FRESH_MS) return kept;
    if (deps.refresh !== 'background') return walkProject(project);
    // Shown as last found; when the folder turns out to have changed, the screen is told.
    const before = kept.files.map((f) => f.key).join('\n');
    void walkProject(project).then(
      (now) => {
        if (now.files.map((f) => f.key).join('\n') !== before)
          deps.changed?.({ scope: 'files', projectId: project.id });
      },
      () => {},
    );
    return kept;
  };
  return { walkedFiles, walkProject, folderContents };
}
