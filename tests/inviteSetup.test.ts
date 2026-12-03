// A new CiteSeal Cloud workspace whose owner invite link carries the key to its AI provider setup.
// The server half (the admin page encrypting the setup, the offer stored with no wraps) is CiteSeal
// Cloud's; here the server is a stand-in that answers /provider the way CiteSeal Cloud does.
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ProviderKeysBody, RemoteProvider } from '../server/protocol/wire.ts';
import {
  decrypt,
  encrypt,
  generateDeviceKeys,
  providerKeyScope,
  providerOfferContext,
  unwrapKey,
} from '../src/main/e2e';
import { parseInviteLink } from '../src/main/sync';
import { createWorkspaceProvider, type ProviderSetup } from '../src/main/workspaceProvider';

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';
const SETUP: ProviderSetup = {
  v: 1,
  profile: { name: 'Anthropic', kind: 'anthropic', model: 'claude-sonnet-5-5', dataPolicy: 'No training on API data.' },
  apiKey: 'sk-test-invite',
};

describe('an invite link that carries the key to the workspace AI setup', () => {
  it('is split into the server, the token and the key; a plain link has no key', () => {
    const key = crypto.randomBytes(32);
    const parsed = parseInviteLink(`https://cloud.example.com/acme/join#${TOKEN}.${key.toString('base64url')}`);
    expect(parsed.serverUrl).toBe('https://cloud.example.com/acme');
    expect(parsed.token).toBe(TOKEN);
    expect(parsed.setupKey?.equals(key)).toBe(true);
    expect(parseInviteLink(`https://cloud.example.com/acme/join#${TOKEN}`).setupKey).toBeUndefined();
  });

  it('is refused when the key is cut short', () => {
    const cut = crypto.randomBytes(32).toString('base64url').slice(0, 30);
    expect(() => parseInviteLink(`https://cloud.example.com/acme/join#${TOKEN}.${cut}`)).toThrow(/cut short/);
    expect(() => parseInviteLink(`https://cloud.example.com/acme/join#${TOKEN}.`)).toThrow(/cut short/);
  });
});

/** An owner's app just joined; the server holds an offer with no wraps, made with `linkKey`. */
function joinedOwner(linkKey: Buffer | null, opts: { role?: 'owner' | 'reviewer'; offerKey?: Buffer } = {}) {
  const keys = generateDeviceKeys();
  const deviceId = 'dev_me';
  const offerId = 'offer_invite000000000000';
  const offerKey = opts.offerKey ?? linkKey ?? crypto.randomBytes(32);
  let held: Buffer | null = linkKey;
  const puts: ProviderKeysBody[] = [];
  let remote: RemoteProvider = {
    teamId: 'team_1',
    config: null,
    configVersion: 0,
    keyEpoch: 0,
    rekeyNeeded: false,
    updatedBy: null,
    updatedAt: null,
    key: null,
    keyHolders: [],
    offer: {
      id: offerId,
      createdBy: 'staff@citeseal.org',
      createdAt: '2026-12-03T00:00:00.000Z',
      config: encrypt(offerKey, JSON.stringify(SETUP), providerOfferContext(offerId)),
      key: null,
    },
  };
  const sync = {
    signedIn: true,
    session: { serverUrl: 'https://cloud.example.com/acme', memberId: 'mem_me', deviceId, team: 'Acme' },
    deviceId,
    keys: () => keys,
    inviteSetupKey: () => held,
    forgetInviteSetupKey: () => {
      held = null;
    },
    async request(method: string, route: string, body?: unknown) {
      if (method === 'GET' && route === '/provider') return structuredClone(remote);
      if (method === 'PUT' && route === '/provider/keys') {
        const b = body as ProviderKeysBody;
        puts.push(b);
        const mine = b.keys.find((k) => k.deviceId === deviceId)!;
        remote = {
          ...remote,
          config: b.config!,
          configVersion: 1,
          keyEpoch: b.epoch,
          key: { wrapped: mine.wrapped, wrappedBy: deviceId, sig: mine.sig },
          keyHolders: b.keys.map((k) => k.deviceId),
          offer: null,
        };
        return { ok: true };
      }
      throw new Error(`unexpected ${method} ${route}`);
    },
  };
  const store = {
    db: {
      workspace: { members: [{ id: 'mem_me', name: 'Owner', role: opts.role ?? 'owner' }] },
      devices: [{ id: deviceId, memberId: 'mem_me', signPub: keys.signPublic, dhPub: keys.dhPublic }],
    },
  };
  const taken: string[] = [];
  const provider = createWorkspaceProvider({
    sync: sync as never,
    store: store as never,
    isVerified: (d) => d.id === deviceId,
    onInviteSetup: (o) => taken.push(o.id),
  });
  return { provider, puts, taken, keys, deviceId, held: () => held, remote: () => remote };
}

describe("the owner's app, having joined with such a link", () => {
  it('takes the setup in under a key of its own, without being asked, and forgets the link key', async () => {
    const w = joinedOwner(crypto.randomBytes(32));
    await w.provider.refresh();

    expect(w.puts).toHaveLength(1);
    expect(w.puts[0].acceptOffer).toBe('offer_invite000000000000');
    expect(w.puts[0].epoch).toBe(1);
    // The setup on the server is now encrypted with a key wrapped for this computer only.
    const key = unwrapKey(w.puts[0].keys[0].wrapped, w.keys, `wrap|${providerKeyScope('team_1')}|${w.deviceId}`);
    expect(JSON.parse(decrypt(key, w.remote().config!, 'provider-config|team_1|1').toString('utf8'))).toEqual(SETUP);

    expect(w.provider.current()).toEqual(SETUP);
    expect(w.provider.view().setup).toMatchObject({ name: 'Anthropic', model: 'claude-sonnet-5-5', hasKey: true });
    expect(w.held()).toBeNull();
    expect(w.taken).toEqual(['offer_invite000000000000']);
  });

  it('leaves an offer it cannot open for an owner to look at, and forgets the key', async () => {
    const w = joinedOwner(crypto.randomBytes(32), { offerKey: crypto.randomBytes(32) });
    await w.provider.refresh();
    expect(w.puts).toHaveLength(0);
    expect(w.provider.current()).toBeNull();
    expect(w.provider.view().offer?.id).toBe('offer_invite000000000000');
    expect(w.held()).toBeNull();
  });

  it('does nothing without the link key, or for someone who is not an owner', async () => {
    const plain = joinedOwner(null);
    await plain.provider.refresh();
    expect(plain.puts).toHaveLength(0);

    const reviewer = joinedOwner(crypto.randomBytes(32), { role: 'reviewer' });
    await reviewer.provider.refresh();
    expect(reviewer.puts).toHaveLength(0);
    expect(reviewer.held()).toBeNull();
  });
});
