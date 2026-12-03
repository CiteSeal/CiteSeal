import { streamSSE } from 'hono/streaming';
import { LIVE_PING_MS } from '../../protocol/index.ts';
import type { LiveMessage } from '../app.ts';
import type { App, RouteContext } from './context.ts';

export function register(app: App, ctx: RouteContext): void {
  const { db, live, eventsChannel } = ctx;

  // ---------- change notices: one stream per computer ----------

  /**
   * Everything the server passes on to one computer, for as long as the connection stays open: hints
   * that something changed, so it need not keep asking, and the live messages and session notices of
   * its projects, so it needs no stream per project. Whatever names a project goes only to the
   * computers of that project's members, and what a computer did itself is not sent back to it
   * (a session notice excepted, which its cause wants too).
   */
  app.get('/events', async (c) => {
    const p = c.get('principal');
    const projectsOf = async () =>
      new Set(
        (
          await db.query<{ project_id: string }>(
            'SELECT project_id FROM project_members WHERE team_id = $1 AND member_id = $2',
            [p.teamId, p.memberId],
          )
        ).rows.map((r) => r.project_id),
      );
    let mine = await projectsOf();
    return streamSSE(c, async (stream) => {
      const waiting: LiveMessage[] = [];
      let wake: (() => void) | null = null;
      // Ends when the computer goes, or when the hub loses this listener: the computer then connects again.
      let open = true;
      const unsubscribe = await live.subscribe(
        eventsChannel(p.teamId),
        (m) => {
          if (m.deviceId === p.deviceId && !m.notice && !m.providerNotice) return;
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
            const change = m.change;
            if (m.providerNotice) {
              // The setup is for owners and reviewers; a viewer's computer is not told about it.
              if (p.role !== 'viewer')
                await stream.writeSSE({ event: 'provider', data: JSON.stringify(m.providerNotice) });
            } else if (change) {
              // Which projects this member is in may be the very thing that changed.
              if (change.type === 'team.changed') mine = await projectsOf();
              else if (!mine.has(change.projectId)) continue;
              const { type, ...data } = change;
              await stream.writeSSE({ event: type, data: JSON.stringify(data) });
            } else if (m.projectId && mine.has(m.projectId)) {
              await stream.writeSSE(
                m.notice
                  ? { event: 'chat', data: JSON.stringify({ ...m.notice, projectId: m.projectId }) }
                  : {
                      event: 'live',
                      data: JSON.stringify({
                        projectId: m.projectId,
                        deviceId: m.deviceId,
                        memberId: m.memberId,
                        ciphertext: m.ciphertext,
                        at: m.at,
                      }),
                    },
              );
            }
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
            // A computer that was removed stops receiving at the next ping at the latest.
            if (
              (await db.query('SELECT 1 FROM devices WHERE team_id = $1 AND id = $2', [p.teamId, p.deviceId])).rows
                .length === 0
            )
              break;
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
