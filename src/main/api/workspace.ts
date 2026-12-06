import { errorText } from '../../shared/text';
import type { MemberPatchBody } from '../../../server/protocol/wire.ts';
import {
  type Api,
  type AppState,
  type Member,
  type ModelProfile,
  type ProviderModels,
  WORKSPACE_PROFILE_ID,
} from '../../shared/types';
import { endpointOf, isPrivateAddress, missingKey, offeredModels } from '../../shared/providers';
import { FIELDS, type ReviewerProfile } from '../../shared/personas';
import { createModelProvider, describeModelError, isDroppedConnection, modelKeyName } from '../models';
import { chatModels, listAnthropicModelInfo, listModels } from '../models/openaiCompat';
import { OAUTH_REDIRECT_URI } from '../oauth';
import { newId, now, sha256Hex } from '../util';
import { type ApiContext } from './context';

/**
 * What to say when nothing answered at a model's address, as when Ollama or a server of your own is not running:
 * Node's own words are only "fetch failed". Null for any other failure.
 */
export function unreachableText(baseUrl: string | undefined, err: unknown): string | null {
  if (!baseUrl || !isDroppedConnection(err)) return null;
  return isPrivateAddress(baseUrl)
    ? `Nothing answered at ${baseUrl}. Check that the model server is running there (for Ollama, open the Ollama app or run “ollama serve”) and that the address and port are right.`
    : `Nothing answered at ${baseUrl}. Check the address and the network connection.`;
}

/** The workspace, its members and profiles, settings, and AI model connections. */
export function workspaceMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'secrets' | 'audit' | 'db' | 'state'> & {
    storage: Pick<ApiContext['storage'], 'builtInCloud'>;
    models: Pick<ApiContext['models'], 'learnVision' | 'learnWindow' | 'providerModels' | 'profileById'>;
    team: Pick<ApiContext['team'], 'sync' | 'remote' | 'share' | 'freshen'>;
    access: Pick<ApiContext['access'], 'me' | 'requireRole' | 'requireLocalAdmin' | 'canSee'>;
    speechWork: Pick<ApiContext['speechWork'], 'speechJobs'>;
  },
): Pick<
  Api,
  | 'getState'
  | 'updateWorkspace'
  | 'saveMember'
  | 'removeMember'
  | 'saveSettings'
  | 'saveModelProfile'
  | 'testModelProfile'
  | 'listEndpointModels'
  | 'removeModelProfile'
  | 'saveWorkspaceProvider'
  | 'removeWorkspaceProvider'
  | 'acceptProviderOffer'
  | 'declineProviderOffer'
  | 'setProfile'
  | 'setReviewer'
  | 'setTheme'
  | 'openDataFolder'
  | 'finishWelcome'
  | 'listProviderModels'
