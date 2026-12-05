import crypto from 'node:crypto';
import type { ProviderConfigBody, ProviderKeysBody, RemoteProvider } from '../../server/protocol/wire.ts';
import { MODEL_LIST_MAX } from '../shared/providers';
import type { ModelList, ModelProfile, WorkspaceProviderState } from '../shared/types';
import {
  decrypt,
  encrypt,
  providerKeyScope,
  providerOfferContext,
  sign,
  unwrapKey,
  verify,
  wrapKey,
  wrapSigningInput,
} from './e2e';
import type { Store } from './store';
import { SyncHttpError, type SyncClient } from './sync';

/**
 * The workspace's AI provider setup: one model connection (provider, model, address, API key) that
 * the workspace's owners and reviewers use, kept on the workspace server.
 *
 * - The setup is encrypted with a key of its own, wrapped only for owners' and reviewers' computers,
 *   as a shared session's settings are. Viewers never get it.
 * - Only an owner's computer makes a new key, and every setup stored with one is encrypted on that
 *   computer. A reviewer's app only passes the current key on to writers' computers that lack it.
 * - A key is taken only from a copy wrapped and signed by a computer this one has verified.
 * - An offer from CiteSeal staff is never run as it is. An owner who accepts it has their app open
 *   it, make a new workspace key, and store the setup again under that key; from then on it is the
 *   owner's computer that vouches for it. Otherwise whoever ran the server could point every
 *   team's assistant at an address of their choosing.
 * - A new CiteSeal Cloud workspace may come with a setup. Its key is not wrapped for any computer
 *   (the first owner has none yet) but travels in the owner's invite link, after the token, and
 *   never reaches the server. Having joined with that link, the owner's app takes the setup in
 *   without asking, as it would accept an offer: whoever sent the link vouches for it as they
 *   vouch for the invite itself.
 *
 * The setup is held in memory only; it is read again from the server at every refresh. Only CiteSeal
 * Cloud serves it (the routes and tables are CiteSeal Cloud's); with a server a team runs itself,
 * GET /provider is a 404 and nothing is shown.
 */

/** What a workspace setup holds: the fields of a shared session's settings that make the model connection. */
export interface ProviderSetup {
  v: 1;
  profile: Omit<ModelProfile, 'id' | 'hasKey'>;
  apiKey: string | null;
}

const keyContext = (teamId: string, deviceId: string) => `wrap|${providerKeyScope(teamId)}|${deviceId}`;
const configContext = (teamId: string, epoch: number) => `provider-config|${teamId}|${epoch}`;

const isStale = (err: unknown) => err instanceof SyncHttpError && (err.code === 'stale_key' || err.status === 409);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A setup's model list as it is kept: ids trimmed, once each. Null when it is not a model list. */
function cleanModelList(v: unknown): ModelList | null {
  if (!isRecord(v) || (v.mode !== 'allowed' && v.mode !== 'removed') || !Array.isArray(v.models)) return null;
  if (v.models.length > MODEL_LIST_MAX || v.models.some((m) => typeof m !== 'string')) return null;
  const models = [...new Set((v.models as string[]).map((m) => m.trim()).filter(Boolean))];
  return { mode: v.mode, models };
}

/** A setup's names for models as they are kept: trimmed, without the empty ones. Null when they are not that. */
function cleanAliases(v: unknown): Record<string, string> | null {
  if (!isRecord(v)) return null;
  const entries = Object.entries(v);
  if (entries.length > MODEL_LIST_MAX || entries.some(([, name]) => typeof name !== 'string')) return null;
  return Object.fromEntries(
    (entries as [string, string][]).map(([m, name]) => [m.trim(), name.trim()]).filter(([m, name]) => m && name),
  );
}

