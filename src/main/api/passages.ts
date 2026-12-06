import type { Api } from '../../shared/types';
import { boardsOf, createBoard, deleteBoard, saveBoard } from '../boards';
import { linkPassages, notePassageLink, passageLinksOf, unlinkPassages } from '../passages';
import type { ApiContext } from './context';

/** Tags on highlights, passages linked to each other, and boards of highlights and notes. */
export function passageMethods(
  ctx: Pick<ApiContext, 'store' | 'audit' | 'evidence' | 'db'> & {
    team: Pick<ApiContext['team'], 'freshen'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
  },
): Pick<
  Api,
  | 'listHighlightTags'
  | 'listPassageLinks'
  | 'linkPassages'
  | 'notePassageLink'
  | 'unlinkPassages'
  | 'listBoards'
  | 'createBoard'
  | 'saveBoard'
  | 'deleteBoard'
> {
  const { store, audit, evidence, db } = ctx;
  const { freshen } = ctx.team;
  const { projectFor } = ctx.access;
  const deps = { store, audit };
  const unitOf = (projectId: string) => (evidenceId: string) => {
    const rec = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
    return rec ? (evidence.textIfRead(rec)?.unit ?? 'page') : 'page';
  };
  return {
    async listHighlightTags(projectId) {
      projectFor(projectId, false);
      const counts = new Map<string, number>();
      for (const a of db.annotations)
        if (a.projectId === projectId) for (const t of a.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
      return [...counts]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    },

    async listPassageLinks(projectId, annotationIds) {
      projectFor(projectId, false);
      await freshen();
      return passageLinksOf(store, projectId, unitOf(projectId), annotationIds ? new Set(annotationIds) : undefined);
    },

    async linkPassages(projectId, fromId, toId, note) {
      const { project, member } = projectFor(projectId, true);
      return linkPassages(deps, project, fromId, toId, note, member.id);
    },

    async notePassageLink(projectId, linkId, note) {
      const { project, member } = projectFor(projectId, true);
      return notePassageLink(deps, project, linkId, note, member.id);
    },

    async unlinkPassages(projectId, linkId) {
      const { project, member } = projectFor(projectId, true);
      unlinkPassages(deps, project, linkId, member.id);
    },

    async listBoards(projectId) {
      projectFor(projectId, false);
      await freshen();
      return boardsOf(store, projectId);
    },

    async createBoard(projectId, name, items) {
      const { project, member } = projectFor(projectId, true);
      return createBoard(deps, project, name, items ?? [], member.id);
    },

    async saveBoard(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      return saveBoard(deps, project, input, member.id);
    },

    async deleteBoard(projectId, boardId) {
      const { project, member } = projectFor(projectId, true);
      deleteBoard(deps, project, boardId, member.id);
    },
  };
}
