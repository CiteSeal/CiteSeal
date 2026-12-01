import { streamSSE } from 'hono/streaming';
import { type EventNotice, LIVE_PING_MS } from '../../protocol/index.ts';
import type { App, RouteContext } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, live, eventsChannel } = ctx;

  // ---------- change notices: one stream per computer ----------

  /**
   * Hints that something changed, for as long as the connection stays open, so a computer need not
   * keep asking. A notice names a project only to the computers of that project's members, and
   * what a computer did itself is not sent back to it.
   */
  app.get('/events', async (c) => {
    const p = c.get('principal');
    const projectsOf = async () => new Set((await db.query<{ project_id: string }>(
      'SELECT project_id FROM project_members WHERE team_id = $1 AND member_id = $2', [p.teamId, p.memberId])).rows.map((r) => r.project_id));
    let mine = await projectsOf();
    return streamSSE(c, async (stream) => {
      const waiting: EventNotice[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = await live.subscribe(eventsChannel(p.teamId), (m) => {
        if (!m.change || m.deviceId === p.deviceId) return;
        waiting.push(m.change);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => { open = false; wake?.(); });
      await stream.writeSSE({ event: 'ready', data: '{}' });
      try {
        while (open) {
          while (waiting.length > 0) {
            const change = waiting.shift()!;
            // Which projects this member is in may be the very thing that changed.
            if (change.type === 'team.changed') mine = await projectsOf();
            else if (!mine.has(change.projectId)) continue;
            const { type, ...data } = change;
            await stream.writeSSE({ event: type, data: JSON.stringify(data) });
          }
          const timedOut = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(true), LIVE_PING_MS);
            wake = () => { clearTimeout(timer); resolve(false); };
          });
          wake = null;
          if (!open) break;
          if (timedOut) {
            // A computer that was removed stops receiving at the next ping at the latest.
            if ((await db.query('SELECT 1 FROM devices WHERE team_id = $1 AND id = $2', [p.teamId, p.deviceId])).rows.length === 0) break;
            mine = await projectsOf();
            await stream.writeSSE({ event: 'ping', data: '{}' });
          }
        }
      } catch (err) {
        console.debug(`[events] stream for computer ${p.deviceId} ended`, err);
      } finally {
        unsubscribe();
      }
    });
  });
}