/** The setup, if what was decrypted has its shape. Anything else is refused rather than half used. */
export function parseSetup(json: string): ProviderSetup {
  const raw = JSON.parse(json) as Partial<ProviderSetup> | null;
  const p = raw?.profile as Partial<ModelProfile> | undefined;
  const str = (v: unknown) => typeof v === 'string';
  if (
    !raw ||
    raw.v !== 1 ||
    !p ||
    !str(p.name) ||
    (p.kind !== 'anthropic' && p.kind !== 'openai-compatible') ||
    !str(p.model) ||
    !p.model ||
    !str(p.dataPolicy) ||
    (p.baseUrl !== undefined && !str(p.baseUrl)) ||
    (p.kind === 'openai-compatible' && !p.baseUrl) ||
    (raw.apiKey !== null && !str(raw.apiKey))
  )
    throw new Error('The setup is not in a form this app knows.');
  const modelList = p.modelList === undefined ? undefined : cleanModelList(p.modelList);
  const modelAliases = p.modelAliases === undefined ? undefined : cleanAliases(p.modelAliases);
  if (modelList === null || modelAliases === null) throw new Error('The setup is not in a form this app knows.');
  const profile: ProviderSetup['profile'] = {
    name: p.name!,
    kind: p.kind,
    model: p.model!,
    dataPolicy: p.dataPolicy!,
    ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}),
    ...(p.effort ? { effort: p.effort } : {}),
    ...(p.zdrOnly ? { zdrOnly: true } : {}),
    ...(typeof p.contextWindow === 'number' ? { contextWindow: p.contextWindow } : {}),
    ...(typeof p.compactPercent === 'number' ? { compactPercent: p.compactPercent } : {}),
    ...(p.skipReasoning ? { skipReasoning: true } : {}),
    // An empty list of allowed models is the same as none: only the setup's own model is offered.
    ...(modelList && (modelList.mode === 'removed' || modelList.models.length > 0) ? { modelList } : {}),
    ...(modelAliases && Object.keys(modelAliases).length > 0 ? { modelAliases } : {}),
  };
  return { v: 1, profile, apiKey: raw.apiKey ?? null };
}