> {
  const { deps, store, secrets, audit, db } = ctx;
  const { sync, remote, share, freshen } = ctx.team;
  const { me, requireRole, requireLocalAdmin, canSee } = ctx.access;
  const { builtInCloud } = ctx.storage;
  const { learnVision, learnWindow, providerModels, profileById } = ctx.models;
  const { speechJobs } = ctx.speechWork;
  return {
    async getState(): Promise<AppState> {
      await freshen();
      const m = me();
      const workspaceSetup = remote() ? share.workspaceProvider.current()?.profile : undefined;
      return {
        workspace: db.workspace,
        workspaceProvider: remote() ? share.workspaceProvider.view() : { available: false, setup: null },
        settings: {
          ...db.settings,
          modelProfiles: [
            ...db.settings.modelProfiles.map((p) => ({ ...p, hasKey: secrets.has(modelKeyName(p.id)) })),
            // The workspace's setup, for owners and reviewers, offered beside their own profiles.
            ...(workspaceSetup
              ? [
                  {
                    id: WORKSPACE_PROFILE_ID,
                    ...workspaceSetup,
                    hasKey: secrets.has(modelKeyName(WORKSPACE_PROFILE_ID)),
                  },
                ]
              : []),
          ],
          cloud: {
            ...db.settings.cloud,
            box: { ...db.settings.cloud.box, hasSecret: secrets.has('cloud:box:clientSecret') },
          },
        },
        // Local folders belong to one project source each; the list of accounts shows cloud sign-ins only.
        connections: db.connections.filter((c) => c.provider !== 'local'),
        projects: db.projects.filter((p) => canSee(p, m)),
        oauthRedirectUri: OAUTH_REDIRECT_URI,
        builtInCloud: [
          ...(['dropbox', 'onedrive'] as const).filter((p) => Boolean(builtInCloud[p])),
          ...(builtInCloud.boxSignIn ? ['box' as const] : []),
        ],
        boxSignInHost: builtInCloud.boxSignIn ? new URL(builtInCloud.boxSignIn).host : null,
        dataDir: store.dataDir,
        speechJobs: [...speechJobs.values()].map((j) => ({ ...j, lines: [...j.lines] })),
        batchJobs: db.batchJobs
          .filter((j) => db.projects.some((p) => p.id === j.projectId && canSee(p, m)))
          .map((j) => ({ ...j })),
        ocrJobs: [...deps.evidence.ocrJobs.values(), ...deps.evidence.transcribeJobs.values()]
          .filter((j) => db.projects.some((p) => p.id === j.projectId && canSee(p, m)))
          .map((j) => ({ ...j })),
        sync: {
          signedIn: remote(),
          // Until the first fetch has finished, the status still says what it said before any: connecting.
          status: remote() && ctx.state.syncStatus === 'local' ? 'connecting' : ctx.state.syncStatus,
          message: ctx.state.syncMessage,
          pendingAuditEvents: db.outbox.length,
          notices: remote() && share.noticesConnected(),
          ...(remote() ? { server: sync.session!.serverUrl, team: sync.session!.team } : {}),
          deviceCode: share.code(),
        },
        demoDrive: Boolean(deps.demoDrive),
        firstRun: !db.settings.onboarded,
      };
    },

    async updateWorkspace(patch) {
      if (patch.name !== undefined) {
        requireRole('owner');
        db.workspace.name = patch.name;
      }
      if (patch.currentMemberId !== undefined) {
        if (remote()) throw new Error('You are connected to a workspace server; disconnect to use local profiles.');
        if (!db.workspace.members.some((x) => x.id === patch.currentMemberId))
          throw new Error('That person is no longer in this workspace.');
        const from = db.workspace.currentMemberId;
        db.workspace.currentMemberId = patch.currentMemberId;
        audit.append({
          actor: from,
          projectId: null,
          action: 'workspace.switch_profile',
          detail: { to: patch.currentMemberId },
        });
      }
      store.save();
    },

    async saveMember(input) {
      const actor = requireRole('owner');
      if (remote()) {
        if (!input.id) throw new Error('Invite people with an invite link.');
        await sync.request('PATCH', `/members/${input.id}`, {
          name: input.name,
          role: input.role,
        } satisfies MemberPatchBody);
        return;
      }
      if (input.id) {
        const m = db.workspace.members.find((x) => x.id === input.id);
        if (!m) throw new Error('That person is no longer in this workspace.');
        const owners = db.workspace.members.filter((x) => x.role === 'owner');
        if (m.role === 'owner' && input.role !== 'owner' && owners.length === 1) {
          throw new Error('A workspace needs at least one owner.');
        }
        Object.assign(m, { name: input.name, email: input.email, role: input.role });
        audit.append({
          actor: actor.id,
          projectId: null,
          action: 'member.update',
          detail: { memberId: m.id, role: m.role },
        });
      } else {
        const m: Member = { id: newId('mem'), name: input.name, email: input.email, role: input.role };
        db.workspace.members.push(m);
        audit.append({
          actor: actor.id,
          projectId: null,
          action: 'member.add',
          detail: { memberId: m.id, name: m.name, role: m.role },
        });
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
      const actor = requireLocalAdmin();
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
      if (patch.keepCopies !== undefined) db.settings.keepCopies = patch.keepCopies;
      store.save();
      audit.append({
        actor: actor.id,
        projectId: null,
        action: 'settings.update',
        detail: { sections: Object.keys(patch) },
      });
    },

    async saveModelProfile(input, apiKey) {
      const actor = requireLocalAdmin();
      if (input.id === WORKSPACE_PROFILE_ID)
        throw new Error("The workspace's AI provider setup is changed under Settings › AI models › Workspace setup.");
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
        zdrOnly: input.kind === 'openai-compatible' && input.zdrOnly ? true : undefined,
        contextWindow: input.contextWindow || undefined,
        compactPercent: input.compactPercent || undefined,
        skipReasoning: input.kind === 'openai-compatible' && input.skipReasoning ? true : undefined,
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
        actor: actor.id,
        projectId: null,
        action: 'model_profile.save',
        detail: { profileId: id, ...clean, endpoint: endpointOf(clean, 'default'), keyChanged: Boolean(apiKey) },
      });
      return id;
    },

    async testModelProfile(id) {
      const actor = requireRole('owner', 'reviewer');
      const profile = profileById(id);
      const started = Date.now();
      let result: { ok: boolean; message: string };
      try {
        const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
        const res = await provider.run({
          system: 'This is a connection test. Reply with the single word OK.',
          turns: [{ role: 'user', text: 'Reply with the single word OK.', by: actor.id, at: now() }],
          tools: [],
          signal: AbortSignal.timeout(45_000),
          onText: () => {},
        });
        result = { ok: true, message: res.servedModel };
      } catch (err) {
        result = { ok: false, message: unreachableText(profile.baseUrl, err) ?? errorText(err) };
      }
      const ms = Date.now() - started;
      audit.append({
        actor: actor.id,
        projectId: null,
        action: 'model_profile.test',
        detail: { profileId: id, model: profile.model, endpoint: endpointOf(profile, 'default'), ok: result.ok, ms },
      });
      return { ...result, ms };
    },

    async listEndpointModels(input) {
      requireLocalAdmin();
      const baseUrl = input.baseUrl.trim();
      if (input.kind === 'anthropic') {
        const key =
          input.apiKey?.trim() ||
          (input.profileId ? secrets.get(modelKeyName(input.profileId)) : null) ||
          process.env.ANTHROPIC_API_KEY;
        if (!key) throw new Error('Enter the API key first.');
        const info = await listAnthropicModelInfo(baseUrl || undefined, key);
        const chat = new Set(chatModels(info.map((m) => m.id)));
        return info.filter((m) => chat.has(m.id));
      }
      if (!/^https?:\/\//.test(baseUrl))
        throw new Error('Enter the base URL first, starting with https:// or http://.');
      const key = input.apiKey?.trim() || (input.profileId ? secrets.get(modelKeyName(input.profileId)) : null);
      try {
        return chatModels(await listModels(baseUrl, key)).map((id) => ({ id }));
      } catch (err) {
        const unreachable = unreachableText(baseUrl, err);
        if (unreachable) throw new Error(unreachable, { cause: err });
        throw err;
      }
    },

    async removeModelProfile(id) {
      const actor = requireLocalAdmin();
      if (id === WORKSPACE_PROFILE_ID)
        throw new Error("The workspace's AI provider setup is removed under Settings › AI models › Workspace setup.");
      db.settings.modelProfiles = db.settings.modelProfiles.filter((p) => p.id !== id);
      if (db.settings.defaultModelProfileId === id) {
        db.settings.defaultModelProfileId = db.settings.modelProfiles[0]?.id ?? null;
      }
      secrets.delete(modelKeyName(id));
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'model_profile.remove', detail: { profileId: id } });
    },

    // ---------- the workspace's AI provider setup (owners) ----------

    async saveWorkspaceProvider(input, apiKey) {
      if (!remote()) throw new Error('A workspace setup needs a workspace server. Join or create one first.');
      const actor = requireRole('owner');
      if (!share.workspaceProvider.view().available)
        throw new Error('A workspace setup is a CiteSeal Cloud feature. This workspace server does not offer it.');
      if (input.kind === 'openai-compatible' && !input.baseUrl?.trim())
        throw new Error('An OpenAI-compatible setup needs a base URL, for example https://host/v1.');
      const profile = {
        name: input.name.trim() || input.model.trim(),
        kind: input.kind,
        model: input.model.trim(),
        ...(input.baseUrl?.trim() ? { baseUrl: input.baseUrl.trim() } : {}),
        ...(input.kind === 'anthropic' && input.effort ? { effort: input.effort } : {}),
        dataPolicy: input.dataPolicy.trim(),
        ...(input.kind === 'openai-compatible' && input.zdrOnly ? { zdrOnly: true } : {}),
        ...(input.contextWindow ? { contextWindow: input.contextWindow } : {}),
        ...(input.compactPercent ? { compactPercent: input.compactPercent } : {}),
        ...(input.kind === 'openai-compatible' && input.skipReasoning ? { skipReasoning: true } : {}),
        ...(input.modelList ? { modelList: input.modelList } : {}),
        ...(input.modelAliases ? { modelAliases: input.modelAliases } : {}),
      };
      if (!profile.model) throw new Error('Enter a model id.');
      // What is recorded is the setup as it was kept: its model list and names tidied.
      const { profile: saved } = await share.workspaceProvider.save(
        profile,
        apiKey?.trim() ? apiKey.trim() : undefined,
      );
      audit.append({
        actor: actor.id,
        projectId: null,
        action: 'workspace_provider.save',
        detail: { ...saved, endpoint: endpointOf(saved, 'default'), keyChanged: Boolean(apiKey?.trim()) },
      });
    },

    async removeWorkspaceProvider() {
      if (!remote()) return;
      const actor = requireRole('owner');
      await share.workspaceProvider.remove();
      audit.append({ actor: actor.id, projectId: null, action: 'workspace_provider.remove', detail: {} });
    },

    async acceptProviderOffer(offerId) {
      if (!remote()) throw new Error('Offers come through a workspace server.');
      const actor = requireRole('owner');
      const offer = share.workspaceProvider.view().offer;
      const setup = await share.workspaceProvider.acceptOffer(offerId);
      audit.append({
        actor: actor.id,
        projectId: null,
        action: 'workspace_provider.accept_offer',
        detail: {
          offerId,
          offeredBy: offer?.createdBy ?? '',
          offeredAt: offer?.createdAt ?? '',
          ...setup.profile,
          endpoint: endpointOf(setup.profile, 'default'),
        },
      });
    },

    async declineProviderOffer(offerId) {
      if (!remote()) return;
      const actor = requireRole('owner');
      await share.workspaceProvider.declineOffer(offerId);
      audit.append({
        actor: actor.id,
        projectId: null,
        action: 'workspace_provider.decline_offer',
        detail: { offerId },
      });
    },

    async setProfile(profile) {
      const m = me();
      const name = profile.name.trim();
      const email = profile.email.trim();
      if (!name) throw new Error('Enter your name.');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        throw new Error('That does not look like an email address.');
      // On a team server the name belongs to the server's list; this computer's own profile is what changes here.
      if (remote()) return;
      Object.assign(m, { name, email });
      store.save();
      audit.append({ actor: m.id, projectId: null, action: 'member.update', detail: { memberId: m.id, self: true } });
    },

    async setTheme(theme) {
      me();
      db.settings.theme = theme === 'system' ? undefined : theme;
      store.save();
      deps.setTheme?.(theme);
    },

    async openDataFolder() {
      me();
      deps.openFolder?.(store.dataDir);
    },

    async setReviewer(input) {
      me();
      const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
      const field = FIELDS.find((f) => f.id === input.field);
      const reviewer: ReviewerProfile = {
        ...(text(input.company, 200) ? { company: text(input.company, 200) } : {}),
        ...(field ? { field: field.id } : {}),
        ...(field?.id === 'other' && text(input.fieldOther, 200) ? { fieldOther: text(input.fieldOther, 200) } : {}),
        ...(field ? { uses: (input.uses ?? []).filter((u) => field.uses.some((x) => x.id === u)) } : {}),
        ...(text(input.purpose, 2000) ? { purpose: text(input.purpose, 2000) } : {}),
      };
      db.settings.reviewer = reviewer;
      store.save();
      // What the assistant is told about the reviewer changes how it reviews, so the change is on record.
      audit.append({
        actor: me().id,
        projectId: null,
        action: 'settings.reviewer',
        detail: {
          field: reviewer.field ?? null,
          uses: reviewer.uses ?? [],
          purposeSha256: reviewer.purpose ? sha256Hex(reviewer.purpose) : null,
        },
      });
    },

    async finishWelcome() {
      db.settings.onboarded = true;
      store.save();
    },

    async listProviderModels() {
      me();
      // The workspace's setup offers its own model and those its model list names; its provider's list is asked
      // for only when the setup offers everything but the models it removes.
      const workspaceSetup = remote() ? share.workspaceProvider.current()?.profile : undefined;
      const profiles: ModelProfile[] = [
        ...db.settings.modelProfiles,
        ...(workspaceSetup ? [{ id: WORKSPACE_PROFILE_ID, ...workspaceSetup }] : []),
      ];
      return Promise.all(
        profiles.map(async (p) => {
          if (p.id === WORKSPACE_PROFILE_ID && p.modelList?.mode !== 'removed')
            return { profileId: p.id, models: offeredModels(p, []) };
          const cacheKey = `${p.baseUrl}|${p.model}|${JSON.stringify(p.modelList ?? null)}`;
          const cached = providerModels.get(p.id);
          if (cached && cached.key === cacheKey && Date.now() - cached.at < 10 * 60_000) return cached.value;
          let value: ProviderModels;
          try {
            const key =
              secrets.get(modelKeyName(p.id)) ??
              (p.kind === 'anthropic' ? (process.env.ANTHROPIC_API_KEY ?? null) : null);
            let ids: string[] = [];
            // A provider that does not answer must not keep the model menu waiting: it then offers the profile's own model.
            const soon = <T>(work: Promise<T>): Promise<T> =>
              Promise.race([
                work,
                new Promise<T>((_r, reject) =>
                  setTimeout(() => reject(new Error('The provider did not answer in time.')), 15_000),
                ),
              ]);
            if (p.kind === 'anthropic') {
              const info = key ? await soon(listAnthropicModelInfo(p.baseUrl, key)) : [];
              for (const m of info) if (m.window) learnWindow({ ...p, model: m.id }, m.window);
              ids = info.map((m) => m.id);
              store.save();
            } else if (p.baseUrl && !missingKey({ ...p, hasKey: Boolean(key) })) {
              ids = await soon(
                listModels(p.baseUrl, key, fetch, {
                  vision: (model, sees) => learnVision({ ...p, model }, sees, false),
                  window: (model, tokens) => learnWindow({ ...p, model }, tokens),
                }),
              );
              store.save();
            }
            // The model the profile was set up with is always offered, and first, even if the provider's list leaves it out.
            value = { profileId: p.id, models: offeredModels(p, chatModels(ids)) };
          } catch (err) {
            value = { profileId: p.id, models: [p.model], error: describeModelError(err) };
          }
          // A failure is tried again on the next look; a good list is kept for a while.
          if (!value.error) providerModels.set(p.id, { key: cacheKey, at: Date.now(), value });
          return value;
        }),
      );
    },
  };
}
