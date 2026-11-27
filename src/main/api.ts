import fs from 'node:fs';
import type {
  AgentEvent, Api, AppState, AuditEntry, AuditVerification, ChatMeta, Connection, Member, ModelProfile, Project,
  Role, SyncState,
} from '../shared/types';
import { CLOUD_LABEL } from '../shared/types';
import { runAgentTurn } from './agent/loop';
import { createTools } from './agent/tools';
import type { AuditLog } from './audit';
import { type Connector, createConnector } from './connectors';
import type { EvidenceStore } from './evidence';
import { createModelProvider, describeModelError, modelKeyName } from './models';
import { authorize, endpointsFor, OAUTH_REDIRECT_URI, TokenManager } from './oauth';
import type { SecretStore } from './secrets';
import type { Store } from './store';
import { type RemoteProject, SyncClient, SyncOfflineError } from './sync';
import { newId, now } from './util';

export interface ApiDeps {
  store: Store;
  secrets: SecretStore;
  audit: AuditLog;
  evidence: EvidenceStore;
  openUrl(url: string): Promise<void>;
  emit(event: AgentEvent): void;
  /** Ask the user where to save; null when cancelled. */
  chooseSavePath(defaultName: string): Promise<string | null>;
  /** Injected in tests; defaults to a client for the server named in settings. */
  sync?: SyncClient;
}

const tokenKey = (connectionId: string) => `cloud:${connectionId}:tokens`;