export function createWorkspaceProvider(deps: {
  sync: SyncClient;
  store: Store;
  isVerified(device: { id: string; signPub: string; dhPub: string }): boolean;
  /** Called once an invite link's setup has been taken in, for the audit log. */
  onInviteSetup?(offer: { id: string; createdBy: string; createdAt: string }, setup: ProviderSetup): void;
}) {
  const { sync, store } = deps;
  const db = store.db;
  let info: RemoteProvider | null = null;
  let setup: ProviderSetup | null = null;
  let error: string | undefined;
  let offerSetup: ProviderSetup | null = null;
  let offerError: string | undefined;
  let held: { epoch: number; key: Buffer } | null = null;
  /** Whether the server offers workspace setups at all: CiteSeal Cloud does, a server run by the team itself does not. */
  let supported = false;

  const myRole = () => db.workspace.members.find((m) => m.id === sync.session?.memberId)?.role;
  const isWriterRole = (r: string | undefined) => r === 'owner' || r === 'reviewer';

  /** Owners' and reviewers' computers that this computer has verified (this one included). */
  const writerDevices = () => {
    const writers = new Set(db.workspace.members.filter((m) => isWriterRole(m.role)).map((m) => m.id));
    return db.devices.filter((d) => writers.has(d.memberId) && deps.isVerified(d));
  };
  const wrapFor = (teamId: string, key: Buffer, device: { id: string; dhPub: string }) => {
    const wrapped = wrapKey(key, device.dhPub, keyContext(teamId, device.id));
    return {
      deviceId: device.id,
      wrapped,
      sig: sign(sync.keys(), wrapSigningInput(providerKeyScope(teamId), device.id, wrapped)),
    };
  };

  /** The current key, from the copy wrapped for this computer by a verified writer's computer. */
  const keyOf = (r: RemoteProvider): Buffer | null => {
    if (held && held.epoch === r.keyEpoch) return held.key;
    if (!r.key) return null;
    const by = db.devices.find((d) => d.id === r.key!.wrappedBy);
    const byWriter = by && isWriterRole(db.workspace.members.find((m) => m.id === by.memberId)?.role);
    if (
      !by ||
      !byWriter ||
      !deps.isVerified(by) ||
      !verify(by.signPub, wrapSigningInput(providerKeyScope(r.teamId), sync.deviceId, r.key.wrapped), r.key.sig)
    )
      throw new Error(
        "The key to the workspace's AI provider setup was not wrapped by a computer this one has verified. Verify your teammates' computers under Settings › Team.",
      );
    const key = unwrapKey(r.key.wrapped, sync.keys(), keyContext(r.teamId, sync.deviceId));
    held = { epoch: r.keyEpoch, key };
    return key;
  };

  const read = async (): Promise<RemoteProvider> => {
    info = await sync.request<RemoteProvider>('GET', '/provider');
    supported = true;
    return info;
  };

  const open = (r: RemoteProvider): ProviderSetup | null => {
    if (!r.config) return null;
    const key = keyOf(r);
    if (!key) return null;
    return parseSetup(decrypt(key, r.config, configContext(r.teamId, r.keyEpoch)).toString('utf8'));
  };

  const openOffer = (r: RemoteProvider): ProviderSetup => {
    const o = r.offer;
    if (!o) throw new Error('There is no offer waiting.');
    if (!o.key) throw new Error('This offer was not made for this computer. Accept it from the computer it names.');
    const key = unwrapKey(o.key, sync.keys(), providerOfferContext(o.id));
    return parseSetup(decrypt(key, o.config, providerOfferContext(o.id)).toString('utf8'));
  };

  /** Make a new key on this (owner's) computer, wrap it for every verified writer's computer, and store `next` with it. */
  const rekey = async (
    r: RemoteProvider,
    next: ProviderSetup,
    acceptOffer?: string,
    retried = false,
  ): Promise<void> => {
    const epoch = r.keyEpoch + 1;
    const key = crypto.randomBytes(32);
    const devices = writerDevices();
    if (!devices.some((d) => d.id === sync.deviceId))
      throw new Error("Only a workspace owner's computer can make the key to the AI provider setup.");
    try {
      await sync.request('PUT', '/provider/keys', {
        epoch,
        keys: devices.map((d) => wrapFor(r.teamId, key, d)),
        config: encrypt(key, JSON.stringify(next), configContext(r.teamId, epoch)),
        configVersion: r.configVersion,
        ...(acceptOffer ? { acceptOffer } : {}),
      } satisfies ProviderKeysBody);
    } catch (err) {
      // Another owner's computer made a key since `r` was read: read again and make the next one.
      if (retried || !isStale(err)) throw err;
      return rekey(await read(), next, acceptOffer, true);
    }
    held = { epoch, key };
  };

  /**
   * Take in the setup this computer's invite link came with: open the offer with the link's key and
   * store it again under a new key made here. The link's key is then forgotten, and so it is when
   * the workspace already has a setup, the offer has gone, or the key does not open it.
   */
  const takeInviteSetup = async (r: RemoteProvider): Promise<RemoteProvider> => {
    const linkKey = sync.inviteSetupKey();
    if (!linkKey) return r;
    const o = r.offer;
    let next: ProviderSetup | null = null;
    if (!r.config && o && !o.key && myRole() === 'owner') {
      try {
        next = parseSetup(decrypt(linkKey, o.config, providerOfferContext(o.id)).toString('utf8'));
      } catch {
        next = null;
      }
    }
    if (!next || !o) {
      sync.forgetInviteSetupKey();
      return r;
    }
    await rekey(r, next, o.id);
    sync.forgetInviteSetupKey();
    deps.onInviteSetup?.(o, next);
    return read();
  };

  const clear = () => {
    info = null;
    setup = null;
    offerSetup = null;
    error = undefined;
    offerError = undefined;
  };

  const requireOwner = () => {
    if (myRole() !== 'owner') throw new Error("Only a workspace owner can change the workspace's AI provider setup.");
  };

  return {
    /**
     * Read the setup again, pass its key on to writers' computers that lack it, and, on an owner's
     * computer, make a new key when someone who held the old one lost access. Called at every refresh.
     */
    async refresh(): Promise<void> {
      if (!sync.signedIn || !isWriterRole(myRole())) {
        supported = false;
        return clear();
      }
      let r: RemoteProvider;
      try {
        r = await read();
      } catch (err) {
        // A server without workspace setups (one a team runs itself) has no such route: nothing is shown.
        if (err instanceof SyncHttpError && err.status === 404) {
          supported = false;
          return clear();
        }
        throw err;
      }
      r = await takeInviteSetup(r);
      try {
        setup = open(r);
        error =
          r.config && !setup
            ? 'This computer has not been given the key to it yet. An owner or reviewer passes it on when their app next refreshes.'
            : undefined;
      } catch (err) {
        setup = null;
        error = err instanceof Error ? err.message : String(err);
      }
      offerSetup = null;
      offerError = undefined;
      if (r.offer) {
        try {
          offerSetup = openOffer(r);
        } catch (err) {
          offerError = err instanceof Error ? err.message : String(err);
        }
      }
      if (!setup) return;
      if (r.rekeyNeeded) {
        if (myRole() === 'owner') {
          await rekey(r, setup);
          await read();
        }
        return;
      }
      const key = keyOf(r);
      const missing = writerDevices().filter((d) => !r.keyHolders.includes(d.id));
      if (key && missing.length > 0) {
        await sync.request('PUT', '/provider/keys', {
          epoch: r.keyEpoch,
          keys: missing.map((d) => wrapFor(r.teamId, key, d)),
        } satisfies ProviderKeysBody);
        await read();
      }
    },

    /** The setup this computer may run with now, or null. */
    current: (): ProviderSetup | null => setup,

    view(): WorkspaceProviderState {
      const available = supported && sync.signedIn && isWriterRole(myRole());
      if (!available) return { available: false, setup: null };
      const o = info?.offer;
      return {
        available,
        setup: setup ? { ...setup.profile, hasKey: Boolean(setup.apiKey) } : null,
        ...(info?.updatedAt ? { updatedAt: info.updatedAt } : {}),
        ...(info?.updatedBy ? { updatedBy: info.updatedBy } : {}),
        ...(info?.rekeyNeeded ? { rekeyNeeded: true } : {}),
        ...(error ? { error } : {}),
        ...(o !== undefined
          ? {
              offer: o
                ? {
                    id: o.id,
                    createdBy: o.createdBy,
                    createdAt: o.createdAt,
                    setup: offerSetup?.profile ?? null,
                    hasKey: Boolean(offerSetup?.apiKey),
                    ...(offerError ? { error: offerError } : {}),
                  }
                : null,
            }
          : {}),
      };
    },

    /** Set or change the setup (owners). `apiKey` undefined keeps the key the setup has. */
    async save(profile: ProviderSetup['profile'], apiKey?: string | null): Promise<ProviderSetup> {
      requireOwner();
      const r = await read();
      const before = r.config ? open(r) : null;
      const next = parseSetup(
        JSON.stringify({ v: 1, profile, apiKey: apiKey === undefined ? (before?.apiKey ?? null) : apiKey }),
      );
      const key = r.config && !r.rekeyNeeded ? keyOf(r) : null;
      if (key) {
        await sync.request('PUT', '/provider/config', {
          config: encrypt(key, JSON.stringify(next), configContext(r.teamId, r.keyEpoch)),
          version: r.configVersion,
          epoch: r.keyEpoch,
        } satisfies ProviderConfigBody);
      } else {
        await rekey(r, next);
      }
      setup = next;
      error = undefined;
      await read();
      return next;
    },

    async remove(): Promise<void> {
      requireOwner();
      await sync.request('DELETE', '/provider');
      held = null;
      setup = null;
      error = undefined;
      await read();
    },

    /** Accept the offer waiting: open it here, then store it under a new key this computer makes. */
    async acceptOffer(offerId: string): Promise<ProviderSetup> {
      requireOwner();
      const r = await read();
      if (r.offer?.id !== offerId) throw new Error('That offer is no longer there.');
      const next = openOffer(r);
      await rekey(r, next, offerId);
      setup = next;
      error = undefined;
      offerSetup = null;
      await read();
      return next;
    },

    async declineOffer(offerId: string): Promise<void> {
      requireOwner();
      await sync.request('POST', `/provider/offers/${encodeURIComponent(offerId)}/decline`);
      await read();
      offerSetup = null;
    },
  };
}

export type WorkspaceProvider = ReturnType<typeof createWorkspaceProvider>;
