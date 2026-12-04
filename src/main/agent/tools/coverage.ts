import { z } from 'zod';
import { pagesRead, unreadPassages } from '../../gaps';
import { type AgentTool, defineTool, type ToolKit } from './define';

// What the project's models have read and what a provider refused, from the sessions themselves.
export function coverageTools(kit: ToolKit): AgentTool[] {
  const { project, store } = kit;
  const sessions = () =>
    store.db.chats
      .filter((c) => c.projectId === project.id)
      .map((meta) => ({ meta, turns: store.loadChat(meta.id).turns }));
  return [
    defineTool(
      'list_reading',
      'What has been read in this project, across its sessions and helpers. Without evidence_id: passages a ' +
        "model's provider refused (content filter), and whether each was read since. With evidence_id: that " +
        "document's pages already read, and by which models. Call it before handing pages to helpers or rereading, " +
        "so nothing is read twice and refused pages are not given to a helper on that provider's model.",
      z.object({ evidence_id: z.string().optional() }),
      async ({ evidence_id }) => {
        const all = sessions();
        if (evidence_id) return { evidence_id, read: pagesRead(all, evidence_id) };
        const gaps = unreadPassages(all);
        return {
          not_read: gaps
            .filter((g) => !g.readLater)
            .map((g) => ({ evidence_id: g.evidenceId, name: g.name, pages: g.pages, refused_by: g.refusedBy })),
          read_since: gaps
            .filter((g) => g.readLater)
            .map((g) => ({ evidence_id: g.evidenceId, name: g.name, pages: g.pages, read_by: g.readLater!.by })),
        };
      },
    ),
  ];
}
