import type { App, RouteContext } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, requireRole } = ctx;

  // ---------- the server's own record of account changes ----------

  app.get('/server-log', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const rows = (
      await db.query<{ seq: string; at: string; actor: string; action: string; detail: string }>(
        'SELECT seq, at, actor, action, detail FROM server_log WHERE team_id = $1 ORDER BY seq DESC LIMIT 500',
        [p.teamId],
      )
    ).rows;
    return c.json(
      rows.map((r) => ({
        seq: Number(r.seq),
        at: r.at,
        actor: r.actor,
        action: r.action,
        detail: JSON.parse(r.detail),
      })),
    );
  });
}
