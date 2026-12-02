import type { Api } from '../../shared/types';
import type { InviteBody } from '../../../server/protocol/wire.ts';
import type { InviteAnswer } from '../../../server/protocol/wire.ts';
import { type ApiContext } from './context';

/** The workspace server: joining and leaving a team, moving projects to one, invitations and computers. */
export function teamMethods(
  ctx: Pick<ApiContext, 'deps' | 'audit'> & {
    team: Pick<ApiContext['team'], 'sync' | 'remote' | 'share' | 'refreshMirror' | 'enterTeam' | 'leaveTeam'>;
    access: Pick<ApiContext['access'], 'me' | 'requireRole'>;
    storage: Pick<ApiContext['storage'], 'move'>;
  },
): Pick<
  Api,
  | 'syncJoin'
  | 'syncJoinSso'
  | 'syncCreateCloud'
  | 'listMovableProjects'
  | 'planMove'
  | 'moveProject'
  | 'syncSignOut'
  | 'inviteMember'
  | 'inviteComputer'
  | 'listComputers'
  | 'setComputerVerified'
> {
  const { deps, audit } = ctx;
  const { sync, remote, share, refreshMirror, enterTeam, leaveTeam } = ctx.team;
  const { me, requireRole } = ctx.access;
  const { move } = ctx.storage;
  return {
    async syncJoin(link, name) {
      if (remote()) throw new Error('Disconnect from the current workspace server first.');
      await sync.join(link, name);
      await enterTeam();
    },

    async syncJoinSso(serverUrl) {
      if (remote()) throw new Error('Disconnect from the current workspace server first.');
      if (!/^https?:\/\//.test(serverUrl.trim())) throw new Error('Enter the server address, starting with https://');
      await sync.joinSso(serverUrl, deps.openUrl);
      await enterTeam();
    },

    async syncCreateCloud(input) {
      if (remote()) throw new Error('Disconnect from the current workspace server first.');
      await sync.createCloudWorkspace(input);
      await enterTeam();
    },

    async listMovableProjects() {
      if (!remote()) return [];
      return move.listMovable();
    },

    async planMove(projectId, targets) {
      requireRole('owner', 'reviewer');
      return move.planMove(projectId, targets);
    },

    async moveProject(projectId, targets, leaveBehind) {
      const m = requireRole('owner', 'reviewer');
      await move.moveProject(projectId, targets, leaveBehind, m.id);
      deps.changed?.();
    },

    async syncSignOut() {
      if (!remote()) return;
      audit.append({
        actor: me().id,
        projectId: null,
        action: 'app.sign_out',
        detail: { server: sync.session?.serverUrl },
      });
      await share.flush().catch(() => {});
      leaveTeam();
    },

    async inviteMember(input) {
      requireRole('owner');
      if (!remote())
        throw new Error(
          'Connect to a workspace server to invite people. On this computer alone, add a profile instead.',
        );
      const email = input.email.trim();
      const { link } = await sync.request<InviteAnswer>('POST', '/invites', {
        name: input.name.trim(),
        role: input.role,
        ...(email ? { email } : {}),
      } satisfies InviteBody);
      return link;
    },

    async inviteComputer(memberId) {
      if (!remote()) throw new Error('Connect to a workspace server first.');
      const { link } = await sync.request<InviteAnswer>('POST', '/invites', {
        memberId: memberId ?? me().id,
      } satisfies InviteBody);
      return link;
    },

    async listComputers() {
      me();
      return remote() ? share.computers() : [];
    },

    async setComputerVerified(deviceId, verified) {
      const actor = me();
      share.setVerified(deviceId, verified);
      audit.append({
        actor: actor.id,
        projectId: null,
        action: verified ? 'computer.verify' : 'computer.unverify',
        detail: { deviceId },
      });
      // Projects waiting on this computer's verification can now be shared with it.
      await refreshMirror();
    },
  };
}
