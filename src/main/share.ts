import fs from 'node:fs';
import type { CreateProjectBody, ProjectKeysBody, ProjectMembersBody } from '../../server/protocol/wire.ts';
import path from 'node:path';
import type { RemoteMember, RemoteProject, SyncAnswer } from '../../server/protocol/wire.ts';
import type { Project, Source } from '../shared/types';
import { endpointOf } from '../shared/providers';
import type { AuditLog } from './audit';
import { newProjectKey, unwrapKey, verificationCode, verify, wrapSigningInput } from './e2e';
import type { SecretStore } from './secrets';
import { createChatCopies } from './share/chatCopies';
import { createShareCore, keyName, wrapContext } from './share/core';
import { createMobile } from './share/mobile';
import { createLive } from './share/live';
import { createReplica } from './share/replica';
import { createSharedChats } from './sharedChats';
import { createWorkspaceProvider } from './workspaceProvider';
import type { Store } from './store';
import { type SyncClient, SyncHttpError } from './sync';
import { newId } from './util';

export type { EventHooks, LiveMessage, TeamNews } from './share/live';
export type { ReplicaLine } from './share/replica';

/**
 * Shared projects. A shared project is an ordinary local project whose audit
 * log is also published, encrypted, to the workspace server, and into which
 * teammates' published entries are replayed. The server cannot read any of
 * it: every entry and conversation is encrypted with the project's key, which
 * only members' computers hold.
 *
 * Entries that change what the team sees (a finding, an evidence record, the
 * project's name or folders) carry that object with them, so replaying the
 * log rebuilds the same findings and evidence list on every computer.
 */
// The parts are in share/: core (keys and trust), replica (the log), chatCopies (conversations) and
// live (what arrives while people are online). This file keeps the team and its projects in step
// with the server and puts the parts together.

export interface ShareDeps {
  store: Store;
  secrets: SecretStore;
  audit: AuditLog;
  sync: SyncClient;
  /** Which of this user's own cloud connections opens a shared source. */
  resolveConnection(sourceId: string, provider: Source['provider']): string;
  /** Remove a project and what is kept for it from this computer's store. */
  forgetProject?(projectId: string): void;
}