export function createApi(deps: ApiDeps): Api {
  const { store, secrets, audit, evidence } = deps;
  const db = store.db;
  const tokenManagers = new Map<string, TokenManager>();
  const runs = new Map<string, AbortController>();

  // ---------- workspace server ----------
  // When signed in, the server owns members, projects and sources. They are mirrored into the
  // local store so the rest of the app (permission checks, the agent loop) reads them the same
  // way in both modes; every change goes to the server first and the mirror is then refreshed.
  const sync = deps.sync ?? new SyncClient(store, secrets);
  let syncStatus: SyncState['status'] = 'local';
  let syncMessage: string | undefined;
  audit.onAppend = (entry) => sync.enqueue(entry);
  const remote = () => sync.signedIn;

  /** Each reviewer opens a shared source with their own account for that provider. */
  const resolveConnection = (sourceId: string, provider: Project['sources'][number]['provider']): string => {
    const chosen = db.sourceConnections[sourceId];
    if (chosen && db.connections.some((c) => c.id === chosen)) return chosen;
    return db.connections.find((c) => c.provider === provider)?.id ?? '';
  };
  const toLocalProject = (p: RemoteProject): Project => ({
    ...p,
    sources: p.sources.map((s) => ({ ...s, connectionId: resolveConnection(s.id, s.provider) })),
  });
  const applySnapshot = (snap: Awaited<ReturnType<SyncClient['pull']>>) => {
    db.workspace.members = snap.members;
    db.workspace.currentMemberId = snap.me.id;
    db.projects = snap.projects.map(toLocalProject);
    store.save();
    syncStatus = 'online';
    syncMessage = undefined;
  };
  const refreshMirror = async (): Promise<void> => {
    if (!remote()) {
      syncStatus = 'local';
      syncMessage = undefined;
      return;
    }
    try {
      applySnapshot(await sync.pull());
      void sync.flush();
    } catch (err) {
      // Keep showing the last copy fetched; changes will be refused until the server answers again.
      syncStatus = err instanceof SyncOfflineError ? 'offline' : 'error';
      syncMessage = (err as Error).message;
    }
  };

  const me = (): Member => {
    const m = db.workspace.members.find((x) => x.id === db.workspace.currentMemberId);
    if (!m) throw new Error('The active profile no longer exists. Pick another in the sidebar.');
    return m;
  };
  const requireRole = (...roles: Role[]) => {
    const m = me();
    if (!roles.includes(m.role)) throw new Error(`This needs the ${roles.join(' or ')} role; you are a ${m.role}.`);
    return m;
  };
  const canSee = (p: Project, m: Member) => m.role === 'owner' || p.memberIds.includes(m.id);
  const projectFor = (id: string, write: boolean): { project: Project; member: Member } => {
    const member = write ? requireRole('owner', 'reviewer') : me();
    const project = store.project(id);
    if (!canSee(project, member)) throw new Error('You are not a member of this project.');
    return { project, member };
  };

  const connectorFor = (connectionId: string): Connector => {
    const conn = db.connections.find((c) => c.id === connectionId);
    if (!conn) {
      throw new Error(connectionId === ''
        ? 'Connect your own account for this source\'s cloud provider in Settings to open it.'
        : 'This cloud connection was removed. Reconnect it in Settings.');
    }
    let tm = tokenManagers.get(conn.id);
    if (!tm) {
      tm = new TokenManager(tokenKey(conn.id), secrets, () => endpointsFor(conn.provider, db.settings.cloud, secrets));
      tokenManagers.set(conn.id, tm);
    }
    return createConnector(conn.provider, tm.getToken);
  };

  const profileById = (id: string): ModelProfile => {
    const p = db.settings.modelProfiles.find((x) => x.id === id);
    if (!p) throw new Error('The AI model profile this chat used was removed. Start a new chat.');
    return p;
  };

  const api: Api = {
    async getState(): Promise<AppState> {
      await refreshMirror();
      const m = me();
      return {
        workspace: db.workspace,
        settings: {
          ...db.settings,
          modelProfiles: db.settings.modelProfiles.map((p) => ({ ...p, hasKey: secrets.has(modelKeyName(p.id)) })),
          cloud: { ...db.settings.cloud, box: { ...db.settings.cloud.box, hasSecret: secrets.has('cloud:box:clientSecret') } },
        },
        connections: db.connections,
        projects: db.projects.filter((p) => canSee(p, m)),
        oauthRedirectUri: OAUTH_REDIRECT_URI,
        dataDir: store.dataDir,
        sync: { signedIn: remote(), status: syncStatus, message: syncMessage, pendingAuditEvents: db.outbox.length },
      };
    },

    async updateWorkspace(patch) {
      if (patch.name !== undefined) {
        requireRole('owner');
        db.workspace.name = patch.name;
      }
      if (patch.currentMemberId !== undefined) {
        if (remote()) throw new Error('You are signed in to a workspace server; sign out to use local profiles.');
        if (!db.workspace.members.some((x) => x.id === patch.currentMemberId)) throw new Error('Unknown member.');
        const from = db.workspace.currentMemberId;
        db.workspace.currentMemberId = patch.currentMemberId;
        audit.append({ actor: from, projectId: null, action: 'workspace.switch_profile', detail: { to: patch.currentMemberId } });
      }
      store.save();
    },

    async saveMember(input) {
      const actor = requireRole('owner');
      if (remote()) {
        if (input.id) await sync.request('PATCH', `/members/${input.id}`, { name: input.name, role: input.role });
        else await sync.request('POST', '/members', { email: input.email, name: input.name, role: input.role });
        return;
      }
      if (input.id) {
        const m = db.workspace.members.find((x) => x.id === input.id);
        if (!m) throw new Error('Unknown member.');
        const owners = db.workspace.members.filter((x) => x.role === 'owner');
        if (m.role === 'owner' && input.role !== 'owner' && owners.length === 1) {
          throw new Error('A workspace needs at least one owner.');
        }
        Object.assign(m, { name: input.name, email: input.email, role: input.role });
        audit.append({ actor: actor.id, projectId: null, action: 'member.update', detail: { memberId: m.id, role: m.role } });
      } else {
        const m: Member = { id: newId('mem'), name: input.name, email: input.email, role: input.role };
        db.workspace.members.push(m);
        audit.append({ actor: actor.id, projectId: null, action: 'member.add', detail: { memberId: m.id, name: m.name, role: m.role } });
      }
      store.save();
    },

    async removeMember(id) {
      const actor = requireRole('owner');
      if (remote()) {
        await sync.request('DELETE', `/members/${id}`);
        return;
      }
      if (id === actor.id) throw new Error('Switch to another owner profile before removing this one.');
      db.workspace.members = db.workspace.members.filter((x) => x.id !== id);
      for (const p of db.projects) p.memberIds = p.memberIds.filter((x) => x !== id);
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'member.remove', detail: { memberId: id } });
    },

    async saveSettings(patch) {
      const actor = requireRole('owner');
      if (patch.cloud?.dropbox) db.settings.cloud.dropbox = { clientId: patch.cloud.dropbox.clientId.trim() };
      if (patch.cloud?.onedrive) {
        db.settings.cloud.onedrive = {
          clientId: patch.cloud.onedrive.clientId.trim(),
          tenant: patch.cloud.onedrive.tenant.trim() || 'common',
        };
      }
      if (patch.cloud?.box) {
        db.settings.cloud.box = { clientId: patch.cloud.box.clientId.trim() };
        if (patch.cloud.box.clientSecret) secrets.set('cloud:box:clientSecret', patch.cloud.box.clientSecret.trim());
      }
      if (patch.defaultModelProfileId !== undefined) db.settings.defaultModelProfileId = patch.defaultModelProfileId;
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'settings.update', detail: { sections: Object.keys(patch) } });
    },

    async saveModelProfile(input, apiKey) {
      const actor = requireRole('owner');
      if (input.kind === 'openai-compatible' && !input.baseUrl?.trim()) {
        throw new Error('An OpenAI-compatible profile needs a base URL, for example https://host/v1.');
      }
      const clean = {
        name: input.name.trim() || input.model,
        kind: input.kind,
        model: input.model.trim(),
        baseUrl: input.baseUrl?.trim() || undefined,
        effort: input.kind === 'anthropic' ? input.effort : undefined,
        dataPolicy: input.dataPolicy.trim(),
      };
      if (!clean.model) throw new Error('Enter a model id.');
      let id = input.id;
      if (id) {
        Object.assign(profileById(id), clean);
      } else {
        id = newId('model');
        db.settings.modelProfiles.push({ id, ...clean });
        db.settings.defaultModelProfileId ??= id;
      }
      if (apiKey) secrets.set(modelKeyName(id), apiKey.trim());
      store.save();
      audit.append({
        actor: actor.id, projectId: null, action: 'model_profile.save',
        detail: { profileId: id, ...clean, endpoint: clean.baseUrl ?? 'default', keyChanged: Boolean(apiKey) },
      });
    },

    async removeModelProfile(id) {
      const actor = requireRole('owner');
      db.settings.modelProfiles = db.settings.modelProfiles.filter((p) => p.id !== id);
      if (db.settings.defaultModelProfileId === id) {
        db.settings.defaultModelProfileId = db.settings.modelProfiles[0]?.id ?? null;
      }
      secrets.delete(modelKeyName(id));
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'model_profile.remove', detail: { profileId: id } });
    },

    async saveSyncConfig(config) {
      if (remote()) throw new Error('Sign out of the workspace server before changing its settings.');
      requireRole('owner');
      const serverUrl = config.serverUrl.trim().replace(/\/+$/, '');
      const issuer = config.issuer.trim().replace(/\/+$/, '');
      for (const [label, value] of [['Server URL', serverUrl], ['Issuer', issuer]] as const) {
        if (value && !/^https?:\/\//.test(value)) throw new Error(`${label} must start with https:// (or http:// for a local test server).`);
      }
      db.settings.sync = { serverUrl, issuer, clientId: config.clientId.trim() };
      store.save();
    },

    async syncSignIn() {
      if (remote()) return;
      await sync.signIn(deps.openUrl);
      let snapshot;
      try {
        snapshot = await sync.pull();
      } catch (err) {
        // Signed in at the identity provider but not accepted by the server (not invited, wrong
        // client ID, server down): stay in local mode so nothing is half-switched.
        sync.signOut();
        throw err;
      }
      // Set the local workspace aside untouched; signing out brings it back.
      db.localBackup ??= structuredClone({ workspace: db.workspace, projects: db.projects });
      applySnapshot(snapshot);
      audit.append({ actor: snapshot.me.id, projectId: null, action: 'app.sign_in', detail: { server: sync.config.serverUrl, issuer: sync.config.issuer } });
    },

    async syncSignOut() {
      if (!remote()) return;
      audit.append({ actor: me().id, projectId: null, action: 'app.sign_out', detail: { server: sync.config.serverUrl } });
      await sync.flush();
      sync.signOut();
      if (db.localBackup) {
        db.workspace = db.localBackup.workspace;
        db.projects = db.localBackup.projects;
        db.localBackup = null;
      }
      store.save();
      syncStatus = 'local';
      syncMessage = undefined;
    },

    async connectCloud(provider) {
      const actor = requireRole('owner', 'reviewer');
      const tokens = await authorize(endpointsFor(provider, db.settings.cloud, secrets), deps.openUrl);
      const conn: Connection = { id: newId('conn'), provider, label: CLOUD_LABEL[provider], addedBy: actor.id, addedAt: now() };
      TokenManager.save(secrets, tokenKey(conn.id), tokens);
      db.connections.push(conn);
      try {
        conn.label = await connectorFor(conn.id).account();
      } catch {
        // The label is cosmetic; the connection itself is usable.
      }
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'connection.add', detail: { connectionId: conn.id, provider, account: conn.label } });
      return conn;
    },

    async removeConnection(id) {
      const actor = requireRole('owner');
      if (db.projects.some((p) => p.sources.some((s) => s.connectionId === id))) {
        throw new Error('This connection is used by a project source. Remove the source first.');
      }
      db.connections = db.connections.filter((c) => c.id !== id);
      secrets.delete(tokenKey(id));
      tokenManagers.delete(id);
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'connection.remove', detail: { connectionId: id } });
    },

    async listCloudFolder(connectionId, folderRef, cursor) {
      requireRole('owner', 'reviewer');
      const connector = connectorFor(connectionId);
      const folder = folderRef ? await connector.stat(folderRef) : null;
      return connector.list(folder, cursor);
    },

    async createProject(input) {
      const actor = requireRole('owner', 'reviewer');
      if (remote()) {
        const created = await sync.request<RemoteProject>('POST', '/projects', { name: input.name.trim() || 'Untitled project', description: input.description });
        await refreshMirror();
        return toLocalProject(created);
      }
      const project: Project = {
        id: newId('proj'), name: input.name.trim() || 'Untitled project', description: input.description.trim(),
        createdAt: now(), createdBy: actor.id, memberIds: [actor.id], sources: [],
      };
      db.projects.push(project);
      store.save();
      audit.append({ actor: actor.id, projectId: project.id, action: 'project.create', detail: { name: project.name } });
      return project;
    },

    async updateProject(id, patch) {
      const { project, member } = projectFor(id, true);
      if (remote()) {
        if (patch.memberIds !== undefined) requireRole('owner');
        if (patch.name !== undefined || patch.description !== undefined) {
          await sync.request('PATCH', `/projects/${id}`, { name: patch.name?.trim() || undefined, description: patch.description });
        }
        if (patch.memberIds !== undefined) await sync.request('PUT', `/projects/${id}/members`, { memberIds: patch.memberIds });
        return;
      }
      if (patch.name !== undefined) project.name = patch.name.trim() || project.name;
      if (patch.description !== undefined) project.description = patch.description.trim();
      if (patch.memberIds !== undefined) {
        requireRole('owner');
        project.memberIds = patch.memberIds;
      }
      store.save();
      audit.append({ actor: member.id, projectId: id, action: 'project.update', detail: { ...patch } });
    },

    async addSource(projectId, connectionId, root) {
      const { project, member } = projectFor(projectId, true);
      const conn = db.connections.find((c) => c.id === connectionId);
      if (!conn) throw new Error('Unknown connection.');
      // Re-stat the chosen folder so the stored scope comes from the provider, not from the renderer.
      const verifiedRoot = root ? await connectorFor(connectionId).stat(root.ref) : null;
      if (verifiedRoot && verifiedRoot.kind !== 'folder') throw new Error('A source must be a folder.');
      if (remote()) {
        const before = new Set(project.sources.map((s) => s.id));
        const updated = await sync.request<RemoteProject>('POST', `/projects/${projectId}/sources`, { provider: conn.provider, root: verifiedRoot });
        // Remember that this user opens the new source with the account they just browsed.
        for (const s of updated.sources) if (!before.has(s.id)) db.sourceConnections[s.id] = connectionId;
        store.save();
        return;
      }
      const source = {
        id: newId('src'), connectionId, provider: conn.provider, root: verifiedRoot, addedBy: member.id, addedAt: now(),
      };
      project.sources.push(source);
      store.save();
      audit.append({
        actor: member.id, projectId, action: 'source.add',
        detail: { sourceId: source.id, provider: conn.provider, account: conn.label, root: verifiedRoot?.path ?? '/' },
      });
    },

    async removeSource(projectId, sourceId) {
      const { project, member } = projectFor(projectId, true);
      if (remote()) {
        await sync.request('DELETE', `/projects/${projectId}/sources/${sourceId}`);
        return;
      }
      project.sources = project.sources.filter((s) => s.id !== sourceId);
      store.save();
      audit.append({ actor: member.id, projectId, action: 'source.remove', detail: { sourceId } });
    },

    async listChats(projectId) {
      projectFor(projectId, false);
      return db.chats.filter((c) => c.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async createChat(projectId, modelProfileId) {
      const { member } = projectFor(projectId, true);
      const profile = profileById(modelProfileId);
      const chat: ChatMeta = {
        id: newId('chat'), projectId, title: 'New review', createdAt: now(), createdBy: member.id, modelProfileId,
      };
      db.chats.push(chat);
      store.save();
      audit.append({
        actor: member.id, projectId, action: 'chat.create',
        detail: { chatId: chat.id, profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'default' },
      });
      return chat;
    },

    async getChat(chatId) {
      const chat = store.loadChat(chatId);
      projectFor(chat.projectId, false);
      // Provider-native content can be large and is of no use to the renderer.
      return { ...chat, turns: chat.turns.map((t) => (t.role === 'assistant' ? { ...t, raw: undefined } : t)) };
    },

    async sendMessage(chatId, text) {
      const chat = store.loadChat(chatId);
      const { project, member } = projectFor(chat.projectId, true);
      if (runs.has(chatId)) throw new Error('This chat is already running.');
      if (project.sources.length === 0) throw new Error('Add a cloud folder under Sources before starting a review.');
      const profile = profileById(chat.modelProfileId);
      const provider = createModelProvider(profile, secrets);
      const controller = new AbortController();
      runs.set(chatId, controller);
      const tools = createTools({
        project, chatId, memberId: member.id, modelLabel: `${profile.name} / ${profile.model}`,
        store, evidence, audit, connectorFor,
      });
      // Runs in the background; progress reaches the renderer as events.
      void runAgentTurn({
        chat, project, profile, provider, tools, userText: text, memberId: member.id,
        store, audit, signal: controller.signal, emit: deps.emit,
      })
        .then(() => deps.emit({ chatId, type: 'done' }))
        .catch((err: unknown) => {
          if (controller.signal.aborted) {
            deps.emit({ chatId, type: 'done' });
            return;
          }
          const message = describeModelError(err);
          audit.append({ actor: `agent:${member.id}`, projectId: project.id, action: 'model.error', detail: { chatId, message } });
          deps.emit({ chatId, type: 'error', message });
        })
        .finally(() => runs.delete(chatId));
    },

    async cancelRun(chatId) {
      const run = runs.get(chatId);
      if (!run) return;
      run.abort();
      audit.append({ actor: me().id, projectId: store.chatMeta(chatId).projectId, action: 'chat.cancel', detail: { chatId } });
    },

    async listFindings(projectId) {
      projectFor(projectId, false);
      return db.findings.filter((f) => f.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async setFindingStatus(findingId, status) {
      const finding = db.findings.find((f) => f.id === findingId);
      if (!finding) throw new Error('Finding not found.');
      const { member } = projectFor(finding.projectId, true);
      finding.status = status;
      finding.reviewedBy = status === 'proposed' ? null : member.id;
      finding.reviewedAt = status === 'proposed' ? null : now();
      store.save();
      audit.append({ actor: member.id, projectId: finding.projectId, action: 'finding.review', detail: { findingId, status } });
    },

    async listEvidence(projectId) {
      projectFor(projectId, false);
      return db.evidence.filter((e) => e.projectId === projectId).sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt));
    },

    async verifyEvidence(projectId) {
      const { member } = projectFor(projectId, false);
      const result = evidence.verifyAll(projectId);
      audit.append({ actor: member.id, projectId, action: 'evidence.verify', detail: { ...result } });
      return result;
    },

    async listAudit(projectId, limit) {
      if (projectId) projectFor(projectId, false);
      else requireRole('owner');
      if (remote()) {
        const scope = projectId ? `&projectId=${encodeURIComponent(projectId)}` : '';
        return sync.request<AuditEntry[]>('GET', `/audit?order=desc&limit=${Math.min(limit, 1000)}${scope}`);
      }
      return audit.list(projectId, limit);
    },

    async verifyAudit() {
      me();
      if (remote()) return sync.request<AuditVerification>('GET', '/audit/verify');
      return audit.verify();
    },

    async exportProject(projectId) {
      const { project, member } = projectFor(projectId, false);
      const file = await deps.chooseSavePath(`${project.name.replace(/[^\w.-]+/g, '_')}-review-export.json`);
      if (!file) return null;
      const memberName = (id: string | null) => db.workspace.members.find((m) => m.id === id)?.name ?? id;
      const bundle = {
        exportedAt: now(),
        exportedBy: member.name,
        workspace: db.workspace.name,
        project,
        findings: db.findings
          .filter((f) => f.projectId === projectId)
          .map((f) => ({ ...f, reviewedByName: memberName(f.reviewedBy) })),
        evidence: db.evidence.filter((e) => e.projectId === projectId),
        // Whole-chain result; the entries below are this project's subset of that chain.
        auditChainVerification: audit.verify(),
        audit: audit.readAll().filter((e) => e.projectId === projectId),
      };
      fs.writeFileSync(file, JSON.stringify(bundle, null, 2));
      audit.append({ actor: member.id, projectId, action: 'project.export', detail: { findings: bundle.findings.length, evidence: bundle.evidence.length } });
      return file;
    },
  };
  return api;
}
