import { streamSSE } from 'hono/streaming';
import { LIVE_PING_MS, liveRequest } from '../../protocol/index.ts';
import type { LiveMessage } from '../app.ts';
import type { App, RouteContext } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, iso, live, eventsChannel, requireProject } = ctx;

  // ---------- live messages: passed on, never stored ----------

  app.post('/projects/:id/live', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    const input = liveRequest.parse(await c.req.json());
    await requireProject(db, p, projectId);
    // How many streams in the workspace it was handed to; each passes it on only to a computer of the project.
    const delivered = await live.publish(eventsChannel(p.teamId), {
      deviceId: p.deviceId,
      memberId: p.memberId,
      ciphertext: input.ciphertext,
      at: iso(),
      projectId,
    });
    return c.json({ delivered });
  });

  /**
   * A stream of one project's live messages for as long as the connection stays open. A computer that
   * holds GET /events gets the same there for all its projects and has no need of this.
   */
  app.get('/projects/:id/live', async (c) => {
    const p = c.get('principal');
    const projectId = c.req.param('id');
    await requireProject(db, p, projectId);
    return streamSSE(c, async (stream) => {
      const waiting: LiveMessage[] = [];
      let wake: (() => void) | null = null;
      // Ends when the computer goes, or when the hub loses this listener: the computer then connects again.
      let open = true;
      const unsubscribe = await live.subscribe(
        eventsChannel(p.teamId),
        (m) => {
          if (m.projectId !== projectId || m.change) return;
          // A computer does not need its own messages back. Notices about sessions go to everyone, the cause included.
          if (m.deviceId === p.deviceId && !m.notice) return;
          waiting.push(m);
          wake?.();
        },
        () => {
          open = false;
          wake?.();
        },
      );
      stream.onAbort(() => {
        open = false;
        wake?.();
      });
      await stream.writeSSE({ event: 'ready', data: '{}' });
      try {
        while (open) {
          while (waiting.length > 0) {
            const m = waiting.shift()!;
            await stream.writeSSE(
              m.notice
                ? { event: 'chat', data: JSON.stringify(m.notice) }
                : {
                    event: 'live',
                    data: JSON.stringify({
                      deviceId: m.deviceId,
                      memberId: m.memberId,
                      ciphertext: m.ciphertext,
                      at: m.at,
                    }),
                  },
            );
          }
          const timedOut = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(true), LIVE_PING_MS);
            wake = () => {
              clearTimeout(timer);
              resolve(false);
            };
          });
          wake = null;
          if (!open) break;
          if (timedOut) {
            // Someone removed from the project, or a computer that was removed, stops receiving at the next ping at the latest.
            await requireProject(db, p, projectId);
            if (
              (await db.query('SELECT 1 FROM devices WHERE team_id = $1 AND id = $2', [p.teamId, p.deviceId])).rows
                .length === 0
            )
              break;
            await stream.writeSSE({ event: 'ping', data: '{}' });
          }
        }
      } catch (err) {
        // Membership ended or the connection dropped; logged in case it was something else.
        console.debug(`[live] stream for project ${projectId} ended`, err);
      } finally {
        unsubscribe();
      }
    });
  });
}