export function createShare(deps: ShareDeps) {
  const { store, secrets, audit, sync } = deps;
  const db = store.db;
  const dir = path.join(store.dataDir, 'shared');
  fs.mkdirSync(dir, { recursive: true });

  const core = createShareCore({ store, secrets, sync });
  const { serial, projectKey, isShared, codeOf, isVerified, computers, keysFor } = core;
  const replica = createReplica({ core, store, audit, sync, dir, resolveConnection: deps.resolveConnection });
  const { flushOnce, pull, rebuild } = replica;
  const chats = createChatCopies({ core, store, sync, dir });
  const { flushChatsOnce } = chats;
  const workspaceProvider = createWorkspaceProvider({
    sync,
    store,
    isVerified,
    onInviteSetup: (offer, setup) =>
      audit.append({
        actor: sync.session?.memberId ?? 'unknown',
        projectId: null,
        action: 'workspace_provider.accept_offer',
        detail: {
          offerId: offer.id,
          offeredBy: offer.createdBy,
          offeredAt: offer.createdAt,
          fromInviteLink: true,
          ...setup.profile,
          endpoint: endpointOf(setup.profile, 'default'),
        },
      }),
  });
  const live = createLive({ core, store, sync, replica });
  const { syncListeners } = live;
  const mobile = createMobile({ sync, store });

  // ---------- the server's view of the team ----------

  // Members and projects in one answer, where the server offers it (GET /sync), and nothing at all
  // when neither has changed since the answer this computer already has. A server without it is
  // asked for the two lists separately, as before.
  let team: { server: string; etag: string | null; members: RemoteMember[]; remote: RemoteProject[] } | null = null;
  let noSyncAt: string | null = null;
  const teamNow = async (): Promise<{ members: RemoteMember[]; remote: RemoteProject[] }> => {
    const server = sync.session!.serverUrl;
    if (team?.server !== server) team = null;
    if (noSyncAt !== server) {
      try {
        const answer = await sync.requestIfChanged<SyncAnswer>('/sync', team?.etag ?? null);
        if (!answer.changed) return team!;
        team = { server, etag: answer.etag, members: answer.value.members, remote: answer.value.projects };
        return team;
      } catch (err) {
        if (!(err instanceof SyncHttpError) || err.status !== 404) throw err;
        noSyncAt = server;
      }
    }
    return {
      members: await sync.request<RemoteMember[]>('GET', '/members'),
      remote: await sync.request<RemoteProject[]>('GET', '/projects'),
    };
  };

  /** What the last refresh was doing, in words, so a failure can say where it stopped. */
  let step = '';
  /** Bring members, computers, projects, keys and logs up to date. Throws when the server cannot be reached. */
  const refreshOnce = async (): Promise<void> => {
    const session = sync.session;
    if (!session) return;
    step = 'fetching the team and its projects';
    const { members, remote } = await teamNow();
    step = 'reading the team and its projects';
    db.workspace.members = members.map(({ devices: _d, ...m }) => m);
    db.workspace.currentMemberId = session.memberId;
    db.workspace.name = session.team;
    db.devices = members.flatMap((m) => m.devices.map((d) => ({ ...d, memberId: m.id })));

    const projects: Project[] = [];
    for (const r of remote) {
      const existing = db.projects.find((p) => p.id === r.id);
      let keyState: Project['keyState'] = 'waiting';
      if (r.key && !projectKey(r.id)) {
        const from = db.devices.find((d) => d.id === r.key!.wrappedBy);
        // The key must come signed by a computer that is in the team, addressed to this computer.
        if (from && verify(from.signPub, wrapSigningInput(r.id, sync.deviceId, r.key.wrapped), r.key.sig)) {
          try {
            secrets.set(
              keyName(r.id),
              unwrapKey(r.key.wrapped, sync.keys(), wrapContext(r.id, sync.deviceId)).toString('base64'),
            );
            db.keyFrom[r.id] = from.id;
          } catch (err) {
            console.debug(`[share] project ${r.id} key not usable here: stays waiting`, err);
          }
        }
      }
      if (projectKey(r.id)) {
        const from = db.devices.find((d) => d.id === db.keyFrom[r.id]);
        keyState = !from || isVerified(from) ? 'ok' : 'unverified';
      }
      const from = db.devices.find((d) => d.id === db.keyFrom[r.id]);
      projects.push({
        id: r.id,
        name: existing?.name ?? 'Shared project',
        description: existing?.description ?? '',
        createdAt: existing?.createdAt ?? r.createdAt,
        createdBy: existing?.createdBy ?? r.createdBy,
        memberIds: r.memberIds,
        sources: existing?.sources ?? [],
        keyState,
        ...(from ? { keyFrom: db.workspace.members.find((m) => m.id === from.memberId)?.name ?? from.memberId } : {}),
      });
    }
    const known = new Set(db.projects.map((p) => p.id));
    // A project the server no longer lists was deleted, or this person was taken off it: nothing of it stays here.
    const listed = new Set(projects.map((p) => p.id));
    for (const id of known) {
      if (listed.has(id)) continue;
      forgetLocally(id);
      deps.forgetProject?.(id);
    }
    db.projects = projects;
    step = 'rebuilding a project from the copy of its log on this computer';
    for (const p of projects) if (!known.has(p.id) && projectKey(p.id)) rebuild(p.id);
    store.save();

    step = 'sending what was done on this computer';
    await flushOnce();
    for (const r of remote) {
      const key = projectKey(r.id);
      if (!key) continue;
      step = `fetching the log of "${db.projects.find((p) => p.id === r.id)?.name ?? r.id}"`;
      // The project list says how far each log has got, so a log that has not moved is not asked for.
      if (r.headSeq > (db.replica[r.id]?.seq ?? 0)) await pull(r.id);
      // Pass the key on to teammates' verified computers that do not have it yet (a new laptop, say).
      const { keys } = keysFor(r.id, key, r.memberIds, new Set(r.devicesWithKey));
      if (keys.length > 0)
        await sync
          .request('POST', `/projects/${r.id}/keys`, { keys } satisfies ProjectKeysBody)
          .catch((err) => console.warn(`[share] passing the key for project ${r.id} on failed`, err));
    }
    step = 'sending sessions';
    await flushChatsOnce();
    store.save();
    step = "reading the workspace's AI provider setup";
    await workspaceProvider
      .refresh()
      .catch((err) => console.warn("[share] the workspace's AI provider setup could not be refreshed", err));
    step = 'opening the live connection';
    syncListeners();
    step = '';
  };
  const refresh = () => serial(refreshOnce);

  // ---------- projects ----------

  /** Register a new shared project with a fresh key. The caller then creates it locally and its first entry is published. */
  const createProject = async (): Promise<string> => {
    const id = newId('proj');
    const key = newProjectKey();
    const me = sync.session!.memberId;
    const { keys } = keysFor(id, key, [me]);
    await serial(() => sync.request('POST', '/projects', { id, keys } satisfies CreateProjectBody));
    secrets.set(keyName(id), key.toString('base64'));
    db.keyFrom[id] = sync.deviceId;
    store.save();
    return id;
  };

  /**
   * Register a project from this computer with the server under the id it already has, with a fresh
   * key wrapped for this computer. Done already (a move cut off and started again) counts as done.
   */
  const adoptProject = async (id: string): Promise<void> => {
    if (projectKey(id)) return;
    const key = newProjectKey();
    const { keys } = keysFor(id, key, [sync.session!.memberId]);
    try {
      await serial(() => sync.request('POST', '/projects', { id, keys } satisfies CreateProjectBody));
    } catch (err) {
      if (!(err instanceof SyncHttpError && err.status === 409)) throw err;
      // Registered by this computer before the move was cut off (the answer never arrived, say): take
      // back the key it left with the server for itself, and carry on.
      const mine = (await sync.request<RemoteProject[]>('GET', '/projects')).find((r) => r.id === id);
      const k = mine?.key;
      if (
        k &&
        k.wrappedBy === sync.deviceId &&
        verify(sync.keys().signPublic, wrapSigningInput(id, sync.deviceId, k.wrapped), k.sig)
      ) {
        secrets.set(keyName(id), unwrapKey(k.wrapped, sync.keys(), wrapContext(id, sync.deviceId)).toString('base64'));
        db.keyFrom[id] = sync.deviceId;
        store.save();
        return;
      }
      throw new Error(
        'A project with this id is already in the team workspace. It may have been moved there from another computer.',
        { cause: err },
      );
    }
    secrets.set(keyName(id), key.toString('base64'));
    db.keyFrom[id] = sync.deviceId;
    store.save();
  };

  /** Set who is in a project, handing its key to the computers of anyone added. */
  const setMembers = async (projectId: string, memberIds: string[]): Promise<void> => {
    const key = projectKey(projectId);
    if (!key) throw new Error("This computer does not have the project's key yet, so it cannot share it.");
    const name = (id: string) => db.workspace.members.find((m) => m.id === id)?.name ?? id;
    const notJoined = memberIds.filter((id) => !db.devices.some((d) => d.memberId === id));
    if (notJoined.length > 0)
      throw new Error(
        `${notJoined.map(name).join(', ')} has not joined from a computer yet, so there is nothing to give the project key to. Add them once they have joined.`,
      );
    const { keys, unverified } = keysFor(projectId, key, memberIds);
    if (unverified.length > 0) {
      throw new Error(
        `Verify ${unverified.map(name).join(', ')}'s computer first: in Settings › Team, compare the code shown for their computer with the code they see on theirs.`,
      );
    }
    await serial(() =>
      sync.request('PUT', `/projects/${projectId}/members`, { memberIds, keys } satisfies ProjectMembersBody),
    );
  };

  /** Delete a shared project on the server, for every member, and forget its key and log copy here. */
  const deleteProject = async (projectId: string): Promise<void> => {
    try {
      await serial(() => sync.request('DELETE', `/projects/${projectId}`));
    } catch (err) {
      if (!(err instanceof SyncHttpError) || err.status !== 404) throw err;
      // A 404 with no reason of its own means the server has no such route: it predates deleting projects.
      if (err.bare) {
        throw new Error(
          'This workspace server cannot delete projects yet. Ask whoever runs it to update it to the latest version, then try again.',
          { cause: err },
        );
      }
      // Otherwise the server no longer has the project (or never had it), so there is nothing left to delete there.
    }
    forgetLocally(projectId);
  };

  /** This computer's key, log copy and unsent entries for a project. */
  const forgetLocally = (projectId: string): void => {
    replica.forget(projectId);
    delete db.keyFrom[projectId];
    secrets.delete(keyName(projectId));
  };

  const sharedChats = createSharedChats({ sync, store, projectKey, isVerified });

  /**
   * Pass the key of every shared session this computer holds one for to the writers' verified computers that lack
   * it: done at once when a computer or phone is verified, where otherwise it waits until the session next runs.
   */
  const handOverSessionKeys = async (): Promise<void> => {
    const me = sync.session?.memberId;
    const role = db.workspace.members.find((m) => m.id === me)?.role;
    if (!me || (role !== 'owner' && role !== 'reviewer')) return;
    for (const p of db.projects.filter((x) => x.memberIds.includes(me) && projectKey(x.id))) {
      const listed = await chats.listChats(p.id).catch(() => []);
      for (const c of listed.filter((x) => x.shared)) {
        try {
          const info = await sharedChats.read(c.id);
          if (info.canWrite) await sharedChats.shareKeyWithNewWriters(info);
        } catch (err) {
          console.warn(`[share] the key of session ${c.id} was not passed on`, err);
        }
      }
    }
  };

  return {
    mobile,
    handOverSessionKeys,
    publishLive: live.publishLive,
    syncListeners,
    setLiveHandler: live.setLiveHandler,
    setChatNoticeHandler: live.setChatNoticeHandler,
    setReadyHandler: live.setReadyHandler,
    setEventHooks: live.setEventHooks,
    noticesConnected: live.noticesConnected,
    sharedChats,
    workspaceProvider,
    isShared,
    refresh,
    computers,
    createProject,
    adoptProject,
    deleteProject,
    setMembers,
    enqueue: replica.enqueue,
    enqueuePast: replica.enqueuePast,
    flush: replica.flush,
    setBatchLimit: replica.setBatchLimit,
    log: replica.log,
    verifyReplicas: replica.verifyReplicas,
    verifyReplica: replica.verifyReplica,
    seenFrom: replica.seenFrom,
    queueChat: chats.queueChat,
    listChats: chats.listChats,
    getChat: chats.getChat,
    keptChats: chats.keptChats,
    chatChanged: chats.chatChanged,
    setChatSavedHandler: chats.setSavedHandler,
    /** Where the last refresh stopped, in words; empty when it finished. */
    lastStep: (): string => step,
    setVerified(deviceId: string, verified: boolean): void {
      const d = db.devices.find((x) => x.id === deviceId);
      if (!d) throw new Error('That computer is no longer registered.');
      if (verified) db.verified[deviceId] = codeOf(d);
      else delete db.verified[deviceId];
      store.save();
    },
    code: () => verificationCode(sync.keys().signPublic, sync.keys().dhPublic),
    pending: () => db.outbox.length,
  };
}

export type Share = ReturnType<typeof createShare>;
